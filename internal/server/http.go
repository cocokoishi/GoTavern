// Package server contains the HTTP behavior implemented against the pinned
// SillyTavern reference. It deliberately exposes only routes with an oracle
// capture; the rest of the API remains unimplemented.
package server

import (
	"encoding/json"
	"fmt"
	"github.com/cocokoishi/gotavern/internal/httpx"
	"html"
	"io"
	"mime"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"time"

	"github.com/cocokoishi/gotavern/internal/commandline"
	"github.com/cocokoishi/gotavern/upstream"
)

const (
	upstreamAgent      = upstream.SillyTavernAgent
	upstreamRevision   = upstream.SillyTavernRevision
	upstreamBranch     = upstream.SillyTavernBranch
	upstreamCommitDate = upstream.SillyTavernCommitDate
)

type versionResponse struct {
	Agent       string `json:"agent"`
	PkgVersion  string `json:"pkgVersion"`
	GitRevision string `json:"gitRevision"`
	GitBranch   string `json:"gitBranch"`
	CommitDate  string `json:"commitDate"`
	IsLatest    bool   `json:"isLatest"`
}

// HTTPHandlerOptions selects the startup-derived behavior used by the pinned
// HTTP middleware. A nil session timeout means SillyTavern's default of -1
// (400 days).
type HTTPHandlerOptions struct {
	InstallRoot string
	DataRoot    string
	// ConfigPath is the runtime config.yaml the startup chain resolved and parsed (commandline.Paths.ConfigFile,
	// absolute, after configinit.Initialize has run on it). The chat-completion converters read provider-visible
	// keys through it; without it a --configPath launch, or a --dataRoot not adjacent to the config file, leaves
	// every one of those keys at its default. SEE pinned_chat_config.go and the D-H1 finding.
	ConfigPath                       string
	DeepLFormality                   *string
	CookieSecret                     string
	DisableCSRF                      bool
	EnableCorsProxy                  bool
	WhitelistEnabled                 bool
	ForwardedWhitelist               bool
	Whitelist                        []string
	ForbiddenPage                    []byte
	PreserveForbiddenPage            bool
	HostWhitelistEnabled             bool
	HostWhitelistScan                bool
	HostWhitelistHosts               []string
	WhitelistImportDomains           []string
	hostWhitelistWarningWriter       io.Writer
	BasicAuthEnabled                 bool
	BasicAuthMode                    bool
	PerUserBasicAuth                 bool
	BasicAuthUsername                any
	BasicAuthPassword                any
	BasicAuthRateLimit               *float64
	AccountsEnabled                  bool
	DiscreetLogin                    bool
	PreferRealIPHeader               bool
	SkipContentCheck                 bool
	AllowFullDataBackup              *bool
	AllowKeysExposure                bool
	SettingsBackupRetention          *float64
	ExtensionsEnabled                *bool
	ExtensionsAutoUpdate             *bool
	EnableDownloadableTokenizers     *bool
	RequestCompressionEnabled        *bool
	RequestCompressionMin            any
	RequestCompressionMax            any
	RequestCompressionTimeout        any
	LoginRateLimitPoints             *float64
	RecoveryRateLimitPoints          *float64
	ResetRateLimitPoints             *float64
	recoveryCodeGenerator            func() (string, error)
	resetCodeGenerator               func() (string, error)
	ForwardedXRealIP                 *bool
	ForwardedCFConnectingIP          *bool
	ForwardedXForwardedFor           *bool
	SessionTimeoutSeconds            *float64
	CorsSettingsConfigured           bool
	CorsEnabled                      *bool
	CorsOrigin                       any
	CorsMethods                      any
	CorsAllowedHeaders               any
	CorsExposedHeaders               any
	CorsCredentials                  *bool
	CorsMaxAge                       any
	ImageMetadataThumbnailDimensions map[string]any

	// Thumbnails is the /thumbnail codec decision (ARCHITECTURE.md 35.2): enabled, encoded format and
	// jpeg quality, parsed from thumbnails.* with pinned's predicates and defaults. SEE thumbnails.go.
	Thumbnails ThumbnailSettings

	// CacheBuster is cacheBuster.*, read at startup the way the pinned middleware singleton reads it
	// (src/middleware/cacheBuster.js:28-29). It gates the `Clear-Site-Data: "cache"` header on the
	// host index page and on the three image-replacement routes. SEE cache_buster.go.
	CacheBuster commandline.CacheBusterSettings

	// Listen is pinned's `listen` option. It is not only a listener setting: the pinned access logger
	// is mounted ONLY when it is true (src/server-main.js:152-154), so the fresh-install `listen: false`
	// produces no access log however logging.enableAccessLog is set.
	Listen bool
	// AccessLogEnabled is logging.enableAccessLog, whose pinned default is true
	// (src/middleware/accessLogWriter.js:6).
	AccessLogEnabled bool
	// ConsoleMinLogLevel is logging.minLogLevel, the level pinned's setupLogLevel installs into
	// console.debug/info/warn/error (src/util.js:1136-1143), default 0 (DEBUG).
	ConsoleMinLogLevel float64

	// accessLogConsole and accessLogErrors receive the pinned console.info/console.error lines of the
	// access logger. Nil means os.Stdout / os.Stderr, which is what the shipped binary uses; tests
	// substitute buffers so they can assert the console line's exact shape.
	accessLogConsole io.Writer
	accessLogErrors  io.Writer
	// tokenizerConsole receives the GoTavern tokenizer-tree warning line (SEE tokenizers.go,
	// "exactness"). Nil means os.Stderr; tests substitute a buffer to assert the stable
	// `tokenizer-guesstimate` marker instead of trusting that it was printed.
	tokenizerConsole io.Writer
	// redirectWarnings receives the pinned deprecation `console.warn` line of every legacy redirect alias
	// (`API endpoint <src> is deprecated; use <destination> instead`, src/server-startup.js:78). Nil means
	// os.Stderr; tests substitute a buffer. SEE redirect_aliases.go.
	redirectWarnings io.Writer
	// accessLogNow supplies the timestamp the pinned middleware writes
	// (`new Date().toISOString()`, accessLogWriter.js:46). Nil means time.Now; tests inject a fixed
	// clock so the exact line bytes are assertable.
	accessLogNow func() time.Time
}

