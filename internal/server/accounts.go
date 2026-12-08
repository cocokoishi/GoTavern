package server

import (
	"bytes"
	"context"
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"github.com/cocokoishi/gotavern/internal/httpx"
	"io"
	"math/big"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/cocokoishi/gotavern/internal/fsretry"
	"github.com/cocokoishi/gotavern/internal/startup"
	"github.com/cocokoishi/gotavern/upstream"
	"golang.org/x/crypto/scrypt"
	"golang.org/x/crypto/sha3"
	"golang.org/x/text/unicode/norm"
)

const (
	userStorageFolder   = "_storage"
	userStoragePrefix   = "user:"
	avatarStoragePrefix = "avatar:"
	publicUserAvatar    = "/img/default-user.png"
)

type storedAccount struct {
	fields map[string]json.RawMessage
}

type nodeStorageRecord struct {
	Key   string          `json:"key"`
	Value json.RawMessage `json:"value"`
}

type publicUser struct {
	Handle   json.RawMessage `json:"handle,omitempty"`
	Name     json.RawMessage `json:"name,omitempty"`
	Created  json.RawMessage `json:"created,omitempty"`
	Avatar   string          `json:"avatar"`
	Password bool            `json:"password"`
}

type accountMeViewModel struct {
	Handle   json.RawMessage `json:"handle,omitempty"`
	Name     json.RawMessage `json:"name,omitempty"`
	Avatar   string          `json:"avatar"`
	Admin    json.RawMessage `json:"admin,omitempty"`
	Password bool            `json:"password"`
	Created  json.RawMessage `json:"created,omitempty"`
}

type adminUserViewModel struct {
	Handle   json.RawMessage `json:"handle,omitempty"`
	Name     json.RawMessage `json:"name,omitempty"`
	Avatar   string          `json:"avatar"`
	Admin    json.RawMessage `json:"admin,omitempty"`
	Enabled  json.RawMessage `json:"enabled,omitempty"`
	Created  json.RawMessage `json:"created,omitempty"`
	Password bool            `json:"password"`
}

type accountRequestContextKey struct{}

type accountRequestState struct {
	session *cookieSession
	user    *storedAccount
}

type accountRuntime struct {
	options          HTTPHandlerOptions
	limiter          *memoryLoginLimiter
	recoverLimiter   *memoryLoginLimiter
	resetLimiter     *memoryLoginLimiter
	defaultUser      storedAccount
	createMu         sync.Mutex
	recoveryMu       sync.Mutex
	recoveryCodes    map[string]recoveryCodeEntry
	resetMu          sync.Mutex
	resetCodes       map[string]recoveryCodeEntry
	settingsSaveMu   sync.Mutex
	settingsSaves    map[string]*settingsSaveThrottle
	settingsSaveWait time.Duration
	// cacheBuster is the pinned cacheBuster singleton (src/middleware/cacheBuster.js:109). It is one
	// instance per handler, shared by the index-page middleware and the three image-replacement routes
	// that call `bust` directly, because pinned has exactly one module-level instance.
	cacheBuster *cacheBuster
	// backupManager is the pinned chat auto-backup scheduler (backups.chat.*). It is
	// one per handler because pinned reads that config at module load, and both the
	// 1:1 chat save and the group save schedule through it.
	backupManager *chatBackupManager
}

type recoveryCodeEntry struct {
	code    string
	expires time.Time
}

type loginAttemptWindow struct {
	consumed int
	resetAt  time.Time
}

// loginAttemptExpiry is one entry in the limiter's FIFO of window creations. It records the window's
// resetAt so a stale record (the key was cleared or restarted) is recognised and ignored.
type loginAttemptExpiry struct {
	key     string
	resetAt time.Time
}

type memoryLoginLimiter struct {
	mu       sync.Mutex
	points   float64
	duration time.Duration
	entries  map[string]loginAttemptWindow
	// expiries orders window creations by resetAt so pruneLocked can drop every expired window in one
	// pass. Callers pass time.Now(), whose monotonic reading makes resetAt non-decreasing; a record whose
	// resetAt no longer matches its map entry is stale and is skipped, so an out-of-order or cleared key
	// cannot delete a live window.
	//
	// THIS IS THE PINNED EVICTION. rate-limiter-flexible's MemoryStorage deletes each key with a per-key
	// setTimeout(duration) when the window is created
	// (SillyTavern/node_modules/rate-limiter-flexible/lib/component/MemoryStorage/MemoryStorage.js:30-50),
	// so pinned's retained state is bounded by the windows created in the last `duration`. Without this
	// queue the Go map kept every key for the process lifetime.
	expiries []loginAttemptExpiry
}

// pruneLocked deletes entries whose window has ended. Pinned frees each key at its own timeout; a lazy
// sweep on every limiter operation gives the same bound with amortised O(1) cost (each key is pushed once
// and popped once).
func (limiter *memoryLoginLimiter) pruneLocked(now time.Time) {
	index := 0
	for index < len(limiter.expiries) && !now.Before(limiter.expiries[index].resetAt) {
		expired := limiter.expiries[index]
		index++
		if window, found := limiter.entries[expired.key]; found && window.resetAt.Equal(expired.resetAt) {
			delete(limiter.entries, expired.key)
		}
	}
	if index > 0 {
		limiter.expiries = limiter.expiries[index:]
	}
}

func newAccountRuntime(options HTTPHandlerOptions) *accountRuntime {
	points := float64(5)
	if options.LoginRateLimitPoints != nil {
		points = *options.LoginRateLimitPoints
	}
	if points <= 0 {
		points = 9007199254740991
	}
	recoverPoints := float64(5)
	if options.RecoveryRateLimitPoints != nil {
		recoverPoints = *options.RecoveryRateLimitPoints
	}
	if recoverPoints <= 0 {
		recoverPoints = 9007199254740991
	}
	resetPoints := float64(5)
	if options.ResetRateLimitPoints != nil {
		resetPoints = *options.ResetRateLimitPoints
	}
	if resetPoints <= 0 {
		resetPoints = 9007199254740991
	}
	defaultUser := storedAccount{fields: map[string]json.RawMessage{}}
	for key, value := range map[string]any{
		"handle":   "default-user",
		"name":     "User",
		"created":  time.Now().UnixMilli(),
		"password": "",
		"admin":    true,
		"enabled":  true,
		"salt":     "",
	} {
		encoded, _ := json.Marshal(value)
		defaultUser.fields[key] = encoded
	}
	return &accountRuntime{
		options:          options,
		limiter:          &memoryLoginLimiter{points: points, duration: time.Minute, entries: make(map[string]loginAttemptWindow)},
		recoverLimiter:   &memoryLoginLimiter{points: recoverPoints, duration: 5 * time.Minute, entries: make(map[string]loginAttemptWindow)},
		resetLimiter:     &memoryLoginLimiter{points: resetPoints, duration: 5 * time.Minute, entries: make(map[string]loginAttemptWindow)},
		defaultUser:      defaultUser,
		cacheBuster:      newCacheBuster(options.CacheBuster),
		backupManager:    newChatBackupManager(chatBackupSettingsForOptions(options)),
		recoveryCodes:    make(map[string]recoveryCodeEntry),
		resetCodes:       make(map[string]recoveryCodeEntry),
		settingsSaves:    make(map[string]*settingsSaveThrottle),
		settingsSaveWait: 10 * time.Minute,
	}
}

func (limiter *memoryLoginLimiter) consume(key string, now time.Time) (bool, time.Duration) {
	limiter.mu.Lock()
	defer limiter.mu.Unlock()
	limiter.pruneLocked(now)
	window, found := limiter.entries[key]
	if !found || !now.Before(window.resetAt) {
		window = loginAttemptWindow{resetAt: now.Add(limiter.duration)}
		limiter.expiries = append(limiter.expiries, loginAttemptExpiry{key: key, resetAt: window.resetAt})
	}
	window.consumed++
	limiter.entries[key] = window
	if float64(window.consumed) <= limiter.points {
		return true, 0
	}
	return false, max(window.resetAt.Sub(now), 0)
}

