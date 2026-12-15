package search

import (
	"strings"
	"unicode"
	"unicode/utf8"

	"golang.org/x/text/unicode/norm"
)

func normalize(text string) string {
	latin := false
	return strings.Map(func(r rune) rune {
		if unicode.IsMark(r) {
			if latin {
				return -1
			}
		} else {
			latin = unicode.In(r, unicode.Latin)
		}
		return unicode.ToLower(r)
	}, norm.NFKD.String(text))
}

func identifier(text string) string {
	return strings.Join(strings.Fields(normalize(text)), " ")
}

func terms(text string, add func(string)) {
	for word := range strings.FieldsFuncSeq(normalize(text), func(r rune) bool {
		return !unicode.IsLetter(r) && !unicode.IsNumber(r) && !unicode.IsMark(r) && !strings.ContainsRune("._/-+#", r)
	}) {
		word = strings.Trim(word, "./-")
		word = strings.TrimLeft(word, "+#")
		if word == "" || !strings.ContainsFunc(word, unicode.IsLetter) && !strings.ContainsFunc(word, unicode.IsNumber) {
			continue
		}
		if len(word) <= 128 && utf8.ValidString(word) {
			add(word)
		}
		for part := range strings.FieldsFuncSeq(word, func(r rune) bool { return strings.ContainsRune("._/-", r) }) {
			if part != word && len(part) <= 128 {
				add(part)
			}
		}
	}
}

func queryTerms(text string) []string {
	result := make([]string, 0, 8)
	seen := make(map[string]bool)
	terms(text, func(term string) {
		if len(result) < 20 && !seen[term] {
			result = append(result, term)
			seen[term] = true
		}
	})
	return result
}
