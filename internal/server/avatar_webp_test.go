package server

import (
	"bytes"
	"crypto/sha256"
	"encoding/base64"
	"fmt"
	"image/png"
	"testing"
)

// These synthetic stills were decoded with src/jimp.js on SillyTavern 1.19.1
// (82b64a45c34facbc98ff4b9f33c067d3ccab6a17). The digests are of unassociated
// RGBA bytes in scanline order, not compressed PNG bytes or Go's decoder output.
// Include one-pixel axes, odd dimensions, partial alpha, and a lossless control.
func TestWebPAvatarColor(t *testing.T) {
	cases := []struct {
		name, input, full, crop string
	}{
		{"edge", "UklGRjoAAABXRUJQVlA4IC4AAADQAQCdASoBAAEAAMASJaACdLoB+AADsAD+9pWX/uDj2Dj2Dj963/5glfkG8LAA", "0d0a4aa1491e298b89150d9d85f63f4a7ea7b647c3a7753fb8b8b0ecf9f2d65c", ""},
		{"line", "UklGRmYAAABXRUJQVlA4IFoAAABQAwCdASoBAA0AAIAKJbACdLoB+AH6gTAD+AYQAB1a5bJawAD+//4Qp+ZefC1+3xs3+ZeVkP/+MteNwNzAy8bgbeC9Hg396oLg3//nbDQGcFoGe6v/3COWgAA=", "cc31a5190d14789cbc48695b9caa9c7838e7334a775498e9b18bb7c22b92abe1", ""},
		{"thin", "UklGRlYAAABXRUJQVlA4IEoAAAAwAgCdASoNAAEAAQAaJbACdLoBRAAKB8y6XAD+/xCk2V/7HRAE7/8uNauxSJT/lxrVw5et/x/8dk8f/qjAbNtK/jsnj/6owGs8AA==", "8cfe7520053533474661b613d864f742bd9972115574e1ad92cbd6917c3b0509", ""},
		{"black", "UklGRioAAABXRUJQVlA4IB4AAACQAQCdASoYACQAAAAAJaQAA8locAAA/v/fbtQAAAA=", "28e874b441d96bf82331bba9b9f62ede08dce718d0cd44eeb9740d815fbd843f", "e435dd026aefddeb757671ea9dc90c72fb2076a244b205c1c6f507a7a644c6d2"},
		{"white", "UklGRioAAABXRUJQVlA4IB4AAACQAQCdASoYACQAAAAAJaQAA8locAAA/v/e3PAAAAA=", "04180f81a6cabae4e47c629c06d966d37ec745a50900658258fb5a0fbf6c8f20", "d7e44f57783f8cc4890c29047cd04e1a50d7f8ab0b48fed2dc891c134430187a"},
		{"tiles", "UklGRqYAAABXRUJQVlA4IJoAAABQBgCdASofABUAPgkCA34AABCWQAdwXzP8AP0A/oHOGMAWoD+AfiBigH9A9v+7Vf0ABG8yla+VoCizAAD+/sy+fov//5Gn/Ru//1J7t//+OM/luDFNBE9bkPz00Z///85pjTVLlsC4uTXX7HFVUuJ/rB//9ux//zyWP/7D0y3bsO4nwWS9dlkE8wqCrYgE/vtiAT7ocyIAAAAA", "8691afc9a8792aa5191f26f5d0c45baeaabbe6c46c45ac7f6c9fff7dc2663df4", "a13462a6c3c60ffc3d153f27d1bf5f607804369852b854cf76d18b336df52221"},
		{"face", "UklGRmgBAABXRUJQVlA4WAoAAAAQAAAAIAAAIAAAQUxQSDIAAAABP2AkANIwPKFxAdRkRATo6J5AEwBkfF4iEIEIRCACEax/hV0R/Q8AYlHzyOrZe/g/AFZQOCAQAQAAsAcAnQEqIQAhAD6RQppIpaQioS47+ACwEglmAMZvyVYD6AOABz1WmV7zcRCu7ALJoUhhh+IL6Ais94mrJGXMBZc94XFywAD+2Jo9bhSB/Zg+UWp1jEf3FraWrhK93qQ7f9vjZsDJ7HZFq/nLP/NBRjdrH9zrO5Csz3w56U+OwmMiw/foAlmnG1EtoW0RnRbWDIixWdsfvHrX/fJk4mkWLOSJ/qFcooWvxj1q/xgal/oPigKpp9IH+m8JMDOAFZ8h/W0OJt+HaNZNw6gknxemcsX89fLHOXcz4MDHZhXLJB8oe7oIyPrVBGrmB/778pc0bzBfVL26vW2LCZ5QeCSwTU3vYSvNUaIdUfiaH4AAAAA=", "85a651a33bc2a974de33207656338f81fc6e1cfc06d40076d74c843af4dcc412", "e5ba36e728efb6215abfac2d187c373519c6c5c60d7d4b67825dae727808f778"},
		{"lossless", "UklGRrIAAABXRUJQVlA4TKUAAAAvIIAJEHcgFkzmj9KbrEAgyXXqbQQCSQLbD6wmAJAGmnCTYMYfWsHPJBCAHzFYMASEqACJj4uHwcJpAABIwwPaaZyg2RpESGQ4AT6wE+AEOMEPoJF1nnYE7jmi/wSSNkb4ngIA8iKOwsD3XOf3ryvwWlRF061Zotwz7BmSMGJ+p9gJZgKb8RxDZxBrIbPKHeC3oVxhh5VXhFlOtyLucv7lg1zqlyAA", "0abc69b81f499b145f2f98d66f8fafe8b299024a264a93d49e9235e1548875c0", "0bc7d4f25c5ff92d87d388ffa9ab72433399a479fbea8f0c925175b21c06c47e"},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			raw, err := base64.StdEncoding.DecodeString(tc.input)
			if err != nil {
				t.Fatal(err)
			}
			check := func(crop *avatarCrop, want string) {
				t.Helper()
				stored, ok := reencodeImage(raw, crop)
				if !ok {
					t.Fatal("could not convert WebP to PNG")
				}
				decoded, err := png.Decode(bytes.NewReader(stored))
				if err != nil {
					t.Fatal(err)
				}
				got := fmt.Sprintf("%x", sha256.Sum256(toNRGBA(decoded).Pix))
				if got != want {
					t.Errorf("RGBA (cropped=%t): %s, stock %s", crop != nil, got, want)
				}
			}
			check(nil, tc.full)
			if tc.crop != "" {
				check(&avatarCrop{x: 3, y: 1, width: 17, height: 15}, tc.crop)
			}
		})
	}
}
