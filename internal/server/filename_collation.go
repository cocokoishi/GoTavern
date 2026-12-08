package server

import (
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
			// The bundled collation table places Han after Latin, unlike
			// stock zh-CN. Limit this change to verified Han-only lists.
			for _, name := range names {
				stem := strings.TrimSuffix(name, ".json")
				if stem == "" {
					return language.AmericanEnglish
				}
				for _, r := range stem {
					if !unicode.Is(unicode.Han, r) {
						return language.AmericanEnglish
					}
				}
			}
			return language.SimplifiedChinese
		}
		break
	}
	return language.AmericanEnglish
}

// Keep input order for equivalent names, as JavaScript stable sort does.
// Collators are not shared across requests.
func sortPinnedLocaleFilenames(names []string) {
	if len(names) < 2 {
		return
	}
	collator := collate.New(pinnedCatalogLanguage(names))
	sort.SliceStable(names, func(i, j int) bool {
		return collator.CompareString(names[i], names[j]) < 0
	})
}
