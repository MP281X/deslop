import {Array, Effect, Function, MutableRef, Number, Option, Predicate, pipe} from 'effect'

// Locate the three square finder patterns without decoding or re-encoding a ticket's bytes.
// Across the middle of a finder, black/white runs have widths 1:1:3:1:1 in both directions.
function finders(
	offsets: readonly number[],
	dark: (i: number) => boolean,
	visit: (center: number, unit: number) => void
) {
	// Keep the sliding window allocation-free in the inner loop over millions of pixels.
	const runs = {a: 0, b: 0, c: 0, d: 0, start: 0}
	for (const end of offsets) {
		if (end === offsets.length || dark(end) !== dark(runs.start)) {
			const last = end - runs.start
			const unit = (runs.a + runs.b + runs.c + runs.d + last) / 7
			if (
				unit >= 2 &&
				Math.abs(runs.c - 3 * unit) < unit &&
				dark(runs.start) &&
				Array.every([runs.a, runs.b, runs.d, last], n => Math.abs(n - unit) < unit * 0.5)
			) {
				visit(Math.floor(runs.start - runs.d - runs.c / 2), unit)
			}
			runs.a = runs.b
			runs.b = runs.c
			runs.c = runs.d
			runs.d = last
			runs.start = end
		}
	}
}

type Corner = {readonly unit: number; readonly x: number; readonly y: number}

function square(pixels: ImageData) {
	function dark(x: number, y: number) {
		return (pixels.data[(y * pixels.width + x) * 4] ?? 255) < 128
	}
	const columns = Array.range(1, pixels.width)
	const rows = Array.range(1, pixels.height)
	const corners = MutableRef.make(Array.empty<Corner>())
	for (const y of Array.range(0, Number.decrement(Math.floor(pixels.height / 2)))) {
		const line = y * 2
		finders(
			columns,
			x => dark(x, line),
			(x, unit) => {
				if (
					MutableRef.get(corners).length >= 64 ||
					Array.some(MutableRef.get(corners), p => Math.abs(p.x - x) < unit && Math.abs(p.y - line) < 2 * unit)
				) {
					return
				}
				finders(
					rows,
					row => dark(x, row),
					(center, size) => {
						if (Math.abs(center - line) <= unit && Math.abs(size - unit) < 0.3 * unit) {
							MutableRef.update(corners, Array.append({unit, x, y: center}))
						}
					}
				)
			}
		)
	}
	const points = MutableRef.get(corners)
	return Array.findFirst(points, p => {
		const near = Array.filter(points, q => Math.abs(p.unit - q.unit) < 0.25 * p.unit)
		return Array.findFirst(near, q => {
			const distance = Math.abs(p.x - q.x)
			const margin = Math.ceil(3.75 * p.unit)
			return pipe(
				near,
				Array.findFirst(
					r =>
						distance >= 13 * p.unit &&
						Math.abs(p.y - q.y) <= p.unit &&
						Math.abs(r.x - p.x) <= p.unit &&
						Math.abs(Math.abs(r.y - p.y) - distance) <= p.unit
				),
				Option.map(r => ({
					left: Number.min(p.x, q.x) - margin,
					size: distance + 2 * margin,
					top: Number.min(p.y, r.y) - margin
				}))
			)
		})
	})
}

function crop(image: ImageBitmap) {
	const scale = Number.min(1, 2048 / Number.max(image.width, image.height))
	const width = Number.round(image.width * scale, 0)
	const height = Number.round(image.height * scale, 0)
	const context = new OffscreenCanvas(width, height).getContext('2d')
	if (Predicate.isNull(context)) return Option.none<OffscreenCanvas>()
	context.drawImage(image, 0, 0, width, height)
	return Option.flatMap(square(context.getImageData(0, 0, width, height)), box => {
		const pad = Math.ceil(box.size / 5)
		const canvas = new OffscreenCanvas(box.size + pad * 2, box.size + pad * 2)
		const target = canvas.getContext('2d')
		if (Predicate.isNull(target)) return Option.none<OffscreenCanvas>()
		target.fillStyle = 'white'
		target.fillRect(0, 0, canvas.width, canvas.height)
		target.drawImage(context.canvas, box.left, box.top, box.size, box.size, pad, pad, box.size, box.size)
		return Option.some(canvas)
	})
}

const scan = Effect.fnUntraced(
	function* (blob: Blob) {
		const image = yield* Effect.acquireRelease(
			Effect.tryPromise({catch: Function.constant('Unreadable page'), try: () => createImageBitmap(blob)}),
			bitmap => Effect.sync(() => bitmap.close())
		)
		const code = yield* Effect.fromOption(crop(image))
		return yield* Effect.tryPromise({catch: Function.constant('Unreadable code'), try: () => code.convertToBlob()})
	},
	Effect.scoped,
	Effect.option
)

export const departureCode = Effect.fn('Web.departureCode')(function* (images: readonly Blob[]) {
	for (const blob of images) {
		const result = yield* scan(blob)
		if (Option.isSome(result)) return result
	}
	return Option.none<Blob>()
})
