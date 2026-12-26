import {assert, it} from '@effect/vitest'

import {
	Array,
	Deferred,
	Effect,
	Function,
	Layer,
	MutableList,
	MutableRef,
	Option,
	Queue,
	Scope,
	Stream,
	Tracer,
	pipe
} from 'effect'

import {TestClock} from 'effect/testing'

import {everySoOften, keepHandshake, layerRounds, round, starting} from './rounds.ts'

import {detached} from '#shared/spans.ts'

// The sampled spans an exporter under the rounds would send, in the order they ended.
function exported(app: Parameters<typeof layerRounds>[0]) {
	const names = MutableList.make<string>()
	const layer = Layer.provide(
		layerRounds(app),
		Layer.succeed(
			Tracer.Tracer,
			Tracer.make({
				span: options => {
					const span = new Tracer.NativeSpan(options)
					const end = span.end.bind(span)
					span.end = (endTime, exit) => {
						end(endTime, exit)
						if (span.sampled) MutableList.append(names, span.name)
					}
					return span
				}
			})
		)
	)
	return {
		names: () => MutableList.toArray(names),
		watched: <A, E, R>(work: Effect.Effect<A, E, R>) =>
			layer.pipe(
				Layer.build,
				Effect.flatMap(context => Effect.provideContext(work, context)),
				Effect.scoped
			)
	}
}

const step = Effect.withSpan(Effect.void, 'Spec.step')

// One request as the server that answers it records it, however it ends.
function request<A, E>(name: string, work: Effect.Effect<A, E>) {
	return Effect.exit(Effect.withSpan(work, name, {kind: 'server'}))
}

it.effect('keeps the whole trace of a round that changed something, failed, warned or was slow, and no other', () => {
	const spans = exported({everything: false})
	return spans.watched(
		Effect.gen(function* () {
			yield* round('Spec.quiet', {changed: Function.constFalse}, step)
			yield* round('Spec.changed', {changed: Function.constTrue}, step)
			yield* Effect.exit(round('Spec.failed', {changed: Function.constFalse}, Effect.andThen(step, Effect.fail('no'))))
			yield* round(
				'Spec.recovered',
				{changed: Function.constFalse},
				Effect.exit(Effect.withSpan(Effect.fail('no'), 'Spec.fails'))
			)
			yield* round(
				'Spec.warned',
				{changed: Function.constFalse},
				Effect.andThen(step, Effect.logWarning('passed over'))
			)
			yield* Effect.all(
				[round('Spec.slow', {changed: Function.constFalse}, Effect.sleep('2 seconds')), TestClock.adjust('2 seconds')],
				{concurrency: 'unbounded'}
			)
			yield* Effect.withSpan(step, 'Spec.request')
			assert.deepStrictEqual(spans.names(), [
				'Spec.step',
				'Spec.changed',
				'Spec.step',
				'Spec.failed',
				'Spec.fails',
				'Spec.recovered',
				'Spec.step',
				'Spec.warned',
				'Spec.slow',
				'Spec.step',
				'Spec.request'
			])
		})
	)
})

it.effect('tells an app it calls to record nothing, and stops holding a round that grows long', () => {
	const spans = exported({everything: false})
	return spans.watched(
		Effect.gen(function* () {
			yield* round(
				'Spec.long',
				{changed: Function.constFalse},
				Effect.gen(function* () {
					assert.isFalse((yield* Effect.currentSpan).sampled)
					yield* pipe(step, Array.replicate(999), Effect.forEach(Function.identity, {concurrency: 1, discard: true}))
					assert.strictEqual(spans.names().length, 0)
					yield* step
					assert.strictEqual(spans.names().length, 1000)
				})
			)
			assert.strictEqual(spans.names().length, 1001)
		})
	)
})

