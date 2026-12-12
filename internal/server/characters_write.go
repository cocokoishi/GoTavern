package server

// Pinned character write routes: create, rename, edit, edit-avatar,
// edit-attribute, merge-attributes, delete, duplicate and export.

import (
	"bytes"
	"errors"
	"fmt"
	"github.com/cocokoishi/gotavern/internal/httpx"
	"image"
	"image/draw"
	"image/png"
	"math"
	"net/http"
	"os"
	"path/filepath"
	"strconv"
	"strings"

	"github.com/cocokoishi/gotavern/internal/startup"
	"github.com/cocokoishi/gotavern/upstream"
	xdraw "golang.org/x/image/draw"
)

// avatarCrop mirrors the pinned Crop typedef.
type avatarCrop struct {
	x          float64
	y          float64
	width      float64
	height     float64
	wantResize bool
}

// parseAvatarCrop mirrors `tryParse(request.query.crop)` plus the numeric guard
// inside applyAvatarCropResize. A non-object or partially numeric crop is
// ignored, matching the pinned typeof checks.
func parseAvatarCrop(query string) *avatarCrop {
	if query == "" {
		return nil
	}
	parsed, err := decodeOrderedNodeJSON([]byte(query))
	if err != nil || parsed.kind != 'o' {
		return nil
	}
	fields := make([]float64, 0, 4)
	for _, key := range []string{"x", "y", "width", "height"} {
		value, exists := parsed.member(key)
		if !exists || value.kind != 'v' {
			return nil
		}
		number, ok := value.scalar.(float64)
		if !ok {
			return nil
		}
		fields = append(fields, number)
	}
	return &avatarCrop{
		x: fields[0], y: fields[1], width: fields[2], height: fields[3],
		wantResize: jsTruthy(nodeGet(parsed, "want_resize")),
	}
}

// cardImageBytes reproduces the pinned getInputImage/tryReadImage selection.
//
// The pinned code decodes and re-encodes every image through Jimp. GoTavern
// keeps the source bytes when no crop applies (identical pixels, different PNG
// encoder) and decodes for an explicit crop or a non-PNG upload.
func cardImageBytes(sourcePath string, crop *avatarCrop) []byte {
	raw, err := os.ReadFile(sourcePath)
	if err != nil {
		return defaultAvatarBytes()
	}
	// The card chunk writer requires PNG. Preserve uncropped PNG/APNG
	// chunks verbatim. Other formats need the same PNG conversion as JPEG,
	// even when the UI uploads their bytes under the name "avatar.png".
	if crop == nil && bytes.HasPrefix(raw, []byte("\x89PNG\r\n\x1a\n")) {
		return raw
	}
	if encoded, ok := reencodeImage(raw, crop); ok {
		return encoded
	}
	return raw
}

func defaultAvatarBytes() []byte {
	body, err := upstream.Assets.ReadFile("default/content/default_avatar.png")
	if err != nil {
		body, _ = upstream.Assets.ReadFile(defaultAvatarAsset)
	}
	return body
}

// reencodeImage decodes the image, applies the pinned crop/cover geometry and
// re-encodes it as PNG.
func reencodeImage(raw []byte, crop *avatarCrop) ([]byte, bool) {
	decoded, format, err := image.Decode(bytes.NewReader(raw))
	if err != nil {
		return nil, false
	}
	current := avatarPixels(decoded, format)
	finalWidth := current.Bounds().Dx()
	finalHeight := current.Bounds().Dy()
	if crop != nil {
		cropped, ok := cropImage(current, crop)
		if !ok {
			return nil, false
		}
		current = cropped
		if crop.wantResize {
			finalWidth = avatarWidth
			finalHeight = avatarHeight
		} else {
			finalWidth = int(crop.width)
			finalHeight = int(crop.height)
		}
	}
	current = coverImage(current, finalWidth, finalHeight)
	var buffer bytes.Buffer
	if err := png.Encode(&buffer, current); err != nil {
		return nil, false
	}
	return buffer.Bytes(), true
}

// avatarPixels keeps the normal Go conversion for JPEG and for every
// non-WebP input. The Go lossy WebP decoder exposes VP8 video-range 4:2:0
// samples. Treating them as full-range JPEG YCbCr raises black to gray
// and sampling the nearest chroma block displaces color at sharp edges.
func avatarPixels(source image.Image, format string) *image.NRGBA {
	if format != "webp" {
		return toNRGBA(source)
	}
	var planes *image.YCbCr
	var alpha *image.NYCbCrA
	switch img := source.(type) {
	case *image.YCbCr:
		planes = img
	case *image.NYCbCrA:
		planes, alpha = &img.YCbCr, img
	default:
		return toNRGBA(source) // lossless WebP already has unassociated RGBA
	}
	if planes.Rect.Min != (image.Point{}) || planes.SubsampleRatio != image.YCbCrSubsampleRatio420 {
		return toNRGBA(source)
	}

	// Chroma is centered on each 2x2 luma block. The neighbor contributes
	// one quarter along each axis; replicate the border and round only once.
	neighbor := func(pixel, size int) int {
		if pixel%2 == 0 {
			return max(pixel/2-1, 0)
		}
		return min(pixel/2+1, (size-1)/2)
	}
	dst := image.NewNRGBA(planes.Rect)
	width, height := planes.Rect.Dx(), planes.Rect.Dy()
	for y := 0; y < height; y++ {
		row := y / 2 * planes.CStride
		other := neighbor(y, height) * planes.CStride
		for x := 0; x < width; x++ {
			col, next := x/2, neighbor(x, width)
			interpolate := func(p []byte) int {
				center := int(p[row+col])
				edges := int(p[other+col]) + int(p[row+next])
				return (9*center + 3*edges + int(p[other+next]) + 8) >> 4
			}
			cb, cr := interpolate(planes.Cb), interpolate(planes.Cr)
			// Limited-range BT.601, using the same fixed-point coefficients
			// and rounding as the pinned Jimp WebP codec. Formula reference:
			// https://github.com/webmproject/libwebp/blob/main/src/dsp/yuv.h
			luma := int(planes.Y[planes.YOffset(x, y)]) * 19077 >> 8
			clip := func(v int) byte { return byte(min(255, max(0, v>>6))) }
			rgba := dst.Pix[dst.PixOffset(x, y):][:4]
			rgba[0] = clip(luma + (26149 * cr >> 8) - 14234)
			rgba[1] = clip(luma - (6419 * cb >> 8) - (13320 * cr >> 8) + 8708)
			rgba[2] = clip(luma + (33050 * cb >> 8) - 17685)
			rgba[3] = 255
			if alpha != nil {
				rgba[3] = alpha.A[alpha.AOffset(x, y)]
			}
		}
	}
	return dst
}