func (limiter *memoryLoginLimiter) clear(key string) {
	limiter.mu.Lock()
	delete(limiter.entries, key)
	limiter.mu.Unlock()
}

func (limiter *memoryLoginLimiter) exceeded(key string, now time.Time) (bool, time.Duration) {
	limiter.mu.Lock()
	defer limiter.mu.Unlock()
	limiter.pruneLocked(now)
	window, found := limiter.entries[key]
	if !found || !now.Before(window.resetAt) || float64(window.consumed) <= limiter.points {
		return false, 0
	}
	return true, max(window.resetAt.Sub(now), 0)
}

func loadStoredAccounts(dataRoot string) (map[string]storedAccount, error) {
	accounts := make(map[string]storedAccount)
	if dataRoot == "" {
		return accounts, nil
	}
	directory := filepath.Join(dataRoot, userStorageFolder)
	entries, err := os.ReadDir(directory)
	if errors.Is(err, os.ErrNotExist) {
		return accounts, nil
	}
	if err != nil {
		return nil, fmt.Errorf("read user storage directory: %w", err)
	}
	for _, entry := range entries {
		if strings.HasPrefix(entry.Name(), ".") || !entry.Type().IsRegular() {
			continue
		}
		body, err := readStoredRecordFile(filepath.Join(directory, entry.Name()))
		if err != nil {
			return nil, fmt.Errorf("read node-persist record %s: %w", entry.Name(), err)
		}
		var record nodeStorageRecord
		if err := json.Unmarshal(body, &record); err != nil {
			return nil, fmt.Errorf("decode node-persist record %s: %w", entry.Name(), err)
		}
		if !strings.HasPrefix(record.Key, userStoragePrefix) {
			continue
		}
		var fields map[string]json.RawMessage
		if len(record.Value) == 0 || json.Unmarshal(record.Value, &fields) != nil || fields == nil {
			continue
		}
		handle := strings.TrimPrefix(record.Key, userStoragePrefix)
		accounts[handle] = storedAccount{fields: fields}
	}
	return accounts, nil
}

// THE USER RECORD IS READ ON EVERY AUTHENTICATED REQUEST, AND THAT WAS 40% OF A REQUEST'S CPU.
//
// Measured 2026-10-29 with this repository's in-process vehicle
// (`go test ./internal/server -bench BenchmarkManyFrontendAssets -cpuprofile`):
// accountRuntime.currentUser -> loadStoredAccount -> os.ReadFile was 40.4% cumulative, with os.ReadFile
// alone 1.95 s of 5.42 s sampled, while every static asset the same request served accounted for 17%.
// The read is a file open + read + two JSON decodes per request, for a record that changes almost never.
//
// THE CACHE KEY IS THE FILE'S OWN CHANGE WITNESS, NOT A TIMEOUT. `os.Stat` is asked on every read for
// the record's mtime, size and change stamp (the inode change time on Unix), and a hit requires all of
// them unchanged. That is what answers the questions GOAL.md §15.3 requires before a cache may exist:
//   - key: the absolute record path, its mtime, its size and, where the platform supplies it, its change
//     stamp (Unix: the inode change time carried by the stat; Windows: unavailable from stat, see below);
//   - value: the decoded account fields (a clone per caller, see below) and the found flag;
//   - owner: this package, process-local, no cross-process state and no shared file;
//   - lifetime: the entry lives until the next stat disagrees, the cache is full, or the process exits;
//   - capacity/eviction: at most storedAccountCacheLimit entries; at the limit the WHOLE map is dropped
//     (every entry is re-derivable from its file, so this costs one round of reads, not correctness);
//   - invalidation: any stat-field disagreement, or an explicit forget when the record is missing;
//   - external modification: any ordinary write changes mtime and size; an atomic replacement (this
//     server and pinned Node's node-persist both use temp+rename) additionally moves the inode change
//     time on Unix, so even a replacement that preserved mtime+size -- a timestamp-preserving restore --
//     is seen there. Windows is the recorded boundary below;
//   - restart: the cache starts empty, so the first read is an ordinary read;
//   - concurrency: one mutex around the map; the cached account is cloned before it is returned, because
//     one caller mutates a record it built itself and a shared map would let that reach the next request;
//   - rebuild/fallback: a miss is the ordinary read path and its errors are returned exactly as before
//     (invalid storage file, fsretry's bounded retry); the cache has no second copy of the data. When the
//     change stamp is unavailable for the platform/file the entry falls back to mtime+size, which is the
//     pre-M6 key and is why the stamp helper reports ok rather than a sentinel zero.
//
// A TTL was rejected on purpose: a TTL answers "did this change?" with "not recently enough", which is
// the stale-read defect a cache must not introduce.
//
// THE SAME-SIZE SAME-MTIME QUESTION, MEASURED AND DECIDED (M6, 2026-11-04). The old key was path+mtime
// +size, and the M6 test replaced a record with the SAME byte length and restored its mtime with
// os.Chtimes: the next read returned the OLD record -- measured red in
// TestStoredAccountCacheSeesASameSizeSameModTimeAtomicReplacement. The first defence tried was the file
// identity (os.SameFile), and the measurement REJECTED it: on Windows the temp+rename replacement was
// given the same file index (NTFS record reuse), so os.SameFile reported "same file" after a real
// replacement. The second was the creation time Windows carries in Win32FileAttributeData; it was
// rejected too, because Windows file-system tunneling keeps the original creation timestamp when a file
// is deleted and recreated under the same name inside its 15-second window, which a temp+rename over an
// existing record is. The shipped defence is therefore the inode change time on Unix: it is carried by
// the stat the read already performs (no extra syscall), the kernel moves it on every write and on the
// rename that installs a replacement, and an unprivileged process cannot restore it (os.Chtimes moves
// mtime, which moves ctime again). On Windows the witness is unavailable from stat, so the same-size
// same-mtime case is the RECORDED, ACCEPTED BOUNDARY documented in record_change_windows.go: the only
// reliable witness there is the NTFS change time, which needs an open handle on every cache hit and
// would spend a measured part of the win this cache exists for, to close a window no production writer
// produces (both writers replace atomically). Hashing was considered and rejected on this measurement:
// it pays the read this cache exists to avoid on EVERY hit, for a case only an external
// timestamp-preserving restore can create. Both boundaries are recorded under GOAL.md §15.3 terms
// (key/owner/invalidation stated), not silently accepted.
const storedAccountCacheLimit = 256

type storedAccountCacheEntry struct {
	modTime     time.Time
	size        int64
	changeStamp int64
	hasChange   bool
	account     storedAccount
	found       bool
}

var (
	storedAccountCacheMu sync.Mutex
	storedAccountCache   = make(map[string]storedAccountCacheEntry)
)

func cachedStoredAccount(path string, info os.FileInfo) (storedAccountCacheEntry, bool) {
	changeStamp, hasChange := storedRecordChangeStamp(info)
	storedAccountCacheMu.Lock()
	defer storedAccountCacheMu.Unlock()
	entry, ok := storedAccountCache[path]
	if !ok || !entry.modTime.Equal(info.ModTime()) || entry.size != info.Size() {
		return storedAccountCacheEntry{}, false
	}
	if entry.hasChange && hasChange && entry.changeStamp != changeStamp {
		return storedAccountCacheEntry{}, false
	}
	return entry, true
}

func rememberStoredAccount(path string, info os.FileInfo, account storedAccount, found bool) {
	changeStamp, hasChange := storedRecordChangeStamp(info)
	storedAccountCacheMu.Lock()
	defer storedAccountCacheMu.Unlock()
	if len(storedAccountCache) >= storedAccountCacheLimit {
		// A bounded cache is the only kind this package may own: the key is a path that arrives from a
		// request-controlled handle, so an unbounded map would be a memory growth vector. Dropping the
		// whole map is correct (every entry is re-derivable from its file) and costs one round of reads.
		storedAccountCache = make(map[string]storedAccountCacheEntry)
	}
	storedAccountCache[path] = storedAccountCacheEntry{
		modTime:     info.ModTime(),
		size:        info.Size(),
		changeStamp: changeStamp,
		hasChange:   hasChange,
		account:     account,
		found:       found,
	}
}

