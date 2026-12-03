package server

import (
	"bytes"
	"encoding/json"
	"math"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"unicode/utf8"

	"github.com/cocokoishi/gotavern/internal/httpx"

	"github.com/cocokoishi/gotavern/internal/startup"
	"golang.org/x/text/encoding/unicode"
)

type settingsGetResponse struct {
	Settings                       string                     `json:"settings"`
	KoboldAISettings               []string                   `json:"koboldai_settings"`
	KoboldAISettingNames           []string                   `json:"koboldai_setting_names"`
	WorldNames                     []string                   `json:"world_names"`
	NovelAISettings                []string                   `json:"novelai_settings"`
	NovelAISettingNames            []string                   `json:"novelai_setting_names"`
	OpenAISettings                 []string                   `json:"openai_settings"`
	OpenAISettingNames             []string                   `json:"openai_setting_names"`
	TextGenerationWebUIPresets     []string                   `json:"textgenerationwebui_presets"`
	TextGenerationWebUIPresetNames []string                   `json:"textgenerationwebui_preset_names"`
	Themes                         []json.RawMessage          `json:"themes"`
	MovingUIPresets                []json.RawMessage          `json:"movingUIPresets"`
	QuickReplyPresets              []json.RawMessage          `json:"quickReplyPresets"`
	Instruct                       []json.RawMessage          `json:"instruct"`
	Context                        []json.RawMessage          `json:"context"`
	SysPrompt                      []json.RawMessage          `json:"sysprompt"`
	Reasoning                      []json.RawMessage          `json:"reasoning"`
	EnableExtensions               bool                       `json:"enable_extensions"`
	EnableExtensionsAutoUpdate     bool                       `json:"enable_extensions_auto_update"`
	EnableAccounts                 bool                       `json:"enable_accounts"`
	RequestCompression             requestCompressionResponse `json:"request_compression"`
}

type requestCompressionResponse struct {
	Enabled        bool `json:"enabled"`
	MinPayloadSize any  `json:"minPayloadSize"`
	MaxPayloadSize any  `json:"maxPayloadSize"`
	Timeout        any  `json:"timeout"`
}

func (runtime *accountRuntime) serveSettingsGet(w http.ResponseWriter, request *http.Request) {
	account, ok := runtime.settingsRequestAccount(w, request)
	if !ok {
		return
	}
	directories, err := startup.DirectoriesForUser(runtime.options.DataRoot, account.string("handle"))
	if err != nil {
		httpx.WriteStatusText(w, http.StatusInternalServerError)
		return
	}
	// IDENTITY-KEYED CACHE, see settings_cache.go for the §15.3 fields and the residual window. The digest
	// is taken before the rebuild and re-taken after it; only a stable identity is stored, so a write that
	// lands mid-rebuild can never be cached under the newer state.
	cacheKey := userMetadataCacheKey("settings-get", runtime.options.DataRoot, account.string("handle"))
	identity := digestSettingsAggregation(directories)
	if body, hit := loadUserMetadataCache(cacheKey, identity); hit {
		httpx.WriteJSONBytes(w, http.StatusOK, body)
		return
	}
	response, err := runtime.buildSettingsGetResponse(directories)
	if err != nil {
		httpx.WriteStatusText(w, http.StatusInternalServerError)
		return
	}
	// The body is produced by the SAME serializer the uncached route used (respondJSON called
	// marshalNodeJSON), and it is written by httpx.WriteJSONBytes, whose headers are the ones respondJSON set.
	// That is what makes a cache hit byte-identical to the uncached response, including the ETag.
	body, err := marshalNodeJSON(response)
	if err != nil {
		httpx.WriteStatusText(w, http.StatusInternalServerError)
		return
	}
	if digestSettingsAggregation(directories) == identity {
		storeUserMetadataCache(cacheKey, identity, body)
	}
	httpx.WriteJSONBytes(w, http.StatusOK, body)
}

