package server

// POST /api/avatars/upload — the route that makes a persona avatar CREATABLE.
//
// Pinned src/endpoints/avatars.js:41-65 is the contract. This handler is deliberately THIN: the image work
// is `reencodeImage` in characters_write.go, which already implements the same pinned
// `applyAvatarCropResize` for /api/characters/edit-avatar. There is exactly ONE implementation of that rule
// in this package, because two implementations of one pinned rule are two oracles and the next divergence
// would be between them instead of against src/endpoints/characters.js.
//
// Two properties of the pinned request shape decide the order below:
//
//  1. multer is mounted APP-GLOBALLY (src/server-main.js:269: multer({dest: uploadsPath, limits:
//     {fieldSize: 500*1024*1024}}).single('avatar')), so the temp file exists before the route's own
//     middleware runs, and the multipart field is literally `avatar`. There is NO fileSize cap: pinned
//     accepts an arbitrarily large upload. We stream the part to disk rather than buffering it, and we do
//     not add a cap that would silently change behaviour.
//  2. getFileNameValidationFunction('overwrite_name') (src/middleware/validateFileName.js:19-41) runs
//     BEFORE the handler and refuses `/`, NUL and (on Windows) backslash with a bare 400. It does NOT
//     refuse `..` — that reaches the sanitizer. The two branches stay distinct, and each comment below
//     says which one a given name hits.

import (
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"time"

	"github.com/cocokoishi/gotavern/internal/httpx"
	"github.com/cocokoishi/gotavern/internal/startup"
)

// errAvatarUploadMissing is "there was no multipart file", which pinned answers with 400 rather than
// treating as a server fault (avatars.js:42).
var errAvatarUploadMissing = errors.New("avatar upload is missing")

func (runtime *accountRuntime) serveAvatarsUpload(w http.ResponseWriter, request *http.Request) {
	account, ok := runtime.settingsRequestAccount(w, request)
	if !ok {
		return
	}

	// Multer finishes the upload before name validation. An incomplete parse
	// discards its file. A complete but refused upload survives until the next
	// cleanUploads() at startup (users.js:198, endpoints/avatars.js:41-64).
	stagedPath, fields, parseErr := parseAvatarMultipartUpload(request, runtime.options.DataRoot)
	if parseErr != nil {
		httpx.WriteStatusText(w, http.StatusBadRequest)
		return
	}
	overwriteName := fields["overwrite_name"]
	if filenameFieldHasForbiddenPathCharacters(overwriteName) {
		httpx.WriteStatusText(w, http.StatusBadRequest)
		return
	}

	invalid := func() {
		respondText(w, http.StatusBadRequest, "text/html; charset=utf-8", "Is not a valid image")
	}
	raw, err := os.ReadFile(stagedPath)
	if err != nil {
		invalid()
		return
	}
	encoded, imageOK := reencodeImage(raw, parseAvatarCrop(request.URL.Query().Get("crop")))
	if !imageOK {
		invalid()
		return
	}

	// Stock defaults a missing name BEFORE sanitization. A supplied reserved
	// name such as CON.png becomes empty and hits the handler's catch. Never
	// turn it into an unexpected new portrait or try to unlink the directory.
	filename := overwriteName
	if filename == "" {
		filename = strconv.FormatInt(time.Now().UnixMilli(), 10) + ".png"
	}
	filename = startup.SanitizeUserFilename(filename)
	if filename == "" {
		invalid()
		return
	}

	dataRoot, handle := runtime.options.DataRoot, account.string("handle")
	directories, err := startup.DirectoriesForUser(dataRoot, handle)
	if err != nil {
		invalid()
		return
	}
	target, err := filepath.Rel(directories["root"], filepath.Join(directories["avatars"], filename))
	if err != nil {
		invalid()
		return
	}
	// Decode outside the lock. Invalidate and atomically replace under the
	// same content lock as avatar deletion, preserving stock's operation order.
	err = startup.ReplaceUserContentFile(dataRoot, handle, target, encoded, func(string) error {
		if overwriteName == "" {
			return nil
		}
		if err := invalidatePersonaThumbnail(directories, filename); err != nil {
			return err
		}
		runtime.cacheBuster.bust(w, request)
		return nil
	})
	if err != nil {
		invalid()
		return
	}
	if err = os.Remove(stagedPath); err != nil {
		invalid()
		return
	}
	respondJSON(w, http.StatusOK, map[string]string{"path": filename})
}

