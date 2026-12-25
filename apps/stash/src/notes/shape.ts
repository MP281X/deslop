import {Array, Function, Number, Option, pipe} from 'effect'

// Whether a photo is drawn on its side: its Exif part, from `at`, says how the camera was held.
function isTurned(view: DataView, at: number) {
	if (view.getUint32(at) !== 0x45_78_69_66) return false
	const tiff = at + 6
	const little = view.getUint16(tiff) === 0x49_49
	const list = tiff + view.getUint32(tiff + 4, little)
	return pipe(
		Array.makeBy(view.getUint16(list, little), index => list + 2 + index * 12),
		Array.filter(entry => view.getUint16(entry, little) === 0x01_12),
		Array.some(entry => Number.between(view.getUint16(entry + 8, little), {maximum: 8, minimum: 5}))
	)
}

// A JPEG says its size in its frame's header, somewhere behind its other parts.
function jpegSize(view: DataView, part: {readonly from: number; readonly turned: boolean}): readonly number[] {
	const marker = view.getUint16(part.from)
	if (marker < 0xff_01 || marker === 0xff_ff) return jpegSize(view, {...part, from: Number.increment(part.from)})
	// Among the frames' numbers are three tables'.
	if (
		Number.between(marker, {maximum: 0xff_cf, minimum: 0xff_c0}) &&
		!Array.contains([0xff_c4, 0xff_c8, 0xff_cc], marker)
	) {
		const size = [view.getUint16(part.from + 7), view.getUint16(part.from + 5)]
		return part.turned ? Array.reverse(size) : size
	}
	return jpegSize(view, {
		from: part.from + 2 + view.getUint16(part.from + 2),
		turned:
			part.turned ||
			(marker === 0xff_e1 && Option.getOrElse(Option.liftThrowable(isTurned)(view, part.from + 4), Function.constFalse))
	})
}

function webpSize(view: DataView) {
	const kind = view.getUint8(15)
	// With transparency it says each less one in three bytes, of which two are enough here; without loss, in 14 bits each.
	if (kind === 0x58) return [Number.increment(view.getUint16(24, true)), Number.increment(view.getUint16(27, true))]
	if (kind === 0x4c) {
		const both = view.getUint32(21, true)
		return [Number.increment(both % 0x40_00), Number.increment(Math.floor(both / 0x40_00) % 0x40_00)]
	}
	return [view.getUint16(26, true) % 0x40_00, view.getUint16(28, true) % 0x40_00]
}

function sizeOf(view: DataView) {
	const kind = view.getUint32(0)
	// PNG, GIF and WebP by their first letters, whatever type they were served as.
	if (kind === 0x89_50_4e_47) return [view.getUint32(16), view.getUint32(20)]
	if (kind === 0x47_49_46_38) return [view.getUint16(6, true), view.getUint16(8, true)]
	return kind === 0x52_49_46_46 ? webpSize(view) : jpegSize(view, {from: 2, turned: false})
}

// A picture's width over its height as it is drawn, from its header alone; none where that is cut short or says nothing.
export function shapeOf(bytes: Uint8Array) {
	return pipe(
		new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength),
		Option.liftThrowable(sizeOf),
		Option.map(size => Number.round((size[0] ?? 0) / (size[1] ?? 0), 3)),
		Option.filter(shape => shape > 0 && shape < Infinity)
	)
}
