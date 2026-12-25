import {assert, it} from '@effect/vitest'

import {Array, Effect, Option, Queue, Ref, Stream, Struct, SubscriptionRef, pipe} from 'effect'

import {TestClock} from 'effect/testing'

import type {Page} from './contract.ts'
import {MoveVisitor, Scene, Visitor, VisitorId} from './contract.ts'
import {drawingTimes, drawings} from './screen.ts'
import {Viewport, appendTrails, frame, trailCells} from './shared.ts'

const START = {color: '#da702c', id: 'a', x: 0, y: 0}
const VIEWPORT = Viewport.make({height: 1040, width: 2600})

it('fills skipped cells on the 26px grid and lets separate passes blend until they fade', () => {
	const across = {...START, x: 0.04}
	const first = trailCells(Option.none(), START, VIEWPORT, 0)
	const second = appendTrails(first, [START], [across], VIEWPORT, 100)
	assert.deepStrictEqual(
		Array.map(second, cell => [cell.x, cell.y]),
		[
			[1, 1],
			[27, 1],
			[53, 1],
			[79, 1],
			[105, 1]
		]
	)
	const back = appendTrails(second, [across], [START], VIEWPORT, 200)
	assert.deepStrictEqual(Array.map(back, Struct.get('x')), [1, 27, 53, 79, 105, 79, 53, 27, 1])
	assert.strictEqual(Array.length(Array.dedupe(Array.map(back, Struct.get('key')))), 9)
	assert.deepStrictEqual(appendTrails(back, [START], [START], VIEWPORT, 1200), [])
	assert.strictEqual(Array.length(trailCells(Option.some(START), {...START, color: '#879a39'}, VIEWPORT, 1200)), 1)
})

it('keeps only the newest 1,024 passes across a busy stage', () => {
	const starts = Array.makeBy(12, index => ({...START, id: `p${index}`}))
	const cells = appendTrails(
		[],
		starts,
		Array.map(starts, point => ({...point, x: 1})),
		VIEWPORT,
		0
	)
	assert.strictEqual(cells.length, 1024)
	assert.deepStrictEqual(Option.map(Array.last(cells), Struct.get('x')), Option.some(2601))
})

it('draws the other visitors on the profile and uses only this tab for its own trail', () => {
	const own = VisitorId.make('reader')
	function guest(id: string, page: Page) {
		return Visitor.make({...START, id: VisitorId.make(id), name: id, onProfile: page === 'profile'})
	}
	const room = Scene.make({own, visitors: [guest(own, 'profile'), guest('other', 'profile'), guest('print', 'cv')]})
	const local = MoveVisitor.make({x: 0.5, y: 0.6})
	const drawing = frame(Option.some(room), Option.some(local), START.color, 0, VIEWPORT)
	assert.deepStrictEqual(Array.map(drawing.visitors, Struct.get('id')), ['other'])
	assert.deepStrictEqual(Array.map(drawing.points, Struct.get('id')), ['other', 'own'])
	assert.deepStrictEqual(Option.map(Array.last(drawing.points), Struct.get('x')), Option.some(local.x))
	assert.strictEqual(room.visitors.length, 3)
	assert.deepStrictEqual(frame(Option.none(), Option.none(), START.color, 1000, VIEWPORT).points, [])
})

it.effect(
	'rests while nothing moves, drops trails on reduced motion and resumes at the current positions',
	Effect.fnUntraced(function* () {
		const motion = yield* SubscriptionRef.make(true)
		const clock = yield* SubscriptionRef.make({at: 0, x: 0.1})
		const drawn = yield* Queue.unbounded<Option.Option<number>>()
		yield* drawings(
			SubscriptionRef.changes(motion),
			pipe(
				clock,
				SubscriptionRef.changes,
				Stream.map(tick =>
					frame(Option.none(), Option.some(MoveVisitor.make({x: tick.x, y: 0.5})), START.color, tick.at, VIEWPORT)
				)
			)
		).pipe(
			Stream.runForEach(scene =>
				Queue.offer(
					drawn,
					Option.map(scene, drawing => drawing.trails.length)
				)
			),
			Effect.forkScoped
		)
		assert.deepStrictEqual(yield* Queue.take(drawn), Option.some(1))
		// The pass fades after a second, which is drawn once; the ticks after it draw nothing.
		yield* SubscriptionRef.set(clock, {at: 1000, x: 0.1})
		assert.deepStrictEqual(yield* Queue.take(drawn), Option.some(0))
		yield* SubscriptionRef.set(clock, {at: 1050, x: 0.1})
		yield* SubscriptionRef.set(clock, {at: 1100, x: 0.2})
		assert.isAbove(Option.getOrThrow(yield* Queue.take(drawn)), 1)
		yield* SubscriptionRef.set(motion, false)
		assert.deepStrictEqual(yield* Queue.take(drawn), Option.none())
		yield* SubscriptionRef.set(clock, {at: 1200, x: 0.9})
		yield* SubscriptionRef.set(motion, true)
		assert.deepStrictEqual(yield* Queue.take(drawn), Option.some(1))
	})
)

it.effect(
	'draws for a second after a change at rest, and never while nothing changes',
	Effect.fnUntraced(function* () {
		const changes = yield* SubscriptionRef.make(0)
		const times = yield* Ref.make(Array.empty<number>())
		yield* SubscriptionRef.changes(changes).pipe(
			drawingTimes,
			Stream.runForEach(at => Ref.update(times, Array.append(at))),
			Effect.forkScoped({startImmediately: true})
		)
		const rest = Effect.repeat(TestClock.adjust('10 millis'), {times: 300})
		yield* rest
		const first = Array.length(yield* Ref.get(times))
		yield* rest
		assert.strictEqual(Array.length(yield* Ref.get(times)), first)
		yield* SubscriptionRef.set(changes, 1)
		yield* rest
		const drawn = Array.drop(yield* Ref.get(times), first)
		assert.isAtLeast(Option.getOrThrow(Array.last(drawn)) - Option.getOrThrow(Array.head(drawn)), 1000)
	})
)