func forgetStoredAccount(path string) {
	storedAccountCacheMu.Lock()
	defer storedAccountCacheMu.Unlock()
	delete(storedAccountCache, path)
}

// clone returns an account whose fields map is the caller's own, so a mutation cannot reach the cache.
func (account storedAccount) clone() storedAccount {
	fields := make(map[string]json.RawMessage, len(account.fields))
	for key, value := range account.fields {
		fields[key] = value
	}
	return storedAccount{fields: fields}
}

// readStoredRecordFile reads one node-persist record, retrying the bounded Windows sharing violation
// another request causes when it replaces the same record with atomicReplace (temp file + rename).
//
// WHY THIS EXISTS. fsretry's package doc names this exact failure: "a request that read the user record
// at the moment another request replaced it failed with 'The process cannot access the file because it
// is being used by another process'". The write side already used the bounded retry for its rename; the
// READ side did not, so a concurrent replace could surface as an error from an authenticated request.
// The Go 1.27.3 toolchain move (this lane's release-blocking follow-up) made the window observable:
// TestStoredAccountCacheUnderConcurrentReadersAndWriter failed 2/10 local runs on windows/arm64 with
// that message after the move, and passed 10/10 before it. The retry is bounded (~200 ms, then the last
// error is returned), Windows-only in effect -- isTransient is always false elsewhere, so Unix
// behaviour is unchanged and the test's no-error property holds for the right reason.
func readStoredRecordFile(path string) ([]byte, error) {
	var body []byte
	err := fsretry.Do(func() error {
		readBody, readErr := os.ReadFile(path)
		if readErr != nil {
			return readErr
		}
		body = readBody
		return nil
	})
	return body, err
}

func loadStoredAccount(dataRoot, handle string) (storedAccount, bool, error) {
	if dataRoot == "" {
		return storedAccount{}, false, nil
	}
	key := userStoragePrefix + handle
	recordPath := filepath.Join(dataRoot, userStorageFolder, nodeStoreFilename(key))
	// THE IDENTITY IS READ WITHOUT OPENING THE FILE. A stat is one syscall; a read plus two decodes is
	// what the profile measured. A record that does not exist is also a hit worth caching away: the
	// common case for a forged handle, and it must not leave an entry behind.
	info, statErr := os.Stat(recordPath)
	if errors.Is(statErr, os.ErrNotExist) {
		forgetStoredAccount(recordPath)
		return storedAccount{}, false, nil
	}
	if statErr != nil {
		return storedAccount{}, false, fmt.Errorf("read node-persist record %s: %w", key, statErr)
	}
	if entry, ok := cachedStoredAccount(recordPath, info); ok {
		return entry.account.clone(), entry.found, nil
	}
	body, err := readStoredRecordFile(recordPath)
	if errors.Is(err, os.ErrNotExist) {
		forgetStoredAccount(recordPath)
		return storedAccount{}, false, nil
	}
	if err != nil {
		return storedAccount{}, false, fmt.Errorf("read node-persist record %s: %w", key, err)
	}
	var record map[string]json.RawMessage
	if err := json.Unmarshal(body, &record); err != nil || record == nil || !nodeTruthyJSON(record["key"]) {
		return storedAccount{}, false, fmt.Errorf("decode node-persist record %s: invalid storage file", key)
	}
	if !nodeTruthyJSON(record["value"]) {
		rememberStoredAccount(recordPath, info, storedAccount{}, false)
		return storedAccount{}, false, nil
	}
	var fields map[string]json.RawMessage
	if json.Unmarshal(record["value"], &fields) != nil || fields == nil {
		// node-persist returns any truthy JSON value. JavaScript property access
		// then sees a missing handle/enabled field on primitives and arrays.
		fields = make(map[string]json.RawMessage)
	}
	account := storedAccount{fields: fields}
	rememberStoredAccount(recordPath, info, account, true)
	return account.clone(), true, nil
}

func (account storedAccount) raw(name string) json.RawMessage {
	return account.fields[name]
}

func (account storedAccount) string(name string) string {
	var value string
	if json.Unmarshal(account.raw(name), &value) == nil {
		return value
	}
	return ""
}

func (account storedAccount) version() string {
	var payload bytes.Buffer
	payload.WriteByte('[')
	for index, key := range []string{"handle", "password", "salt"} {
		if index > 0 {
			payload.WriteByte(',')
		}
		value := account.raw(key)
		if len(value) == 0 {
			payload.WriteString("null")
		} else {
			payload.Write(compactJSON(value))
		}
	}
	payload.WriteByte(']')
	shake := sha3.NewShake256()
	_, _ = shake.Write(payload.Bytes())
	digest := make([]byte, 8)
	_, _ = io.ReadFull(shake, digest)
	return hex.EncodeToString(digest)
}

func nodeTruthyJSON(raw json.RawMessage) bool {
	if len(raw) == 0 || bytes.Equal(raw, []byte("null")) {
		return false
	}
	var value any
	if json.Unmarshal(raw, &value) != nil {
		return true
	}
	switch typed := value.(type) {
	case bool:
		return typed
	case string:
		return typed != ""
	case float64:
		return typed != 0
	default:
		return true
	}
}

func accountFromContext(ctx *http.Request) accountRequestState {
	state, _ := ctx.Context().Value(accountRequestContextKey{}).(accountRequestState)
	return state
}

func withAccountState(request *http.Request, state accountRequestState) *http.Request {
	return request.WithContext(contextWithAccountState(request, state))
}

func contextWithAccountState(request *http.Request, state accountRequestState) context.Context {
	return context.WithValue(request.Context(), accountRequestContextKey{}, state)
}

func (runtime *accountRuntime) currentUser(session *cookieSession) (*storedAccount, bool, error) {
	if session == nil {
		return nil, false, nil
	}
	handle, hasHandle := session.stringValue("handle")
	if !hasHandle || handle == "" {
		return nil, false, nil
	}
	account, found, err := loadStoredAccount(runtime.options.DataRoot, handle)
	if err != nil {
		return nil, false, err
	}
	if !found || !nodeTruthyJSON(account.raw("enabled")) {
		return nil, false, nil
	}
	version := account.version()
	if storedVersion, hasVersion := session.fields["version"]; hasVersion {
		expected, _ := json.Marshal(version)
		if !bytes.Equal(compactJSON(storedVersion), expected) {
			return nil, true, nil
		}
	} else {
		session.set("version", version)
	}
	return &account, false, nil
}

func (runtime *accountRuntime) serveLoginPage(w http.ResponseWriter, request *http.Request) {
	if !runtime.options.AccountsEnabled {
		serveDisabledAccountsLogin(w, request)
		return
	}
	queryValues, hasNoAuto := request.URL.Query()["noauto"]
	noAuto := hasNoAuto && len(queryValues) > 0 && queryValues[0] != ""
	if !noAuto {
		accounts, err := loadStoredAccounts(runtime.options.DataRoot)
		if err != nil {
			httpx.WriteStatusText(w, http.StatusInternalServerError)
			return
		}
		if len(accounts) == 1 {
			for _, account := range accounts {
				if !nodeTruthyJSON(account.raw("password")) {
					state := accountFromContext(request)
					if state.session == nil || runtime.options.CookieSecret == "" {
						httpx.WriteStatusText(w, http.StatusInternalServerError)
						return
					}
					state.session.set("handle", account.string("handle"))
					state.session.set("version", account.version())
					writeCookieSession(w, request, runtime.options, state.session)
					serveRedirect(w, request, http.StatusFound, "/")
					return
				}
			}
		}
		state := accountFromContext(request)
		if runtime.options.BasicAuthMode && runtime.options.PerUserBasicAuth && state.user == nil {
			parts := strings.Split(request.Header.Get("Authorization"), " ")
			if len(parts) >= 2 && parts[0] == "Basic" && parts[1] != "" {
				username, password := decodeBasicCredentials(parts[1])
				if account, found := accounts[username]; found {
					matched, err := storedAccountMatchesBasicAuth(account, password)
					if err != nil {
						httpx.WriteStatusText(w, http.StatusInternalServerError)
						return
					}
					if matched {
						if state.session == nil || runtime.options.CookieSecret == "" {
							httpx.WriteStatusText(w, http.StatusInternalServerError)
							return
						}
						state.session.set("handle", username)
						state.session.set("version", account.version())
						writeCookieSession(w, request, runtime.options, state.session)
						serveRedirect(w, request, http.StatusFound, "/")
						return
					}
				}
			}
		}
	}
	serveStaticAsset(w, request, "login.html")
}

