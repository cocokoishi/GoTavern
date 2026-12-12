package server

// Pinned /api/chats/search and /api/chats/recent, plus the chats-local
// getChatInfo variant they need (additional data and a match function).
//
// Host-dependence notes:
//  - both routes enumerate directories with fs.readdirSync, whose order differs
//    between NTFS and ext4, so the recorded result arrays are sorted and the
//    routes' own ordering is pinned only through seeded, distinct mtimes;
//  - /recent orders by mtime, so every seeded chat file has a distinct mtime
//    and the order is a real assertion rather than a tie broken by insertion
//    order;
//  - /import names its files with humanizedDateTime(), recorded as a marker.

import (
	"encoding/json"
	"math"
	"net/http"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"unicode/utf16"
	"unicode/utf8"

	"github.com/cocokoishi/gotavern/internal/httpx"
	"golang.org/x/text/cases"
	"golang.org/x/text/language"
)

// The file read is scanChatSummary (chatsummary.go), shared with /api/characters/chats.
// Pinned asks whether every fragment exists somewhere in messages seen so far. Once a fragment matches,
// it cannot become unmatched. Track only the outstanding terms instead of retaining and rescanning old text.
type chatSearchQuery struct {
	fragments []string
}

// pinnedChatInfo ports chats.js getChatInfo, including the additionalData spread and optional search.
func pinnedChatInfo(pathToFile string, additionalData *orderedNodeJSON, withMetadata bool, query *chatSearchQuery) (orderedNodeJSON, error) {
	hasAnyMatch := false
	var onLine func(lineIndex int, line []byte)
	if query != nil {
		// This is private to one file: different chats cannot satisfy each other's terms.
		pending := append([]string(nil), query.fragments...)
		onLine = func(lineIndex int, line []byte) {
			if hasAnyMatch || lineIndex == 0 {
				return
			}
			parsed, err := decodeChatSummaryJSONLine(line)
			if err != nil {
				return
			}
			if len(pending) != 0 {
				// Stock appends mes || '' and searches String(value). Only
				// coerce truthy non-strings: missing, null, false and zero
				// must not add literal search terms to the archive.
				value := nodeGet(parsed, "mes")
				message, ok := value.stringValue()
				if !ok && jsTruthy(value) {
					message = searchJSString(value)
				}
				lower := chatSearchLower(message)
				unmatched := pending[:0]
				for _, fragment := range pending {
					if !strings.Contains(lower, fragment) {
						unmatched = append(unmatched, fragment)
					}
				}
				pending = unmatched
			}
			hasAnyMatch = len(pending) == 0
		}
	}

	summary, err := scanChatSummary(pathToFile, withMetadata, onLine)
	if err != nil {
		return orderedNodeJSON{}, err
	}
	if summary.vanished {
		return chatVanishedObject(), nil
	}
	chatData := newChatSummaryData(pathToFile, summary)
	if additionalData != nil && additionalData.kind == 'o' {
		for _, entry := range additionalData.object {
			chatData.setMember(entry.key, entry.value)
		}
	}
	if summary.size == 0 {
		return chatData, nil
	}
	applyChatSummaryMetadata(&chatData, summary)
	if finishChatSummary(&chatData, summary) {
		// pinned assigns `match` only inside the last-line handler; the empty-chat and empty-last-line returns
		// above leave it false, even when no matcher is in play.
		chatData.setMember("match", nodeBool(query == nil || hasAnyMatch))
	}
	return chatData, nil
}

// Pinned's substring counts UTF-16 code units, not UTF-8 bytes or runes.
const nodeChatPreviewSplitKind = 'p'

type chatPreviewSplit struct {
	low  uint16
	tail string
}

const chatPreviewUnits = 400

