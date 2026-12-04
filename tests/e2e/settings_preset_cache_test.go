package e2e

import (
	"encoding/json"
	"fmt"
	"net/http"
	"strconv"
	"sync"
	"testing"
)

// Real servers keep separate caches even when their data root is shared.
// Readings that overlap writes may see either complete revision of a file;
// after both HTTP writes complete neither server may return an earlier one.
func TestTwoProcessesSettingsAndPresetCachesFollowSharedWrites(t *testing.T) {
	tree := newSharedRootTree(t)
	a, b := tree.twoClients(t)
	defer a.server.stop()
	defer b.server.stop()

	const name = "Cross-process preset é"
	const settingsGet = "/api/settings/get"
	const settingsSave = "/api/settings/save"
	preset := func(client *crashClient, revision string) error {
		route := "/api/presets/save"
		body := fmt.Sprintf(`{"name":%s,"apiId":"openai","preset":{"marker":%s}}`, strconv.Quote(name), strconv.Quote(revision))
		if revision == "" {
			route = "/api/presets/delete"
			body = fmt.Sprintf(`{"name":%s,"apiId":"openai"}`, strconv.Quote(name))
		}
		_, err := cacheTestPost(client, route, body)
		return err
	}
	save := func(client *crashClient, revision string) error {
		_, err := cacheTestPost(client, settingsSave, `{"marker":`+strconv.Quote(revision)+`}`)
		return err
	}
	read := func(client *crashClient, settingsRevisions, presetRevisions [2]string) (string, error) {
		raw, err := cacheTestPost(client, settingsGet, "{}")
		if err != nil {
			return "", err
		}
		var reply struct {
			Settings string   `json:"settings"`
			Names    []string `json:"openai_setting_names"`
			Presets  []string `json:"openai_settings"`
		}
		type document struct {
			Marker string `json:"marker"`
		}
		var doc document
		if err := json.Unmarshal([]byte(raw), &reply); err != nil {
			return "", err
		}
		if err := json.Unmarshal([]byte(reply.Settings), &doc); err != nil {
			return "", err
		}
		if doc.Marker != settingsRevisions[0] && doc.Marker != settingsRevisions[1] {
			return "", fmt.Errorf("settings marker = %q, want one of %q", doc.Marker, settingsRevisions)
		}
		if len(reply.Names) != len(reply.Presets) {
			return "", fmt.Errorf("got %d preset names but %d documents", len(reply.Names), len(reply.Presets))
		}
		presetMarker := ""
		for index, candidate := range reply.Names {
			if candidate != name {
				continue
			}
			doc = document{}
			if err := json.Unmarshal([]byte(reply.Presets[index]), &doc); err != nil {
				return "", err
			}
			if doc.Marker == "" || presetMarker != "" {
				return "", fmt.Errorf("empty-marker or duplicate preset %q", name)
			}
			presetMarker = doc.Marker
		}
		if presetMarker != presetRevisions[0] && presetMarker != presetRevisions[1] {
			return "", fmt.Errorf("preset marker = %q, want one of %q", presetMarker, presetRevisions)
		}
		return raw, nil
	}
	settled := func(client *crashClient, settings, preset string) string {
		t.Helper()
		body, err := read(client, [2]string{settings, settings}, [2]string{preset, preset})
		if err != nil {
			t.Fatal(err)
		}
		return body
	}

	for _, err := range []error{save(a, "settings-00"), preset(b, "preset-00")} {
		if err != nil {
			t.Fatal(err)
		}
	}
	settingsBefore, presetBefore := "settings-00", "preset-00"
	settled(a, settingsBefore, presetBefore)
	settled(b, settingsBefore, presetBefore)

	// Includes replacement, deletion, recreation, and a settings-only save.
	for i := 1; i <= 8; i++ {
		settingsNow := fmt.Sprintf("settings-%02d", i)
		presetNow := fmt.Sprintf("preset-%02d", i)
		switch i % 4 {
		case 1:
			presetNow = presetBefore
		case 3:
			presetNow = ""
		}
		writer, editor := a, b
		if i%2 == 0 {
			writer, editor = b, a
		}
		var wg sync.WaitGroup
		start := make(chan struct{})
		ops := []func() error{
			func() error { return save(writer, settingsNow) },
			func() error {
				if presetBefore == presetNow {
					return nil
				}
				return preset(editor, presetNow)
			},
		}
		for _, client := range []*crashClient{a, b} {
			ops = append(ops, func() error {
				_, err := read(client, [2]string{settingsBefore, settingsNow}, [2]string{presetBefore, presetNow})
				return err
			})
		}
		for index, op := range ops {
			wg.Go(func() {
				<-start
				if err := op(); err != nil {
					t.Errorf("round %d operation %d: %v", i, index, err)
				}
			})
		}
		close(start)
		wg.Wait()
		rawA := settled(a, settingsNow, presetNow)
		if rawB := settled(b, settingsNow, presetNow); rawA != rawB {
			t.Fatalf("round %d: stable settings responses differ between processes", i)
		}
		settingsBefore, presetBefore = settingsNow, presetNow
	}

	b.server.stop()
	install := t.TempDir()
	cold := bootServerIn(t, install, install, tree.dataRoot, nil)
	defer cold.stop()
	fresh := &crashClient{server: cold, sess: openSession(t, cold.origin)}
	if settled(a, settingsBefore, presetBefore) != settled(fresh, settingsBefore, presetBefore) {
		t.Fatal("stable cached response differs from a cold restart")
	}
}

func cacheTestPost(client *crashClient, route, body string) (string, error) {
	status, actual, err := client.post(route, body)
	if err != nil {
		return "", fmt.Errorf("%s: %w", route, err)
	}
	if status != http.StatusOK {
		return "", fmt.Errorf("%s returned HTTP %d: %s", route, status, truncateForLog(actual, 200))
	}
	return actual, nil
}