// isPublicAccountRequest reports whether a request may be answered without a
// session. It mirrors the pinned middleware order: the login page, the CSRF
// token, the callback and the account-recovery POSTs are public by route, and
// every other GET or HEAD is public exactly when the frontend static middleware
// would answer it — which is the same question the pinned express.static
// resolves before requireLoginMiddleware runs.
func isPublicAccountRequest(request *http.Request, options HTTPHandlerOptions) bool {
	if request.Method == http.MethodGet {
		if request.URL.Path == "/" || request.URL.Path == "/login" || request.URL.Path == "/csrf-token" {
			return true
		}
		if request.URL.Path == "/callback" || strings.HasPrefix(request.URL.Path, "/callback/") {
			return true
		}
	}
	if request.Method == http.MethodPost {
		switch request.URL.Path {
		case "/api/users/list", "/api/users/login", "/api/users/recover-step1", "/api/users/recover-step2":
			return true
		}
	}
	// The pinned userCssMiddleware is mounted before requireLoginMiddleware, so a data-root CSS
	// override is served to an anonymous browser. Its existence is what decides publicness.
	if userCSSOverrideIsPublic(request, options) {
		return true
	}

	return pinnedFrontendStaticServes(options, request)
}

func clearCookieSession(w http.ResponseWriter, request *http.Request, options HTTPHandlerOptions) {
	name := sessionCookieName()
	attributes := "; path=/; expires=Thu, 01 Jan 1970 00:00:00 GMT; samesite=lax; httponly"
	if request.TLS != nil {
		attributes += "; secure"
	}
	w.Header().Add("Set-Cookie", name+"="+attributes)
	w.Header().Add("Set-Cookie", name+".sig="+keygripSign(options.CookieSecret, name+"=")+attributes)
}

func serveStaticAsset(w http.ResponseWriter, request *http.Request, name string) {
	body, err := upstream.Assets.ReadFile("public/" + name)
	if err != nil {
		w.WriteHeader(http.StatusNotFound)
		return
	}
	w.Header().Set("Content-Type", staticContentType(name))
	w.Header().Set("Content-Length", strconv.Itoa(len(body)))
	w.Header().Set("Accept-Ranges", "bytes")
	w.Header().Set("Cache-Control", "public, max-age=0")
	w.WriteHeader(http.StatusOK)
	if request.Method != http.MethodHead {
		_, _ = w.Write(body)
	}
}

func (runtime *accountRuntime) serveUserList(w http.ResponseWriter, request *http.Request) {
	if runtime.options.DiscreetLogin {
		httpx.WriteStatusText(w, http.StatusNoContent)
		return
	}
	accounts, err := loadStoredAccounts(runtime.options.DataRoot)
	if err != nil {
		httpx.WriteStatusText(w, http.StatusInternalServerError)
		return
	}
	users := make([]storedAccount, 0, len(accounts))
	for _, account := range accounts {
		if nodeTruthyJSON(account.raw("enabled")) {
			users = append(users, account)
		}
	}
	sort.SliceStable(users, func(i, j int) bool {
		left := jsNumericValue(users[i].raw("created"))
		right := jsNumericValue(users[j].raw("created"))
		if left == right || left != left || right != right {
			return false
		}
		return left < right
	})
	viewModels := make([]publicUser, 0, len(users))
	for _, account := range users {
		viewModels = append(viewModels, publicUser{
			Handle:   account.raw("handle"),
			Name:     account.raw("name"),
			Created:  account.raw("created"),
			Avatar:   runtime.userAvatar(account),
			Password: nodeTruthyJSON(account.raw("password")),
		})
	}
	respondJSON(w, http.StatusOK, viewModels)
}

func jsNumericValue(raw json.RawMessage) float64 {
	if len(raw) == 0 || bytes.Equal(raw, []byte("null")) {
		return 0
	}
	var value any
	if json.Unmarshal(raw, &value) != nil {
		return 0
	}
	switch typed := value.(type) {
	case float64:
		return typed
	case string:
		if typed == "" {
			return 0
		}
		parsed, err := strconv.ParseFloat(strings.TrimSpace(typed), 64)
		if err == nil {
			return parsed
		}
	}
	return 0
}

func (runtime *accountRuntime) userAvatar(account storedAccount) string {
	avatarKey := avatarStoragePrefix + account.string("handle")
	if runtime.options.DataRoot != "" {
		filename := filepath.Join(runtime.options.DataRoot, userStorageFolder, nodeStoreFilename(avatarKey))
		if body, err := os.ReadFile(filename); err == nil {
			var record nodeStorageRecord
			if json.Unmarshal(body, &record) == nil {
				var avatar string
				if json.Unmarshal(record.Value, &avatar) == nil && avatar != "" {
					return avatar
				}
			}
		}
	}
	if runtime.options.DataRoot != "" {
		settingsPath := filepath.Join(runtime.options.DataRoot, account.string("handle"), "settings.json")
		if body, err := os.ReadFile(settingsPath); err == nil {
			var settings map[string]any
			if json.Unmarshal(body, &settings) == nil {
				avatar := nestedString(settings, "power_user", "default_persona")
				if avatar == "" {
					avatar = nestedString(settings, "user_avatar")
				}
				if avatar != "" {
					fileName := filepath.Base(filepath.Clean(avatar))
					avatarPath := filepath.Join(runtime.options.DataRoot, account.string("handle"), "User Avatars", fileName)
					if body, err := os.ReadFile(avatarPath); err == nil {
						// src/users.js:726 calls mime.lookup, which is mime-types,
						// not the mime@1.6.0 table the static paths use; the two
						// disagree for .avif, .heic, the charset and unknown
						// extensions. src/users.js:728 then interpolates the result
						// into a template literal, so a not-found lookup yields the
						// literal string "false" in the data URL. Neither the host
						// MIME database nor the static table reproduces that.
						mediaType, known := pinnedUserAvatarMediaType(fileName)
						if !known {
							mediaType = "false"
						}
						return "data:" + mediaType + ";base64," + base64.StdEncoding.EncodeToString(body)
					}
				}
			}
		}
	}
	return publicUserAvatar
}

func nestedString(value map[string]any, keys ...string) string {
	for index, key := range keys {
		if index == len(keys)-1 {
			if result, ok := value[key].(string); ok {
				return result
			}
			return ""
		}
		nested, ok := value[key].(map[string]any)
		if !ok {
			return ""
		}
		value = nested
	}
	return ""
}

func nodeStoreFilename(key string) string {
	return fmt.Sprintf("%x", sha256Bytes([]byte(key)))
}

func sha256Bytes(value []byte) []byte {
	digest := sha256.Sum256(value)
	return digest[:]
}

