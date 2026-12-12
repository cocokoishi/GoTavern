package server

import (
	"bytes"
	"encoding/json"
	"image"
	"image/png"
	"os"
	"path/filepath"
	"testing"
)

// SillyTavern 1.19.1, endpoints/image-metadata.js:149–153: parseFloat((w/h).toFixed(4)).
// A true binary half rounds up (1/32), a nearby lower binary value does not
// (43/160), even though multiplying it by 10000 first yields an exact half.
func TestImageMetadataFreshAspectRatioAndExistingIndex(t *testing.T) {
	server := newMetadataCacheTestServer(t)
	folder := server.directories["backgrounds"]
	for _, tc := range []struct {
		w, h int
		want float64
	}{
		{1, 32, 0.0313}, {3, 32, 0.0938}, {33, 32, 1.0313}, {31, 32, 0.9688},
		{41, 160, 0.2562}, {42, 160, 0.2625}, {43, 160, 0.2687}, {44, 160, 0.275}, {45, 160, 0.2813},
		{648, 1280, 0.5062}, {1176, 1280, 0.9187}, {1366, 320, 4.2687},
		{192, 108, 1.7778}, {320, 320, 1}, {1, 3, 0.3333}, {101, 128, 0.7891},
	} {
		var b bytes.Buffer
		if err := png.Encode(&b, image.NewGray(image.Rect(0, 0, tc.w, tc.h))); err != nil {
			t.Fatal(err)
		}
		file := filepath.Join(folder, "leaf.png")
		if err := os.WriteFile(file, b.Bytes(), 0600); err != nil {
			t.Fatal(err)
		}
		meta, _, unsupported, err := generateImageMetadata(file, nodeString("bg"), nil)
		if err != nil || unsupported {
			t.Fatalf("metadata: %v unsupported=%v", err, unsupported)
		}
		if got := nodeGet(meta, "aspectRatio").scalar; got != tc.want {
			t.Errorf("%dx%d aspectRatio = %v, want %v", tc.w, tc.h, got, tc.want)
		}
	}
	// A saved entry with unchanged mtime is a hit even if its aspect ratio
	// differs from what the current decoder would calculate. Do not rewrite it.
	const rel = "backgrounds/leaf.png"
	st, err := os.Stat(filepath.Join(folder, "leaf.png"))
	if err != nil {
		t.Fatal(err)
	}
	previous := map[string]any{"mtime": nodeStatMtimeMilliseconds(st.ModTime()), "aspectRatio": 0.789, "folderIds": []string{"prior"}}
	raw, err := json.Marshal(map[string]any{"images": map[string]any{rel: previous}, "folders": []any{}})
	if err != nil {
		t.Fatal(err)
	}
	path := filepath.Join(server.directories["root"], imageMetadataIndexFilename)
	if err = os.WriteFile(path, raw, 0600); err != nil {
		t.Fatal(err)
	}
	res := server.request(t, "POST", "/api/image-metadata", map[string]string{"path": rel, "type": "bg"})
	var got struct {
		AspectRatio float64
		FolderIDs   []string
	}
	if res.Code != 200 || json.Unmarshal(res.Body.Bytes(), &got) != nil || got.AspectRatio != 0.789 || len(got.FolderIDs) != 1 || got.FolderIDs[0] != "prior" {
		t.Fatalf("expected stored metadata: %d %s", res.Code, res.Body.String())
	}
	if disk, err := os.ReadFile(path); err != nil || !bytes.Equal(disk, raw) {
		t.Fatalf("cache hit changed the index: %v", err)
	}
}