// getPreviewMessage returns a short typed value unchanged. For a
// non-string whose length exceeds 400, stock tries .substring and the
// search route catches the failure. Only matched files reach this step.
func chatSearchPreview(message orderedNodeJSON) (orderedNodeJSON, bool) {
	if text, ok := message.stringValue(); ok {
		return pinnedPreviewMessage(text), true
	}
	if !jsTruthy(message) {
		return nodeString(""), true
	}
	if len(message.array) > chatPreviewUnits || pinnedJSToNumber(nodeGet(message, "length")) > chatPreviewUnits {
		return nodeUndefined(), false
	}
	return message, true
}

func pinnedPreviewMessage(lastMessage string) orderedNodeJSON {
	const maxUnits = chatPreviewUnits
	if len(lastMessage) <= maxUnits {
		return nodeString(lastMessage)
	}
	start, units := len(lastMessage), 0
	for start > 0 {
		if units == maxUnits {
			return nodeString("..." + lastMessage[start:])
		}
		r, width := utf8.DecodeLastRuneInString(lastMessage[:start])
		if r > 0xffff {
			if units == maxUnits-1 {
				_, low := utf16.EncodeRune(r)
				return orderedNodeJSON{kind: nodeChatPreviewSplitKind, scalar: chatPreviewSplit{
					low: uint16(low), tail: lastMessage[start:],
				}}
			}
			units++
		}
		start -= width
		units++
	}
	return nodeString(lastMessage)
}

// pinnedSearchMatcher ports the /search hasTextMatch closure.
func pinnedSearchMatcher(fragments []string) func([]string) bool {
	return func(texts []string) bool {
		if len(fragments) == 0 {
			return true
		}
		for _, fragment := range fragments {
			found := false
			for _, text := range texts {
				if strings.Contains(chatSearchLower(text), fragment) {
					found = true
					break
				}
			}
			if !found {
				return false
			}
		}
		return true
	}
}

// String.prototype.toLowerCase applies full Unicode mappings, including contextual
// final sigma and the multi-code-point lowercase of dotted I. Plain strings.ToLower
// only applies one-rune mappings. Keep the cheaper ASCII path for common histories.
func chatSearchLower(text string) string {
	for i := range len(text) {
		if text[i] >= utf8.RuneSelf {
			return cases.Lower(language.Und).String(text)
		}
	}
	return strings.ToLower(text)
}