func (runtime *accountRuntime) serveUserLogin(w http.ResponseWriter, request *http.Request) {
	var input map[string]json.RawMessage
	body, err := io.ReadAll(io.LimitReader(request.Body, 500<<20))
	if err != nil {
		httpx.WriteStatusText(w, http.StatusBadRequest)
		return
	}
	if len(body) > 0 && json.Unmarshal(body, &input) != nil {
		httpx.WriteStatusText(w, http.StatusBadRequest)
		return
	}
	if input == nil {
		input = make(map[string]json.RawMessage)
	}
	if !nodeTruthyJSON(input["handle"]) {
		respondJSON(w, http.StatusBadRequest, map[string]string{"error": "Missing required fields"})
		return
	}
	handle := jsonString(input["handle"])
	ip := runtime.clientIP(request)
	allowed, wait := runtime.limiter.consume(ip, time.Now())
	if !allowed {
		seconds := int64((wait + time.Second - 1) / time.Second)
		w.Header().Set("Retry-After", strconv.FormatInt(seconds, 10))
		respondJSON(w, http.StatusTooManyRequests, map[string]string{"error": "Too many attempts. Try again later or recover your password."})
		return
	}
	account, found, err := loadStoredAccount(runtime.options.DataRoot, handle)
	if err != nil {
		httpx.WriteStatusText(w, http.StatusInternalServerError)
		return
	}
	if !found {
		respondJSON(w, http.StatusForbidden, map[string]string{"error": "Incorrect credentials"})
		return
	}
	if !nodeTruthyJSON(account.raw("enabled")) {
		respondJSON(w, http.StatusForbidden, map[string]string{"error": "User is disabled"})
		return
	}
	password := jsonString(input["password"])
	storedPassword := account.raw("password")
	if nodeTruthyJSON(storedPassword) {
		storedHash := jsonString(storedPassword)
		salt := jsonString(account.raw("salt"))
		computedHash, err := upstreamPasswordHash(password, salt)
		if err != nil || subtle.ConstantTimeCompare([]byte(computedHash), []byte(storedHash)) != 1 {
			respondJSON(w, http.StatusForbidden, map[string]string{"error": "Incorrect credentials"})
			return
		}
	}
	state := accountFromContext(request)
	if state.session == nil || runtime.options.CookieSecret == "" {
		httpx.WriteStatusText(w, http.StatusInternalServerError)
		return
	}
	runtime.limiter.clear(ip)
	state.session.set("handle", account.string("handle"))
	state.session.set("version", account.version())
	writeCookieSession(w, request, runtime.options, state.session)
	respondJSON(w, http.StatusOK, map[string]string{"handle": account.string("handle")})
}

func (runtime *accountRuntime) serveUserRecoverStep1(w http.ResponseWriter, request *http.Request) {
	input, ok := readAccountRequestBody(request)
	if !ok {
		httpx.WriteStatusText(w, http.StatusBadRequest)
		return
	}
	if !nodeTruthyJSON(input["handle"]) {
		respondJSON(w, http.StatusBadRequest, map[string]string{"error": "Missing required fields"})
		return
	}

	ip := runtime.clientIP(request)
	allowed, wait := runtime.recoverLimiter.consume(ip, time.Now())
	if !allowed {
		serveAccountRateLimit(w, wait, "Too many attempts. Try again later or contact your admin.")
		return
	}
	handle := jsonString(input["handle"])
	account, found, err := loadStoredAccount(runtime.options.DataRoot, handle)
	if err != nil {
		httpx.WriteStatusText(w, http.StatusInternalServerError)
		return
	}
	if !found {
		respondJSON(w, http.StatusNotFound, map[string]string{"error": "User not found"})
		return
	}
	if !nodeTruthyJSON(account.raw("enabled")) {
		respondJSON(w, http.StatusForbidden, map[string]string{"error": "User is disabled"})
		return
	}

	codeGenerator := runtime.options.recoveryCodeGenerator
	if codeGenerator == nil {
		codeGenerator = generateRecoveryCode
	}
	code, err := codeGenerator()
	if err != nil {
		httpx.WriteStatusText(w, http.StatusInternalServerError)
		return
	}
	runtime.recoveryMu.Lock()
	runtime.recoveryCodes[account.string("handle")] = recoveryCodeEntry{code: code, expires: time.Now().Add(5 * time.Minute)}
	runtime.recoveryMu.Unlock()
	fmt.Fprintln(os.Stdout)
	fmt.Fprintf(os.Stdout, "%s, your password recovery code is: %s\n", account.string("name"), code)
	fmt.Fprintln(os.Stdout)
	serveNoContent(w)
}

func (runtime *accountRuntime) serveUserRecoverStep2(w http.ResponseWriter, request *http.Request) {
	input, ok := readAccountRequestBody(request)
	if !ok {
		httpx.WriteStatusText(w, http.StatusBadRequest)
		return
	}
	if !nodeTruthyJSON(input["handle"]) || !nodeTruthyJSON(input["code"]) {
		respondJSON(w, http.StatusBadRequest, map[string]string{"error": "Missing required fields"})
		return
	}
	handle := jsonString(input["handle"])
	account, found, err := loadStoredAccount(runtime.options.DataRoot, handle)
	if err != nil {
		httpx.WriteStatusText(w, http.StatusInternalServerError)
		return
	}
	ip := runtime.clientIP(request)
	if exceeded, wait := runtime.recoverLimiter.exceeded(ip, time.Now()); exceeded {
		serveAccountRateLimit(w, wait, "Too many attempts. Try again later or contact your admin.")
		return
	}
	if !found {
		respondJSON(w, http.StatusNotFound, map[string]string{"error": "User not found"})
		return
	}
	if !nodeTruthyJSON(account.raw("enabled")) {
		respondJSON(w, http.StatusForbidden, map[string]string{"error": "User is disabled"})
		return
	}
	code := runtime.recoveryCode(account.string("handle"), time.Now())
	if requestCode := jsonString(input["code"]); requestCode != code || code == "" {
		allowed, wait := runtime.recoverLimiter.consume(ip, time.Now())
		if !allowed {
			serveAccountRateLimit(w, wait, "Too many attempts. Try again later or contact your admin.")
			return
		}
		respondJSON(w, http.StatusForbidden, map[string]string{"error": "Incorrect code"})
		return
	}

	password := ""
	salt := ""
	if nodeTruthyJSON(input["newPassword"]) {
		if json.Unmarshal(input["newPassword"], &password) != nil {
			httpx.WriteStatusText(w, http.StatusInternalServerError)
			return
		}
		saltBytes := make([]byte, 16)
		if _, err := rand.Read(saltBytes); err != nil {
			httpx.WriteStatusText(w, http.StatusInternalServerError)
			return
		}
		salt = base64.StdEncoding.EncodeToString(saltBytes)
	}
	passwordHash := ""
	if password != "" {
		passwordHash, err = upstreamPasswordHash(password, salt)
		if err != nil {
			httpx.WriteStatusText(w, http.StatusInternalServerError)
			return
		}
	}
	passwordJSON, _ := json.Marshal(passwordHash)
	saltJSON, _ := json.Marshal(salt)
	updatedAccount := storedAccount{}
	err = startup.UpdateNodePersistRecord(runtime.options.DataRoot, userStoragePrefix+account.string("handle"), func(current json.RawMessage) (json.RawMessage, error) {
		updatedValue, err := replaceJSONObjectMembers(current, []string{"password", "salt"}, map[string]json.RawMessage{
			"password": passwordJSON,
			"salt":     saltJSON,
		})
		if err != nil {
			return nil, err
		}
		var fields map[string]json.RawMessage
		if err := json.Unmarshal(updatedValue, &fields); err != nil || fields == nil {
			return nil, errors.New("updated user record is not a JSON object")
		}
		updatedAccount = storedAccount{fields: fields}
		return updatedValue, nil
	})
	if err != nil {
		httpx.WriteStatusText(w, http.StatusInternalServerError)
		return
	}

	state := accountFromContext(request)
	if state.session != nil {
		if sessionHandle, hasHandle := state.session.stringValue("handle"); hasHandle && sessionHandle == account.string("handle") {
			state.session.set("version", updatedAccount.version())
			writeCookieSession(w, request, runtime.options, state.session)
		}
	}
	runtime.recoverLimiter.clear(ip)
	runtime.recoveryMu.Lock()
	delete(runtime.recoveryCodes, account.string("handle"))
	runtime.recoveryMu.Unlock()
	serveNoContent(w)
}

