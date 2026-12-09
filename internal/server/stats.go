package server

// Pinned stats read route, from src/endpoints/stats.js:444:
//
//	POST /api/stats/get -> STATS.get(request.user.profile.handle) || {}
//
// The pinned server keeps a per-user in-memory copy loaded from `<user>/stats.json` at startup and
// answers the stored object, falling back to `{}` when the user has no stats entry. This route
// reads the same file and applies the same fallback without a separate cache. Update and recreate
// use the same file directly. These routes do not depend on the optional extensions feature.

import (
	"net/http"
	"os"
	"path/filepath"
	"time"

	"github.com/cocokoishi/gotavern/internal/httpx"
	"github.com/cocokoishi/gotavern/internal/startup"
)

func registerStatsRoutes(mux *http.ServeMux, accounts *accountRuntime, notFoundPage []byte, options HTTPHandlerOptions) {
	post := func(route string, handler func(http.ResponseWriter, *http.Request)) {
		mux.HandleFunc(route, func(w http.ResponseWriter, r *http.Request) {
			if r.Method != http.MethodPost {
				serveStatic(w, r, notFoundPage, options)
				return
			}
			handler(w, r)
		})
	}
	post("/api/stats/get", accounts.serveStatsGet)
	post("/api/stats/update", accounts.serveStatsUpdate)
	post("/api/stats/recreate", accounts.serveStatsRecreate)
}

// The stock stats router is mounted separately from the extensions router.
// Resolve the same request user without inheriting the extensions feature guard.
func (runtime *accountRuntime) statisticsDirectories(w http.ResponseWriter, request *http.Request) (startup.UserDirectories, bool) {
	account, ok := runtime.settingsRequestAccount(w, request)
	if !ok {
		return nil, false
	}
	directories, err := startup.DirectoriesForUser(runtime.options.DataRoot, account.string("handle"))
	if err != nil {
		httpx.WriteStatusText(w, http.StatusInternalServerError)
		return nil, false
	}
	return directories, true
}

// serveStatsGet answers the user's stats object, or `{}` when the user has none.
func (runtime *accountRuntime) serveStatsGet(w http.ResponseWriter, request *http.Request) {
	directories, ok := runtime.statisticsDirectories(w, request)
	if !ok {
		return
	}
	body, err := readStatsFile(directories)
	if err != nil || len(body) == 0 {
		// The pinned handler answers {} when there is no entry for the handle.
		httpx.WriteJSONBytes(w, http.StatusOK, []byte("{}"))
		return
	}
	httpx.WriteJSONBytes(w, http.StatusOK, body)
}

// readStatsFile returns the raw stats.json body, preserving its key order, or nil when absent.
func readStatsFile(directories startup.UserDirectories) ([]byte, error) {
	root := directories["root"]
	if root == "" {
		return nil, os.ErrNotExist
	}
	body, err := os.ReadFile(filepath.Join(root, "stats.json"))
	if err != nil {
		return nil, err
	}
	return body, nil
}

// serveStatsUpdate reproduces POST /api/stats/update (stats.js:465): a body is required, the stored
// object is replaced with it plus a fresh `timestamp`, and the route answers 200 with no content.
//
// Keep the original member order, including the position of an existing timestamp,
// matching the JSON.stringify representation flushed by the stock server.
func (runtime *accountRuntime) serveStatsUpdate(w http.ResponseWriter, request *http.Request) {
	directories, ok := runtime.statisticsDirectories(w, request)
	if !ok {
		return
	}
	body, bodyOK := tokenizerRawBody(request)
	if !bodyOK || len(body) == 0 || string(body) == "null" {
		httpx.WriteStatusText(w, http.StatusBadRequest)
		return
	}
	stats, err := decodeOrderedNodeJSON(body)
	if err != nil || stats.kind != 'o' {
		httpx.WriteStatusText(w, http.StatusBadRequest)
		return
	}
	stats.setMember("timestamp", nodeNumber(float64(time.Now().UnixMilli())))
	encoded, err := marshalOrderedNodeJSON(stats)
	if err != nil {
		httpx.WriteStatusText(w, http.StatusInternalServerError)
		return
	}
	root := directories["root"]
	if root == "" {
		httpx.WriteStatusText(w, http.StatusInternalServerError)
		return
	}
	if err := startup.WriteFileAtomic(filepath.Join(root, "stats.json"), encoded); err != nil {
		httpx.WriteStatusText(w, http.StatusInternalServerError)
		return
	}
	httpx.WriteStatusText(w, http.StatusOK)
}

// serveStatsRecreate reproduces POST /api/stats/recreate (stats.js:452): the requesting user's
// statistics are recalculated from the chat files, persisted, then the route answers 200 with
// Express's sendStatus body. A failure answers 500 with the same body shape. It recomputes even
// when a valid stats.json already exists, which is what separates it from the startup path.
func (runtime *accountRuntime) serveStatsRecreate(w http.ResponseWriter, request *http.Request) {
	directories, ok := runtime.statisticsDirectories(w, request)
	if !ok {
		return
	}
	if _, err := startup.RecreateUserStatistics(directories, time.Now()); err != nil {
		httpx.WriteStatusText(w, http.StatusInternalServerError)
		return
	}
	httpx.WriteStatusText(w, http.StatusOK)
}

// The deprecated stats aliases /getstats, /updatestats and /recreatestats (src/server-startup.js:114-116)
// used to be registered HERE with `http.Redirect(..., StatusFound)` — a 302, while the pinned helper sends
// `res.redirect(308, destination)`. A pinned capture recorded the 308
// (tests/oracle/sillytavern-1.19.0-redirect-aliases.json, path /getstats) and all three are now rows of the
// single alias table in internal/server/redirect_aliases.go.
