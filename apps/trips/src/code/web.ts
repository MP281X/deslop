import {Array, Effect, Function, MutableRef, Number, Option, Order, Predicate, Struct, pipe} from 'effect'

import {Base64} from 'effect/encoding'

import type {TicketCode} from '#tickets/shared.ts'

function checkFinder(
	runs: {a: number; b: number; c: number; d: number; ink: boolean; start: number},
	last: number,
	visit: (at: number, unit: number) => void
) {
	const unit = (runs.a + runs.b + runs.c + runs.d + last) / 7
	if (
		unit >= 2 &&
		Math.abs(runs.c - 3 * unit) < unit &&
		runs.ink &&
		Array.every([runs.a, runs.b, runs.d, last], n => Math.abs(n - unit) < unit * 0.5)
	) {
		visit(Math.floor(runs.start - runs.d - runs.c / 2), unit)
	}
}

// Locate the three square finder patterns without decoding or re-encoding a ticket's bytes.
// Across the middle of a finder, black/white runs have widths 1:1:3:1:1 in both directions.
function finders(offsets: readonly number[], dark: (i: number) => boolean, visit: (at: number, unit: number) => void) {
	// Keep the sliding window allocation-free in the inner loop over millions of pixels.
	const runs = {a: 0, b: 0, c: 0, d: 0, ink: dark(0), start: 0}
	for (const end of offsets) {
		if (end === offsets.length || dark(end) !== runs.ink) {
			const last = end - runs.start
			checkFinder(runs, last, visit)
			runs.a = runs.b
			runs.b = runs.c
			runs.c = runs.d
			runs.d = last
			runs.start = end
			runs.ink = !runs.ink
		}
	}
}

type Corner = {readonly unit: number; readonly x: number; readonly y: number}
type Box = {readonly left: number; readonly size: number; readonly top: number}

const squares = Effect.fnUntraced(function* (pixels: ImageData) {
	function dark(x: number, y: number) {
		return (pixels.data[(y * pixels.width + x) * 4] ?? 255) < 128
	}
	const columns = Array.range(1, pixels.width)
	const rows = Array.range(1, pixels.height)
	const corners = MutableRef.make(Array.empty<Corner>())
	for (const y of Array.range(0, Number.decrement(Math.floor(pixels.height / 2)))) {
		if (y > 0 && y % 128 === 0) yield* Effect.sleep('1 millis')
		const line = y * 2
		finders(
			columns,
			x => dark(x, line),
			(x, unit) => {
				const seen = MutableRef.get(corners)
				if (seen.length >= 64 || Array.some(seen, p => Math.abs(p.x - x) < unit && Math.abs(p.y - line) < 2 * unit)) {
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
	// Prefer corners joined by the QR timing tracks: their first dark modules are five steps
	// along each arm and three inward. A corner across a white gap can fit just as well otherwise.
	const points = MutableRef.get(corners)
	return pipe(
		points,
		Array.flatMap(p => {
			const near = Array.filter(points, q => Math.abs(p.unit - q.unit) < 0.25 * p.unit)
			const margin = Math.ceil(3.75 * p.unit)
			return pipe(
				near,
				Array.filter(q => Math.abs(p.x - q.x) >= 13 * p.unit && Math.abs(p.y - q.y) <= p.unit),
				Array.cartesian(Array.filter(near, r => Math.abs(r.x - p.x) <= p.unit)),
				Array.flatMap(pair => {
					const [q, r] = pair
					const distance = Math.abs(p.x - q.x)
					if (Math.abs(Math.abs(r.y - p.y) - distance) > p.unit) return []
					const dx = Math.sign(q.x - p.x) * p.unit
					const dy = Math.sign(r.y - p.y) * p.unit
					function ink(x: number, y: number) {
						return dark(Number.round(p.x + x * dx, 0), Number.round(p.y + y * dy, 0)) ? 1 : 0
					}
					const left = Number.min(p.x, q.x) - margin
					const top = Number.min(p.y, r.y) - margin
					return [{left, size: distance + 2 * margin, top, tracks: ink(5, 3) + ink(3, 5)}]
				})
			)
		}),
		Array.sortBy(
			Order.mapInput(Order.flip(Order.Number), Struct.get('tracks')),
			Order.mapInput(Order.Number, Struct.get('size'))
		),
		Array.dedupeWith(
			(box, other) =>
				box.left < other.left + other.size &&
				other.left < box.left + box.size &&
				box.top < other.top + other.size &&
				other.top < box.top + box.size
		)
	)
})

const crop = Effect.fnUntraced(function* (image: HTMLImageElement) {
	const scale = Number.min(1, 2048 / Number.max(image.width, image.height))
	const width = Number.round(image.width * scale, 0)
	const height = Number.round(image.height * scale, 0)
	const context = new OffscreenCanvas(width, height).getContext('2d')
	if (Predicate.isNull(context)) return Array.empty<OffscreenCanvas>()
	context.drawImage(image, 0, 0, width, height)
	return pipe(
		yield* squares(context.getImageData(0, 0, width, height)),
		// As a page is read: down, then across; two codes on one line can sit a little apart.
		Array.sort(
			Order.make<Box>((one, other) => {
				if (Math.abs(one.top - other.top) > Number.min(one.size, other.size) / 2) return one.top < other.top ? -1 : 1
				return Order.Number(one.left, other.left)
			})
		),
		Array.flatMap(box => {
			const canvas = new OffscreenCanvas(box.size, box.size)
			const target = canvas.getContext('2d')
			if (Predicate.isNull(target)) return []
			// The box already holds the quiet edge a scanner needs, on white where the page ends before it does.
			target.fillStyle = 'white'
			target.fillRect(0, 0, box.size, box.size)
			target.drawImage(context.canvas, box.left, box.top, box.size, box.size, 0, 0, box.size, box.size)
			return [canvas]
		})
	)
})

const scan = Effect.fnUntraced(
	function* (page: TicketCode) {
		const image = new Image()
		image.src = page.src
		yield* Effect.tryPromise({catch: Function.constant('Unreadable page'), try: () => image.decode()})
		return yield* Effect.forEach(
			yield* crop(image),
			Effect.fnUntraced(function* (canvas) {
				const blob = yield* Effect.tryPromise({
					catch: Function.constant('Unreadable code'),
					try: () => canvas.convertToBlob()
				})
				const bytes = yield* Effect.promise(() => blob.arrayBuffer())
				return {src: `data:image/png;base64,${Base64.encode(new Uint8Array(bytes))}`, text: page.text}
			}),
			{concurrency: 1}
		)
	},
	Effect.option,
	Effect.map(Option.getOrElse(Array.empty<TicketCode>))
)

// Each page stands alone: one that cannot be read leaves only its own codes out.
export const ticketCodes = Effect.fn('Web.ticketCodes')((pages: readonly TicketCode[]) =>
	pipe(pages, Effect.forEach(scan, {concurrency: 1}), Effect.map(Array.flatten))
)