func (runtime *accountRuntime) serveUserMe(w http.ResponseWriter, request *http.Request) {
	state := accountFromContext(request)
	account := state.user
	if account == nil && !runtime.options.AccountsEnabled {
		account = &runtime.defaultUser
	}
	if account == nil {
		httpx.WriteStatusText(w, http.StatusForbidden)
		return
	}
	respondJSONConditional(w, request, http.StatusOK, accountMeViewModel{
		Handle:   account.raw("handle"),
		Name:     account.raw("name"),
		Avatar:   runtime.userAvatar(*account),
		Admin:    account.raw("admin"),
		Password: nodeTruthyJSON(account.raw("password")),
		Created:  account.raw("created"),
	})
}

func (runtime *accountRuntime) serveUserLogout(w http.ResponseWriter, request *http.Request) {
	state := accountFromContext(request)
	if state.session == nil || runtime.options.CookieSecret == "" {
		httpx.WriteStatusText(w, http.StatusInternalServerError)
		return
	}
	clearCookieSession(w, request, runtime.options)
	serveNoContent(w)
}

func (runtime *accountRuntime) serveUserChangeAvatar(w http.ResponseWriter, request *http.Request) {
	input, ok := readAccountRequestBody(request)
	if !ok {
		httpx.WriteStatusText(w, http.StatusBadRequest)
		return
	}
	if !nodeTruthyJSON(input["handle"]) {
		respondJSON(w, http.StatusBadRequest, map[string]string{"error": "Missing required fields"})
		return
	}
	state := accountFromContext(request)
	if state.user == nil {
		httpx.WriteStatusText(w, http.StatusForbidden)
		return
	}
	if !accountCanChangeTarget(state.user, input["handle"]) {
		respondJSON(w, http.StatusForbidden, map[string]string{"error": "Unauthorized"})
		return
	}
	var avatar string
	if json.Unmarshal(input["avatar"], &avatar) != nil {
		// The pinned handler calls startsWith directly. Missing and non-string
		// avatar values throw and are converted to its generic 500 response.
		httpx.WriteStatusText(w, http.StatusInternalServerError)
		return
	}
	if !strings.HasPrefix(avatar, "data:image/") && avatar != "" {
		respondJSON(w, http.StatusBadRequest, map[string]string{"error": "Invalid data URL"})
		return
	}
	handle := nodeStringValue(input["handle"])
	if _, found, err := loadStoredAccount(runtime.options.DataRoot, handle); err != nil {
		httpx.WriteStatusText(w, http.StatusInternalServerError)
		return
	} else if !found {
		respondJSON(w, http.StatusNotFound, map[string]string{"error": "User not found"})
		return
	}
	avatarJSON, err := marshalNodeJSON(avatar)
	if err != nil {
		httpx.WriteStatusText(w, http.StatusInternalServerError)
		return
	}
	if err := startup.SetNodePersistRecord(runtime.options.DataRoot, avatarStoragePrefix+handle, avatarJSON); err != nil {
		httpx.WriteStatusText(w, http.StatusInternalServerError)
		return
	}
	serveNoContent(w)
}

func (runtime *accountRuntime) serveUserChangeName(w http.ResponseWriter, request *http.Request) {
	input, ok := readAccountRequestBody(request)
	if !ok {
		httpx.WriteStatusText(w, http.StatusBadRequest)
		return
	}
	if !nodeTruthyJSON(input["name"]) || !nodeTruthyJSON(input["handle"]) {
		respondJSON(w, http.StatusBadRequest, map[string]string{"error": "Missing required fields"})
		return
	}
	state := accountFromContext(request)
	if state.user == nil {
		httpx.WriteStatusText(w, http.StatusForbidden)
		return
	}
	if !accountCanChangeTarget(state.user, input["handle"]) {
		respondJSON(w, http.StatusForbidden, map[string]string{"error": "Unauthorized"})
		return
	}
	handle := nodeStringValue(input["handle"])
	if _, found, err := loadStoredAccount(runtime.options.DataRoot, handle); err != nil {
		httpx.WriteStatusText(w, http.StatusInternalServerError)
		return
	} else if !found {
		respondJSON(w, http.StatusNotFound, map[string]string{"error": "User not found"})
		return
	}
	if err := startup.UpdateNodePersistRecord(runtime.options.DataRoot, userStoragePrefix+handle, func(current json.RawMessage) (json.RawMessage, error) {
		return replaceJSONObjectMembers(current, []string{"name"}, map[string]json.RawMessage{"name": input["name"]})
	}); err != nil {
		httpx.WriteStatusText(w, http.StatusInternalServerError)
		return
	}
	serveNoContent(w)
}

func (runtime *accountRuntime) serveUserChangePassword(w http.ResponseWriter, request *http.Request) {
	input, ok := readAccountRequestBody(request)
	if !ok {
		httpx.WriteStatusText(w, http.StatusBadRequest)
		return
	}
	if !nodeTruthyJSON(input["handle"]) {
		respondJSON(w, http.StatusBadRequest, map[string]string{"error": "Missing required fields"})
		return
	}
	state := accountFromContext(request)
	if state.user == nil {
		httpx.WriteStatusText(w, http.StatusForbidden)
		return
	}
	if !accountCanChangeTarget(state.user, input["handle"]) {
		respondJSON(w, http.StatusForbidden, map[string]string{"error": "Unauthorized"})
		return
	}
	handle := nodeStringValue(input["handle"])
	account, found, err := loadStoredAccount(runtime.options.DataRoot, handle)
	if err != nil {
		httpx.WriteStatusText(w, http.StatusInternalServerError)
		return
	}
	if !found {
		respondJSON(w, http.StatusNotFound, map[string]string{"error": "User not found"})
		return
	}
	if !nodeTruthyJSON(account.raw("enabled")) {
		respondJSON(w, http.StatusForbidden, map[string]string{"error": "User is disabled"})
		return
	}
	isAdmin := nodeTruthyJSON(state.user.raw("admin"))
	if !isAdmin && nodeTruthyJSON(account.raw("password")) {
		var oldPassword string
		if json.Unmarshal(input["oldPassword"], &oldPassword) != nil {
			httpx.WriteStatusText(w, http.StatusInternalServerError)
			return
		}
		computedHash, err := upstreamPasswordHash(oldPassword, account.string("salt"))
		if err != nil {
			httpx.WriteStatusText(w, http.StatusInternalServerError)
			return
		}
		if subtle.ConstantTimeCompare([]byte(computedHash), []byte(account.string("password"))) != 1 {
			respondJSON(w, http.StatusForbidden, map[string]string{"error": "Incorrect password"})
			return
		}
	}
	password := ""
	salt := ""
	if nodeTruthyJSON(input["newPassword"]) {
		if json.Unmarshal(input["newPassword"], &password) != nil {
			httpx.WriteStatusText(w, http.StatusInternalServerError)
			return
		}
		saltBytes := make([]byte, 16)
		if _, err := rand.Read(saltBytes); err != nil {
			httpx.WriteStatusText(w, http.StatusInternalServerError)
			return
		}
		salt = base64.StdEncoding.EncodeToString(saltBytes)
	}
	passwordHash := ""
	if password != "" {
		passwordHash, err = upstreamPasswordHash(password, salt)
		if err != nil {
			httpx.WriteStatusText(w, http.StatusInternalServerError)
			return
		}
	}
	passwordJSON, _ := json.Marshal(passwordHash)
	saltJSON, _ := json.Marshal(salt)
	updatedAccount := storedAccount{}
	if err := startup.UpdateNodePersistRecord(runtime.options.DataRoot, userStoragePrefix+handle, func(current json.RawMessage) (json.RawMessage, error) {
		updatedValue, err := replaceJSONObjectMembers(current, []string{"password", "salt"}, map[string]json.RawMessage{
			"password": passwordJSON,
			"salt":     saltJSON,
		})
		if err != nil {
			return nil, err
		}
		var fields map[string]json.RawMessage
		if err := json.Unmarshal(updatedValue, &fields); err != nil || fields == nil {
			return nil, errors.New("updated user record is not a JSON object")
		}
		updatedAccount = storedAccount{fields: fields}
		return updatedValue, nil
	}); err != nil {
		httpx.WriteStatusText(w, http.StatusInternalServerError)
		return
	}
	if state.session != nil {
		if sessionHandle, hasHandle := state.session.stringValue("handle"); hasHandle && sessionHandle == account.string("handle") {
			state.session.set("version", updatedAccount.version())
			writeCookieSession(w, request, runtime.options, state.session)
		}
	}
	serveNoContent(w)
}