// HTTPHandlerOptionsFromCommandLine translates config-derived values used by
// the pinned CORS, Basic Auth, session, CSRF, and account middleware into handler options.
func HTTPHandlerOptionsFromCommandLine(parsed commandline.CommandLineResult) HTTPHandlerOptions {
	settings := parsed.StartupSettings
	options := HTTPHandlerOptions{
		DataRoot:              parsed.Paths.RuntimeDataRoot,
		DeepLFormality:        parsed.DeepLFormality,
		Listen:                optionBoolean(parsed.Options.Listen),
		AccessLogEnabled:      parsed.AccessLogEnabled,
		ConsoleMinLogLevel:    parsed.ConsoleMinLogLevel,
		DisableCSRF:           optionBoolean(parsed.Options.DisableCsrf),
		EnableCorsProxy:       optionBoolean(parsed.Options.EnableCorsProxy),
		WhitelistEnabled:      optionBoolean(parsed.Options.WhitelistMode),
		ForwardedWhitelist:    optionBoolean(settings.EnableForwardedWhitelist),
		Whitelist:             stringList(settings.Whitelist),
		HostWhitelistEnabled:  optionBoolean(settings.HostWhitelistEnabled),
		HostWhitelistScan:     optionBoolean(settings.HostWhitelistScan),
		HostWhitelistHosts:    stringList(settings.HostWhitelistHosts),
		BasicAuthEnabled:      optionBoolean(parsed.Options.Listen) && optionBoolean(parsed.Options.BasicAuthMode),
		BasicAuthMode:         optionBoolean(parsed.Options.BasicAuthMode),
		PerUserBasicAuth:      optionBoolean(settings.PerUserBasicAuth),
		BasicAuthUsername:     settings.BasicAuthUsername,
		BasicAuthPassword:     settings.BasicAuthPassword,
		AccountsEnabled:       optionBoolean(settings.EnableUserAccounts),
		DiscreetLogin:         optionBoolean(settings.EnableDiscreetLogin),
		PreferRealIPHeader:    optionBoolean(settings.PreferRealIPHeader),
		SkipContentCheck:      optionBoolean(settings.SkipContentCheck),
		AllowKeysExposure:     optionBoolean(settings.AllowKeysExposure),
		RequestCompressionMin: settings.RequestCompressionMin,
		RequestCompressionMax: settings.RequestCompressionMax,
	}
	if enabled, ok := optionBooleanValue(settings.ExtensionsEnabled); ok {
		options.ExtensionsEnabled = &enabled
	}
	if enabled, ok := optionBooleanValue(settings.ExtensionsAutoUpdate); ok {
		options.ExtensionsAutoUpdate = &enabled
	}
	if parsed.TokenizersDownloadAllowed != nil {
		options.EnableDownloadableTokenizers = parsed.TokenizersDownloadAllowed
		options.WhitelistImportDomains = parsed.ImportDomainsWhitelist
	}
	if enabled, ok := optionBooleanValue(settings.RequestCompressionEnabled); ok {
		options.RequestCompressionEnabled = &enabled
	}
	if settings.CorsEnabled != nil {
		options.CorsSettingsConfigured = true
		options.CorsOrigin = settings.CorsOrigin
		options.CorsMethods = settings.CorsMethods
		options.CorsAllowedHeaders = settings.CorsAllowedHeaders
		options.CorsExposedHeaders = settings.CorsExposedHeaders
		options.CorsMaxAge = settings.CorsMaxAge
		if enabled, ok := optionBooleanValue(settings.CorsEnabled); ok {
			options.CorsEnabled = &enabled
		}
		if credentials, ok := optionBooleanValue(settings.CorsCredentials); ok {
			options.CorsCredentials = &credentials
		}
	}
	options.Thumbnails = thumbnailSettingsFromStartup(settings.ThumbnailsEnabled, settings.ThumbnailsFormat, settings.ThumbnailsQuality)
	// cacheBuster.* is read straight from the config rather than through the startup settings map, the
	// way the pinned singleton reads it (src/middleware/cacheBuster.js:28-29).
	options.CacheBuster = parsed.CacheBuster
	if settings.ThumbnailDimensionsSet || settings.ThumbnailDimensionsBG != nil || settings.ThumbnailDimensionsAvatar != nil || settings.ThumbnailDimensionsPersona != nil {
		options.ImageMetadataThumbnailDimensions = map[string]any{
			"bg":      settings.ThumbnailDimensionsBG,
			"avatar":  settings.ThumbnailDimensionsAvatar,
			"persona": settings.ThumbnailDimensionsPersona,
		}
	}
	if timeout, ok := optionNumber(settings.RequestCompressionTimeout); ok {
		options.RequestCompressionTimeout = timeout
	}
	if timeout, ok := optionNumber(settings.SessionTimeout); ok {
		options.SessionTimeoutSeconds = &timeout
	}
	if attempts, ok := optionNumber(settings.AccountsLoginMaxAttempts); ok {
		options.LoginRateLimitPoints = &attempts
	}
	if attempts, ok := optionNumber(settings.AccountsRecoverMaxAttempts); ok {
		options.RecoveryRateLimitPoints = &attempts
	}
	if attempts, ok := optionNumber(settings.AccountsResetMaxAttempts); ok {
		options.ResetRateLimitPoints = &attempts
	}
	if allowed, ok := optionBooleanValue(settings.AllowFullDataBackup); ok {
		options.AllowFullDataBackup = &allowed
	}
	if retention, ok := optionNumber(settings.SettingsBackupRetention); ok {
		options.SettingsBackupRetention = &retention
	}
	if attempts, ok := optionNumber(settings.BasicAuthMaxAttempts); ok {
		options.BasicAuthRateLimit = &attempts
	}
	if enabled, ok := optionBooleanValue(settings.ForwardedXRealIP); ok {
		options.ForwardedXRealIP = &enabled
	}
	if enabled, ok := optionBooleanValue(settings.ForwardedCFConnectingIP); ok {
		options.ForwardedCFConnectingIP = &enabled
	}
	if enabled, ok := optionBooleanValue(settings.ForwardedXForwardedFor); ok {
		options.ForwardedXForwardedFor = &enabled
	}
	return options
}