it.effect('keeps only the slow and failed work of an app that holds everything, and no stream for being long', () => {
	const spans = exported({everything: true})
	return spans.watched(
		Effect.gen(function* () {
			yield* Effect.withSpan(step, 'Spec.request')
			yield* step.pipe(Effect.andThen(Effect.fail('no')), Effect.withSpan('Spec.failed'), Effect.exit)
			const waits = Effect.sleep('2 seconds')
			yield* Effect.all(
				[
					step.pipe(Effect.andThen(waits), Effect.withSpan('Spec.slow')),
					Effect.withSpan(waits, 'Spec.stream', {attributes: {'rpc.stream': true}}),
					TestClock.adjust('2 seconds')
				],
				{concurrency: 'unbounded'}
			)
			assert.deepStrictEqual(spans.names(), ['Spec.step', 'Spec.failed', 'Spec.step', 'Spec.slow'])
			const seen = spans.names().length
			const steps = pipe(step, Array.replicate(999), Effect.forEach(Function.identity, {concurrency: 1, discard: true}))
			// Only the thousand steps of a stream that hold a failure, then its last ones with the stream itself, and all of a request that takes as many.
			yield* steps.pipe(
				Effect.andThen(step),
				Effect.andThen(Effect.exit(Effect.withSpan(Effect.fail('no'), 'Spec.failed'))),
				Effect.andThen(steps),
				Effect.andThen(steps),
				Effect.withSpan('Spec.stream', {attributes: {'rpc.stream': true}})
			)
			assert.strictEqual(spans.names().length, seen + 2000)
			yield* steps.pipe(Effect.andThen(step), Effect.withSpan('Spec.request'))
			assert.strictEqual(spans.names().length, seen + 3001)
			// A request says its route and status only while its span is sampled.
			yield* pipe(
				Effect.currentSpan,
				Effect.map(span => assert.isTrue(span.sampled)),
				Effect.withSpan('Spec.request', {kind: 'server'})
			)
			const after = spans.names().length
			// Scope keeps its own refused requests and RPC errors, not normal 200s or handled client 4xx.
			yield* request('POST /mcp', Effect.annotateCurrentSpan('http.response.status_code', 200))
			yield* Effect.withSpan(Effect.annotateCurrentSpan('http.response.status_code', 404), 'Spec.client', {
				kind: 'client'
			})
			yield* request('POST /mcp', Effect.annotateCurrentSpan('http.response.status_code', 400))
			yield* request('POST /mcp', request('tools/list', Effect.annotateCurrentSpan('rpc.status_code', '-32602')))
			assert.deepStrictEqual(Array.drop(spans.names(), after), ['POST /mcp', 'tools/list', 'POST /mcp'])
		})
	)
})

it.effect(
	'holds startup spans under Server.start, dropping clean starts and keeping failed, warned or slow ones',
	() => {
		const spans = exported({everything: false})
		return spans.watched(
			Effect.gen(function* () {
				// A clean, fast start drops its bare startup spans; an incoming request or a changed round stays independent.
				yield* starting(
					Effect.gen(function* () {
						yield* Effect.withSpan(Effect.void, 'Spec.sqlite')
						yield* Effect.void.pipe(Effect.withSpan('Spec.sqlite'), Effect.withSpan('Notes.indexNotes'))
						yield* request('GET /api/notes', Effect.void)
						yield* round('Store.migrate', {changed: Function.constTrue}, step)
					})
				)
				assert.deepStrictEqual(spans.names(), ['GET /api/notes', 'Spec.step', 'Store.migrate'])

				// A span after startup is no longer held by Server.start and has no parent.
				yield* Effect.currentSpan.pipe(
					Effect.map(span => assert.isTrue(Option.isNone(span.parent))),
					Effect.withSpan('Spec.after')
				)
				assert.deepStrictEqual(Array.drop(spans.names(), 3), ['Spec.after'])

				// A failed start keeps Server.start and every child span.
				const beforeFail = spans.names().length
				yield* Effect.withSpan(Effect.void, 'Spec.sqlite').pipe(
					Effect.andThen(Effect.fail('boom')),
					starting,
					Effect.exit
				)
				assert.deepStrictEqual(Array.drop(spans.names(), beforeFail), ['Spec.sqlite', 'Server.start'])

				// A slow start keeps Server.start and every child span.
				const beforeSlow = spans.names().length
				yield* Effect.all(
					[
						Effect.withSpan(Effect.void, 'Spec.sqlite').pipe(Effect.andThen(Effect.sleep('2 seconds')), starting),
						TestClock.adjust('2 seconds')
					],
					{concurrency: 'unbounded'}
				)
				assert.deepStrictEqual(Array.drop(spans.names(), beforeSlow), ['Spec.sqlite', 'Server.start'])

				// A warned start keeps Server.start and every child span.
				const beforeWarn = spans.names().length
				yield* starting(Effect.withSpan(Effect.logWarning('slow disk'), 'Spec.sqlite'))
				assert.deepStrictEqual(Array.drop(spans.names(), beforeWarn), ['Spec.sqlite', 'Server.start'])

				// Detached background work begun during a clean start is its own trace, and a plain forked span that outlives a clean start still shows if it fails, warns or is slow.
				const beforeBg = spans.names().length
				const release = yield* Deferred.make<void>()
				const scope = yield* Scope.Scope
				yield* starting(
					Effect.gen(function* () {
						yield* detached('Notes.organize', Effect.andThen(Deferred.await(release), Effect.fail('bad'))).pipe(
							Effect.exit,
							Effect.forkIn(scope, {startImmediately: true})
						)
						yield* Deferred.await(release).pipe(
							Effect.andThen(Effect.fail('late')),
							Effect.withSpan('Spec.lateFail'),
							Effect.exit,
							Effect.forkIn(scope, {startImmediately: true})
						)
						yield* Deferred.await(release).pipe(
							Effect.withSpan('Spec.lateQuiet'),
							Effect.forkIn(scope, {startImmediately: true})
						)
					})
				)
				yield* Deferred.succeed(release, undefined)
				yield* Effect.yieldNow
				assert.deepStrictEqual(Array.drop(spans.names(), beforeBg), ['Notes.organize', 'Spec.lateFail'])
			})
		)
	}
)