func (runtime *accountRuntime) serveUserAdminGet(w http.ResponseWriter, request *http.Request) {
	if _, ok := readAccountRequestBody(request); !ok {
		httpx.WriteStatusText(w, http.StatusBadRequest)
		return
	}
	if !requireAccountAdmin(w, request) {
		return
	}
	accounts, err := loadStoredAccounts(runtime.options.DataRoot)
	if err != nil {
		httpx.WriteStatusText(w, http.StatusInternalServerError)
		return
	}
	ordered := make([]storedAccount, 0, len(accounts))
	for _, account := range accounts {
		ordered = append(ordered, account)
	}
	sort.SliceStable(ordered, func(left, right int) bool {
		leftCreated := jsNumericValue(ordered[left].raw("created"))
		rightCreated := jsNumericValue(ordered[right].raw("created"))
		if leftCreated == rightCreated {
			return ordered[left].string("handle") < ordered[right].string("handle")
		}
		return leftCreated < rightCreated
	})
	viewModels := make([]adminUserViewModel, 0, len(ordered))
	for _, account := range ordered {
		viewModels = append(viewModels, adminUserViewModel{
			Handle:   account.raw("handle"),
			Name:     account.raw("name"),
			Avatar:   runtime.userAvatar(account),
			Admin:    account.raw("admin"),
			Enabled:  account.raw("enabled"),
			Created:  account.raw("created"),
			Password: nodeTruthyJSON(account.raw("password")),
		})
	}
	respondJSON(w, http.StatusOK, viewModels)
}

func (runtime *accountRuntime) serveUserAdminDisable(w http.ResponseWriter, request *http.Request) {
	runtime.serveUserAdminBooleanMutation(w, request, "enabled", false, true, "Cannot disable yourself")
}

func (runtime *accountRuntime) serveUserAdminEnable(w http.ResponseWriter, request *http.Request) {
	runtime.serveUserAdminBooleanMutation(w, request, "enabled", true, false, "")
}

func (runtime *accountRuntime) serveUserAdminPromote(w http.ResponseWriter, request *http.Request) {
	runtime.serveUserAdminBooleanMutation(w, request, "admin", true, false, "")
}

func (runtime *accountRuntime) serveUserAdminDemote(w http.ResponseWriter, request *http.Request) {
	runtime.serveUserAdminBooleanMutation(w, request, "admin", false, true, "Cannot demote yourself")
}

func (runtime *accountRuntime) serveUserAdminBooleanMutation(w http.ResponseWriter, request *http.Request, field string, value, preventSelf bool, selfError string) {
	input, ok := readAccountRequestBody(request)
	if !ok {
		httpx.WriteStatusText(w, http.StatusBadRequest)
		return
	}
	if !requireAccountAdmin(w, request) {
		return
	}
	if !nodeTruthyJSON(input["handle"]) {
		respondJSON(w, http.StatusBadRequest, map[string]string{"error": "Missing required fields"})
		return
	}
	state := accountFromContext(request)
	if preventSelf && requestHandleMatches(input["handle"], state.user.string("handle")) {
		respondJSON(w, http.StatusBadRequest, map[string]string{"error": selfError})
		return
	}
	handle := nodeStringValue(input["handle"])
	if _, found, err := loadStoredAccount(runtime.options.DataRoot, handle); err != nil {
		httpx.WriteStatusText(w, http.StatusInternalServerError)
		return
	} else if !found {
		respondJSON(w, http.StatusNotFound, map[string]string{"error": "User not found"})
		return
	}
	encoded, _ := json.Marshal(value)
	if err := startup.UpdateNodePersistRecord(runtime.options.DataRoot, userStoragePrefix+handle, func(current json.RawMessage) (json.RawMessage, error) {
		return replaceJSONObjectMembers(current, []string{field}, map[string]json.RawMessage{field: encoded})
	}); err != nil {
		httpx.WriteStatusText(w, http.StatusInternalServerError)
		return
	}
	serveNoContent(w)
}

func (runtime *accountRuntime) serveUserAdminDelete(w http.ResponseWriter, request *http.Request) {
	input, ok := readAccountRequestBody(request)
	if !ok {
		httpx.WriteStatusText(w, http.StatusBadRequest)
		return
	}
	if !requireAccountAdmin(w, request) {
		return
	}
	handle := jsonString(input["handle"])
	if handle == "" {
		respondJSON(w, http.StatusBadRequest, map[string]string{"error": "Missing required fields"})
		return
	}
	state := accountFromContext(request)
	if handle == state.user.string("handle") {
		respondJSON(w, http.StatusBadRequest, map[string]string{"error": "Cannot delete yourself"})
		return
	}
	if handle == "default-user" {
		respondJSON(w, http.StatusBadRequest, map[string]string{"error": "Sorry, but the default user cannot be deleted. It is required as a fallback."})
		return
	}
	if runtime.options.DataRoot == "" {
		httpx.WriteStatusText(w, http.StatusInternalServerError)
		return
	}
	// Check the account record, not the directory: a previous deletion
	// without purge intentionally leaves the owner's files behind.
	if _, found, err := loadStoredAccount(runtime.options.DataRoot, handle); err != nil {
		httpx.WriteStatusText(w, http.StatusInternalServerError)
		return
	} else if !found {
		respondJSON(w, http.StatusNotFound, map[string]string{"error": "User not found"})
		return
	}
	purge := nodeTruthyJSON(input["purge"])
	var userRoot string
	if purge {
		directories, err := startup.DirectoriesForUser(runtime.options.DataRoot, handle)
		if err != nil {
			httpx.WriteStatusText(w, http.StatusInternalServerError)
			return
		}
		dataRoot, err := filepath.Abs(runtime.options.DataRoot)
		if err != nil {
			httpx.WriteStatusText(w, http.StatusInternalServerError)
			return
		}
		userRoot = filepath.Clean(directories["root"])
		if userRoot == filepath.Clean(dataRoot) {
			httpx.WriteStatusText(w, http.StatusInternalServerError)
			return
		}
	}
	if err := startup.RemoveNodePersistRecord(runtime.options.DataRoot, userStoragePrefix+handle); err != nil {
		httpx.WriteStatusText(w, http.StatusInternalServerError)
		return
	}
	if purge {
		if err := os.RemoveAll(userRoot); err != nil {
			httpx.WriteStatusText(w, http.StatusInternalServerError)
			return
		}
	}
	serveNoContent(w)
}

func requireAccountAdmin(w http.ResponseWriter, request *http.Request) bool {
	state := accountFromContext(request)
	if state.user == nil || !nodeTruthyJSON(state.user.raw("admin")) {
		httpx.WriteStatusText(w, http.StatusForbidden)
		return false
	}
	return true
}

func requestHandleMatches(raw json.RawMessage, handle string) bool {
	var requestHandle string
	return json.Unmarshal(raw, &requestHandle) == nil && requestHandle == handle
}

func accountCanChangeTarget(current *storedAccount, target json.RawMessage) bool {
	if !nodeTruthyJSON(current.raw("admin")) {
		var targetHandle string
		if json.Unmarshal(target, &targetHandle) != nil || targetHandle != current.string("handle") {
			return false
		}
	}
	return true
}

