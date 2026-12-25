import {assert, it} from '@effect/vitest'

import {
	Array,
	Context,
	Effect,
	Exit,
	FileSystem,
	Layer,
	MutableList,
	Option,
	Path,
	Predicate,
	Schema,
	Struct,
	Tracer
} from 'effect'

// oxlint-disable-next-line @deslop/lint/test-boundaries -- which page a tool brings shows only in the registry it is added to.
import {McpSchema, McpServer, Tool, Toolkit} from 'effect/ai'

import {McpFragment, VIEW_META, viewed} from './mcp-app.ts'
import {layerJudged, layerStructuredTools} from './mcp.ts'

import {answered, layerAnswers} from '#shared/spans.ts'

function tool<const Name extends Lowercase<string>>(name: Name) {
	return Tool.make(name, {parameters: Tool.EmptyParams, success: Schema.Struct({done: Schema.Boolean})})
}

const tools = Toolkit.merge(viewed(tool('list_items'), {title: 'Items'}), Toolkit.make(tool('count_item')))

const handlers = tools.toLayer({
	count_item: () => Effect.succeed({done: true}),
	list_items: () => Effect.succeed({done: true}),
	list_items_view: input => Effect.succeed(McpFragment.make({html: `<p>${input.result.done}</p>`}))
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
	Layer.provideMerge(layerStructuredTools),
	Layer.provide([
		McpServer.McpServer.layer,
		Path.layer,
		FileSystem.layerNoop({exists: () => Effect.succeed(false), readFileString: () => Effect.succeed('')})
	])
)

it.effect(
	'gives a viewed tool the one page its picture is drawn in, and a plain tool none',
	Effect.fnUntraced(function* () {
		const server = Context.get(yield* Layer.build(registered), McpServer.McpServer)
		assert.deepStrictEqual(
			Array.map(server.resources, each => Struct.pick(each.resource, ['_meta', 'name', 'uri'])),
			[{_meta: {ui: {csp: {resourceDomains: []}, prefersBorder: false}}, name: 'Items', uri: 'ui://deslop/list_items'}]
		)
		assert.deepStrictEqual(
			Array.map(server.tools, each => [each.tool.name, each.tool._meta]),
			[
				['list_items', {ui: {resourceUri: 'ui://deslop/list_items'}}],
				['count_item', undefined]
			]
		)
	})
)

it.effect(
	'sends the picture of a viewed tool beside its result, and nothing beside a plain one',
	Effect.fnUntraced(function* () {
		const kept = keeping()
		const context = yield* McpServer.toolkit(tools).pipe(
			Layer.provide(handlers),
			Layer.provide(layerStructuredTools),
			Layer.provide([
				kept.registry,
				Path.layer,
				FileSystem.layerNoop({exists: () => Effect.succeed(false), readFileString: () => Effect.succeed('')})
			]),
			Layer.build
		)
		const answers = yield* Effect.forEach(MutableList.toArray(kept.calls), call => call({}), {concurrency: 1}).pipe(
			Effect.provideContext(context),
			asked
		)
		assert.deepStrictEqual(
			Array.map(answers, answer => (Predicate.hasProperty(answer, '_meta') ? answer._meta : undefined)),
			[{[VIEW_META]: '<p>true</p>'}, undefined]
		)
	})
)

class NoItemError extends Schema.TaggedError<NoItemError, {readonly brand: unique symbol}>()('NoItemError', {
	message: Schema.String
}) {}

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
			Layer.provide(layerStructuredTools),
			Layer.provide([kept.registry, Path.layer, FileSystem.layerNoop({})]),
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