func optionBoolean(value any) bool {
	result, _ := optionBooleanValue(value)
	return result
}

func optionBooleanValue(value any) (bool, bool) {
	switch typed := value.(type) {
	case nil:
		return false, false
	case bool:
		return typed, true
	case string:
		return typed != "", true
	case int:
		return typed != 0, true
	case int64:
		return typed != 0, true
	case float64:
		return typed != 0, true
	default:
		return true, true
	}
}

func optionNumber(value any) (float64, bool) {
	switch typed := value.(type) {
	case int:
		return float64(typed), true
	case int64:
		return float64(typed), true
	case float64:
		return typed, true
	default:
		return 0, false
	}
}

func stringList(value any) []string {
	var result []string
	switch values := value.(type) {
	case []any:
		for _, item := range values {
			if text, ok := item.(string); ok {
				result = append(result, text)
			}
		}
	case []string:
		result = append(result, values...)
	}
	return result
}

// NewHTTPHandler serves asset and HTTP behavior that does not require startup
// state. Session routes should use NewHTTPHandlerWithOptions after startup has
// initialized the cookie secret in the data root.
func NewHTTPHandler() http.Handler {
	page, err := upstream.Assets.ReadFile("default/content/errors/url-not-found.html")
	if err != nil {
		page = nil
	}
	return newHTTPHandler(page, HTTPHandlerOptions{})
}

// NewHTTPHandlerWithDataRoot reads the custom 404 page and cookie secret once
// when the handler is constructed. Other server settings use pinned defaults.
func NewHTTPHandlerWithDataRoot(dataRoot string) http.Handler {
	return NewHTTPHandlerWithOptions(HTTPHandlerOptions{DataRoot: dataRoot})
}

// NewHTTPHandlerWithOptions reads the cookie secret and custom error page from
// the initialized data root. The caller is responsible for running pinned
// startup first, including cookie-secret creation and configuration parsing.
func NewHTTPHandlerWithOptions(options HTTPHandlerOptions) http.Handler {
	var page []byte
	forbiddenPage := options.ForbiddenPage
	if options.DataRoot != "" {
		page, _ = os.ReadFile(filepath.Join(options.DataRoot, "_errors", "url-not-found.html"))
		if !options.PreserveForbiddenPage {
			forbiddenPage, _ = os.ReadFile(filepath.Join(options.DataRoot, "_errors", "forbidden-by-whitelist.html"))
		}
	} else {
		page, _ = upstream.Assets.ReadFile("default/content/errors/url-not-found.html")
		if !options.PreserveForbiddenPage {
			forbiddenPage, _ = upstream.Assets.ReadFile("default/content/errors/forbidden-by-whitelist.html")
		}
	}
	options.ForbiddenPage = forbiddenPage
	if options.CookieSecret == "" && options.DataRoot != "" {
		secret, _ := os.ReadFile(filepath.Join(options.DataRoot, "cookie-secret.txt"))
		options.CookieSecret = string(secret)
	}
	return newHTTPHandler(page, options)
}

