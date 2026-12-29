import {assert, describe, it} from '@effect/vitest'

import {
	Array,
	Deferred,
	Effect,
	Exit,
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
import {WorkerKind, decodeStretchFromWorker, encodeStretchForWorker} from './spec.ts'
import type {StretchBuildResult, StretchSpec, StretchUploadTarget, StretchWorkerResponseEncoded} from './spec.ts'

import {noFaces} from '#render/faces.ts'
import {forRange} from '#rules/math.ts'

const STRETCH: StretchBuildResult = {
	body: {
		lamps: Option.none(),
		layers: [
			{
				draws: [
					{
						balls: new Float32Array(),
						c: Option.some([0, 0, 0]),
						count: 3,
						far: false,
						first: 0,
						from: 0,
						horizon: 0,
						owner: -1,
						pigment: 0,
						planes: new Float32Array(),
						r: 1,
						ring: 0,
						to: 1e9,
						visible: true
					}
				],
				faces: noFaces(),
				index: Option.some(Uint32Array.of(0, 1, 2)),
				kind: 'land',
				vertex: new Uint8Array(96)
			},
			{draws: [], faces: noFaces(), index: Option.none(), kind: 'pen', vertex: new Float32Array(14)}
		],
		light: Option.none(),
		mid: [0, 0, 0],
		origin: [0, 0, 0],
		seaLevel: 0,
		sheets: [],
		wind: [0, 1]
	},
	extra: {line: [[0, 0, 0]]}
}

describe('stretch builder and window loader', () => {
	it('keeps vertex, index and pen buffers intact across a worker boundary', () => {
		const wire: StretchWorkerResponseEncoded = {
			bad: undefined,
			figure: undefined,
			id: 1,
			kind: WorkerKind.Land,
			land: encodeStretchForWorker(STRETCH),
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
		'abandons unclaimed worker builds when leaving a sweep',
		Effect.fnUntraced(function* () {
			const started = yield* Deferred.make<void>()
			const stopped = MutableRef.make(false)
			const loader = new StretchLoader({
				backend: {
					buildStretch: () =>
						pipe(
							Deferred.succeed(started, undefined),
							Effect.andThen(Effect.never),
							Effect.ensuring(Effect.sync(() => MutableRef.set(stopped, true)))
						),
					destroy: Function.constVoid
				},
				list: [{builder: 'test-land', from: 300, id: 's3', recipe: {}, to: 400}],
				target: {drop: Function.constVoid, init: Function.constant(0), next: Function.constTrue}
			})
			const task = yield* Effect.forkChild(loader.prepare(350))
			yield* Deferred.await(started)
			loader.clear()
			yield* Fiber.join(task)
			assert.isTrue(stopped.current)
		})
	)

	it.live(
		'drops out-of-window stretches before bringing new ones and never exceeds 4 cycling slots',
		Effect.fnUntraced(function* () {
			const resident = MutableHashSet.empty<string>()
			const maxCycling = MutableRef.make(0)
			const builds = MutableRef.make(0)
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
					Effect.sync(() => {
						if (spec.id === 's3') MutableRef.increment(builds)
						return Tuple.make(decodeStretchFromWorker(structuredClone(encodeStretchForWorker(STRETCH))), 2)
					}),
				destroy: Function.constUndefined
			}

			const specs: readonly StretchSpec[] = [
				{builder: 'test-land', from: 0, id: 'far', recipe: {}, to: 0},
				{builder: 'test-land', from: 0, id: 's0', recipe: {}, to: 100},
				{builder: 'test-land', from: 100, id: 's1', recipe: {}, to: 200},
				{builder: 'test-land', from: 200, id: 's2', recipe: {}, to: 300},
				{builder: 'test-land', from: 300, id: 's3', recipe: {}, to: 400},
				{builder: 'test-land', from: 400, id: 's4', recipe: {}, to: 500}
			]

			const loader = new StretchLoader({backend, list: specs, target})
			yield* loader.first(0)
			assert.isTrue(Option.contains(loader.status('far'), 'here'))
			assert.isTrue(Option.contains(loader.status('s0'), 'here'))

			// A landing can be built ahead of time, but must not take a slot or enter the view.
			yield* loader.prepare(350)
			assert.strictEqual(builds.current, 1)
			assert.isFalse(MutableHashSet.has(resident, 's3'))
			assert.isTrue(Option.contains(loader.status('s3'), 'away'))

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
			assert.strictEqual(builds.current, 1)
			assert.isTrue(MutableHashSet.has(resident, 'far'))
			assert.isFalse(MutableHashSet.has(resident, 's0'))
			assert.isTrue(Option.isNone(loader.extra('s0')))
			assert.isAbove(uploadSteps.current, 4)
			loader.destroy()
		})
	)

	it.live(
		'unloads Lisbon once the road leaves town and reloads it when returning',
		Effect.fnUntraced(function* () {
			const resident = MutableHashSet.empty<string>()
			const remaining = MutableHashMap.empty<string, number>()

			const target: StretchUploadTarget = {
				drop(key) {
					MutableHashSet.remove(resident, key)
					MutableHashMap.remove(remaining, key)
				},
				init(key) {
					MutableHashSet.add(resident, key)
					MutableHashMap.set(remaining, key, 1)
					return 524_288
				},
				next(key) {
					const left = Number.decrement(
						pipe(remaining, MutableHashMap.get(key), Option.getOrElse(Function.constant(1)))
					)
					MutableHashMap.set(remaining, key, left)
					return left <= 0
				}
			}

			const backend: StretchBackend = {
				buildStretch: () =>
					Effect.succeed(Tuple.make(decodeStretchFromWorker(structuredClone(encodeStretchForWorker(STRETCH))), 1)),
				destroy: Function.constUndefined
			}

			const specs: readonly StretchSpec[] = [
				{builder: 'test-land', from: 0, id: 'lisbon', recipe: {}, to: 0},
				{builder: 'test-land', from: 0, id: 'far', recipe: {}, to: 0},
				{builder: 'test-land', from: 0, id: 's0', recipe: {}, to: 100},
				{builder: 'test-land', from: 100, id: 's1', recipe: {}, to: 200},
				{builder: 'test-land', from: 200, id: 's2', recipe: {}, to: 300}
			]

			const loader = new StretchLoader({ahead: 1, backend, list: specs, target})
			yield* loader.first(0)
			assert.isTrue(MutableHashSet.has(resident, 'lisbon'))
			assert.isTrue(loader.ready(0))

			// Move past index 1 (s2 covers 200..300): Lisbon drops to free VRAM.
			const forward = yield* Effect.forEach(loader.plan(250), task => Effect.forkChild(task), {concurrency: 1})
			yield* Effect.yieldNow
			forRange(0, 8, () => {
				loader.stepUpload()
			})
			for (const fiber of forward) assert.isTrue(Exit.isSuccess(yield* Fiber.await(fiber)))
			assert.isFalse(MutableHashSet.has(resident, 'lisbon'))
			assert.isFalse(loader.ready(0))

			// Return to Lisbon (metres 0): Lisbon reloads and ready(0) turns true once uploaded.
			const back = yield* Effect.forEach(loader.plan(0), task => Effect.forkChild(task), {concurrency: 1})
			yield* Effect.yieldNow
			forRange(0, 8, () => {
				loader.stepUpload()
			})
			for (const fiber of back) assert.isTrue(Exit.isSuccess(yield* Fiber.await(fiber)))
			assert.isTrue(MutableHashSet.has(resident, 'lisbon'))
			assert.isTrue(loader.ready(0))
			loader.destroy()
		})
	)
})