it.effect('sends a handshake only when it went wrong, and all of one an agent used something through', () => {
	const spans = exported({everything: false})
	return spans.watched(
		Effect.gen(function* () {
			yield* request('GET /api/runtime', step)
			yield* request('GET /api/identify/changes', Effect.annotateCurrentSpan('rpc.stream', true))
			yield* request('POST /mcp', request('tools/list', step))
			// Asked by an app that lets its own part go.
			const quiet = Tracer.externalSpan({
				sampled: false,
				spanId: '1111111111111111',
				traceId: '11111111111111111111111111111111'
			})
			yield* Effect.withParentSpan(request('POST /api/identify', step), quiet)
			yield* request(
				'POST /mcp',
				Effect.andThen(
					Effect.annotateCurrentSpan('rpc.stream', true),
					request('subscriptions/listen', Effect.annotateCurrentSpan('rpc.status_code', '-32603'))
				)
			)
			// Nor is what begins under one once it was answered.
			const answered = yield* Effect.flatten(request('GET /api/runtime', Effect.currentSpan))
			yield* Effect.withSpan(Effect.void, 'Spec.late', {parent: answered})
			assert.deepStrictEqual(spans.names(), [])
			yield* Effect.withParentSpan(request('POST /api/identify', Effect.fail('no')), quiet)
			yield* request('POST /mcp', Effect.annotateCurrentSpan('http.response.status_code', 406))
			yield* request('POST /mcp', request('tools/list', Effect.annotateCurrentSpan('rpc.status_code', '-32602')))
			yield* request('GET /api/notes', Effect.void)
			yield* request(
				'POST /mcp',
				Effect.andThen(
					keepHandshake,
					request(
						'tools/call read',
						Effect.map(Effect.currentSpan, span => assert.isTrue(span.sampled))
					)
				)
			)
			// Work an app starts by itself is no handshake.
			yield* Effect.withSpan(Effect.void, 'Spec.start')
			assert.deepStrictEqual(spans.names(), [
				'POST /api/identify',
				'POST /mcp',
				'tools/list',
				'POST /mcp',
				'GET /api/notes',
				'tools/call read',
				'POST /mcp',
				'Spec.start'
			])
		})
	)
})

it.effect('marks what is dropped when quiet: a round, and all of an app that holds everything', () => {
	const marked = Effect.map(Effect.currentSpan, span => span.attributes.get('quiet.dropped') === true)
	const requests = Effect.forEach(
		['GET /api/notes', 'POST /mcp'],
		name => Effect.withSpan(marked, name, {kind: 'server'}),
		{concurrency: 1}
	)
	return Effect.gen(function* () {
		assert.deepStrictEqual(yield* exported({everything: false}).watched(requests), [false, false])
		assert.deepStrictEqual(yield* exported({everything: true}).watched(requests), [true, true])
		assert.isTrue(
			yield* exported({everything: false}).watched(round('Spec.round', {changed: Function.constFalse}, marked))
		)
	})
})

it.effect('lets what outlives a quiet round go with it', () => {
	const spans = exported({everything: false})
	return spans.watched(
		Effect.gen(function* () {
			const release = yield* Deferred.make<void>()
			const scope = yield* Scope.Scope
			yield* round(
				'Spec.quiet',
				{changed: Function.constFalse},
				pipe(
					Deferred.await(release),
					Effect.withSpan('Spec.late'),
					Effect.forkIn(scope, {startImmediately: true}),
					Effect.andThen(step)
				)
			)
			yield* Deferred.succeed(release, undefined)
			yield* Effect.yieldNow
			assert.deepStrictEqual(spans.names(), [])
		})
	)
})

it.effect('runs at start, at each interval and once for however many wakes came during a round, past a failure', () =>
	Effect.scoped(
		Effect.gen(function* () {
			const rounds = MutableRef.make(0)
			const wake = yield* Queue.unbounded<void>()
			yield* everySoOften(
				'Spec.rounds',
				{every: '1 minute', failed: 'The round failed', when: Stream.fromQueue(wake)},
				Effect.gen(function* () {
					if (MutableRef.incrementAndGet(rounds) === 1) return yield* Effect.fail('no')
					yield* Effect.sleep('1 second')
					return false
				})
			)
			yield* TestClock.adjust('59 seconds')
			assert.strictEqual(MutableRef.get(rounds), 1)
			yield* TestClock.adjust('1 second')
			assert.strictEqual(MutableRef.get(rounds), 2)
			yield* Queue.offerAll(wake, Array.makeBy(3, Function.constUndefined))
			yield* TestClock.adjust('30 seconds')
			assert.strictEqual(MutableRef.get(rounds), 3)
		})
	)
)