// newHTTPHandler builds the handler with the package's explicit route-domain
// inventory (routes_registry.go).
func newHTTPHandler(notFoundPage []byte, options HTTPHandlerOptions) http.Handler {
	return newHTTPHandlerWithRouteDomains(notFoundPage, options, routeDomainTable())
}

// newHTTPHandlerWithRouteDomains builds a handler from the route-domain
// inventory the caller supplies. Production always passes routeDomainTable();
// the parameter exists so a test can prove the table is the ONLY source of
// domain routes by building with a subset and observing that an excluded
// domain's route is not answered (routes_registry_test.go).
func newHTTPHandlerWithRouteDomains(notFoundPage []byte, options HTTPHandlerOptions, domains []routeDomain) http.Handler {
	// THE CONSOLE LEVEL IS INSTALLED BEFORE THE FIRST REQUEST CAN BE SERVED, which is pinned's ordering:
	// setupLogLevel runs at the end of the startup chain (src/server-main.js:448), i.e. before the listener
	// accepts anything. SEE console.go.
	configureConsoleMinLevel(options.ConsoleMinLogLevel)
	accounts := newAccountRuntime(options)
	basicAuth := newBasicAuthRuntime(options)
	hostWhitelist := newHostWhitelistRuntime(options)
	// The pinned access logger is mounted only in listen mode (src/server-main.js:152-154).
	var accessLog *accessLogWriter
	if options.Listen {
		accessLog = newAccessLogWriter(options)
	}
	corsSettings := pinnedCORSSettingsFromOptions(options)
	methodlessOptionsRoutes := pinnedExpressMethodlessOptionsMethods()
	mux := http.NewServeMux()
	mux.HandleFunc("GET /version", serveVersion)
	mux.HandleFunc("GET /login", func(w http.ResponseWriter, r *http.Request) {
		accounts.serveLoginPage(w, r)
	})
	mux.HandleFunc("GET /csrf-token", func(w http.ResponseWriter, r *http.Request) {
		serveCSRFToken(w, r, options)
	})
	mux.HandleFunc("POST /api/users/list", accounts.serveUserList)
	mux.HandleFunc("POST /api/users/login", accounts.serveUserLogin)
	mux.HandleFunc("POST /api/users/logout", accounts.serveUserLogout)
	mux.HandleFunc("GET /api/users/me", accounts.serveUserMe)
	mux.HandleFunc("POST /api/users/change-avatar", accounts.serveUserChangeAvatar)
	mux.HandleFunc("POST /api/users/change-name", accounts.serveUserChangeName)
	mux.HandleFunc("POST /api/users/change-password", accounts.serveUserChangePassword)
	mux.HandleFunc("POST /api/users/backup", accounts.serveUserBackup)
	mux.HandleFunc("POST /api/users/reset-settings", accounts.serveUserResetSettings)
	mux.HandleFunc("POST /api/users/reset-step1", accounts.serveUserResetStep1)
	mux.HandleFunc("POST /api/users/reset-step2", accounts.serveUserResetStep2)
	mux.HandleFunc("POST /api/users/get", accounts.serveUserAdminGet)
	mux.HandleFunc("POST /api/users/create", accounts.serveUserAdminCreate)
	mux.HandleFunc("POST /api/users/slugify", accounts.serveUserAdminSlugify)
	mux.HandleFunc("POST /api/users/disable", accounts.serveUserAdminDisable)
	mux.HandleFunc("POST /api/users/enable", accounts.serveUserAdminEnable)
	mux.HandleFunc("POST /api/users/promote", accounts.serveUserAdminPromote)
	mux.HandleFunc("POST /api/users/demote", accounts.serveUserAdminDemote)
	mux.HandleFunc("POST /api/users/delete", accounts.serveUserAdminDelete)
	mux.HandleFunc("POST /api/users/recover-step1", accounts.serveUserRecoverStep1)
	mux.HandleFunc("POST /api/users/recover-step2", accounts.serveUserRecoverStep2)
	mux.HandleFunc("POST /api/settings/get-snapshots", accounts.serveSettingsGetSnapshots)
	mux.HandleFunc("POST /api/settings/get", accounts.serveSettingsGet)
	mux.HandleFunc("POST /api/settings/save", accounts.serveSettingsSave)
	mux.HandleFunc("POST /api/settings/load-snapshot", accounts.serveSettingsLoadSnapshot)
	mux.HandleFunc("POST /api/settings/make-snapshot", accounts.serveSettingsMakeSnapshot)
	mux.HandleFunc("POST /api/settings/restore-snapshot", accounts.serveSettingsRestoreSnapshot)
	mux.HandleFunc("POST /api/quick-replies/save", accounts.serveQuickReplySave)
	mux.HandleFunc("POST /api/quick-replies/delete", accounts.serveQuickReplyDelete)
	mux.HandleFunc("POST /api/themes/save", accounts.serveThemeSave)
	mux.HandleFunc("POST /api/themes/delete", accounts.serveThemeDelete)
	mux.HandleFunc("POST /api/moving-ui/save", accounts.serveMovingUISave)
	mux.HandleFunc("POST /api/avatars/get", accounts.serveAvatarsGet)
	mux.HandleFunc("POST /api/avatars/delete", accounts.serveAvatarsDelete)
	mux.HandleFunc("POST /api/avatars/upload", accounts.serveAvatarsUpload)
	mux.HandleFunc("POST /api/files/sanitize-filename", accounts.serveFileSanitizeFilename)
	mux.HandleFunc("POST /api/files/upload", accounts.serveFilesUpload)
	mux.HandleFunc("POST /api/files/delete", accounts.serveFilesDelete)
	mux.HandleFunc("POST /api/files/verify", accounts.serveFilesVerify)
	mux.HandleFunc("/api/backgrounds/all", func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodPost {
			serveStatic(w, r, notFoundPage, options)
			return
		}
		accounts.serveBackgroundsAll(w, r)
	})
	mux.HandleFunc("/api/backgrounds/delete", func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodPost {
			serveStatic(w, r, notFoundPage, options)
			return
		}
		accounts.serveBackgroundsDelete(w, r)
	})
	mux.HandleFunc("/api/backgrounds/rename", func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodPost {
			serveStatic(w, r, notFoundPage, options)
			return
		}
		accounts.serveBackgroundsRename(w, r)
	})
	mux.HandleFunc("/api/backgrounds/upload", func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodPost {
			serveStatic(w, r, notFoundPage, options)
			return
		}
		accounts.serveBackgroundsUpload(w, r)
	})
	mux.HandleFunc("/api/backgrounds/folders", func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodPost {
			serveStatic(w, r, notFoundPage, options)
			return
		}
		accounts.serveBackgroundFolders(w, r)
	})
	mux.HandleFunc("/api/image-metadata/folders/get", func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodPost {
			serveStatic(w, r, notFoundPage, options)
			return
		}
		accounts.serveImageMetadataFoldersGet(w, r)
	})
	mux.HandleFunc("/api/image-metadata/all", func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodPost {
			serveStatic(w, r, notFoundPage, options)
			return
		}
		accounts.serveImageMetadataAll(w, r)
	})
	mux.HandleFunc("/api/image-metadata/folders/create", func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodPost {
			serveStatic(w, r, notFoundPage, options)
			return
		}
		accounts.serveImageMetadataFolderCreate(w, r)
	})
	mux.HandleFunc("/api/image-metadata/folders/set-thumbnails", func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodPost {
			serveStatic(w, r, notFoundPage, options)
			return
		}
		accounts.serveImageMetadataFolderSetThumbnails(w, r)
	})
	mux.HandleFunc("/api/image-metadata/folders/update", func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodPost {
			serveStatic(w, r, notFoundPage, options)
			return
		}
		accounts.serveImageMetadataFolderUpdate(w, r)
	})
	mux.HandleFunc("/api/image-metadata/folders/delete", func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodPost {
			serveStatic(w, r, notFoundPage, options)
			return
		}
		accounts.serveImageMetadataFolderDelete(w, r)
	})
	mux.HandleFunc("/api/image-metadata/folders/assign", func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodPost {
			serveStatic(w, r, notFoundPage, options)
			return
		}
		accounts.serveImageMetadataFolderAssign(w, r)
	})
	mux.HandleFunc("/api/image-metadata/folders/unassign", func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodPost {
			serveStatic(w, r, notFoundPage, options)
			return
		}
		accounts.serveImageMetadataFolderUnassign(w, r)
	})
	mux.HandleFunc("/api/image-metadata/cleanup", func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodPost {
			serveStatic(w, r, notFoundPage, options)
			return
		}
		accounts.serveImageMetadataCleanup(w, r)
	})
	imageMetadataRootHandler := func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodPost {
			serveStatic(w, r, notFoundPage, options)
			return
		}
		accounts.serveImageMetadataGet(w, r)
	}
	mux.HandleFunc("/api/image-metadata", imageMetadataRootHandler)
	mux.HandleFunc("/api/image-metadata/{$}", imageMetadataRootHandler)
	mux.HandleFunc("GET /api/sprites/get", accounts.serveSpritesGet)
	mux.HandleFunc("POST /api/sprites/delete", accounts.serveSpritesDelete)
	// The pinned legacy redirect aliases live in ONE table now: internal/server/redirect_aliases.go
	// registers all fifty through the domain registrar, the way src/server-startup.js:277 does.
	mux.HandleFunc("POST /api/ping", func(w http.ResponseWriter, r *http.Request) {
		servePing(w, r, options)
	})
	mux.HandleFunc("GET /callback", func(w http.ResponseWriter, r *http.Request) {
		serveCallback(w, r, notFoundPage)
	})
	mux.HandleFunc("GET /callback/", func(w http.ResponseWriter, r *http.Request) {
		serveCallback(w, r, notFoundPage)
	})
	// The route domains register from the explicit table (routes_registry.go).
	// This runs before the catch-all so an unmatched path reaches serveStatic.
	registerDomainRoutes(mux, accounts, notFoundPage, options, domains)
	mux.HandleFunc("/", func(w http.ResponseWriter, r *http.Request) {
		serveStatic(w, r, notFoundPage, options)
	})
	// THE PANIC BOUNDARY IS THE OUTERMOST MIDDLEWARE: it must see a panic from the
	// response-time middleware, the compression middleware or any route, and answer
	// Express finalhandler's 500 page (panic_boundary.go records pinned's page and the
	// environment-specific difference). SEE GOAL.md 15.1/15.3 for the shape.
	//
	// PINNED POSITION: `app.use(compression())` (src/server-main.js:107) is mounted before
	// responseTime (108), CORS (138) and every route, so it wraps everything below the panic
	// boundary: it sees the final headers of every response, including the handlers'
	// Content-Length/ETag and the middleware's Vary.
	return pinnedPanicBoundary(pinnedCompressionMiddleware(pinnedResponseTimeMiddleware(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		setPinnedSecurityHeaders(w.Header())
		setPinnedCORSBaseVary(w.Header(), corsSettings)
		if servePinnedCORS(w, r, corsSettings) {
			return
		}
		if options.BasicAuthEnabled && !basicAuth.authenticate(w, r, options) {
			return
		}
		if options.WhitelistEnabled {
			allowed, ipDetails := requestPassesWhitelist(r, options)
			if !allowed {
				serveWhitelistForbidden(w, r, options.ForbiddenPage, ipDetails)
				return
			}
		}
		if !hostWhitelist.allow(w, r) {
			return
		}
		// PINNED POSITION: after the whitelist and host-whitelist middleware, before the cookie
		// session (src/server-main.js:150-156). A request those middleware refuse is never logged,
		// which is why this sits below them rather than at the top of the chain.
		if accessLog != nil {
			accessLog.record(r)
		}
		var session *cookieSession
		if options.AccountsEnabled || (r.URL.Path == "/csrf-token" && r.Method == http.MethodGet) || (r.Method == http.MethodPost && (r.URL.Path == "/api/users/logout" || r.URL.Path == "/api/users/change-password")) || (!options.DisableCSRF && requiresCSRFSynchronization(r, options)) {
			session = loadCookieSession(r, options)
			r = r.WithContext(withSession(r.Context(), session))
		}
		var user *storedAccount
		if options.AccountsEnabled {
			var invalidated bool
			var err error
			user, invalidated, err = accounts.currentUser(session)
			if err != nil {
				httpx.WriteStatusText(w, http.StatusInternalServerError)
				return
			}
			if invalidated {
				clearCookieSession(w, r, options)
				httpx.WriteStatusText(w, http.StatusForbidden)
				return
			}
			if user != nil && r.Method == http.MethodGet && r.URL.Path == "/" {
				session.set("touch", time.Now().UnixMilli())
			}
		} else {
			user = &accounts.defaultUser
		}
		r = withAccountState(r, accountRequestState{session: session, user: user})
		if session != nil && session.shouldWrite() && r.URL.Path != "/csrf-token" {
			writeCookieSession(w, r, options, session)
		}
		if r.URL.Path == "/csrf-token" && r.Method == http.MethodGet {
			if options.DisableCSRF {
				serveDisabledCSRFToken(w, r)
				return
			}
		}
		if !options.DisableCSRF && requiresCSRFSynchronization(r, options) {
			storedToken, hasStoredToken := session.stringValue("csrfToken")
			requestToken, hasRequestToken := csrfTokenFromHeader(r)
			if !hasStoredToken || !hasRequestToken || requestToken != storedToken {
				serveInvalidCSRFToken(w)
				return
			}
		}
		if options.AccountsEnabled && !isPublicAccountRequest(r, options) && user == nil {
			httpx.WriteStatusText(w, http.StatusForbidden)
			return
		}
		if !corsSettings.enabled && servePinnedExpressAutomaticOptions(w, r, mux, methodlessOptionsRoutes) {
			return
		}
		// PINNED POSITION: `app.get('/', cacheBuster.middleware, handler)` (src/server-main.js:214). The
		// buster is mounted on the index route only — NOT app-wide — and the route sits after
		// cookieSession/setUserData (so the handle is resolved) and before the `shouldRedirectToLogin`
		// check inside that same route, which is why it runs here rather than inside the static handler.
		if isPinnedIndexRequest(r) {
			accounts.cacheBuster.handleIndex(w, r, requestAccountHandle(user))
		}
		mux.ServeHTTP(w, r)
	}))), nil)
}

