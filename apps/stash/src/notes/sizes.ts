import {Array, Number, Option, String, pipe} from 'effect'

// How many leading bytes hold every header read here, an EXIF block before a JPEG's frame included.
export const HEADER_BYTES = 128 * 1024

// Header tags are ASCII, which Latin-1 reads byte for byte.
const LATIN = new TextDecoder('latin1')

// A picture's shape as a browser draws it, turned as its EXIF orientation says.
export type PictureSize = {readonly height: number; readonly width: number}

function size(width: number, height: number) {
	return Option.liftPredicate({height, width}, found => found.width > 0 && found.height > 0)
}

function ascii(bytes: Uint8Array, at: number, length: number) {
	return LATIN.decode(bytes.subarray(at, at + length))
}

// Whether an EXIF block's orientation, 5 to 8, turns the picture a quarter, so the drawn width is the stored height.
function exifTurned(bytes: Uint8Array) {
	if (bytes.length < 14 || ascii(bytes, 0, 4) !== 'Exif') return false
	const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
	const tiff = 6
	const little = view.getUint16(tiff) === 0x49_49
	const first = tiff + view.getUint32(tiff + 4, little)
	if (first + 2 > bytes.length) return false
	return pipe(
		Array.makeBy(view.getUint16(first, little), index => first + 2 + index * 12),
		Array.takeWhile(entry => entry + 12 <= bytes.length),
		Array.findFirst(entry => view.getUint16(entry, little) === 0x01_12),
		Option.exists(entry => view.getUint16(entry + 8, little) >= 5)
	)
}

// Every start of frame but the huffman, arithmetic and lossless-table markers carries the frame's height, then width.
function isFrame(marker: number) {
	return Number.between(marker, {maximum: 0xcf, minimum: 0xc0}) && !Array.contains([0xc4, 0xc8, 0xcc], marker)
}

// A JPEG's segments from `at`, each a marker and its length, until the frame that names its size.
function jpegSize(bytes: Uint8Array, at: number, options: {readonly turned: boolean}): Option.Option<PictureSize> {
	if (at + 9 >= bytes.length || bytes[at] !== 0xff) return Option.none()
	const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
	const marker = bytes[Number.increment(at)] ?? 0
	const length = view.getUint16(at + 2)
	if (isFrame(marker)) {
		const height = view.getUint16(at + 5)
		const width = view.getUint16(at + 7)
		return options.turned ? size(height, width) : size(width, height)
	}
	const exif = marker === 0xe1 && exifTurned(bytes.subarray(at + 4, at + 2 + length))
	return jpegSize(bytes, at + 2 + length, {turned: options.turned || exif})
}

function webpSize(bytes: Uint8Array) {
	const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
	const chunk = ascii(bytes, 12, 4)
	if (chunk === 'VP8X' && bytes.length >= 30) {
		return size(
			Number.increment(view.getUint16(24, true) + (bytes[26] ?? 0) * 65_536),
			Number.increment(view.getUint16(27, true) + (bytes[29] ?? 0) * 65_536)
		)
	}
	if (chunk === 'VP8L' && bytes.length >= 25) {
		// VP8L packs each side less one into 14 bits.
		const bits = view.getUint32(21, true)
		const rest = (bits - (bits % 0x40_00)) / 0x40_00
		return size(Number.increment(bits % 0x40_00), Number.increment(rest % 0x40_00))
	}
	if (chunk === 'VP8 ' && bytes.length >= 30) {
		return size(view.getUint16(26, true) % 0x40_00, view.getUint16(28, true) % 0x40_00)
	}
	return Option.none<PictureSize>()
}

// The shape of a saved picture from its first bytes: a PNG, a JPEG, a WebP or a GIF, the kinds Stash keeps; any other answers none.
export function pictureSize(bytes: Uint8Array): Option.Option<PictureSize> {
	if (bytes.length >= 24 && ascii(bytes, 1, 3) === 'PNG') {
		return size(
			new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(16),
			new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(20)
		)
	}
	if (bytes.length >= 10 && ascii(bytes, 0, 3) === 'GIF') {
		return size(
			new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint16(6, true),
			new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint16(8, true)
		)
	}
	if (bytes.length >= 16 && ascii(bytes, 0, 4) === 'RIFF' && ascii(bytes, 8, 4) === 'WEBP') return webpSize(bytes)
	if (bytes[0] === 0xff && bytes[1] === 0xd8) return jpegSize(bytes, 2, {turned: false})
	return Option.none()
}

// A picture's shape as the title of its Markdown image, `![alt](picture:3 "1200x800")`, which the reader reserves before the picture loads.
export function sizeTitle(found: PictureSize) {
	return `${found.width}x${found.height}`
}

export function sizeOfTitle(title: string) {
	return pipe(
		title,
		String.match(/^(?<width>\d{1,5})x(?<height>\d{1,5})$/u),
		Option.flatMap(match =>
			Option.flatMap(Option.all([Number.parse(match[1] ?? ''), Number.parse(match[2] ?? '')]), sides =>
				size(sides[0], sides[1])
			)
		)
	)
}