// buildSettingsGetResponse is the original aggregation, unchanged in read order and error handling so the
// rebuild path behaves exactly like the uncached route (a missing settings.json or directory is still the
// same 500).
func (runtime *accountRuntime) buildSettingsGetResponse(directories startup.UserDirectories) (settingsGetResponse, error) {
	settingsBytes, err := os.ReadFile(filepath.Join(directories["root"], "settings.json"))
	if err != nil {
		return settingsGetResponse{}, err
	}
	settingsBytes, err = decodeSettingsUTF8(settingsBytes)
	if err != nil {
		return settingsGetResponse{}, err
	}
	response := settingsGetResponse{
		Settings:   string(settingsBytes),
		WorldNames: []string{},
		Themes:     []json.RawMessage{}, MovingUIPresets: []json.RawMessage{}, QuickReplyPresets: []json.RawMessage{},
		Instruct: []json.RawMessage{}, Context: []json.RawMessage{}, SysPrompt: []json.RawMessage{}, Reasoning: []json.RawMessage{},
		EnableExtensions:           optionBooleanDefault(runtime.options.ExtensionsEnabled, true),
		EnableExtensionsAutoUpdate: optionBooleanDefault(runtime.options.ExtensionsAutoUpdate, false),
		EnableAccounts:             runtime.options.AccountsEnabled,
		RequestCompression:         runtime.settingsRequestCompression(),
	}
	if response.KoboldAISettings, response.KoboldAISettingNames, err = readSettingsFiles(directories["koboldAI_Settings"], true); err != nil {
		return settingsGetResponse{}, err
	}
	if response.NovelAISettings, response.NovelAISettingNames, err = readSettingsFiles(directories["novelAI_Settings"], true); err != nil {
		return settingsGetResponse{}, err
	}
	if response.OpenAISettings, response.OpenAISettingNames, err = readSettingsFiles(directories["openAI_Settings"], true); err != nil {
		return settingsGetResponse{}, err
	}
	if response.TextGenerationWebUIPresets, response.TextGenerationWebUIPresetNames, err = readSettingsFiles(directories["textGen_Settings"], true); err != nil {
		return settingsGetResponse{}, err
	}
	if response.WorldNames, err = readWorldNames(directories["worlds"]); err != nil {
		return settingsGetResponse{}, err
	}
	for _, item := range []struct {
		directory string
		target    *[]json.RawMessage
	}{
		{directories["themes"], &response.Themes},
		{directories["movingUI"], &response.MovingUIPresets},
		{directories["quickreplies"], &response.QuickReplyPresets},
		{directories["instruct"], &response.Instruct},
		{directories["context"], &response.Context},
		{directories["sysprompt"], &response.SysPrompt},
		{directories["reasoning"], &response.Reasoning},
	} {
		*item.target, err = readAndParseSettingsDirectory(item.directory)
		if err != nil {
			return settingsGetResponse{}, err
		}
	}
	return response, nil
}

// decodeSettingsUTF8 mirrors fs.readFile(..., 'utf8'): decode each maximal
// invalid subpart separately and retain a BOM. Valid settings take no extra copy.
func decodeSettingsUTF8(body []byte) ([]byte, error) {
	if utf8.Valid(body) {
		return body, nil
	}
	return unicode.UTF8.NewDecoder().Bytes(body)
}

func readSettingsFiles(directory string, removeExtension bool) ([]string, []string, error) {
	entries, err := os.ReadDir(directory)
	if err != nil {
		return nil, nil, err
	}
	names := make([]string, len(entries))
	for index, entry := range entries {
		names[index] = entry.Name()
	}
	sort.SliceStable(names, func(left, right int) bool {
		leftLower, rightLower := strings.ToLower(names[left]), strings.ToLower(names[right])
		if leftLower == rightLower {
			return names[left] < names[right]
		}
		return leftLower < rightLower
	})
	contents := make([]string, 0)
	fileNames := make([]string, 0)
	for _, name := range names {
		if nodePathExt(name) != ".json" {
			continue
		}
		body, err := os.ReadFile(filepath.Join(directory, name))
		if err != nil {
			continue
		}
		body, err = decodeSettingsUTF8(body)
		if err != nil || !json.Valid(body) {
			continue
		}
		contents = append(contents, string(body))
		if removeExtension {
			fileNames = append(fileNames, nodePathName(name))
		} else {
			fileNames = append(fileNames, name)
		}
	}
	return contents, fileNames, nil
}

func readWorldNames(directory string) ([]string, error) {
	entries, err := os.ReadDir(directory)
	if err != nil {
		return nil, err
	}
	names := make([]string, 0)
	for _, entry := range entries {
		if isWorldJSONFilename(entry.Name()) {
			names = append(names, nodePathName(entry.Name()))
		}
	}
	sort.SliceStable(names, func(left, right int) bool {
		leftLower, rightLower := strings.ToLower(names[left]), strings.ToLower(names[right])
		if leftLower == rightLower {
			return names[left] < names[right]
		}
		return leftLower < rightLower
	})
	return names, nil
}