func toNRGBA(source image.Image) *image.NRGBA {
	if existing, ok := source.(*image.NRGBA); ok && existing.Bounds().Min == (image.Point{}) {
		return existing
	}
	bounds := source.Bounds()
	target := image.NewNRGBA(image.Rect(0, 0, bounds.Dx(), bounds.Dy()))
	draw.Draw(target, target.Bounds(), source, bounds.Min, draw.Src)
	return target
}

func cropImage(source *image.NRGBA, crop *avatarCrop) (*image.NRGBA, bool) {
	x := int(math.Round(crop.x))
	y := int(math.Round(crop.y))
	width := int(math.Round(crop.width))
	height := int(math.Round(crop.height))
	if width <= 0 || height <= 0 {
		return nil, false
	}
	target := image.NewNRGBA(image.Rect(0, 0, width, height))
	draw.Draw(target, target.Bounds(), source, image.Point{X: x, Y: y}, draw.Src)
	return target, true
}

// coverImage mirrors Jimp's cover(): scale so the image covers the target box,
// then center-crop to the exact size.
func coverImage(source *image.NRGBA, width, height int) *image.NRGBA {
	if width <= 0 || height <= 0 {
		return source
	}
	sourceWidth := source.Bounds().Dx()
	sourceHeight := source.Bounds().Dy()
	if sourceWidth == width && sourceHeight == height {
		return source
	}
	scale := math.Max(float64(width)/float64(sourceWidth), float64(height)/float64(sourceHeight))
	scaledWidth := int(math.Ceil(float64(sourceWidth) * scale))
	scaledHeight := int(math.Ceil(float64(sourceHeight) * scale))
	scaled := image.NewNRGBA(image.Rect(0, 0, scaledWidth, scaledHeight))
	xdraw.BiLinear.Scale(scaled, scaled.Bounds(), source, source.Bounds(), xdraw.Src, nil)
	target := image.NewNRGBA(image.Rect(0, 0, width, height))
	offsetX := (scaledWidth - width) / 2
	offsetY := (scaledHeight - height) / 2
	draw.Draw(target, target.Bounds(), scaled, image.Point{X: offsetX, Y: offsetY}, draw.Src)
	return target
}

// writeCharacterCard atomically replaces one character PNG under the shared
// per-user content lock.
func writeCharacterCard(dataRoot, handle, outputName string, imageBytes []byte, data string) error {
	output, err := writePngCard(imageBytes, data)
	if err != nil {
		return err
	}
	relativePath := filepath.Join("characters", outputName+".png")
	return startup.UpdateUserContentFile(dataRoot, handle, relativePath, func([]byte) ([]byte, error) {
		return output, nil
	})
}

// jsTemplateString mirrors `${value}` interpolation for JSON values.
func jsTemplateString(value orderedNodeJSON) string {
	text, err := characterString(value)
	if err != nil {
		return "[object Object]"
	}
	return text
}

// sanitizeCharacterName applies the pinned sanitize-filename call.
func sanitizeCharacterName(value orderedNodeJSON) (string, error) {
	text, ok := value.stringValue()
	if !ok {
		return "", errors.New("Input must be string")
	}
	return startup.SanitizeUserFilename(text), nil
}

func (runtime *accountRuntime) serveCharactersCreate(w http.ResponseWriter, request *http.Request) {
	account, ok := runtime.settingsRequestAccount(w, request)
	if !ok {
		return
	}
	parsed, err := runtime.readCharactersRequest(request)
	if err != nil {
		httpx.WriteStatusText(w, http.StatusBadRequest)
		return
	}
	directories, ok := runtime.charactersDirectories(account)
	if !ok {
		httpx.WriteStatusText(w, http.StatusInternalServerError)
		return
	}
	body := parsed.body
	chName, err := sanitizeCharacterName(nodeGet(body, "ch_name"))
	if err != nil {
		httpx.WriteStatusText(w, http.StatusInternalServerError)
		return
	}
	nodeSet(&body, []string{"ch_name"}, nodeString(chName))

	char := charaFormatData(body, directories)
	encoded, err := marshalCharacterJSON(char)
	if err != nil {
		httpx.WriteStatusText(w, http.StatusInternalServerError)
		return
	}

	internalName := ""
	if fileName := nodeGet(body, "file_name"); jsTruthy(fileName) {
		text, ok := fileName.stringValue()
		if !ok {
			// path.join rejects the non-string name before the outer catch.
			httpx.WriteStatusText(w, http.StatusInternalServerError)
			return
		}
		internalName = text
	} else {
		internalName, err = getPngName(nodeString(chName), directories)
		if err != nil {
			httpx.WriteStatusText(w, http.StatusInternalServerError)
			return
		}
	}
	avatarName := internalName + ".png"
	chatsPath := filepath.Join(directories["chats"], internalName)
	if _, err := os.Stat(chatsPath); err != nil {
		if err := os.Mkdir(chatsPath, 0o777); err != nil {
			httpx.WriteStatusText(w, http.StatusInternalServerError)
			return
		}
	}

	var imageBytes []byte
	if parsed.stagedPath == "" {
		imageBytes = defaultAvatarBytes()
	} else {
		imageBytes = cardImageBytes(parsed.stagedPath, parseAvatarCrop(request.URL.Query().Get("crop")))
		removeStagedCharacterUpload(parsed.stagedPath)
	}
	_ = writeCharacterCard(runtime.options.DataRoot, account.string("handle"), internalName, imageBytes, string(encoded))
	respondText(w, http.StatusOK, "text/html; charset=utf-8", avatarName)
}

