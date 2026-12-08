package server

import (
	"sort"

	"golang.org/x/text/collate"
	"golang.org/x/text/language"
)

// sortPinnedLocaleFilenames matches the English baseline used to qualify
// String.localeCompare in the pinned settings and worldbook routes. Node's
// default locale and ICU version can vary; the single binary uses a stable
// CLDR English collation instead. Keep input order for equivalent names, just
// as JavaScript's stable sort does. Collators are not shared across requests.
func sortPinnedLocaleFilenames(names []string) {
	if len(names) < 2 {
		return
	}
	collator := collate.New(language.AmericanEnglish)
	sort.SliceStable(names, func(i, j int) bool {
		return collator.CompareString(names[i], names[j]) < 0
	})
}