func readAndParseSettingsDirectory(directory string) ([]json.RawMessage, error) {
	entries, err := os.ReadDir(directory)
	if err != nil {
		return nil, err
	}
	names := make([]string, 0, len(entries))
	for _, entry := range entries {
		if nodePathExt(entry.Name()) == ".json" {
			names = append(names, entry.Name())
		}
	}
	// Node's default Array.sort() compares UTF-16 code units, not UTF-8 bytes.
	sort.Slice(names, func(i, j int) bool { return lessSettingsUTF16Name(names[i], names[j]) })
	values := make([]json.RawMessage, 0, len(names))
	for _, name := range names {
		body, err := os.ReadFile(filepath.Join(directory, name))
		if err != nil {
			continue
		}
		body, err = decodeSettingsUTF8(body)
		if err != nil || !json.Valid(body) {
			continue
		}
		var compact bytes.Buffer
		if err := json.Compact(&compact, body); err != nil {
			continue
		}
		values = append(values, append(json.RawMessage(nil), compact.Bytes()...))
	}
	return values, nil
}

// lessSettingsUTF16Name compares valid Unicode filenames without allocating
// surrogate arrays. Only the high BMP range changes rank relative to the
// scalar order: its code units sort after every supplementary surrogate pair.
func lessSettingsUTF16Name(left, right string) bool {
	rank := func(r rune) rune {
		if r >= 0xE000 && r <= 0xFFFF {
			return r + 0x100000
		}
		return r
	}
	for len(left) > 0 && len(right) > 0 {
		a, na := utf8.DecodeRuneInString(left)
		b, nb := utf8.DecodeRuneInString(right)
		if a != b {
			return rank(a) < rank(b)
		}
		left, right = left[na:], right[nb:]
	}
	return len(left) == 0 && len(right) > 0
}

func (runtime *accountRuntime) settingsRequestCompression() requestCompressionResponse {
	compression := requestCompressionResponse{
		Enabled:        optionBooleanDefault(runtime.options.RequestCompressionEnabled, false),
		MinPayloadSize: parseSettingsBytes(runtime.options.RequestCompressionMin, "256kb"),
		MaxPayloadSize: parseSettingsBytes(runtime.options.RequestCompressionMax, "8mb"),
		Timeout:        3000,
	}
	if runtime.options.RequestCompressionTimeout != nil {
		compression.Timeout = jsonSafeNumber(runtime.options.RequestCompressionTimeout)
	}
	return compression
}

func optionBooleanDefault(value *bool, fallback bool) bool {
	if value == nil {
		return fallback
	}
	return *value
}

func parseSettingsBytes(value any, fallback string) any {
	if value == nil {
		value = fallback
	}
	if number, ok := value.(float64); ok {
		if math.IsNaN(number) {
			return 0
		}
		return jsonSafeNumber(number)
	}
	if number, ok := value.(int); ok {
		return number
	}
	text, ok := value.(string)
	if !ok {
		return 0
	}
	matched := settingsBytesWithUnitPattern.FindStringSubmatch(text)
	if len(matched) == 3 {
		number, err := strconv.ParseFloat(matched[1], 64)
		if err != nil || math.IsNaN(number) {
			return 0
		}
		powers := map[string]float64{"kb": 1, "mb": 2, "gb": 3, "tb": 4, "pb": 5}
		return jsonSafeNumber(math.Floor(number * math.Pow(1024, powers[strings.ToLower(matched[2])])))
	}
	integerPrefix := settingsIntegerPrefixPattern.FindString(text)
	if integerPrefix == "" {
		return 0
	}
	if number, err := strconv.ParseInt(strings.TrimSpace(integerPrefix), 10, 64); err == nil {
		return number
	}
	if number, err := strconv.ParseFloat(strings.TrimSpace(integerPrefix), 64); err == nil {
		return jsonSafeNumber(number)
	}
	return 0
}

func jsonSafeNumber(value any) any {
	switch number := value.(type) {
	case float64:
		if math.IsNaN(number) || math.IsInf(number, 0) {
			return nil
		}
		return number
	case float32:
		if math.IsNaN(float64(number)) || math.IsInf(float64(number), 0) {
			return nil
		}
		return number
	default:
		return value
	}
}

var (
	settingsBytesWithUnitPattern = regexp.MustCompile(`^([+-]?\d+(?:\.\d+)?) *(kb|mb|gb|tb|pb)$`)
	settingsIntegerPrefixPattern = regexp.MustCompile(`^[\t\n\v\f\r ]*[+-]?\d+`)
)