func (runtime *accountRuntime) serveCharactersRename(w http.ResponseWriter, request *http.Request) {
	account, ok := runtime.settingsRequestAccount(w, request)
	if !ok {
		return
	}
	parsed, err := runtime.readCharactersRequest(request)
	if err != nil {
		httpx.WriteStatusText(w, http.StatusBadRequest)
		return
	}
	body := parsed.body
	if !validateCharactersFilenameField(w, body, "avatar_url") {
		return
	}
	if !jsTruthy(nodeGet(body, "avatar_url")) || !jsTruthy(nodeGet(body, "new_name")) {
		httpx.WriteStatusText(w, http.StatusBadRequest)
		return
	}
	directories, ok := runtime.charactersDirectories(account)
	if !ok {
		httpx.WriteStatusText(w, http.StatusInternalServerError)
		return
	}
	oldAvatarName, isString := nodeGet(body, "avatar_url").stringValue()
	if !isString {
		httpx.WriteStatusText(w, http.StatusInternalServerError)
		return
	}
	newName, err := sanitizeCharacterName(nodeGet(body, "new_name"))
	if err != nil {
		httpx.WriteStatusText(w, http.StatusInternalServerError)
		return
	}
	oldInternalName := strings.TrimSuffix(oldAvatarName, nodePathExt(oldAvatarName))
	newInternalName, err := getPngName(nodeString(newName), directories)
	if err != nil {
		httpx.WriteStatusText(w, http.StatusInternalServerError)
		return
	}
	newAvatarName := newInternalName + ".png"
	oldAvatarPath := filepath.Join(directories["characters"], oldAvatarName)
	oldChatsPath := filepath.Join(directories["chats"], oldInternalName)
	newChatsPath := filepath.Join(directories["chats"], newInternalName)

	rawOldData, exists := readCharacterData(oldAvatarPath)
	if !exists {
		httpx.WriteStatusText(w, http.StatusInternalServerError)
		return
	}
	parsedCard, err := decodeOrderedNodeJSON([]byte(rawOldData))
	if err != nil {
		httpx.WriteStatusText(w, http.StatusInternalServerError)
		return
	}
	oldData := getCharaCardV2(parsedCard, directories, true)
	nodeSet(&oldData, []string{"data", "name"}, nodeString(newName))
	nodeSet(&oldData, []string{"name"}, nodeString(newName))
	newData, err := marshalCharacterJSON(oldData)
	if err != nil {
		httpx.WriteStatusText(w, http.StatusInternalServerError)
		return
	}

	if _, err := os.Stat(oldChatsPath); err == nil {
		if _, destErr := os.Stat(newChatsPath); destErr != nil {
			// Atomic on purpose: a partial tree here is not merely untidy, it makes the next
			// rename attempt skip the copy and delete the complete original (see the function).
			if err := copyDirectoryAtomically(oldChatsPath, newChatsPath); err != nil {
				httpx.WriteStatusText(w, http.StatusInternalServerError)
				return
			}
			if err := os.RemoveAll(oldChatsPath); err != nil {
				httpx.WriteStatusText(w, http.StatusInternalServerError)
				return
			}
		}
	}

	if err := writeCharacterCard(runtime.options.DataRoot, account.string("handle"), newInternalName, cardImageBytes(oldAvatarPath, nil), string(newData)); err != nil {
		httpx.WriteStatusText(w, http.StatusInternalServerError)
		return
	}
	if _, err := startup.DeleteUserFile(runtime.options.DataRoot, account.string("handle"), filepath.Join("characters", oldAvatarName)); err != nil {
		httpx.WriteStatusText(w, http.StatusInternalServerError)
		return
	}
	response := nodeObject()
	response.setMember("avatar", nodeString(newAvatarName))
	respondCharacterJSON(w, http.StatusOK, response)
}

func (runtime *accountRuntime) serveCharactersEdit(w http.ResponseWriter, request *http.Request) {
	account, ok := runtime.settingsRequestAccount(w, request)
	if !ok {
		return
	}
	parsed, err := runtime.readCharactersRequest(request)
	if err != nil {
		httpx.WriteStatusText(w, http.StatusBadRequest)
		return
	}
	body := parsed.body
	if !validateCharactersFilenameField(w, body, "avatar_url") {
		return
	}
	if !validCharacterEditName(w, body) {
		return
	}
	directories, ok := runtime.charactersDirectories(account)
	if !ok {
		httpx.WriteStatusText(w, http.StatusInternalServerError)
		return
	}
	char := charaFormatData(body, directories)
	nodeSet(&char, []string{"chat"}, nodeGet(body, "chat"))
	nodeSet(&char, []string{"create_date"}, nodeGet(body, "create_date"))
	encoded, err := marshalCharacterJSON(char)
	if err != nil {
		httpx.WriteStatusText(w, http.StatusInternalServerError)
		return
	}
	avatarURL, isString := nodeGet(body, "avatar_url").stringValue()
	if !isString {
		httpx.WriteStatusText(w, http.StatusInternalServerError)
		return
	}
	targetFile := strings.Replace(avatarURL, ".png", "", 1)
	var imageBytes []byte
	if parsed.stagedPath == "" {
		imageBytes = cardImageBytes(filepath.Join(directories["characters"], avatarURL), nil)
	} else {
		imageBytes = cardImageBytes(parsed.stagedPath, parseAvatarCrop(request.URL.Query().Get("crop")))
		removeStagedCharacterUpload(parsed.stagedPath)
	}
	if err := writeCharacterCard(runtime.options.DataRoot, account.string("handle"), targetFile, imageBytes, string(encoded)); err != nil {
		httpx.WriteStatusText(w, http.StatusInternalServerError)
		return
	}
	// characters.js:1127-1132 — only the `request.file` branch replaces the avatar image, and pinned
	// invalidates the cached avatar thumbnail there; the cache buster is the browser half of the same
	// intent. Both are skipped when no file was uploaded, so an ordinary text edit does not touch the
	// thumbnail.
	if parsed.stagedPath != "" {
		invalidateCharacterThumbnail(directories, avatarURL)
		runtime.cacheBuster.bust(w, request)
	}
	httpx.WriteStatusText(w, http.StatusOK)
}

