import {Array, Effect, Function, MutableRef, Number, Option, Predicate} from 'effect'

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

const squares = Effect.fnUntraced(
	function* (pixels: ImageData) {
		function dark(x: number, y: number) {
			return (pixels.data[(y * pixels.width + x) * 4] ?? 255) < 128
		}
		const columns = Array.range(1, pixels.width)
		const rows = Array.range(1, pixels.height)
		const corners = MutableRef.make(Array.empty<Corner>())
		for (const y of Array.range(0, Number.decrement(Math.floor(pixels.height / 2)))) {
			if (y % 64 === 0) yield* Effect.sleep('1 millis')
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
		return MutableRef.get(corners)
	},
	Effect.map((points: readonly Corner[]) =>
		Array.getSomes(
			Array.map(points, p => {
				const near = Array.filter(points, q => Math.abs(p.unit - q.unit) < 0.25 * p.unit)
				for (const q of near) {
					const distance = Math.abs(p.x - q.x)
					if (distance >= 13 * p.unit && Math.abs(p.y - q.y) <= p.unit) {
						for (const r of near) {
							if (Math.abs(r.x - p.x) <= p.unit && Math.abs(Math.abs(r.y - p.y) - distance) <= p.unit) {
								const margin = Math.ceil(3.75 * p.unit)
								return Option.some({
									left: Number.min(p.x, q.x) - margin,
									size: distance + 2 * margin,
									top: Number.min(p.y, r.y) - margin
								})
							}
						}
					}
				}
				return Option.none<{left: number; size: number; top: number}>()
			})
		)
	)
)

const crop = Effect.fnUntraced(function* (image: HTMLImageElement) {
	const scale = Number.min(1, 2048 / Number.max(image.width, image.height))
	const width = Number.round(image.width * scale, 0)
	const height = Number.round(image.height * scale, 0)
	const context = new OffscreenCanvas(width, height).getContext('2d')
	if (Predicate.isNull(context)) return Option.none<OffscreenCanvas>()
	context.drawImage(image, 0, 0, width, height)
	const boxes = yield* squares(context.getImageData(0, 0, width, height))
	if (boxes.length > 1) return yield* Effect.fail('Ambiguous ticket')
	return Option.flatMap(Array.head(boxes), box => {
		const pad = Math.ceil(box.size / 5)
		const canvas = new OffscreenCanvas(box.size + pad * 2, box.size + pad * 2)
		const target = canvas.getContext('2d')
		if (Predicate.isNull(target)) return Option.none<OffscreenCanvas>()
		target.fillStyle = 'white'
		target.fillRect(0, 0, canvas.width, canvas.height)
		target.drawImage(context.canvas, box.left, box.top, box.size, box.size, pad, pad, box.size, box.size)
		return Option.some(canvas)
	})
})

const scan = Effect.fnUntraced(function* (url: string) {
	const image = new Image()
	image.src = url
	yield* Effect.tryPromise({catch: Function.constant('Unreadable page'), try: () => image.decode()})
	return yield* crop(image)
})

// Never guess between passengers or legs when the same file has several symbols.
export const departureCode = Effect.fn('Web.departureCode')(function* (pages: readonly string[]) {
	const found = MutableRef.make(Option.none<OffscreenCanvas>())
	for (const url of pages) {
		const result = yield* scan(url)
		if (Option.isSome(result)) {
			if (Option.isSome(MutableRef.get(found))) return yield* Effect.fail('Ambiguous ticket')
			MutableRef.set(found, result)
		}
	}
	const code = yield* Effect.fromOption(MutableRef.get(found))
	return yield* Effect.tryPromise({catch: Function.constant('Unreadable code'), try: () => code.convertToBlob()})
}, Effect.option)
