package server

import (
	"bytes"
	"os"
	"sort"
	"strings"
	"unicode"

	"golang.org/x/text/collate"
	"golang.org/x/text/language"
)

// pinnedCatalogLanguage mirrors ICU's host locale selection for filename lists
// (not the language the user has selected in the browser). x/text uses its
// bundled CLDR data, so this is not a claim of ICU-wide sorting equivalence.
func pinnedCatalogLanguage(names []string) language.Tag {
	for _, key := range []string{"LC_ALL", "LC_MESSAGES", "LANG"} {
		raw := os.Getenv(key)
		if raw == "" {
			continue
		}
		base, _, _ := strings.Cut(raw, ".")
		base, _, _ = strings.Cut(base, "@")
		if base == "C" || base == "POSIX" {
			break
		}
		switch strings.ToLower(strings.ReplaceAll(base, "_", "-")) {
		case "sv-se":
			return language.Swedish
		case "zh-cn":
			for _, name := range names {
				if strings.ContainsFunc(name, isCatalogHan) {
					return language.SimplifiedChinese
				}
			}
		}
		break
	}
	return language.AmericanEnglish
}

func isCatalogHan(r rune) bool { return unicode.Is(unicode.Han, r) }

// On a zh_CN host stock orders digits, Han (pinyin), then Latin. x/text
// supplies the pinyin weights, but puts Han after Latin and its Reorder
// option is not implemented. Reserve two adjacent digit groups in the
// comparison key only: every decimal digit becomes 0 + digit, every Han
// character 1 + Han. This handles shared prefixes (1猫 vs 1a, 新年猫 vs
// 新年A) without splitting Latin contractions or reordering punctuation.
// Never use these keys as names: filenames and preset bodies stay paired.
func chineseCatalogKey(name string) string {
	var out strings.Builder
	out.Grow(len(name))
	for _, r := range name {
		switch {
		case unicode.IsDigit(r):
			out.WriteByte('0')
		case isCatalogHan(r):
			out.WriteByte('1')
		}
		out.WriteRune(r)
	}
	return out.String()
}

// Keep input order for equivalent names, as JavaScript stable sort does.
// Collators are not shared across requests.
func sortPinnedLocaleFilenames(names []string) {
	if len(names) < 2 {
		return
	}
	tag := pinnedCatalogLanguage(names)
	collator := collate.New(tag)
	if tag == language.SimplifiedChinese {
		type entry struct {
			name string
			key  []byte
		}
		var buf collate.Buffer
		entries := make([]entry, len(names))
		for i, name := range names {
			entries[i] = entry{name, collator.KeyFromString(&buf, chineseCatalogKey(name))}
		}
		sort.SliceStable(entries, func(i, j int) bool {
			return bytes.Compare(entries[i].key, entries[j].key) < 0
		})
		for i, item := range entries {
			names[i] = item.name
		}
		return
	}
	sort.SliceStable(names, func(i, j int) bool {
		return collator.CompareString(names[i], names[j]) < 0
	})
}