func (runtime *accountRuntime) serveCharactersEditAvatar(w http.ResponseWriter, request *http.Request) {
	account, ok := runtime.settingsRequestAccount(w, request)
	if !ok {
		return
	}
	parsed, err := runtime.readCharactersRequest(request)
	if err != nil {
		httpx.WriteStatusText(w, http.StatusBadRequest)
		return
	}
	if parsed.stagedPath == "" {
		respondText(w, http.StatusBadRequest, "text/html; charset=utf-8", "Error: no file uploaded")
		return
	}
	defer removeStagedCharacterUpload(parsed.stagedPath)
	body := parsed.body
	if !jsTruthy(nodeGet(body, "avatar_url")) {
		respondText(w, http.StatusBadRequest, "text/html; charset=utf-8", "Error: no avatar_url in request body")
		return
	}
	if !validateCharactersFilenameField(w, body, "avatar_url") {
		return
	}
	directories, ok := runtime.charactersDirectories(account)
	if !ok {
		httpx.WriteStatusText(w, http.StatusInternalServerError)
		return
	}
	avatarURL, isString := nodeGet(body, "avatar_url").stringValue()
	if !isString {
		// path.join rejects the non-string avatar before the outer catch.
		httpx.WriteStatusText(w, http.StatusInternalServerError)
		return
	}
	if _, err := os.Stat(parsed.stagedPath); err != nil {
		respondText(w, http.StatusBadRequest, "text/html; charset=utf-8", "Error: uploaded file does not exist")
		return
	}
	characterPath := filepath.Join(directories["characters"], avatarURL)
	if _, err := os.Stat(characterPath); err != nil {
		respondText(w, http.StatusBadRequest, "text/html; charset=utf-8", "Error: character file does not exist")
		return
	}
	data, err := readCharacterDataStrict(characterPath)
	if err != nil {
		// The pinned read throws for an unreadable card and the route's outer
		// catch turns that into a 500.
		httpx.WriteStatusText(w, http.StatusInternalServerError)
		return
	}
	if data == "" {
		respondText(w, http.StatusBadRequest, "text/html; charset=utf-8", "Error: failed to read character data")
		return
	}
	fileName := strings.Replace(avatarURL, ".png", "", 1)
	imageBytes := cardImageBytes(parsed.stagedPath, parseAvatarCrop(request.URL.Query().Get("crop")))
	if err := writeCharacterCard(runtime.options.DataRoot, account.string("handle"), fileName, imageBytes, data); err != nil {
		httpx.WriteStatusText(w, http.StatusInternalServerError)
		return
	}
	// characters.js:1172-1174 — "Reset images caches" (browser half) plus the cached-avatar-thumbnail
	// invalidation (server half), after the temp file is removed and before response.sendStatus(200).
	invalidateCharacterThumbnail(directories, avatarURL)
	runtime.cacheBuster.bust(w, request)
	httpx.WriteStatusText(w, http.StatusOK)
}

func (runtime *accountRuntime) serveCharactersEditAttribute(w http.ResponseWriter, request *http.Request) {
	account, ok := runtime.settingsRequestAccount(w, request)
	if !ok {
		return
	}
	parsed, err := runtime.readCharactersRequest(request)
	if err != nil {
		httpx.WriteStatusText(w, http.StatusBadRequest)
		return
	}
	body := parsed.body
	if !validateCharactersFilenameField(w, body, "avatar_url") {
		return
	}
	if !validCharacterEditName(w, body) {
		return
	}
	if field, isString := nodeGet(body, "field").stringValue(); isString && field == "json_data" {
		respondText(w, http.StatusBadRequest, "text/html; charset=utf-8", "Error: cannot edit json_data field.")
		return
	}
	directories, ok := runtime.charactersDirectories(account)
	if !ok {
		httpx.WriteStatusText(w, http.StatusInternalServerError)
		return
	}
	avatarURL, isString := nodeGet(body, "avatar_url").stringValue()
	if !isString {
		httpx.WriteStatusText(w, http.StatusInternalServerError)
		return
	}
	avatarPath := filepath.Join(directories["characters"], avatarURL)
	rawCard, exists := readCharacterData(avatarPath)
	if !exists {
		httpx.WriteStatusText(w, http.StatusInternalServerError)
		return
	}
	card, err := decodeOrderedNodeJSON([]byte(rawCard))
	if err != nil || card.kind != 'o' {
		httpx.WriteStatusText(w, http.StatusInternalServerError)
		return
	}
	field, err := characterString(nodeGet(body, "field"))
	if err != nil {
		httpx.WriteStatusText(w, http.StatusInternalServerError)
		return
	}
	data := nodeGet(card, "data")
	if data.kind != 'o' {
		httpx.WriteStatusText(w, http.StatusInternalServerError)
		return
	}
	topLevel, topExists := card.member(field)
	_, dataExists := data.member(field)
	if (!topExists || topLevel.isUndefined()) && !dataExists {
		respondText(w, http.StatusBadRequest, "text/html; charset=utf-8", "Error: invalid field.")
		return
	}
	nodeSet(&card, []string{field}, nodeGet(body, "value"))
	nodeSet(&card, []string{"data", field}, nodeGet(body, "value"))
	encoded, err := marshalCharacterJSON(card)
	if err != nil {
		httpx.WriteStatusText(w, http.StatusInternalServerError)
		return
	}
	targetFile := strings.Replace(avatarURL, ".png", "", 1)
	if err := writeCharacterCard(runtime.options.DataRoot, account.string("handle"), targetFile, cardImageBytes(avatarPath, nil), string(encoded)); err != nil {
		httpx.WriteStatusText(w, http.StatusInternalServerError)
		return
	}
	httpx.WriteStatusText(w, http.StatusOK)
}

// validCharacterEditName mirrors the pinned ch_name guard shared by /edit and
// /edit-attribute.
func validCharacterEditName(w http.ResponseWriter, body orderedNodeJSON) bool {
	chName := nodeGet(body, "ch_name")
	if text, ok := chName.stringValue(); ok {
		if text == "" || text == "." {
			respondText(w, http.StatusBadRequest, "text/html; charset=utf-8", "Error: invalid name.")
			return false
		}
		return true
	}
	if chName.isUndefined() {
		respondText(w, http.StatusBadRequest, "text/html; charset=utf-8", "Error: invalid name.")
		return false
	}
	return true
}

const characterUnsetSentinel = "__@@UNSET@@__"