func setPinnedSecurityHeaders(header http.Header) {
	header.Set("Cross-Origin-Opener-Policy", "same-origin")
	header.Set("Cross-Origin-Resource-Policy", "same-origin")
	header.Set("Origin-Agent-Cluster", "?1")
	header.Set("Referrer-Policy", "no-referrer")
	header.Set("Strict-Transport-Security", "max-age=31536000; includeSubDomains")
	header.Set("X-Content-Type-Options", "nosniff")
	header.Set("X-DNS-Prefetch-Control", "off")
	header.Set("X-Download-Options", "noopen")
	header.Set("X-Frame-Options", "SAMEORIGIN")
	header.Set("X-Permitted-Cross-Domain-Policies", "none")
	header.Set("X-XSS-Protection", "0")
	header.Set("Vary", "Origin, Accept-Encoding")
}

func serveCallback(w http.ResponseWriter, r *http.Request, notFoundPage []byte) {
	escapedPath := r.URL.EscapedPath()
	var source string
	switch {
	case escapedPath == "/callback" || escapedPath == "/callback/":
	case strings.HasPrefix(escapedPath, "/callback/"):
		rawSource := strings.TrimPrefix(escapedPath, "/callback/")
		if rawSource == "" || strings.Contains(rawSource, "/") {
			serveNotFound(w, r, notFoundPage)
			return
		}
		decoded, err := url.PathUnescape(rawSource)
		if err != nil {
			serveNotFound(w, r, notFoundPage)
			return
		}
		source = decoded
	default:
		serveNotFound(w, r, notFoundPage)
		return
	}

	params := make([]string, 0, 2)
	if source != "" {
		params = append(params, "source="+urlSearchParamEscape(source))
	}
	if r.URL.RawQuery != "" {
		params = append(params, "query="+urlSearchParamEscape(r.URL.RawQuery))
	}
	serveRedirect(w, r, http.StatusTemporaryRedirect, "/?"+strings.Join(params, "&"))
}

