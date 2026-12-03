package server

import (
	"math"
	"math/big"
	"strconv"
	"strings"
)

// parseJavaScriptInt implements ECMAScript parseInt with an omitted radix.
// The signed leading decimal or hexadecimal digits become a JavaScript number;
// no digits yields NaN. Callers decide what their route does with that value.
func parseJavaScriptInt(value orderedNodeJSON) float64 {
	text, err := characterString(value)
	if err != nil {
		return math.NaN()
	}
	digits := strings.TrimLeftFunc(text, isECMAScriptWhitespace)
	sign := 1.0
	if strings.HasPrefix(digits, "+") {
		digits = digits[1:]
	} else if strings.HasPrefix(digits, "-") {
		sign = -1
		digits = digits[1:]
	}
	base := 10
	if len(digits) > 1 && digits[0] == '0' && (digits[1] == 'x' || digits[1] == 'X') {
		base = 16
		digits = digits[2:]
	}
	end := 0
	for end < len(digits) && jsParseIntDigit(digits[end], base) {
		end++
	}
	if end == 0 {
		return math.NaN()
	}
	if base == 16 {
		// The hex path goes through big.Int because parseInt does not overflow at 2^64: it keeps
		// accumulating and rounds to the nearest double.
		integer, ok := new(big.Int).SetString(digits[:end], 16)
		if !ok {
			return math.NaN()
		}
		approximate, _ := new(big.Float).SetInt(integer).Float64()
		return sign * approximate
	}
	number, parseErr := strconv.ParseFloat(digits[:end], 64)
	if parseErr != nil && !math.IsInf(number, 0) {
		return math.NaN()
	}
	return sign * number
}

func jsParseIntDigit(character byte, base int) bool {
	switch {
	case character >= '0' && character <= '9':
		return true
	case base == 16 && character >= 'a' && character <= 'f':
		return true
	case base == 16 && character >= 'A' && character <= 'F':
		return true
	default:
		return false
	}
}