// mergeCharacterUpdate mirrors pinned mergeCharacterUpdate. The returned error
// is the exception the pinned code would throw; the message is the validator
// failure it would report.
func mergeCharacterUpdate(dataRoot, handle, avatarPath, avatar string, updateData orderedNodeJSON, shouldSkip func(orderedNodeJSON) bool) (bool, string, bool, error) {
	rawCard, err := readCharacterDataStrict(avatarPath)
	if err != nil {
		return false, "", false, err
	}
	if rawCard == "" {
		return false, "Invalid character file", false, nil
	}
	character, err := decodeOrderedNodeJSON([]byte(rawCard))
	if err != nil {
		return false, "", false, err
	}
	if shouldSkip != nil && shouldSkip(character) {
		return false, "", true, nil
	}
	update := nodeCloneDeep(updateData)
	nodeUnset(&update, "json_data")
	nodeUnset(&character, "json_data")
	character = deepMerge(character, update)
	processUnsetSentinels(&character, update)
	if valid, message := validateTavernCard(character); !valid {
		return false, message, false, nil
	}
	encoded, err := marshalCharacterJSON(character)
	if err != nil {
		return false, "", false, err
	}
	target := strings.Replace(avatar, ".png", "", 1)
	if err := writeCharacterCard(dataRoot, handle, target, cardImageBytes(avatarPath, nil), string(encoded)); err != nil {
		return false, "", false, err
	}
	return true, "", false, nil
}

// processUnsetSentinels mirrors pinned processUnsetSentinels, including the
// lodash path semantics of `_.unset(target, key)`.
func processUnsetSentinels(target *orderedNodeJSON, source orderedNodeJSON) {
	if source.kind != 'o' {
		return
	}
	for _, entry := range source.object {
		if text, ok := entry.value.stringValue(); ok && text == characterUnsetSentinel {
			nodeUnset(target, strings.Split(entry.key, ".")...)
			continue
		}
		if entry.value.kind == 'o' {
			child, exists := target.member(entry.key)
			if exists && child.kind == 'o' {
				processUnsetSentinels(&child, entry.value)
				target.setMember(entry.key, child)
			}
		}
	}
}

// validateTavernCard mirrors src/validator/TavernCardValidator.js: the V1, V2
// and V3 validators run in order and the reported error comes from the last one
// that ran.
func validateTavernCard(card orderedNodeJSON) (bool, string) {
	message := ""
	if valid, detail := validateCardV1(card); valid {
		return true, ""
	} else {
		message = detail
	}
	if valid, detail := validateCardV2(card); valid {
		return true, ""
	} else if detail != "" {
		message = detail
	}
	if valid, detail := validateCardV3(card); valid {
		return true, ""
	} else if detail != "" {
		message = detail
	}
	return false, message
}

func validateCardV1(card orderedNodeJSON) (bool, string) {
	for _, field := range []string{"name", "description", "personality", "scenario", "first_mes", "mes_example"} {
		if _, exists := card.member(field); !exists {
			return false, field
		}
	}
	return true, ""
}

func validateCardV2(card orderedNodeJSON) (bool, string) {
	if spec, _ := nodeGet(card, "spec").stringValue(); spec != "chara_card_v2" {
		return false, "spec"
	}
	if version, _ := nodeGet(card, "spec_version").stringValue(); version != "2.0" {
		return false, "spec_version"
	}
	data := nodeGet(card, "data")
	if !jsTruthy(data) {
		return false, "No tavern card data found"
	}
	for _, field := range []string{"name", "description", "personality", "scenario", "first_mes", "mes_example", "creator_notes", "system_prompt", "post_history_instructions", "alternate_greetings", "tags", "creator", "character_version", "extensions"} {
		if _, exists := data.member(field); !exists {
			return false, "data." + field
		}
	}
	if nodeGet(data, "alternate_greetings").kind != 'a' || nodeGet(data, "tags").kind != 'a' {
		return false, ""
	}
	if extensions := nodeGet(data, "extensions"); extensions.kind != 'o' && extensions.kind != 'n' {
		return false, ""
	}
	if book := nodeGet(data, "character_book"); jsTruthy(book) {
		for _, field := range []string{"extensions", "entries"} {
			if _, exists := book.member(field); !exists {
				return false, "data.character_book." + field
			}
		}
		if nodeGet(book, "entries").kind != 'a' || nodeGet(book, "extensions").kind != 'o' {
			return false, ""
		}
	}
	return true, ""
}

func validateCardV3(card orderedNodeJSON) (bool, string) {
	if spec, _ := nodeGet(card, "spec").stringValue(); spec != "chara_card_v3" {
		return false, "spec"
	}
	version, ok := jsNumber(nodeGet(card, "spec_version"))
	if !ok || version < 3.0 || version >= 4.0 {
		return false, "spec_version"
	}
	data := nodeGet(card, "data")
	if !jsTruthy(data) || (data.kind != 'o' && data.kind != 'a') {
		return false, "No tavern card data found"
	}
	return true, ""
}

