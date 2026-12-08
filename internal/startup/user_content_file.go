package startup

import (
	"errors"
	"io/fs"
	"os"
	"path/filepath"
)

// UpdateUserContentFile applies one atomic read-modify-write while holding the
// shared per-user content lock. The callback receives nil when the file could
// not be read, matching the upstream metadata-index fallback behavior.
func UpdateUserContentFile(dataRoot, handle, relativePath string, update func([]byte) ([]byte, error)) error {
	if update == nil {
		return errors.New("user content update callback is nil")
	}
	return updateUserContentFile(dataRoot, handle, relativePath, func(current []byte) ([]byte, bool, error) {
		body, err := update(current)
		return body, true, err
	})
}

// UpdateUserContentFileIfChanged applies an atomic read-modify-write while
// holding the shared per-user content lock. The callback can decline the write
// to preserve the target file's existence, bytes, and modification time.
func UpdateUserContentFileIfChanged(dataRoot, handle, relativePath string, update func([]byte) ([]byte, bool, error)) error {
	if update == nil {
		return errors.New("user content update callback is nil")
	}
	return updateUserContentFile(dataRoot, handle, relativePath, update)
}

func updateUserContentFile(dataRoot, handle, relativePath string, update func([]byte) ([]byte, bool, error)) error {
	return mutateUserContentFile(dataRoot, handle, relativePath, func(target string) ([]byte, bool, error) {
		current, err := os.ReadFile(target)
		if err != nil {
			current = nil
		}
		return update(current)
	})
}

// ReplaceUserContentFile atomically publishes a complete replacement without
// loading the old file. Its optional guard runs on the contained target under
// the same per-user lock as publication. It may inspect the target but must not
// re-enter a user content mutation. A guard error leaves the target unchanged.
func ReplaceUserContentFile(dataRoot, handle, relativePath string, body []byte, guard func(string) error) error {
	return mutateUserContentFile(dataRoot, handle, relativePath, func(target string) ([]byte, bool, error) {
		if guard != nil {
			if err := guard(target); err != nil {
				return nil, false, err
			}
		}
		return body, true, nil
	})
}

func mutateUserContentFile(dataRoot, handle, relativePath string, mutation func(string) ([]byte, bool, error)) error {
	if filepath.IsAbs(relativePath) || relativePath == "" {
		return errors.New("user content path must be relative")
	}

	_, userRoot, lock, err := lockUserContentRoot(dataRoot, handle)
	if err != nil {
		return err
	}
	defer lock.Close()

	target := filepath.Join(userRoot, filepath.Clean(relativePath))
	if err := ensureContained(userRoot, target); err != nil {
		return err
	}
	if err := ensureResolvedContained(userRoot, target); err != nil {
		return err
	}
	body, shouldWrite, err := mutation(target)
	if err != nil {
		return err
	}
	if !shouldWrite {
		return nil
	}
	if err := ensureResolvedContained(userRoot, target); err != nil {
		return err
	}
	if _, err := os.Stat(target); err != nil && !errors.Is(err, fs.ErrNotExist) {
		return err
	}
	return atomicReplace(target, body)
}

// CreateUniqueUserContentFile stores the first unoccupied candidate and never
// replaces existing content. It holds the same content lock as update and
// rename, including while checking candidate existence, across GoTavern
// processes that share a data root. The selected payload is published atomically.
func CreateUniqueUserContentFile(dataRoot, handle string, attempts int,
	candidate func(index int) (relativePath string, body []byte, err error),
) error {
	if attempts < 1 || candidate == nil {
		return errors.New("user content creation requires a candidate and a positive attempt limit")
	}
	_, userRoot, lock, err := lockUserContentRoot(dataRoot, handle)
	if err != nil {
		return err
	}
	defer lock.Close()
	for i := 0; i < attempts; i++ {
		relativePath, body, err := candidate(i)
		if err != nil {
			return err
		}
		if filepath.IsAbs(relativePath) || relativePath == "" {
			return errors.New("user content path must be relative")
		}
		target := filepath.Join(userRoot, filepath.Clean(relativePath))
		if err := ensureContained(userRoot, target); err != nil {
			return err
		}
		if _, err := os.Lstat(target); err == nil {
			continue
		} else if !errors.Is(err, fs.ErrNotExist) {
			return err
		}
		if err := ensureResolvedContained(userRoot, target); err != nil {
			return err
		}
		return atomicReplace(target, body)
	}
	return fs.ErrExist
}
