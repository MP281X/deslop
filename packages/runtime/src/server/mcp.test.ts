import {assert, it} from '@effect/vitest'

import {
	Array,
	Context,
	Deferred,
	Effect,
	Exit,
	Function,
	Layer,
	Logger,
	MutableList,
	MutableRef,
	Option,
	Predicate,
	Schema,
	String,
	Struct,
	Tracer
} from 'effect'

// oxlint-disable-next-line @deslop/lint/test-boundaries -- which page a tool brings shows only in the registry it is added to.
import {McpSchema, McpServer, Tool, Toolkit} from 'effect/ai'

import {VIEW_META, renderMcp, viewed} from './mcp-app.ts'
import {layerJudged, layerStructuredTools} from './mcp.ts'

import {CurrentUser, Member, UserId} from '#shared/auth.ts'
import {answered, layerAnswers} from '#shared/spans.ts'

const ACCESS = {count_item: 'user', failed_items: 'user', list_items: 'user', lost_items: 'user'} as const

class NoItemError extends Schema.TaggedError<NoItemError, {readonly brand: unique symbol}>()('NoItemError', {
	message: Schema.String
}) {}

function tool<const Name extends Lowercase<string>>(name: Name) {
	return Tool.make(name, {parameters: Tool.EmptyParams, success: Schema.Struct({done: Schema.Boolean})})
}

function cardOf(answer: unknown) {
	if (!Predicate.hasProperty(answer, '_meta') || !Predicate.isObject(answer._meta)) return undefined
	if (!Predicate.hasProperty(answer._meta, VIEW_META) || !Predicate.isString(answer._meta[VIEW_META])) return undefined
	return answer._meta[VIEW_META]
}

const lost = Tool.make('lost_items', {
	failure: Schema.String,
	parameters: Tool.EmptyParams,
	success: Schema.Struct({done: Schema.Boolean})
})
const failedTool = Tool.make('failed_items', {
	failure: Schema.String,
	parameters: Tool.EmptyParams,
	success: Schema.Struct({done: Schema.Boolean})
})
const tools = Toolkit.make(
	viewed(tool('list_items'), {title: 'Items'}),
	viewed(lost, {title: 'Lost'}),
	viewed(failedTool, {title: 'Failed'}),
	tool('count_item')
)

const handlers = tools.toLayer({
	count_item: () => Effect.succeed({done: true}),
	failed_items: Effect.fnUntraced(function* () {
		yield* renderMcp(h => h.p.children('secret'))
		return yield* Effect.fail('Storage failed.')
	}),
	list_items: Effect.fnUntraced(function* () {
		yield* renderMcp(h => h.p.children('shown'))
		return {done: true}
	}),
	lost_items: Effect.fnUntraced(function* () {
		yield* renderMcp(() => {
			throw NoItemError.make({message: 'View crashed.'})
		})
		return {done: true}
	})
})

// The registry each tool is added to, which keeps what a call of it runs.
function keeping() {
	const calls = MutableList.make<Parameters<McpServer.McpServer['Service']['addTool']>[0]['handle']>()
	return {
		calls,
		registry: Layer.provide(
			Layer.effect(
				McpServer.McpServer,
				Effect.map(McpServer.McpServer, server => ({
					...server,
					addTool: options => Effect.sync(() => MutableList.append(calls, options.handle))
				}))
			),
			McpServer.McpServer.layer
		)
	}
}

const asked = Effect.provideService(McpSchema.McpRequestContext, {
	clientCapabilities: McpSchema.ClientCapabilities.make({}),
	clientId: 1,
	protocolVersion: '2025-11-25'
})

const registered = McpServer.toolkit(tools).pipe(
	Layer.provide(handlers),
	Layer.provideMerge(layerStructuredTools(ACCESS)),
	Layer.provide(McpServer.McpServer.layer)
)