func (runtime *accountRuntime) serveCharactersMergeAttributes(w http.ResponseWriter, request *http.Request) {
	account, ok := runtime.settingsRequestAccount(w, request)
	if !ok {
		return
	}
	parsed, err := runtime.readCharactersRequest(request)
	if err != nil {
		httpx.WriteStatusText(w, http.StatusBadRequest)
		return
	}
	body := parsed.body
	if !validateCharactersFilenameField(w, body, "avatar") {
		return
	}
	directories, ok := runtime.charactersDirectories(account)
	if !ok {
		httpx.WriteStatusText(w, http.StatusInternalServerError)
		return
	}
	dataRoot := runtime.options.DataRoot
	handle := account.string("handle")

	if avatars := nodeGet(body, "avatars"); avatars.kind == 'a' {
		updateData := nodeGet(body, "data")
		if !updateData.isPlainObject() {
			respondJSONMessage(w, http.StatusBadRequest, "No valid update data provided.")
			return
		}
		targetAvatars := make([]string, 0, len(avatars.array))
		if len(avatars.array) > 0 {
			for _, avatar := range avatars.array {
				name, isString := avatar.stringValue()
				if !isString || forbiddenAvatarRegExp(name) || strings.ToLower(nodePathExt(name)) != ".png" {
					respondJSONMessage(w, http.StatusBadRequest, "Invalid avatar filename: "+jsTemplateString(avatar))
					return
				}
				targetAvatars = append(targetAvatars, name)
			}
		} else {
			entries, err := os.ReadDir(directories["characters"])
			if err != nil {
				httpx.WriteStatusText(w, http.StatusInternalServerError)
				return
			}
			for _, entry := range entries {
				if strings.ToLower(nodePathExt(entry.Name())) == ".png" {
					targetAvatars = append(targetAvatars, entry.Name())
				}
			}
		}
		var shouldSkip func(orderedNodeJSON) bool
		if filter := nodeGet(body, "filter"); filter.isPlainObject() {
			if path, isString := nodeGet(filter, "path").stringValue(); isString {
				shouldSkip = func(character orderedNodeJSON) bool {
					return nodeGet(character, strings.Split(path, ".")...).isUndefined()
				}
			}
		}
		updated := make([]orderedNodeJSON, 0)
		skipped := make([]orderedNodeJSON, 0)
		failed := make([]orderedNodeJSON, 0)
		for _, avatar := range targetAvatars {
			avatarPath := filepath.Join(directories["characters"], avatar)
			ok, _, wasSkipped, _ := mergeCharacterUpdate(dataRoot, handle, avatarPath, avatar, updateData, shouldSkip)
			switch {
			case ok:
				updated = append(updated, nodeString(avatar))
			case wasSkipped:
				skipped = append(skipped, nodeString(avatar))
			default:
				failed = append(failed, nodeString(avatar))
			}
		}
		response := nodeObject()
		response.setMember("updated", nodeArray(updated...))
		response.setMember("skipped", nodeArray(skipped...))
		response.setMember("failed", nodeArray(failed...))
		respondCharacterJSON(w, http.StatusOK, response)
		return
	}

	avatar, isString := nodeGet(body, "avatar").stringValue()
	if !isString {
		respondJSONError(w, http.StatusInternalServerError, "Unexpected error while saving character.", "TypeError: the path argument must be of type string")
		return
	}
	avatarPath := filepath.Join(directories["characters"], avatar)
	ok, message, _, exception := mergeCharacterUpdate(dataRoot, handle, avatarPath, avatar, body, nil)
	if ok {
		httpx.WriteStatusText(w, http.StatusOK)
		return
	}
	if exception != nil {
		respondJSONError(w, http.StatusInternalServerError, "Unexpected error while saving character.", "Error: "+exception.Error())
		return
	}
	response := nodeObject()
	response.setMember("message", nodeString("Validation failed for "+avatar))
	response.setMember("error", nodeString(message))
	respondCharacterJSON(w, http.StatusBadRequest, response)
}

func respondJSONMessage(w http.ResponseWriter, status int, message string) {
	response := nodeObject()
	response.setMember("message", nodeString(message))
	respondCharacterJSON(w, status, response)
}

func respondJSONError(w http.ResponseWriter, status int, message, detail string) {
	response := nodeObject()
	response.setMember("message", nodeString(message))
	response.setMember("error", nodeString(detail))
	respondCharacterJSON(w, status, response)
}

func (runtime *accountRuntime) serveCharactersDelete(w http.ResponseWriter, request *http.Request) {
	account, ok := runtime.settingsRequestAccount(w, request)
	if !ok {
		return
	}
	parsed, err := runtime.readCharactersRequest(request)
	if err != nil {
		httpx.WriteStatusText(w, http.StatusBadRequest)
		return
	}
	body := parsed.body
	if !validateCharactersFilenameField(w, body, "avatar_url") {
		return
	}
	if !jsTruthy(nodeGet(body, "avatar_url")) {
		httpx.WriteStatusText(w, http.StatusBadRequest)
		return
	}
	directories, ok := runtime.charactersDirectories(account)
	if !ok {
		httpx.WriteStatusText(w, http.StatusInternalServerError)
		return
	}
	avatarURL, isString := nodeGet(body, "avatar_url").stringValue()
	if !isString {
		// The pinned handler calls sanitize() outside any try block, so a
		// non-string avatar reaches the Express error handler.
		httpx.WriteStatusText(w, http.StatusInternalServerError)
		return
	}
	if avatarURL != startup.SanitizeUserFilename(avatarURL) {
		httpx.WriteStatusText(w, http.StatusForbidden)
		return
	}
	avatarPath := filepath.Join(directories["characters"], avatarURL)
	if _, err := os.Stat(avatarPath); err != nil {
		httpx.WriteStatusText(w, http.StatusBadRequest)
		return
	}
	if _, err := startup.DeleteUserFile(runtime.options.DataRoot, account.string("handle"), filepath.Join("characters", avatarURL)); err != nil {
		httpx.WriteStatusText(w, http.StatusInternalServerError)
		return
	}
	// characters.js:1431-1432 — pinned invalidates the avatar thumbnail right after unlinking the card,
	// so a card later created under the same name cannot inherit the deleted character's thumbnail.
	invalidateCharacterThumbnail(directories, avatarURL)
	dirName := strings.Replace(avatarURL, ".png", "", 1)
	if dirName == "" {
		httpx.WriteStatusText(w, http.StatusForbidden)
		return
	}
	if jsLooseEqualsTrue(nodeGet(body, "delete_chats")) {
		// The pinned route uses an unlocked recursive rm here, so GoTavern
		// reproduces that (no shared content lock is held).
		target := filepath.Join(directories["chats"], startup.SanitizeUserFilename(dirName))
		if err := os.RemoveAll(target); err != nil {
			httpx.WriteStatusText(w, http.StatusInternalServerError)
			return
		}
	}
	httpx.WriteStatusText(w, http.StatusOK)
}

// jsLooseEqualsTrue mirrors `value == true`.
func jsLooseEqualsTrue(value orderedNodeJSON) bool {
	switch value.kind {
	case 'b':
		result, _ := value.scalar.(bool)
		return result
	case 'v':
		number, _ := value.scalar.(float64)
		return number == 1
	case 's':
		text, _ := value.scalar.(string)
		if strings.TrimSpace(text) == "" {
			return false
		}
		number, ok := jsNumber(value)
		return ok && number == 1
	default:
		return false
	}
}

