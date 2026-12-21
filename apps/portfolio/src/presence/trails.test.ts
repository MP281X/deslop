import {assert, it} from '@effect/vitest'

import {Array, Effect, Option, Queue, Stream, Struct, SubscriptionRef, pipe} from 'effect'

import type {Page} from './contract.ts'
import {MoveVisitor, Scene, Visitor, VisitorId} from './contract.ts'
import {drawings} from './screen.ts'
import {Viewport, appendTrails, botsAt, frame, trailCells} from './shared.ts'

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

it('draws two wandering bots independently of the visitor roster and uses only this tab for its own trail', () => {
	const own = VisitorId.make('reader')
	function guest(id: string, page: Page) {
		return Visitor.make({
			...START,
			github: false,
			id: VisitorId.make(id),
			name: id,
			onCv: page === 'cv',
			onProfile: page === 'profile'
		})
	}
	const room = Scene.make({own, visitors: [guest(own, 'profile'), guest('other', 'profile'), guest('print', 'cv')]})
	const local = MoveVisitor.make({x: 0.5, y: 0.6})
	const drawing = frame(Option.some(room), Option.some(local), START.color, 0, VIEWPORT)
	assert.deepStrictEqual(Array.map(drawing.visitors, Struct.get('id')), ['other'])
	assert.deepStrictEqual(Array.map(drawing.points, Struct.get('id')), ['other', 'alpha', 'beta', 'own'])
	assert.deepStrictEqual(Option.map(Array.last(drawing.points), Struct.get('x')), Option.some(local.x))
	assert.strictEqual(room.visitors.length, 3)
	assert.notDeepEqual(drawing.bots, botsAt(1))
	assert.deepStrictEqual(frame(Option.none(), Option.none(), START.color, 1000, VIEWPORT).points, botsAt(1))
})

it.effect(
	'drops trails on reduced motion and resumes at the current positions',
	Effect.fnUntraced(function* () {
		const motion = yield* SubscriptionRef.make(true)
		const clock = yield* SubscriptionRef.make(0)
		const counts = yield* Queue.unbounded<number>()
		yield* drawings(
			SubscriptionRef.changes(motion),
			pipe(
				clock,
				SubscriptionRef.changes,
				Stream.map(at => frame(Option.none(), Option.none(), START.color, at, VIEWPORT))
			)
		).pipe(
			Stream.runForEach(scene => Queue.offer(counts, Option.getOrUndefined(scene)?.trails.length ?? 0)),
			Effect.forkScoped
		)
		assert.strictEqual(yield* Queue.take(counts), 2)
		yield* SubscriptionRef.set(clock, 500)
		assert.isAbove(yield* Queue.take(counts), 2)
		yield* SubscriptionRef.set(motion, false)
		assert.strictEqual(yield* Queue.take(counts), 0)
		yield* SubscriptionRef.set(clock, 800)
		yield* SubscriptionRef.set(motion, true)
		assert.strictEqual(yield* Queue.take(counts), 2)
	})
)