func serveDisabledAccountsLogin(w http.ResponseWriter, r *http.Request) {
	serveRedirect(w, r, http.StatusFound, "/")
}

// serveRedirect is `res.redirect(status, location)` (Express 4.22.1), which is the whole body of the
// pinned redirect helper and of the login/callback redirects:
//
//	res.redirect = function redirect(url) {
//	    var address = url; var body; var status = 302;
//	    if (arguments.length === 2) { status = arguments[0]; address = arguments[1]; }
//	    address = this.location(address).get('Location');
//	    this.format({
//	        text: function(){ body = statuses.message[status] + '. Redirecting to ' + address },
//	        html: function(){ var u = escapeHtml(address); body = '<p>' + statuses.message[status] + '. Redirecting to ' + u + '</p>' },
//	        default: function(){ body = '' }
//	    });
//	    this.statusCode = status;
//	    this.set('Content-Length', Buffer.byteLength(body));
//	    if (this.req.method === 'HEAD') { this.end(); } else { this.end(body); }
//	};
//
// Two details in that shape are NOT cosmetic and are reproduced here because a pinned capture measured
// them (tests/oracle/sillytavern-1.19.0-redirect-aliases.json):
//
//   - `res.format` calls `req.accepts(['text', 'text/html'])` and, when NOTHING is acceptable (Accept:
//     application/json), runs the `default` branch: an EMPTY body with NO Content-Type at all, not a
//     text/plain sentence. The representation is chosen by the Accept quality ordering; on a tie the
//     provided order wins, so `*/*` and `text/*` both select `text`.
//   - `Vary` is "Origin, Accept" when the body is empty and "Origin, Accept, Accept-Encoding" otherwise:
//     the compression middleware contributes Accept-Encoding only when there is a body to compress.
//
// The html body below is the observed pinned one: the SENTENCE inside `<p>`, with the location escaped but
// NOT wrapped in an anchor (`escapeHtml(address)`, no `<a href>`), which is what Express 4.22.1 does and what
// the capture contains.
func serveRedirect(w http.ResponseWriter, r *http.Request, status int, location string) {
	message := http.StatusText(status) + ". Redirecting to " + location
	representation := pinnedRedirectRepresentation(r.Header.Get("Accept"))
	contentType := ""
	body := ""
	switch representation {
	case "text":
		contentType = "text/plain; charset=utf-8"
		body = message
	case "html":
		contentType = "text/html; charset=utf-8"
		body = "<p>" + html.EscapeString(message) + "</p>"
	}
	w.Header().Set("Location", location)
	if contentType != "" {
		w.Header().Set("Content-Type", contentType)
	}
	w.Header().Set("Content-Length", fmt.Sprint(len(body)))
	if len(body) == 0 {
		w.Header().Set("Vary", "Origin, Accept")
	} else {
		w.Header().Set("Vary", "Origin, Accept, Accept-Encoding")
	}
	w.WriteHeader(status)
	if r.Method != http.MethodHead {
		_, _ = w.Write([]byte(body))
	}
}