func (runtime *accountRuntime) serveCharactersDuplicate(w http.ResponseWriter, request *http.Request) {
	account, ok := runtime.settingsRequestAccount(w, request)
	if !ok {
		return
	}
	parsed, err := runtime.readCharactersRequest(request)
	if err != nil {
		httpx.WriteStatusText(w, http.StatusBadRequest)
		return
	}
	body := parsed.body
	if !validateCharactersFilenameField(w, body, "avatar_url") {
		return
	}
	if !jsTruthy(nodeGet(body, "avatar_url")) {
		httpx.WriteStatusText(w, http.StatusBadRequest)
		return
	}
	directories, ok := runtime.charactersDirectories(account)
	if !ok {
		respondCharacterJSON(w, http.StatusOK, errorTrueObject())
		return
	}
	avatarURL, isString := nodeGet(body, "avatar_url").stringValue()
	if !isString {
		respondCharacterJSON(w, http.StatusOK, errorTrueObject())
		return
	}
	filename := filepath.Join(directories["characters"], startup.SanitizeUserFilename(avatarURL))
	if _, err := os.Stat(filename); err != nil {
		httpx.WriteStatusText(w, http.StatusNotFound)
		return
	}
	extension := nodePathExt(filename)
	base := strings.TrimSuffix(filepath.Base(filename), extension)
	parts := strings.Split(base, "_")
	lastPart := parts[len(parts)-1]
	suffix := 1
	baseName := base
	if number, ok := jsNumber(nodeString(lastPart)); ok && len(parts) > 1 {
		suffix = int(number) + 1
		baseName = strings.Join(parts[:len(parts)-1], "_")
	}
	newFilename := filepath.Join(directories["characters"], baseName+"_"+strconv.Itoa(suffix)+extension)
	for {
		if _, err := os.Stat(newFilename); err != nil {
			break
		}
		newFilename = filepath.Join(directories["characters"], baseName+"_"+strconv.Itoa(suffix)+extension)
		suffix++
	}
	source, err := os.ReadFile(filename)
	if err != nil {
		respondCharacterJSON(w, http.StatusOK, errorTrueObject())
		return
	}
	targetName := filepath.Base(newFilename)
	if err := startup.UpdateUserContentFile(runtime.options.DataRoot, account.string("handle"), filepath.Join("characters", targetName), func([]byte) ([]byte, error) {
		return source, nil
	}); err != nil {
		respondCharacterJSON(w, http.StatusOK, errorTrueObject())
		return
	}
	response := nodeObject()
	response.setMember("path", nodeString(targetName))
	respondCharacterJSON(w, http.StatusOK, response)
}

func (runtime *accountRuntime) serveCharactersExport(w http.ResponseWriter, request *http.Request) {
	account, ok := runtime.settingsRequestAccount(w, request)
	if !ok {
		return
	}
	parsed, err := runtime.readCharactersRequest(request)
	if err != nil {
		httpx.WriteStatusText(w, http.StatusBadRequest)
		return
	}
	body := parsed.body
	if !validateCharactersFilenameField(w, body, "avatar_url") {
		return
	}
	if !jsTruthy(nodeGet(body, "format")) || !jsTruthy(nodeGet(body, "avatar_url")) {
		httpx.WriteStatusText(w, http.StatusBadRequest)
		return
	}
	directories, ok := runtime.charactersDirectories(account)
	if !ok {
		httpx.WriteStatusText(w, http.StatusInternalServerError)
		return
	}
	avatarURL, isString := nodeGet(body, "avatar_url").stringValue()
	if !isString {
		httpx.WriteStatusText(w, http.StatusInternalServerError)
		return
	}
	filename := filepath.Join(directories["characters"], startup.SanitizeUserFilename(avatarURL))
	if _, err := os.Stat(filename); err != nil {
		httpx.WriteStatusText(w, http.StatusNotFound)
		return
	}
	format, _ := nodeGet(body, "format").stringValue()
	switch format {
	case "png":
		rawBuffer, err := os.ReadFile(filename)
		if err != nil {
			httpx.WriteStatusText(w, http.StatusInternalServerError)
			return
		}
		rawData, err := readPngCardText(rawBuffer)
		if err != nil {
			httpx.WriteStatusText(w, http.StatusInternalServerError)
			return
		}
		mutatedData := mutateJsonString(rawData, unsetPrivateFields)
		mutatedBuffer, err := writePngCard(rawBuffer, mutatedData)
		if err != nil {
			httpx.WriteStatusText(w, http.StatusInternalServerError)
			return
		}
		w.Header().Set("Content-Type", staticContentType(filename))
		w.Header().Set("Content-Disposition", `attachment; filename="`+encodeURI(filepath.Base(filename))+`"`)
		// Pinned Node only adds Accept-Encoding to Vary when the response is
		// compressible; the shared GoTavern middleware always sets both, so the
		// image response restores the pinned value here.
		w.Header().Set("Vary", "Origin")
		w.Header().Set("Content-Length", strconv.Itoa(len(mutatedBuffer)))
		w.Header().Set("ETag", httpx.WeakETag(mutatedBuffer))
		w.WriteHeader(http.StatusOK)
		_, _ = w.Write(mutatedBuffer)
	case "json":
		rawCard, exists := readCharacterData(filename)
		if !exists {
			httpx.WriteStatusText(w, http.StatusBadRequest)
			return
		}
		card, err := decodeOrderedNodeJSON([]byte(rawCard))
		if err != nil {
			httpx.WriteStatusText(w, http.StatusBadRequest)
			return
		}
		jsonObject := getCharaCardV2(card, directories, true)
		unsetPrivateFields(&jsonObject)
		pretty, err := marshalCharacterJSONIndent(jsonObject)
		if err != nil {
			httpx.WriteStatusText(w, http.StatusBadRequest)
			return
		}
		respondText(w, http.StatusOK, "application/json; charset=utf-8", string(pretty))
	default:
		httpx.WriteStatusText(w, http.StatusBadRequest)
	}
}

// unsetPrivateFields mirrors pinned unsetPrivateFields.
func unsetPrivateFields(card *orderedNodeJSON) {
	nodeSet(card, []string{"fav"}, nodeBool(false))
	nodeSet(card, []string{"data", "extensions", "fav"}, nodeBool(false))
	nodeUnset(card, "chat")
}