func (runtime *accountRuntime) serveChatsSearch(w http.ResponseWriter, request *http.Request) {
	account, ok := runtime.settingsRequestAccount(w, request)
	if !ok {
		return
	}
	input, valid := readFilesUploadBody(request)
	if !valid {
		httpx.WriteStatusText(w, http.StatusBadRequest)
		return
	}
	if rawAvatarURL, exists := input["avatar_url"]; exists {
		if value, err := decodeOrderedNodeJSON(rawAvatarURL); err == nil && pinnedAvatarURLRejected(value) {
			httpx.WriteStatusText(w, http.StatusBadRequest)
			return
		}
	}
	directories, ok := runtime.pinnedChatsDirectories(account)
	if !ok {
		respondJSON(w, http.StatusInternalServerError, map[string]string{"error": "Search failed"})
		return
	}
	chatFiles := make([]string, 0, 8)
	groupID := mustDecodeMember(input, "group_id")
	if jsTruthy(groupID) {
		groupFiles, err := os.ReadDir(directories["groups"])
		if err != nil {
			groupFiles = nil
		}
		found := false
		var targetGroup orderedNodeJSON
		for _, entry := range groupFiles {
			if nodePathExt(entry.Name()) != ".json" {
				continue
			}
			contents, err := os.ReadFile(filepath.Join(directories["groups"], entry.Name()))
			if err != nil {
				continue
			}
			parsed, err := decodeOrderedNodeJSON(contents)
			if err != nil {
				continue
			}
			if jsStrictEquals(nodeGet(parsed, "id"), groupID) {
				targetGroup = parsed
				found = true
				break
			}
		}
		if !found {
			respondCharacterJSON(w, http.StatusOK, nodeArray())
			return
		}
		chats := nodeGet(targetGroup, "chats")
		if chats.kind != 'a' {
			respondCharacterJSON(w, http.StatusOK, nodeArray())
			return
		}
		for _, chat := range chats.array {
			chatID, ok := pinnedGroupChatReference(chat)
			if !ok {
				continue
			}
			candidate := filepath.Join(directories["groupChats"], chatID+".jsonl")
			if _, err := os.Stat(candidate); err == nil {
				chatFiles = append(chatFiles, candidate)
			}
		}
	} else {
		avatarURL, validAvatar := mustDecodeMember(input, "avatar_url").stringValue()
		if !validAvatar {
			respondJSON(w, http.StatusInternalServerError, map[string]string{"error": "Search failed"})
			return
		}
		characterName := pinnedReplaceFirst(avatarURL, ".png", "")
		directoryPath := filepath.Join(directories["chats"], characterName)
		entries, err := os.ReadDir(directoryPath)
		if err != nil {
			respondCharacterJSON(w, http.StatusOK, nodeArray())
			return
		}
		for _, entry := range entries {
			if nodePathExt(entry.Name()) != ".jsonl" {
				continue
			}
			chatFiles = append(chatFiles, filepath.Join(directoryPath, entry.Name()))
		}
	}

	// Pinned resolves the group/character directory before calling query.trim().
	// A falsy value means no query; a truthy non-string fails rather than being stringified.
	query := mustDecodeMember(input, "query")
	var fragments []string
	var searchQuery *chatSearchQuery
	if jsTruthy(query) {
		text, validQuery := query.stringValue()
		if !validQuery {
			respondJSON(w, http.StatusInternalServerError, map[string]string{"error": "Search failed"})
			return
		}
		fragments = strings.FieldsFunc(chatSearchLower(text), isECMAScriptWhitespace)
		searchQuery = &chatSearchQuery{fragments: fragments}
	}
	hasTextMatch := pinnedSearchMatcher(fragments)

	results := make([]orderedNodeJSON, 0, len(chatFiles))
	for _, chatFile := range chatFiles {
		chatInfo, err := pinnedChatInfo(chatFile, nil, false, searchQuery)
		if err != nil {
			respondJSON(w, http.StatusInternalServerError, map[string]string{"error": "Search failed"})
			return
		}
		fileID, _ := nodeGet(chatInfo, "file_id").stringValue()
		hasMatch := jsTruthy(nodeGet(chatInfo, "match")) || hasTextMatch([]string{fileID})
		if !jsTruthy(nodeGet(chatInfo, "file_name")) {
			continue
		}
		chatItems, _ := jsNumber(nodeGet(chatInfo, "chat_items"))
		if jsTruthy(query) && chatItems == 0 && !hasMatch {
			continue
		}
		if !jsTruthy(query) || hasMatch {
			preview, ok := chatSearchPreview(nodeGet(chatInfo, "mes"))
			if !ok {
				respondJSON(w, http.StatusInternalServerError, map[string]string{"error": "Search failed"})
				return
			}
			result := nodeObject()
			result.setMember("file_name", nodeString(fileID))
			result.setMember("file_size", nodeGet(chatInfo, "file_size"))
			result.setMember("message_count", nodeNumber(chatItems))
			result.setMember("last_mes", nodeGet(chatInfo, "last_mes"))
			result.setMember("preview_message", preview)
			results = append(results, result)
		}
	}
	respondCharacterJSON(w, http.StatusOK, nodeArray(results...))
}

// Old group documents can store chat IDs as JSON numbers. Pinned reads those through a
// template literal, so 731 refers to 731.jsonl just as the string "731" does.
func pinnedGroupChatReference(value orderedNodeJSON) (string, bool) {
	if value.kind == 'v' {
		text, err := characterString(value)
		return text, err == nil
	}
	return value.stringValue()
}

// mustDecodeMember decodes one request member, returning undefined when absent.
func mustDecodeMember(input map[string]json.RawMessage, key string) orderedNodeJSON {
	raw, exists := input[key]
	if !exists {
		return nodeUndefined()
	}
	value, err := decodeOrderedNodeJSON(raw)
	if err != nil {
		return nodeUndefined()
	}
	return value
}

