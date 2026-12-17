import {assert, it} from '@effect/vitest'

import {Array, Effect, Function, Number, Option, Queue, Stream, String, Struct, SubscriptionRef, pipe} from 'effect'

import {drawings} from './screen.ts'
import {appendTrails, trailCells} from './shared.ts'

import {Scene, Visitor, VisitorId} from '#presence/contract.ts'

const VIEWPORT = {height: 1040, width: 2600}
const ORANGE = [0xda, 0x70, 0x2c] as const
const GREEN = [0x87, 0x9a, 0x39] as const

function at(id: string, x: number, y: number, color: Visitor['color'] = '#da702c') {
	return Visitor.make({color, github: false, id: VisitorId.make(id), name: id, x, y})
}

it('adds only the cursors that moved or changed colour, keeping the latest 180 positions', () => {
	const previous = {bots: [at('server-alpha', 0.1, 0.1)], visitors: [at('a', 0.5, 0.5), at('b', 0.2, 0.2)]}
	const update = {bots: [at('server-alpha', 0.1, 0.1)], visitors: [at('a', 0.6, 0.5), at('b', 0.2, 0.2, '#879a39')]}
	assert.deepStrictEqual(appendTrails([], previous, update), [at('a', 0.6, 0.5), at('b', 0.2, 0.2, '#879a39')])
	assert.strictEqual(
		Array.length(
			appendTrails(
				Array.makeBy(180, index => at('a', index / 1000, 0)),
				previous,
				update
			)
		),
		180
	)
})

it('paints one cell per grid step, blending every pass over it as stacked translucent squares do', () => {
	const cells = trailCells([at('a', 0, 0), at('a', 0.04, 0, '#879a39'), at('a', 0, 0, '#879a39')], VIEWPORT)
	assert.deepStrictEqual(
		Array.map(cells, cell => [cell.x, cell.y]),
		[
			[1, 1],
			[27, 1],
			[53, 1],
			[79, 1],
			[105, 1]
		]
	)
	// Oldest pass first: the first cell was crossed orange, orange, then green; the middle ones orange then green; the last green twice.

	for (const pass of Array.zip(cells, [
		[ORANGE, ORANGE, GREEN],
		[ORANGE, GREEN],
		[ORANGE, GREEN],
		[ORANGE, GREEN],
		[GREEN, GREEN]
	])) {
		const [cell, colors] = pass
		const channels = pipe(cell.fill, String.slice(4, -1), String.split(' '))
		for (const channel of [0, 1, 2] as const) {
			assert.closeTo(
				cell.opacity * Option.getOrThrow(Number.parse(Array.getUnsafe(channels, channel))) + (1 - cell.opacity) * 255,
				Array.reduce(colors, 255, (below, color) => 0.22 * color[channel] + 0.78 * below),
				1e-3
			)
		}
	}
	// A repeated colour keeps its hue and darkens with each pass.
	assert.deepStrictEqual(Option.map(Array.last(cells), Struct.get('opacity')), Option.some(1 - 0.78 ** 2))
})

it('paints at most the newest 1,024 cells however far the cursors travel', () => {
	// 180 full-width sweeps down a 3440×1440 screen cross about 24,000 cells; the last sweep's row comes first.
	const cells = trailCells(
		Array.makeBy(180, index => at('a', index % 2, index / 180)),
		{height: 1440, width: 3440}
	)
	assert.strictEqual(Array.length(cells), 1024)
	assert.deepStrictEqual(
		Option.map(Array.head(cells), Struct.get('y')),
		Option.some(Number.increment(Math.floor(((179 / 180) * 1440) / 26) * 26))
	)
})

it.effect(
	'stops reading trails while motion is off and starts fresh at the current position',
	Effect.fnUntraced(function* () {
		const own = VisitorId.make('reader')
		function scene(x: number) {
			return Option.some(Scene.make({bots: [], own, visitors: [at(own, x, 0.5)]}))
		}
		const motion = yield* SubscriptionRef.make(true)
		const room = yield* SubscriptionRef.make(scene(0.1))
		const frames = yield* Queue.unbounded<number>()
		yield* drawings(SubscriptionRef.changes(motion), SubscriptionRef.changes(room)).pipe(
			Stream.runForEach(frame =>
				Queue.offer(
					frames,
					Option.match(frame, {onNone: Function.constant(0), onSome: drawing => drawing.trails.length})
				)
			),
			Effect.forkScoped
		)
		assert.strictEqual(yield* Queue.take(frames), 1)
		yield* SubscriptionRef.set(room, scene(0.2))
		assert.strictEqual(yield* Queue.take(frames), 2)
		yield* SubscriptionRef.set(motion, false)
		assert.strictEqual(yield* Queue.take(frames), 0)
		yield* SubscriptionRef.set(room, scene(0.4))
		yield* SubscriptionRef.set(room, scene(0.6))
		yield* SubscriptionRef.set(motion, true)
		assert.strictEqual(yield* Queue.take(frames), 1)
		yield* SubscriptionRef.set(room, scene(0.7))
		assert.strictEqual(yield* Queue.take(frames), 2)
	})
)
