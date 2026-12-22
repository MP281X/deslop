import {Array, Effect, Function, MutableRef, Number, Option, Order, Predicate, Struct, pipe} from 'effect'

import {Base64} from 'effect/encoding'

import type {TicketCode} from '#tickets/shared.ts'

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

type Box = {readonly left: number; readonly size: number; readonly top: number}

const crop = Effect.fnUntraced(function* (image: HTMLImageElement) {
	const scale = Number.min(1, 2048 / Number.max(image.width, image.height))
	const width = Number.round(image.width * scale, 0)
	const height = Number.round(image.height * scale, 0)
	const context = new OffscreenCanvas(width, height).getContext('2d')
	if (Predicate.isNull(context)) return Array.empty<OffscreenCanvas>()
	context.drawImage(image, 0, 0, width, height)
	const sized = Array.sortWith(
		yield* squares(context.getImageData(0, 0, width, height)),
		Struct.get('size'),
		Order.Number
	)
	return pipe(
		sized,
		// Codes printed in a grid can pair one code's corner with its neighbour's: the smaller square is the code, and one that overlaps it is not.
		Array.filter((box, index) =>
			pipe(
				sized,
				Array.take(index),
				Array.every(
					other =>
						box.left >= other.left + other.size ||
						other.left >= box.left + box.size ||
						box.top >= other.top + other.size ||
						other.top >= box.top + box.size
				)
			)
		),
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

const scan = Effect.fnUntraced(function* (url: string) {
	const image = new Image()
	image.src = url
	yield* Effect.tryPromise({catch: Function.constant('Unreadable page'), try: () => image.decode()})
	return yield* crop(image)
})

// Every code on a ticket's pages in reading order, each cut out on its own white with the text of its page. One page that cannot be read leaves its codes out rather than the others'.
export const ticketCodes = Effect.fn('Web.ticketCodes')(function* (pages: readonly TicketCode[]) {
	const found = yield* Effect.forEach(
		pages,
		page =>
			pipe(
				scan(page.src),
				Effect.flatMap(
					Effect.forEach(
						canvas =>
							Effect.tryPromise({catch: Function.constant('Unreadable code'), try: () => canvas.convertToBlob()}),
						{concurrency: 1}
					)
				),
				Effect.map(Array.map(blob => ({blob, text: page.text}))),
				Effect.option,
				Effect.map(Option.getOrElse(Array.empty<{blob: Blob; text: string}>))
			),
		{concurrency: 1}
	)
	return yield* Effect.forEach(
		Array.flatten(found),
		code =>
			Effect.map(
				Effect.promise(() => code.blob.arrayBuffer()),
				bytes =>
					({src: `data:image/png;base64,${Base64.encode(new Uint8Array(bytes))}`, text: code.text}) satisfies TicketCode
			),
		{concurrency: 1}
	)
})