// sortCharactersByMtimeDesc is the /recent ordering: pinned entries first, then
// newest mtime first. Pinned Node uses Array.prototype.sort, which is stable, so
// equal mtimes would keep the collectors' nondeterministic insertion order; the
// oracle seeds distinct mtimes so the order is a real assertion.
func sortRecentChats(entries []orderedNodeJSON, isPinned func(orderedNodeJSON) bool) {
	sort.SliceStable(entries, func(left, right int) bool {
		leftPinned := isPinned(entries[left])
		rightPinned := isPinned(entries[right])
		if leftPinned != rightPinned {
			return leftPinned
		}
		leftMtime, _ := jsNumber(nodeGet(entries[left], "mtime"))
		rightMtime, _ := jsNumber(nodeGet(entries[right], "mtime"))
		return leftMtime > rightMtime
	})
}

func (runtime *accountRuntime) serveChatsRecent(w http.ResponseWriter, request *http.Request) {
	account, ok := runtime.settingsRequestAccount(w, request)
	if !ok {
		return
	}
	input, valid := readFilesUploadBody(request)
	if !valid {
		httpx.WriteStatusText(w, http.StatusBadRequest)
		return
	}
	directories, ok := runtime.pinnedChatsDirectories(account)
	if !ok {
		httpx.WriteStatusText(w, http.StatusInternalServerError)
		return
	}
	pinnedChats := nodeArray()
	if raw, exists := input["pinned"]; exists {
		if value, err := decodeOrderedNodeJSON(raw); err == nil && value.kind == 'a' {
			pinnedChats = value
		}
	}
	withMetadata := jsTruthy(mustDecodeMember(input, "metadata"))

	collected := make([]orderedNodeJSON, 0, 8)
	// getCharacterChatFiles
	if entries, err := os.ReadDir(directories["characters"]); err == nil {
		for _, entry := range entries {
			if !entry.Type().IsRegular() || nodePathExt(entry.Name()) != ".png" {
				continue
			}
			chatsDirectory := pinnedReplaceFirst(entry.Name(), ".png", "")
			pathToChats := filepath.Join(directories["chats"], chatsDirectory)
			info, err := os.Stat(pathToChats)
			if err != nil || !info.IsDir() {
				continue
			}
			chatEntries, err := os.ReadDir(pathToChats)
			if err != nil {
				continue
			}
			for _, chatEntry := range chatEntries {
				if nodePathExt(chatEntry.Name()) != ".jsonl" {
					continue
				}
				filePath := filepath.Join(pathToChats, chatEntry.Name())
				stats, err := os.Stat(filePath)
				if err != nil {
					continue
				}
				file := nodeObject()
				file.setMember("pngFile", nodeString(entry.Name()))
				file.setMember("filePath", nodeString(filePath))
				file.setMember("mtime", nodeNumber(float64(stats.ModTime().UnixNano())/1e6))
				collected = append(collected, file)
			}
		}
	}
	// getGroupChatFiles
	if entries, err := os.ReadDir(directories["groups"]); err == nil {
		for _, entry := range entries {
			if !entry.Type().IsRegular() || nodePathExt(entry.Name()) != ".json" {
				continue
			}
			contents, err := os.ReadFile(filepath.Join(directories["groups"], entry.Name()))
			if err != nil {
				continue
			}
			groupData, err := decodeOrderedNodeJSON(contents)
			if err != nil {
				continue
			}
			chats := nodeGet(groupData, "chats")
			if chats.kind != 'a' {
				continue
			}
			for _, chat := range chats.array {
				chatID, ok := pinnedGroupChatReference(chat)
				if !ok {
					continue
				}
				filePath := filepath.Join(directories["groupChats"], chatID+".jsonl")
				stats, err := os.Stat(filePath)
				if err != nil {
					continue
				}
				file := nodeObject()
				file.setMember("groupId", nodeGet(groupData, "id"))
				file.setMember("filePath", nodeString(filePath))
				file.setMember("mtime", nodeNumber(float64(stats.ModTime().UnixNano())/1e6))
				collected = append(collected, file)
			}
		}
	}
	// getRootChatFiles
	if entries, err := os.ReadDir(directories["chats"]); err == nil {
		for _, entry := range entries {
			if !entry.Type().IsRegular() || nodePathExt(entry.Name()) != ".jsonl" {
				continue
			}
			filePath := filepath.Join(directories["chats"], entry.Name())
			stats, err := os.Stat(filePath)
			if err != nil {
				continue
			}
			file := nodeObject()
			file.setMember("filePath", nodeString(filePath))
			file.setMember("mtime", nodeNumber(float64(stats.ModTime().UnixNano())/1e6))
			collected = append(collected, file)
		}
	}

	isPinned := func(file orderedNodeJSON) bool {
		base := filepath.Base(jsTemplateString(nodeGet(file, "filePath")))
		for _, pinned := range pinnedChats.array {
			if name, _ := nodeGet(pinned, "file_name").stringValue(); name != base {
				continue
			}
			avatar := nodeGet(pinned, "avatar")
			group := nodeGet(pinned, "group")
			pngFile := nodeGet(file, "pngFile")
			groupId := nodeGet(file, "groupId")
			if jsTruthy(avatar) && jsTruthy(pngFile) && jsStrictEquals(avatar, pngFile) {
				return true
			}
			if jsTruthy(group) && jsTruthy(groupId) && jsStrictEquals(group, groupId) {
				return true
			}
		}
		return false
	}
	sortRecentChats(collected, isPinned)

	// Pinned calls parseInt before adding the pin count; NaN propagates into
	// Array.slice as zero. Negative end indices count from the back.
	max := mustDecodeMember(input, "max")
	limit := float64(len(collected))
	if !max.isUndefined() && !max.isNull() {
		limit = parseJavaScriptInt(max) + float64(len(pinnedChats.array))
	}
	switch {
	case math.IsNaN(limit):
		limit = 0
	case limit < 0:
		limit = math.Max(0, float64(len(collected))+limit)
	}
	if limit < float64(len(collected)) {
		collected = collected[:int(limit)]
	}

	results := make([]orderedNodeJSON, 0, len(collected))
	for _, file := range collected {
		additional := nodeObject()
		filePath, _ := nodeGet(file, "filePath").stringValue()
		if jsTruthy(nodeGet(file, "groupId")) {
			additional.setMember("group", nodeGet(file, "groupId"))
		} else {
			additional.setMember("avatar", nodeGet(file, "pngFile"))
		}
		chatInfo, err := pinnedChatInfo(filePath, &additional, withMetadata, nil)
		if err != nil {
			continue
		}
		if jsTruthy(nodeGet(chatInfo, "file_name")) {
			results = append(results, chatInfo)
		}
	}
	respondCharacterJSON(w, http.StatusOK, nodeArray(results...))
}

// jsStrictEquals ports JavaScript `===` for JSON-decoded values.
func jsStrictEquals(left, right orderedNodeJSON) bool {
	if left.kind != right.kind {
		return false
	}
	switch left.kind {
	case nodeUndefinedKind, 'n':
		return true
	case 's':
		leftText, leftOK := left.scalar.(string)
		rightText, rightOK := right.scalar.(string)
		return leftOK && rightOK && leftText == rightText
	case 'b':
		leftBool, leftOK := left.scalar.(bool)
		rightBool, rightOK := right.scalar.(bool)
		return leftOK && rightOK && leftBool == rightBool
	case 'v':
		leftNumber, leftOK := left.scalar.(float64)
		rightNumber, rightOK := right.scalar.(float64)
		return leftOK && rightOK && leftNumber == rightNumber
	case 'h':
		leftUnit, leftOK := left.scalar.(uint16)
		rightUnit, rightOK := right.scalar.(uint16)
		return leftOK && rightOK && leftUnit == rightUnit
	default:
		return false
	}
}
