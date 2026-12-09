package server

import (
	"bytes"
	"errors"
	"io"
	"io/fs"
	"net/http"
	"syscall"
	"time"

	"github.com/cocokoishi/gotavern/internal/httpx"
	"github.com/cocokoishi/gotavern/internal/startup"
)

const settingsSaveBodyLimit = 500 << 20

type settingsSaveThrottle struct {
	timer   *time.Timer
	pending bool
}

func (runtime *accountRuntime) serveSettingsSave(w http.ResponseWriter, request *http.Request) {
	account, ok := runtime.settingsRequestAccount(w, request)
	if !ok {
		return
	}
	body, err := io.ReadAll(io.LimitReader(request.Body, settingsSaveBodyLimit+1))
	if err != nil {
		httpx.WriteStatusText(w, http.StatusBadRequest)
		return
	}
	if len(body) > settingsSaveBodyLimit {
		httpx.WriteStatusText(w, http.StatusRequestEntityTooLarge)
		return
	}
	if len(bytes.TrimSpace(body)) == 0 {
		httpx.WriteStatusText(w, http.StatusBadRequest)
		return
	}
	settings, err := startup.FormatSettingsJSON(body)
	if err != nil {
		httpx.WriteStatusText(w, http.StatusBadRequest)
		return
	}
	if saved, err := runtime.saveSettings(account.string("handle"), settings); err != nil {
		if saved {
			// Stock returns a JSON error object at HTTP 200 when the live file
			// committed before autosave failed. Never echo host file paths.
			warning := map[string]string{"code": "SETTINGS_BACKUP_FAILED"}
			var cause *fs.PathError
			if errors.As(err, &cause) && (cause.Op == "readdirent" || cause.Op == "readdir") && errors.Is(cause, syscall.ENOTDIR) {
				warning["code"], warning["syscall"] = "ENOTDIR", "scandir"
			}
			respondJSON(w, http.StatusOK, warning)
			return
		}
		httpx.WriteStatusText(w, http.StatusInternalServerError)
		return
	}
	respondJSON(w, http.StatusOK, map[string]string{"result": "ok"})
}

func (runtime *accountRuntime) saveSettings(handle string, settings []byte) (bool, error) {
	runtime.settingsSaveMu.Lock()
	defer runtime.settingsSaveMu.Unlock()
	retention := float64(50)
	if runtime.options.SettingsBackupRetention != nil {
		retention = *runtime.options.SettingsBackupRetention
	}
	if pending, exists := runtime.settingsSaves[handle]; exists {
		saved, err := startup.SaveSettings(runtime.options.DataRoot, handle, settings, retention, false)
		if saved {
			pending.pending = true
		}
		return saved, err
	}
	state := &settingsSaveThrottle{}
	runtime.settingsSaves[handle] = state
	saved, err := startup.SaveSettings(runtime.options.DataRoot, handle, settings, retention, true)
	if !saved {
		delete(runtime.settingsSaves, handle)
		return saved, err
	}
	state.timer = time.AfterFunc(runtime.settingsSaveWait, func() {
		runtime.flushSettingsSave(handle, state, retention)
	})
	return saved, err
}

func (runtime *accountRuntime) flushSettingsSave(handle string, expected *settingsSaveThrottle, retention float64) {
	runtime.settingsSaveMu.Lock()
	defer runtime.settingsSaveMu.Unlock()
	if runtime.settingsSaves[handle] != expected {
		return
	}
	if expected.pending {
		_ = startup.BackupUserSettings(runtime.options.DataRoot, handle, retention)
	}
	delete(runtime.settingsSaves, handle)
}