func urlSearchParamEscape(value string) string {
	encoded := url.QueryEscape(value)
	encoded = strings.ReplaceAll(encoded, "~", "%7E")
	return strings.ReplaceAll(encoded, "%2A", "*")
}

// pinnedRedirectRepresentation is `req.accepts(['text', 'text/html'])` for the two representations
// res.redirect's res.format offers, returned as the winning key: "text", "html", or "" for the
// `default` branch. The provided 'text' entry is matched as `text/*` (that is what negotiator does with a
// type that has no subtype), so a bare `Accept: text/plain` and an `Accept: */*` both select text.
func pinnedRedirectRepresentation(accept string) string {
	if strings.TrimSpace(accept) == "" {
		// No Accept header: everything is acceptable, and the first provided type wins.
		return "text"
	}
	best := ""
	bestQuality := 0.0
	for _, mediaRange := range strings.Split(accept, ",") {
		mediaType, parameters, err := mime.ParseMediaType(strings.TrimSpace(mediaRange))
		if err != nil {
			continue
		}
		quality := 1.0
		if value, ok := parameters["q"]; ok {
			parsed, err := strconv.ParseFloat(value, 64)
			if err != nil {
				quality = 0
			} else {
				quality = parsed
			}
		}
		if quality <= 0 {
			continue
		}
		// `text` as a provided type is `text/*`; `text/html` matches text/*, */* and its own spelling.
		matchesText := mediaType == "text/plain" || mediaType == "text/*" || mediaType == "*/*"
		matchesHTML := mediaType == "text/html" || mediaType == "text/*" || mediaType == "*/*"
		if matchesText && quality > bestQuality {
			best, bestQuality = "text", quality
		}
		if matchesHTML && quality > bestQuality {
			best, bestQuality = "html", quality
		}
	}
	return best
}