// parseAvatarMultipartUpload streams the multipart body to a staging file in the same shape the backgrounds
// route uses: the file part must be named `avatar` (the pinned global multer field) and the text fields are
// returned to the handler. The body is never buffered in memory, because pinned imposes no file size limit
// and a cap here would be a silent behaviour change.
func parseAvatarMultipartUpload(request *http.Request, dataRoot string) (string, map[string]string, error) {
	reader, err := request.MultipartReader()
	if err != nil {
		return "", nil, err
	}
	stagedPath := ""
	fields := make(map[string]string)
	discard := func() {
		if stagedPath != "" {
			_ = os.Remove(stagedPath)
		}
	}
	for {
		part, err := reader.NextPart()
		if errors.Is(err, io.EOF) {
			break
		}
		if err != nil {
			discard()
			return "", nil, err
		}
		if fileName := part.FileName(); fileName != "" {
			if part.FormName() != "avatar" || stagedPath != "" {
				_ = part.Close()
				discard()
				return "", nil, errors.New("avatar upload: unexpected multipart field name (pinned multer expects the single field `avatar`)")
			}
			staged, createErr := startup.CreateUploadStagingFile(dataRoot)
			if createErr != nil {
				_ = part.Close()
				discard()
				return "", nil, fmt.Errorf("avatar upload: staging file in <dataRoot>/_uploads (created at startup): %w", createErr)
			}
			stagedPath = staged.Name()
			// A fully received rejection can stay on disk until restart.
			// Restrict the empty file before writing any uploaded bytes.
			if err := staged.Chmod(0o600); err != nil {
				_ = staged.Close()
				_ = part.Close()
				discard()
				return "", nil, err
			}
			_, copyErr := io.Copy(staged, part)
			partCloseErr := part.Close()
			stagedCloseErr := staged.Close()
			if copyErr != nil || partCloseErr != nil || stagedCloseErr != nil {
				discard()
				return "", nil, errors.New("avatar upload: copy the staged file")
			}
			continue
		}
		name := part.FormName()
		if name == "" {
			_ = part.Close()
			continue
		}
		value, readErr := io.ReadAll(io.LimitReader(part, int64(pinnedUploadFieldSizeLimit)+1))
		partCloseErr := part.Close()
		if readErr != nil || partCloseErr != nil || int64(len(value)) > int64(pinnedUploadFieldSizeLimit) {
			discard()
			return "", nil, errors.New("avatar upload: read a form field (pinned fieldSize limit is 500MB)")
		}
		fields[name] = string(value)
	}
	if stagedPath == "" {
		return "", nil, errAvatarUploadMissing
	}
	return stagedPath, fields, nil
}

// filenameFieldHasForbiddenPathCharacters is the middleware branch for a multipart TEXT field, mirroring
// validateFileName.js:28-35 exactly: slash and NUL, plus backslash where the platform separator is a
// backslash. `..` is NOT forbidden here.
func filenameFieldHasForbiddenPathCharacters(value string) bool {
	forbidden := "/\x00"
	if os.PathSeparator == '\\' {
		forbidden += "\\"
	}
	return strings.ContainsAny(value, forbidden)
}

// Only unlink a file. Stock's unlinkSync fails on a directory, while
// os.Remove can delete an empty directory.
func invalidatePersonaThumbnail(directories startup.UserDirectories, filename string) error {
	relative, err := filepath.Rel(directories["root"], filepath.Join(directories["thumbnailsPersona"], filename))
	if err != nil {
		return err
	}
	root, err := os.OpenRoot(directories["root"])
	if err != nil {
		return err
	}
	defer root.Close()
	info, err := root.Lstat(relative)
	if os.IsNotExist(err) {
		return nil
	}
	if err != nil {
		return err
	}
	if info.IsDir() {
		return errors.New("persona thumbnail is a directory")
	}
	return root.Remove(relative)
}