it.effect(
	'gives a viewed tool the one page its picture is drawn in, and a plain tool none',
	Effect.fnUntraced(function* () {
		const server = Context.get(yield* Layer.build(registered), McpServer.McpServer)
		assert.deepStrictEqual(
			Array.map(server.resources, each => Struct.pick(each.resource, ['_meta', 'name', 'uri'])),
			[
				{_meta: {ui: {csp: {resourceDomains: []}, prefersBorder: true}}, name: 'Items', uri: 'ui://deslop/list_items'},
				{_meta: {ui: {csp: {resourceDomains: []}, prefersBorder: true}}, name: 'Lost', uri: 'ui://deslop/lost_items'},
				{
					_meta: {ui: {csp: {resourceDomains: []}, prefersBorder: true}},
					name: 'Failed',
					uri: 'ui://deslop/failed_items'
				}
			]
		)
		assert.deepStrictEqual(
			Array.map(server.tools, each => [each.tool.name, each.tool._meta]),
			[
				['list_items', {ui: {resourceUri: 'ui://deslop/list_items'}}],
				['lost_items', {ui: {resourceUri: 'ui://deslop/lost_items'}}],
				['failed_items', {ui: {resourceUri: 'ui://deslop/failed_items'}}],
				['count_item', undefined]
			]
		)
	})
)

it.effect(
	'attaches a picture only to a successful result without leaking it to the model, and still answers when drawing fails',
	Effect.fnUntraced(function* () {
		const kept = keeping()
		const logged = MutableRef.make(0)
		const context = yield* McpServer.toolkit(tools).pipe(
			Layer.provide(handlers),
			Layer.provide(layerStructuredTools(ACCESS)),
			Layer.provide(kept.registry),
			Layer.merge(Logger.layer([Logger.make(() => MutableRef.increment(logged))])),
			Layer.build
		)
		const answers = yield* Effect.forEach(MutableList.toArray(kept.calls), call => call({}), {concurrency: 1}).pipe(
			Effect.provideContext(context),
			asked
		)
		const metas = Array.map(answers, cardOf)
		assert.isTrue(Predicate.isString(metas[0]) && String.includes(metas[0], '<p>shown</p>'))
		assert.deepStrictEqual(Array.drop(metas, 1), [undefined, undefined, undefined])
		assert.deepStrictEqual(
			Array.map(answers, answer =>
				Predicate.hasProperty(answer, 'structuredContent') ? answer.structuredContent : undefined
			),
			[{done: true}, {done: true}, undefined, {done: true}]
		)
		assert.strictEqual(MutableRef.get(logged), 1)
	})
)

it.effect(
	'keeps concurrent callers’ pictures apart',
	Effect.fnUntraced(function* () {
		const kept = keeping()
		const aliceEntered = yield* Deferred.make<void>()
		const bobFinished = yield* Deferred.make<void>()
		const perUser = Toolkit.make(
			viewed(Tool.make('own_items', {parameters: Tool.EmptyParams, success: Schema.Struct({who: Schema.String})}), {
				title: 'Own'
			})
		)
		const context = yield* McpServer.toolkit(perUser).pipe(
			Layer.provide(
				perUser.toLayer({
					own_items: Effect.fnUntraced(function* () {
						const who = Option.match(yield* Effect.serviceOption(CurrentUser), {
							onNone: Function.constant(''),
							onSome: Struct.get('name')
						})
						yield* renderMcp(h => h.p.children(who))
						if (who === 'alice') {
							yield* Deferred.succeed(aliceEntered, undefined)
							yield* Deferred.await(bobFinished)
						}
						return {who}
					})
				})
			),
			Layer.provide(layerStructuredTools({own_items: 'user'})),
			Layer.provide(kept.registry),
			Layer.build
		)
		const call = Option.getOrThrow(Array.head(MutableList.toArray(kept.calls)))
		function runAs(id: string, name: string) {
			return call({}).pipe(
				Effect.provideContext(context),
				Effect.provideService(CurrentUser, Member.make({id: UserId.make(id), kind: 'user', name})),
				asked
			)
		}
		const [alice, bob] = yield* Effect.all(
			[
				runAs('github:1', 'alice'),
				Deferred.await(aliceEntered).pipe(
					Effect.andThen(runAs('github:2', 'bob')),
					Effect.tap(() => Deferred.succeed(bobFinished, undefined))
				)
			],
			{concurrency: 'unbounded'}
		)
		const aliceCard = cardOf(alice) ?? ''
		const bobCard = cardOf(bob) ?? ''
		assert.isTrue(String.includes(aliceCard, '<p>alice</p>'))
		assert.isTrue(String.includes(bobCard, '<p>bob</p>'))
		assert.isFalse(String.includes(aliceCard, 'bob'))
		assert.isFalse(String.includes(bobCard, 'alice'))
	})
)

