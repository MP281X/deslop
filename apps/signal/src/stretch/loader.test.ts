import {assert, describe, it} from '@effect/vitest'

import {
	Array,
	Effect,
	Fiber,
	Function,
	MutableHashMap,
	MutableHashSet,
	MutableRef,
	Number,
	Option,
	Predicate,
	Tuple,
	pipe
} from 'effect'

import {StretchLoader} from './loader.ts'
import type {StretchBackend} from './loader.ts'
import {MeetingGrounds} from './meet.ts'
import {WorkerKind, decodeStretchFromWorker, encodeStretchForWorker} from './spec.ts'
import type {StretchSpec, StretchUploadTarget, StretchWorkerResponseEncoded} from './spec.ts'
import {buildTestStretch} from './terrain.ts'

import {forRange} from '#rules/math.ts'

describe('stretch builder and window loader', () => {
	it('builds valid 32-byte aligned land vertices, indices and pen outlines and survives structuredClone', () => {
		const raw = buildTestStretch({fromZ: -20, toZ: 30})
		const wire: StretchWorkerResponseEncoded = {
			bad: undefined,
			figure: undefined,
			id: 1,
			kind: WorkerKind.Land,
			land: encodeStretchForWorker(raw),
			ms: 2
		}
		const clonedResponse = structuredClone(wire)
		assert.strictEqual(clonedResponse.kind, WorkerKind.Land)
		assert.isDefined(clonedResponse.land)
		if (Predicate.isUndefined(clonedResponse.land)) return
		const built = decodeStretchFromWorker(clonedResponse.land)
		assert.isTrue(Option.isNone(built.body.light))
		const landLayer = Array.findFirst(built.body.layers, layer => layer.kind === 'land')
		assert.isTrue(Option.isSome(landLayer))
		const firstLand = Option.getOrUndefined(landLayer)
		if (firstLand?.kind === 'land') {
			assert.strictEqual(firstLand.vertex.byteLength % 32, 0)
			assert.isAbove(firstLand.vertex.byteLength, 0)
			assert.isTrue(Option.isSome(firstLand.index))
			assert.isTrue(Option.isSome(firstLand.draws[0]?.c ?? Option.none()))
			assert.strictEqual(
				pipe(
					firstLand.index,
					Option.map(index => index.byteLength % 4),
					Option.getOrElse(Function.constant(-1))
				),
				0
			)
		}
		const penLayer = Array.findFirst(built.body.layers, layer => layer.kind === 'pen')
		assert.isTrue(Option.isSome(penLayer))
		const firstPen = Option.getOrUndefined(penLayer)
		if (firstPen?.kind === 'pen') assert.isTrue(Option.isNone(firstPen.index))
		assert.isAbove(built.extra.line.length, 0)
	})

	it.live(
		'drops out-of-window stretches before bringing new ones and never exceeds 4 cycling slots',
		Effect.fnUntraced(function* () {
			const resident = MutableHashSet.empty<string>()
			const maxCycling = MutableRef.make(0)
			const uploadSteps = MutableRef.make(0)
			const remaining = MutableHashMap.empty<string, number>()

			const target: StretchUploadTarget = {
				drop(key) {
					MutableHashSet.remove(resident, key)
					MutableHashMap.remove(remaining, key)
				},
				init(key) {
					MutableHashSet.add(resident, key)
					MutableHashMap.set(remaining, key, 3)
					const cycling = Array.countBy(Array.fromIterable(resident), id => id !== 'far')
					if (cycling > maxCycling.current) maxCycling.current = cycling
					return 491_520
				},
				next(key) {
					MutableRef.increment(uploadSteps)
					const left = Number.decrement(
						pipe(remaining, MutableHashMap.get(key), Option.getOrElse(Function.constant(1)))
					)
					MutableHashMap.set(remaining, key, left)
					return left <= 0
				}
			}

			const backend: StretchBackend = {
				buildStretch: spec =>
					Effect.succeed(
						Tuple.make(
							decodeStretchFromWorker(structuredClone(encodeStretchForWorker(buildTestStretch(spec.recipe)))),
							2
						)
					),
				destroy: Function.constUndefined
			}

			const specs: readonly StretchSpec[] = [
				{builder: 'test-land', from: 0, id: 'far', recipe: {}, to: 0},
				{builder: 'test-land', from: 0, id: 's0', recipe: {fromZ: -20, toZ: 0}, to: 100},
				{builder: 'test-land', from: 100, id: 's1', recipe: {fromZ: 0, toZ: 20}, to: 200},
				{builder: 'test-land', from: 200, id: 's2', recipe: {fromZ: 20, toZ: 40}, to: 300},
				{builder: 'test-land', from: 300, id: 's3', recipe: {fromZ: 40, toZ: 60}, to: 400},
				{builder: 'test-land', from: 400, id: 's4', recipe: {fromZ: 60, toZ: 80}, to: 500}
			]

			const loader = new StretchLoader({backend, list: specs, target})
			yield* loader.first(0)
			assert.isTrue(Option.contains(loader.status('far'), 'here'))
			assert.isTrue(Option.contains(loader.status('s0'), 'here'))

			// Advance along the road and step uploads incrementally.
			for (const metres of [150, 250, 350, 450]) {
				const fibers = yield* Effect.forEach(loader.plan(metres), task => Effect.forkChild(task), {
					concurrency: 'unbounded'
				})
				forRange(0, 12, () => {
					loader.stepUpload()
				})
				yield* Effect.yieldNow
				forRange(0, 20, () => {
					loader.stepUpload()
				})
				for (const fiber of fibers) yield* Fiber.await(fiber)
			}

			assert.isAtMost(maxCycling.current, 4)
			assert.isTrue(MutableHashSet.has(resident, 'far'))
			assert.isFalse(MutableHashSet.has(resident, 's0'))
			assert.isAbove(uploadSteps.current, 4)
			loader.destroy()
		})
	)

	it('lets two grounds meet along the corners they share, and only there', () => {
		const vertex = new Uint8Array(6 * 32)
		const places = new Float32Array(vertex.buffer)
		// Two triangles side by side, of the first and the second ground, and the same place mirrored in the middle.
		Array.forEach(
			[
				[-1, -2],
				[1, 2],
				[-1, 2],
				[-1, -2],
				[1, -2],
				[1, 2]
			],
			(place, nth) => {
				places.set([place[0] ?? 0, 0, place[1] ?? 0], nth * 8)
				vertex[nth * 32 + 28] = nth < 3 ? 1 : 2
			}
		)
		const land = new MeetingGrounds(vertex, Uint32Array.from([0, 1, 2, 3, 4, 5])).meet()
		assert.strictEqual(land.vertex.length / 32, 12)
		// How much of the other ground: half at the two shared corners, none at the third.
		assert.deepStrictEqual(
			Array.map(Array.fromIterable(land.index), corner => land.vertex[corner * 32 + 15]),
			[64, 64, 0, 64, 0, 64]
		)
	})
})
