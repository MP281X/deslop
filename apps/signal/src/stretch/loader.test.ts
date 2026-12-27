import {assert, describe, it} from '@effect/vitest'

import {
	Array,
	Deferred,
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
import {WorkerKind, decodeStretchFromWorker, encodeStretchForWorker} from './spec.ts'
import type {StretchSpec, StretchUploadTarget, StretchWorkerResponseEncoded} from './spec.ts'
import {buildTestStretch} from './terrain.ts'

import {forRange} from '#rules/math.ts'

describe('stretch builder and window loader', () => {
	it('builds valid 32-byte aligned land vertices, indices and pen outlines and survives structuredClone', () => {
		const raw = buildTestStretch({fromZ: -20, toZ: 30})
		const wire: StretchWorkerResponseEncoded = {
			bad: undefined,
			id: 1,
			kind: WorkerKind.Land,
			land: encodeStretchForWorker(raw),
			ms: 2,
			sheet: undefined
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
		assert.isAbove(built.extra.solids.length, 0)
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
				},
				sheet: Function.constant(-1),
				sheetPiece: Function.constTrue
			}

			const backend: StretchBackend = {
				buildStretch: spec =>
					Effect.succeed(
						Tuple.make(
							decodeStretchFromWorker(structuredClone(encodeStretchForWorker(buildTestStretch(spec.recipe)))),
							2
						)
					),
				destroy: Function.constUndefined,
				paintSheet: () => Effect.succeed(Tuple.make({h: 2048, mips: [], w: 2048}, 1))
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

	it.effect(
		'paints a shared terrain sheet only once across concurrent stretches',
		Effect.fnUntraced(function* () {
			const paintCalls = MutableRef.make(0)
			const gate = yield* Deferred.make<void>()
			const target: StretchUploadTarget = {
				drop: Function.constUndefined,
				init: Function.constant(1024),
				next: Function.constTrue,
				sheet: Function.constant(-1),
				sheetPiece: Function.constTrue
			}
			const backend: StretchBackend = {
				buildStretch: spec => Effect.succeed(Tuple.make(buildTestStretch(spec.recipe), 1)),
				destroy: Function.constUndefined,
				paintSheet: () =>
					Effect.map(Deferred.await(gate), () => {
						MutableRef.increment(paintCalls)
						return Tuple.make({h: 2048, mips: [], w: 2048}, 1)
					})
			}
			const loader = new StretchLoader({backend, list: [], target})
			const fibers = yield* Effect.forEach([0, 1, 2, 3], () => Effect.forkChild(loader.ensureSheet('stone')), {
				concurrency: 1
			})
			yield* Effect.yieldNow
			yield* Deferred.succeed(gate, undefined)
			for (const fiber of fibers) yield* Fiber.await(fiber)
			assert.strictEqual(paintCalls.current, 1)
			loader.destroy()
		})
	)
})