func nodeStringValue(raw json.RawMessage) string {
	var value any
	if len(raw) == 0 || json.Unmarshal(raw, &value) != nil {
		return "undefined"
	}
	switch typed := value.(type) {
	case nil:
		return "null"
	case string:
		return typed
	case bool:
		return strconv.FormatBool(typed)
	case float64:
		if typed == 0 {
			return "0"
		}
		return strconv.FormatFloat(typed, 'f', -1, 64)
	case []any:
		parts := make([]string, len(typed))
		for index, item := range typed {
			if item == nil {
				continue
			}
			encoded, err := json.Marshal(item)
			if err != nil {
				parts[index] = "[object Object]"
				continue
			}
			if json.Unmarshal(encoded, &parts[index]) != nil {
				parts[index] = string(encoded)
			}
		}
		return strings.Join(parts, ",")
	default:
		return "[object Object]"
	}
}

func (runtime *accountRuntime) recoveryCode(handle string, now time.Time) string {
	runtime.recoveryMu.Lock()
	defer runtime.recoveryMu.Unlock()
	entry, found := runtime.recoveryCodes[handle]
	if !found {
		return ""
	}
	if !entry.expires.After(now) {
		delete(runtime.recoveryCodes, handle)
		return ""
	}
	return entry.code
}

func generateRecoveryCode() (string, error) {
	var code strings.Builder
	code.Grow(6)
	for range 6 {
		digit, err := rand.Int(rand.Reader, big.NewInt(10))
		if err != nil {
			return "", err
		}
		code.WriteByte(byte('0' + digit.Int64()))
	}
	return code.String(), nil
}

func readAccountRequestBody(request *http.Request) (map[string]json.RawMessage, bool) {
	body, err := io.ReadAll(io.LimitReader(request.Body, 500<<20))
	if err != nil {
		return nil, false
	}
	input := make(map[string]json.RawMessage)
	if len(bytes.TrimSpace(body)) > 0 && json.Unmarshal(body, &input) != nil {
		return nil, false
	}
	if input == nil {
		input = make(map[string]json.RawMessage)
	}
	return input, true
}

func serveAccountRateLimit(w http.ResponseWriter, wait time.Duration, message string) {
	seconds := int64((wait + time.Second - 1) / time.Second)
	if seconds < 1 {
		seconds = 1
	}
	w.Header().Set("Retry-After", strconv.FormatInt(seconds, 10))
	respondJSON(w, http.StatusTooManyRequests, map[string]string{"error": message})
}

func serveNoContent(w http.ResponseWriter) {
	w.Header().Set("ETag", httpx.WeakETag([]byte(http.StatusText(http.StatusNoContent))))
	w.Header().Set("Vary", "Origin")
	w.WriteHeader(http.StatusNoContent)
}

func replaceJSONObjectMembers(value []byte, order []string, replacements map[string]json.RawMessage) ([]byte, error) {
	decoder := json.NewDecoder(bytes.NewReader(value))
	token, err := decoder.Token()
	if err != nil || token != json.Delim('{') {
		return nil, errors.New("user record is not a JSON object")
	}
	type member struct {
		key   string
		value json.RawMessage
	}
	members := make([]member, 0, len(replacements)+4)
	seen := make(map[string]bool, len(replacements))
	for decoder.More() {
		keyToken, err := decoder.Token()
		if err != nil {
			return nil, err
		}
		key, ok := keyToken.(string)
		if !ok {
			return nil, errors.New("user record contains a non-string object key")
		}
		var raw json.RawMessage
		if err := decoder.Decode(&raw); err != nil {
			return nil, err
		}
		if replacement, exists := replacements[key]; exists {
			raw = replacement
			seen[key] = true
		}
		members = append(members, member{key: key, value: compactJSON(raw)})
	}
	if _, err := decoder.Token(); err != nil {
		return nil, err
	}
	for _, key := range order {
		if !seen[key] {
			members = append(members, member{key: key, value: compactJSON(replacements[key])})
		}
	}
	var result bytes.Buffer
	result.WriteByte('{')
	for index, item := range members {
		if index > 0 {
			result.WriteByte(',')
		}
		encodedKey, err := marshalNodeJSON(item.key)
		if err != nil {
			return nil, err
		}
		result.Write(encodedKey)
		result.WriteByte(':')
		result.Write(item.value)
	}
	result.WriteByte('}')
	return result.Bytes(), nil
}

func (runtime *accountRuntime) clientIP(request *http.Request) string {
	socketIP := socketIPAddress(request.RemoteAddr)
	if runtime.options.PreferRealIPHeader {
		if value := joinedHeaderValues(request, "X-Real-IP"); value != "" && forwardedHeaderEnabled(runtime.options.ForwardedXRealIP, true) {
			return socketIP + " (forwarded: " + value + ")"
		}
		if value := joinedHeaderValues(request, "CF-Connecting-IP"); value != "" && forwardedHeaderEnabled(runtime.options.ForwardedCFConnectingIP, false) {
			return socketIP + " (forwarded: " + value + ")"
		}
		if value := joinedHeaderValues(request, "X-Forwarded-For"); value != "" && forwardedHeaderEnabled(runtime.options.ForwardedXForwardedFor, true) {
			forwardedIP := strings.TrimSpace(strings.Split(value, ",")[0])
			if forwardedIP != "" {
				return socketIP + " (forwarded: " + forwardedIP + ")"
			}
		}
	}
	return socketIP
}

func socketIPAddress(remoteAddress string) string {
	if remoteAddress == "" {
		return "unknown"
	}
	host, _, err := net.SplitHostPort(remoteAddress)
	if err == nil {
		remoteAddress = host
	}
	parsed := net.ParseIP(remoteAddress)
	if parsed == nil {
		return remoteAddress
	}
	if ipv4 := parsed.To4(); ipv4 != nil {
		return ipv4.String()
	}
	return parsed.String()
}

func joinedHeaderValues(request *http.Request, header string) string {
	return strings.Join(request.Header.Values(header), ",")
}

func forwardedHeaderEnabled(value *bool, fallback bool) bool {
	if value == nil {
		return fallback
	}
	return *value
}

func upstreamPasswordHash(password, salt string) (string, error) {
	derived, err := scrypt.Key([]byte(norm.NFC.String(password)), []byte(salt), 1<<14, 8, 1, 64)
	if err != nil {
		return "", err
	}
	return base64.StdEncoding.EncodeToString(derived), nil
}

func jsonString(raw json.RawMessage) string {
	var value string
	if json.Unmarshal(raw, &value) == nil {
		return value
	}
	return ""
}

func marshalNodeJSON(value any) ([]byte, error) {
	var body bytes.Buffer
	encoder := json.NewEncoder(&body)
	encoder.SetEscapeHTML(false)
	if err := encoder.Encode(value); err != nil {
		return nil, err
	}
	return bytes.TrimSuffix(body.Bytes(), []byte{'\n'}), nil
}

// respondJSONConditional is respondJSON plus the pinned stack's conditional-GET face: express answers 304 for a
// fresh GET/HEAD (the same res.send/req.fresh rule measured on /api/extensions/discover, /api/sprites/get and
// /api/users/me), so a revalidating frontend does not re-download the body. A non-fresh request gets the
// byte-identical respondJSON response.
func respondJSONConditional(w http.ResponseWriter, r *http.Request, status int, value any) {
	body, err := marshalNodeJSON(value)
	if err != nil {
		httpx.WriteStatusText(w, http.StatusInternalServerError)
		return
	}
	httpx.WriteJSONBytesConditional(w, r, status, body)
}

func respondJSON(w http.ResponseWriter, status int, value any) {
	body, err := marshalNodeJSON(value)
	if err != nil {
		httpx.WriteStatusText(w, http.StatusInternalServerError)
		return
	}
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.Header().Set("Content-Length", strconv.Itoa(len(body)))
	w.Header().Set("ETag", httpx.WeakETag(body))
	w.WriteHeader(status)
	_, _ = w.Write(body)
}