func serveVersion(w http.ResponseWriter, r *http.Request) {
	body, err := json.Marshal(versionResponse{
		Agent:       upstreamAgent,
		PkgVersion:  upstream.SillyTavernVersion,
		GitRevision: upstreamRevision,
		GitBranch:   upstreamBranch,
		CommitDate:  upstreamCommitDate,
		IsLatest:    upstream.SillyTavernIsLatest,
	})
	if err != nil {
		http.Error(w, "version response unavailable", http.StatusInternalServerError)
		return
	}
	// Pinned's route is `response.send(data)` (src/server-main.js:272-275), the same Express send path
	// whose measured 304 face is recorded in docs/alpha19/findings/layer-b-conditional-get.md: a fresh
	// conditional GET/HEAD gets 304 with the ETag preserved and NO representation headers. The frontend
	// fetches /version on every page load (public/script.js:504), so this is the last browser-requested
	// GET route that revalidates (alpha.20 audit A20-H measured that the other four are already
	// conditional and that /csrf-token's body -- a fresh token -- can never be fresh).
	httpx.WriteJSONBytesConditional(w, r, http.StatusOK, body)
}

// serveStatic is the shared "no route matched" responder: the final catch-all
// and every wrong-method branch reach it, which is exactly the position the
// pinned express.static middleware occupies in the stack. The pinned frontend
// static behaviour itself lives in static.go.
func serveStatic(w http.ResponseWriter, r *http.Request, notFoundPage []byte, options HTTPHandlerOptions) {
	servePinnedFrontendStatic(w, r, notFoundPage, options)
}

func serveNotFound(w http.ResponseWriter, r *http.Request, page []byte) {
	w.Header().Set("Content-Type", "text/html; charset=utf-8")
	w.Header().Set("Content-Length", fmt.Sprint(len(page)))
	w.Header().Set("ETag", httpx.WeakETag(page))
	w.WriteHeader(http.StatusNotFound)
	if r.Method != http.MethodHead {
		_, _ = w.Write(page)
	}
}

func fsPathIsValid(p string) bool {
	return p != "" && p != "." && !strings.HasPrefix(p, "../") && !strings.HasPrefix(p, "/")
}

// staticContentType resolves a media type for a served asset. It delegates to the
// pinned mime@1.6.0 table in extensions_static_mime.go, which is the table
// send@0.19.0 uses on every static path in the pinned server. It must not call
// mime.TypeByExtension: Go builds that table from the host (its own built-ins plus
// /etc/mime.types on Unix and the registry on Windows), so the same file would be
// served with different types on the CI runner and on a developer machine — a
// divergence that only CI would ever see. mime@1.6.0 also differs from the
// mime-types package used elsewhere in this repository: its lookup falls back to
// application/octet-stream for an unknown or absent extension, and its charsets
// table appends "; charset=UTF-8" for text/* and for application/javascript and
// application/json.
func staticContentType(name string) string {
	return pinnedMimeV1ContentType(name)
}