// mutateJsonString mirrors util.js mutateJsonString: on any parse/mutation
// failure the original text is returned unchanged.
func mutateJsonString(jsonString string, mutation func(*orderedNodeJSON)) string {
	parsed, err := decodeOrderedNodeJSON([]byte(jsonString))
	if err != nil {
		return jsonString
	}
	mutation(&parsed)
	encoded, err := marshalCharacterJSON(parsed)
	if err != nil {
		return jsonString
	}
	return string(encoded)
}

// copyTreeFile is the per-file step of a directory copy. It is a variable only so a test can
// inject a failure at a precise point: the all-or-nothing property below is about a copy that
// fails halfway, and a test cannot produce that with a read-only file when it runs as root in CI.
var copyTreeFile = func(source, destination string, mode os.FileMode) error {
	body, err := os.ReadFile(source)
	if err != nil {
		return err
	}
	return os.WriteFile(destination, body, mode)
}

// copyDirectoryRecursive copies source below destination. It must only be used with a
// destination that is not published yet (see copyDirectoryAtomically): a failure here leaves a
// partial tree, and that is only safe while the partial tree is a staging directory.
func copyDirectoryRecursive(source, destination string) error {
	return filepath.Walk(source, func(path string, info os.FileInfo, err error) error {
		if err != nil {
			return err
		}
		relative, err := filepath.Rel(source, path)
		if err != nil {
			return err
		}
		target := filepath.Join(destination, relative)
		if info.IsDir() {
			if err := os.MkdirAll(target, info.Mode().Perm()); err != nil {
				return err
			}
			return os.Chmod(target, info.Mode().Perm())
		}
		if !info.Mode().IsRegular() {
			return fmt.Errorf("unsupported copy source type at %s: %s", path, info.Mode().Type())
		}
		return copyTreeFile(path, target, info.Mode().Perm())
	})
}

// copyDirectoryAtomically copies source to destination through a staging directory in the
// destination's parent and publishes it with one rename.
//
// WHY THIS EXISTS. The pinned character-rename route copies a character's whole chats directory
// and then deletes the original. A direct recursive copy leaves a PARTIAL tree under the new
// name when it is interrupted (crash, full disk, a file that cannot be read). The handler then
// answers 500 and keeps the original -- but the partial destination remains, and the next rename
// attempt sees the destination already exists, SKIPS the copy, and deletes the complete original:
// the user's chat history is replaced by the surviving prefix. The staging directory removes the
// hazard rather than managing it: the destination is either absent or complete, so a retry copies
// again instead of trusting a half-written tree.
func copyDirectoryAtomically(source, destination string) error {
	if _, err := os.Lstat(destination); err == nil {
		return fmt.Errorf("copy destination already exists: %s", destination)
	} else if !errors.Is(err, os.ErrNotExist) {
		return err
	}
	sourceInfo, err := os.Stat(source)
	if err != nil {
		return err
	}
	if !sourceInfo.IsDir() {
		return fmt.Errorf("copy source is not a directory: %s", source)
	}
	parent := filepath.Dir(destination)
	if err := os.MkdirAll(parent, 0o777); err != nil {
		return err
	}
	stage, err := os.MkdirTemp(parent, ".gotavern-copy-")
	if err != nil {
		return err
	}
	defer os.RemoveAll(stage)
	if err := os.Chmod(stage, sourceInfo.Mode().Perm()); err != nil {
		return err
	}
	if err := copyDirectoryRecursive(source, stage); err != nil {
		return err
	}
	if err := os.Rename(stage, destination); err != nil {
		return err
	}
	return nil
}

// marshalCharacterJSONIndent mirrors JSON.stringify(value, null, 4).
func marshalCharacterJSONIndent(value orderedNodeJSON) ([]byte, error) {
	var body bytes.Buffer
	if err := writeCharacterJSONIndent(&body, value, 0); err != nil {
		return nil, err
	}
	return body.Bytes(), nil
}

func writeCharacterJSONIndent(body *bytes.Buffer, value orderedNodeJSON, depth int) error {
	switch value.kind {
	case 'o':
		entries, _ := value.entries()
		written := make([]orderedNodeJSONEntry, 0, len(entries))
		for _, entry := range entries {
			if entry.value.kind == nodeUndefinedKind {
				continue
			}
			written = append(written, entry)
		}
		if len(written) == 0 {
			body.WriteString("{}")
			return nil
		}
		body.WriteString("{\n")
		for index, entry := range written {
			if index > 0 {
				body.WriteString(",\n")
			}
			body.WriteString(strings.Repeat(" ", (depth+1)*4))
			keyBytes, err := marshalNodeJSONString(entry.key)
			if err != nil {
				return err
			}
			body.Write(keyBytes)
			body.WriteString(": ")
			if err := writeCharacterJSONIndent(body, entry.value, depth+1); err != nil {
				return err
			}
		}
		body.WriteString("\n" + strings.Repeat(" ", depth*4) + "}")
	case 'a':
		if len(value.array) == 0 {
			body.WriteString("[]")
			return nil
		}
		body.WriteString("[\n")
		for index, item := range value.array {
			if index > 0 {
				body.WriteString(",\n")
			}
			body.WriteString(strings.Repeat(" ", (depth+1)*4))
			if item.kind == nodeUndefinedKind {
				body.WriteString("null")
				continue
			}
			if err := writeCharacterJSONIndent(body, item, depth+1); err != nil {
				return err
			}
		}
		body.WriteString("\n" + strings.Repeat(" ", depth*4) + "]")
	default:
		return writeCharacterJSON(body, value)
	}
	return nil
}

// encodeURI mirrors JavaScript's encodeURI for the export filename.
func encodeURI(value string) string {
	const unreserved = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_.!~*'();/?:@&=+$,#"
	var encoded strings.Builder
	for _, character := range value {
		if strings.ContainsRune(unreserved, character) {
			encoded.WriteRune(character)
			continue
		}
		for _, octet := range []byte(string(character)) {
			encoded.WriteString("%" + strings.ToUpper(strconv.FormatUint(uint64(octet), 16)))
		}
	}
	return encoded.String()
}