it.effect(
	'runs a tool only for whom it names, and a refused call reads and draws nothing',
	Effect.fnUntraced(function* () {
		const kept = keeping()
		const reads = MutableRef.make(0)
		const draws = MutableRef.make(0)
		const guarded = Toolkit.make(
			viewed(tool('list_items'), {title: 'Items'}),
			viewed(tool('admin_items'), {title: 'Admin'}),
			tool('count_item')
		)
		const context = yield* McpServer.toolkit(guarded).pipe(
			Layer.provide(
				guarded.toLayer({
					admin_items: Effect.fnUntraced(function* () {
						MutableRef.increment(reads)
						yield* renderMcp(h => {
							MutableRef.increment(draws)
							return h.p.children('admin')
						})
						return {done: true}
					}),
					count_item: () => Effect.succeed({done: true}),
					list_items: Effect.fnUntraced(function* () {
						yield* renderMcp(h => h.p.children('user'))
						return {done: true}
					})
				})
			),
			Layer.provide(layerStructuredTools({count_item: 'admin', list_items: 'user'})),
			Layer.provide(kept.registry),
			Layer.build
		)
		const ran = Effect.fnUntraced(function* () {
			return Array.map(
				yield* Effect.forEach(MutableList.toArray(kept.calls), call => call({}), {concurrency: 1}),
				answer => !Predicate.hasProperty(answer, 'isError') || answer.isError !== true
			)
		}, Effect.provideContext(context))
		function as(kind: Member['kind']) {
			return asked(
				Effect.provideService(ran(), CurrentUser, Member.make({id: UserId.make('github:7'), kind, name: 'someone'}))
			)
		}
		assert.deepStrictEqual(yield* as('user'), [true, false, false])
		assert.deepStrictEqual([MutableRef.get(reads), MutableRef.get(draws)], [0, 0])
		assert.deepStrictEqual(yield* as('admin'), [true, true, true])
		assert.deepStrictEqual([MutableRef.get(reads), MutableRef.get(draws)], [1, 1])
	})
)

const reading = Toolkit.make(
	Tool.make('read_item', {
		failure: NoItemError,
		parameters: Schema.Struct({id: Schema.Literals(['kept', 'gone', 'unreadable', 'broken'])}),
		success: Schema.Struct({done: Schema.Boolean})
	})
)

it.effect(
	'records an answer and arguments it cannot read as no failure, and any other error of a tool as failed, declared or not',
	Effect.fnUntraced(function* () {
		const kept = keeping()
		const failed = MutableList.make<boolean>()
		const context = yield* McpServer.toolkit(reading).pipe(
			Layer.provide(
				layerJudged(
					reading,
					reading.toLayer({
						read_item: input => {
							if (input.id === 'broken') return Effect.die('broken')
							if (input.id === 'gone') return Effect.fail(answered(NoItemError.make({message: 'No such item.'})))
							if (input.id === 'unreadable') return Effect.fail(NoItemError.make({message: 'Storage failed.'}))
							return Effect.succeed({done: true})
						}
					})
				)
			),
			Layer.provide(layerStructuredTools({read_item: 'user'})),
			Layer.provide(kept.registry),
			Layer.provideMerge(layerAnswers),
			Layer.provide(
				Layer.succeed(
					Tracer.Tracer,
					Tracer.make({
						span: options => {
							const span = new Tracer.NativeSpan(options)
							const end = span.end.bind(span)
							span.end = (at, exit) => {
								end(at, exit)
								MutableList.append(failed, Exit.isFailure(exit))
							}
							return span
						}
					})
				)
			),
			Layer.build
		)
		const call = Option.getOrThrow(Array.head(MutableList.toArray(kept.calls)))
		yield* Effect.forEach(
			['kept', 'gone', 'unread', 'unreadable', 'broken'],
			id =>
				call({id}).pipe(
					// As Effect's server ends the span of a call: by an error of its own whatever the tool answered instead.
					Effect.filterOrFail(result => !Predicate.hasProperty(result, 'isError') || result.isError !== true),
					Effect.withSpan('Spec.call'),
					Effect.exit
				),
			{concurrency: 1}
		).pipe(Effect.provideContext(context), asked)
		assert.deepStrictEqual(MutableList.toArray(failed), [false, false, false, true, true])
	})
)
