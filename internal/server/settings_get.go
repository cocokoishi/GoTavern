package server

import (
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
)

type settingsDirectoryResponse struct {
	KoboldAISettings               []string          `json:"koboldai_settings"`
	KoboldAISettingNames           []string          `json:"koboldai_setting_names"`
	WorldNames                     []string          `json:"world_names"`
	NovelAISettings                []string          `json:"novelai_settings"`
	NovelAISettingNames            []string          `json:"novelai_setting_names"`
	OpenAISettings                 []string          `json:"openai_settings"`
	OpenAISettingNames             []string          `json:"openai_setting_names"`
	TextGenerationWebUIPresets     []string          `json:"textgenerationwebui_presets"`
	TextGenerationWebUIPresetNames []string          `json:"textgenerationwebui_preset_names"`
	Themes                         []json.RawMessage `json:"themes"`
	MovingUIPresets                []json.RawMessage `json:"movingUIPresets"`
	QuickReplyPresets              []json.RawMessage `json:"quickReplyPresets"`
	Instruct                       []json.RawMessage `json:"instruct"`
	Context                        []json.RawMessage `json:"context"`
	SysPrompt                      []json.RawMessage `json:"sysprompt"`
	Reasoning                      []json.RawMessage `json:"reasoning"`
	settingsGetOptions
}

type settingsGetOptions struct {
	EnableExtensions           bool                       `json:"enable_extensions"`
	EnableExtensionsAutoUpdate bool                       `json:"enable_extensions_auto_update"`
	EnableAccounts             bool                       `json:"enable_accounts"`
	RequestCompression         requestCompressionResponse `json:"request_compression"`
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
	// Fingerprint the directory inputs separately so frequently saved settings.json
	// doesn't force a rescan and resort of every preset's contents.
	options := settingsGetOptions{
		EnableExtensions:           optionBooleanDefault(runtime.options.ExtensionsEnabled, true),
		EnableExtensionsAutoUpdate: optionBooleanDefault(runtime.options.ExtensionsAutoUpdate, false),
		EnableAccounts:             runtime.options.AccountsEnabled,
		RequestCompression:         runtime.settingsRequestCompression(),
	}
	optionsJSON, err := marshalNodeJSON(options)
	if err != nil {
		httpx.WriteStatusText(w, http.StatusInternalServerError)
		return
	}
	cacheKey := userMetadataCacheKey("settings-get", runtime.options.DataRoot, account.string("handle"))
	settingsFile := filepath.Join(directories["root"], "settings.json")
	fileID, dirsID := digestSettingsFile(settingsFile), digestSettingsDirectories(directories, optionsJSON)
	identity := combineSettingsDigests(fileID, dirsID)
	if body, hit := loadUserMetadataCache(cacheKey, identity); hit {
		httpx.WriteJSONBytes(w, http.StatusOK, body)
		return
	}

	settingsJSON, err := marshalSettingsFile(settingsFile)
	if err != nil {
		httpx.WriteStatusText(w, http.StatusInternalServerError)
		return
	}
	suffix, reused := loadSettingsDirectorySuffix(cacheKey, dirsID)
	if !reused {
		response, err := buildSettingsGetDirectories(directories, options)
		if err != nil {
			httpx.WriteStatusText(w, http.StatusInternalServerError)
			return
		}
		suffix, err = marshalNodeJSON(response)
		if err != nil {
			httpx.WriteStatusText(w, http.StatusInternalServerError)
			return
		}
		suffix[0] = ',' // replace the directory object's opening brace
	}
	// Pinned Express orders the raw settings text first, then the directories
	// and config fields. Encode both with the same non-HTML-escaping serializer
	// and join them without parsing the cached suffix or retaining a second cache entry.
	const prefix = `{"settings":`
	offset := len(prefix) + len(settingsJSON)
	body := make([]byte, 0, offset+len(suffix))
	body = append(body, prefix...)
	body = append(body, settingsJSON...)
	body = append(body, suffix...)
	// On suffix reuse we already have bytes for the exact earlier directory
	// snapshot identified by dirsID. Store under that ID, never one sampled
	// later. A subsequent directory change invalidates that ID on the next read.
	// A freshly rebuilt suffix instead needs the before/after directory check.
	if digestSettingsFile(settingsFile) == fileID && (reused || digestSettingsDirectories(directories, optionsJSON) == dirsID) {
		storeUserMetadataEntry(cacheKey, userMetadataCacheEntry{
			identity: identity, body: body, settingsDirectories: dirsID, settingsSuffix: offset,
		})
	}
	httpx.WriteJSONBytes(w, http.StatusOK, body)
}

func marshalSettingsFile(path string) ([]byte, error) {
	body, err := os.ReadFile(path)
	if err != nil {
		return nil, err
	}
	body, err = decodeNodeUTF8(body)
	if err != nil {
		return nil, err
	}
	return marshalNodeJSON(string(body))
}

// buildSettingsGetDirectories preserves the uncached directory read, merge
// and field order, including each file family's skip and failure rules.
func buildSettingsGetDirectories(directories startup.UserDirectories, options settingsGetOptions) (settingsDirectoryResponse, error) {
	var err error
	response := settingsDirectoryResponse{settingsGetOptions: options}
	if response.KoboldAISettings, response.KoboldAISettingNames, err = readSettingsFiles(directories["koboldAI_Settings"], true); err != nil {
		return settingsDirectoryResponse{}, err
	}
	if response.NovelAISettings, response.NovelAISettingNames, err = readSettingsFiles(directories["novelAI_Settings"], true); err != nil {
		return settingsDirectoryResponse{}, err
	}
	if response.OpenAISettings, response.OpenAISettingNames, err = readSettingsFiles(directories["openAI_Settings"], true); err != nil {
		return settingsDirectoryResponse{}, err
	}
	if response.TextGenerationWebUIPresets, response.TextGenerationWebUIPresetNames, err = readSettingsFiles(directories["textGen_Settings"], true); err != nil {
		return settingsDirectoryResponse{}, err
	}
	if response.WorldNames, err = readWorldNames(directories["worlds"]); err != nil {
		return settingsDirectoryResponse{}, err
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
			return settingsDirectoryResponse{}, err
		}
	}
	return response, nil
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
	sortPinnedLocaleFilenames(names)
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
		body, err = decodeNodeUTF8(body)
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
	names := make([]string, 0, len(entries))
	for _, entry := range entries {
		if isWorldJSONFilename(entry.Name()) {
			names = append(names, entry.Name())
		}
	}
	sortPinnedLocaleFilenames(names)
	for i, name := range names {
		names[i] = nodePathName(name)
	}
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
		body, err = decodeNodeUTF8(body)
		if err != nil {
			continue
		}
		// Stock parses catalog entries before sending them; only raw presets are verbatim.
		parsed, err := decodeOrderedNodeJSON(body)
		if err != nil {
			continue
		}
		encoded, err := marshalOrderedNodeJSON(parsed)
		if err != nil {
			continue
		}
		values = append(values, json.RawMessage(encoded))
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
