// Package upstream exposes the byte-identical SillyTavern compatibility assets.
package upstream

import "embed"

//go:generate node ../tools/generate-upstream-pin-go.mjs --emit

// Assets contains the pinned frontend, fresh-install defaults, generated frontend
// library, and their verification manifests.
//
//go:embed all:public all:default all:generated manifests SILLYTAVERN_VERSION SILLYTAVERN_COMMIT
var Assets embed.FS
