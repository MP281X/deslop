import {Array, Struct, pipe} from 'effect'

// The Node modules Effect wraps, each named with or without its node: prefix, as Effect's node-builtin-import lists them; NodeHttpServer alone takes Node's own server constructor.
const NODE_MODULES = [
	{message: "Use ChildProcess from 'effect/process'.", modules: ['child_process']},
	{message: "Use Console from 'effect'.", modules: ['console']},
	{message: "Use the 'effect/crypto' services: SecureRandom, Digest, Signature.", modules: ['crypto']},
	{message: "Use FileSystem from 'effect'.", modules: ['fs', 'fs/promises']},
	{
		allowImportNames: ['createServer'],
		message: "Use HttpClient from 'effect/http'; import only createServer, which NodeHttpServer takes.",
		modules: ['http']
	},
	{message: "Use HttpClient from 'effect/http'.", modules: ['https']},
	{message: "Use Path from 'effect'.", modules: ['path', 'path/posix', 'path/win32']},
	{message: "Use Stream from 'effect'.", modules: ['stream', 'stream/promises', 'stream/web']},
	{message: 'Use Effect.sleep or Schedule.', modules: ['timers', 'timers/promises']}
]

const NUMBER_CHECK_MESSAGE =
	'Model a missing number with Option and validate one with Schema.Finite; Number.parse reads one from text.'
const RUN_MESSAGE =
	'Run a server entry with NodeRuntime.runMain, a browser entry with pipe(layer, Layer.launch, Effect.runFork), Effects in views through Effect UI, and Effects a callback starts through FiberSet.makeRuntime.'
const RUNNERS = [
	'runCallback',
	'runCallbackWith',
	'runFork',
	'runForkWith',
	'runPromise',
	'runPromiseExit',
	'runPromiseExitWith',
	'runPromiseWith',
	'runSync',
	'runSyncExit',
	'runSyncExitWith',
	'runSyncWith'
]
export const MAP_MESSAGE =
	'Use HashMap, or MutableHashMap for local mutation; for identity keys, wrap objects the code owns in Equal.byReferenceUnsafe, which marks them reference-compared globally.'
export const SET_MESSAGE =
	'Use HashSet, or MutableHashSet for local mutation; for identity keys, wrap objects the code owns in Equal.byReferenceUnsafe, which marks them reference-compared globally.'

export const RESTRICTED_PROPERTIES = [
	{message: 'Name the log level: Effect.logInfo, logWarning, logError or logDebug.', object: 'Effect', property: 'log'},
	// The Effect compiler's preferEffectRecord diagnostic owns keys, values, entries, fromEntries, hasOwn and hasOwnProperty.
	{
		allowProperties: ['entries', 'fromEntries', 'hasOwn', 'keys', 'values'],
		message: "Use Record or Struct from 'effect'.",
		object: 'Object'
	},
	// A launched entry layer is the one runFork, which the syntax rule below allows.
	...pipe(
		RUNNERS,
		Array.filter(property => property !== 'runFork'),
		Array.map(property => ({message: RUN_MESSAGE, object: 'Effect', property}))
	),
	{message: RUN_MESSAGE, object: 'ManagedRuntime', property: 'make'},
	{message: 'Use Number.max.', object: 'Math', property: 'max'},
	{
		message: 'Keep the Option; Schema.OptionFromOptionalKey encodes it for the wire.',
		object: 'Option',
		property: 'getOrNull'
	},
	{message: 'Use Number.min.', object: 'Math', property: 'min'},
	{message: 'Use Number.round.', object: 'Math', property: 'round'},
	{message: 'Use Schema.Struct.', object: 'Schema', property: 'Class'},
	{message: 'Use a branded schema.', object: 'Schema', property: 'Opaque'},
	{message: 'Use Schema.Struct.', object: 'Schema', property: 'TaggedClass'},
	{message: 'Use Schema.Struct.', object: 'Data', property: 'Class'},
	{message: 'Use Schema.TaggedError.', object: 'Data', property: 'Error'},
	{message: 'Use Schema.Struct.', object: 'Data', property: 'TaggedClass'},
	{message: 'Use Schema.TaggedError.', object: 'Data', property: 'TaggedError'},
	...Array.map(
		[
			'addEventListener',
			'cancelAnimationFrame',
			'cancelIdleCallback',
			'dispatchEvent',
			'localStorage',
			'navigator',
			'removeEventListener',
			'requestAnimationFrame',
			'requestIdleCallback',
			'sessionStorage',
			'structuredClone'
		],
		property => ({message: `Use the bare ${property} global.`, object: 'window', property})
	),
	// Effect detects the global calls, but the DOM Window methods resolve to different symbols.
	...Array.map(['setInterval', 'setTimeout'], property => ({
		message: 'Use Effect.sleep or Schedule.',
		object: 'window',
		property
	})),
	{message: 'Use HttpClient.', object: 'window', property: 'fetch'},
	{message: 'Use Clock.', object: 'window', property: 'performance'}
]

// Match Tailwind class arguments, without including the fluent builder or its later children.
function classLiterals(pattern: string) {
	return pipe(
		['Literal[value=/', 'TemplateElement[value.raw=/'],
		Array.flatMap(value => [
			`CallExpression[callee.property.name="class"] > ${value}${pattern}/].arguments`,
			`CallExpression[callee.property.name="class"] > .arguments ${value}${pattern}/]`
		]),
		Array.join(', ')
	)
}

export const restrictedGlobals = {
	checkGlobalObject: true,
	globalObjects: ['window'],
	globals: [
		{message: 'Use import.meta.dirname.', name: '__dirname'},
		{message: 'Use import.meta.filename.', name: '__filename'},
		{message: 'Interrupt an Effect fiber or close its Scope.', name: 'clearTimeout'},
		{message: 'Interrupt an Effect fiber or close its Scope.', name: 'clearInterval'},
		{message: 'Schedule work with Effect and Scope.', name: 'setImmediate'},
		{message: 'Interrupt an Effect fiber or close its Scope.', name: 'clearImmediate'},
		{message: 'Schedule work with Effect and Scope.', name: 'queueMicrotask'},
		{message: 'Interrupt through Effect: a fiber, Effect.timeout, or a Scope.', name: 'AbortController'},
		{message: "Import Array from 'effect'.", name: 'Array'},
		{message: 'Use Base64 or Base64Url from effect/encoding.', name: 'atob'},
		{message: "Import Boolean from 'effect'.", name: 'Boolean'},
		{message: 'Use Base64 or Base64Url from effect/encoding.', name: 'btoa'},
		{message: 'Use the effect/crypto services: SecureRandom, Digest, Signature.', name: 'crypto'},
		{message: 'Define a Schema.TaggedError and fail with it.', name: 'Error'},
		{message: NUMBER_CHECK_MESSAGE, name: 'isFinite'},
		{message: NUMBER_CHECK_MESSAGE, name: 'isNaN'},
		{message: MAP_MESSAGE, name: 'Map'},
		{message: NUMBER_CHECK_MESSAGE, name: 'NaN'},
		{message: "Import Number from 'effect'.", name: 'Number'},
		{message: 'Use Number.parse.', name: 'parseFloat'},
		{message: 'Use Number.parse.', name: 'parseInt'},
		{message: 'Use Effect: Effect.tryPromise at the boundary, Effect.all to combine.', name: 'Promise'},
		{message: "Use Predicate or Record from 'effect'.", name: 'Reflect'},
		{message: SET_MESSAGE, name: 'Set'},
		{message: "Import String from 'effect'.", name: 'String'},
		{message: 'Read configuration with Config and services from the context.', name: 'global'},
		{message: 'Read configuration with Config and services from the context.', name: 'globalThis'}
	]
}

export const restrictedImports = {
	paths: [
		{importNames: RUNNERS, message: RUN_MESSAGE, name: 'effect/Effect'},
		...Array.flatMap(NODE_MODULES, restriction =>
			Array.flatMap(restriction.modules, module =>
				Array.map([module, `node:${module}`], name => ({...Struct.omit(restriction, ['modules']), name}))
			)
		)
	],
	patterns: [
		{group: ['@*/*/src', '@*/*/src/**'], message: 'Use public package exports.'},
		// A service folder's public face is its schema, service and lib/utils; its own files reach the rest with `./`.
		{
			group: [
				'#services/*/*',
				'!#services/*/schema.ts',
				'!#services/*/service.ts',
				'!#services/*/lib',
				'#services/*/lib/*',
				'!#services/*/lib/utils.ts'
			],
			message: 'Import a service only through its schema.ts, service.ts or lib/utils.ts; inside it, use ./.'
		}
	]
}

export const restrictedSyntax = [
	{
		// JSON and Node's error-first callbacks spell success and an overflowing number as null; nothing else of ours does.
		message:
			"Write absence as Option or undefined; null is only compared with === or !==, passed to Object.create, given as a Node callback's success in callback(null, …), or returned by a JSON reviver.",
		selector:
			'Literal[raw="null"]:not(BinaryExpression[operator=/^[!=]==$/] > Literal, CallExpression[callee.object.name="Object"][callee.property.name="create"] > Literal, CallExpression[callee.name="callback"] > Literal.arguments:first-child, Property[key.name="reviver"] > :function ReturnStatement > Literal.argument)'
	},
	{
		message:
			'Discriminate typed unions with isAnyOf or match; schema guards validate the entire value, including model identity.',
		selector:
			'MemberExpression[object.type="MemberExpression"][object.property.name="guards"], MemberExpression[object.type="MemberExpression"][object.property.value="guards"]'
	},
	{
		message: 'Keep the source error typed; do not widen an error mapper to unknown.',
		selector:
			'CallExpression[callee.property.name="mapError"] > ArrowFunctionExpression > Identifier[typeAnnotation.typeAnnotation.type="TSUnknownKeyword"]'
	},
	{
		message: 'Keep the cause for diagnostics and give this boundary its own actionable message.',
		selector:
			'CallExpression[callee.property.name=/^(make|json|jsonUnsafe|mapError|catch|catchTag|catchTags|catchCause|catchIf)$/] Property[key.name="message"] MemberExpression[property.name="message"], NewExpression[callee.name=/Error$/] MemberExpression[property.name="message"]'
	},
	{message: 'Use const and Effect collection combinators.', selector: 'VariableDeclaration[kind="let"]'},
	{
		message: RUN_MESSAGE,
		selector:
			'MemberExpression[object.name="Effect"][property.name="runFork"]:not(MemberExpression[object.name="Layer"][property.name="launch"] + MemberExpression)'
	},
	{
		message: 'Decide a tagged union with an exhaustive Match.valueTags or Match.tagsExhaustive.',
		selector: 'SwitchStatement[discriminant.property.name="_tag"]'
	},
	{message: 'Decide with Match.value.', selector: 'SwitchStatement:not([discriminant.property.name="_tag"])'},
	{
		message: 'Use a flat theme token such as bg-card or bg-muted.',
		selector: classLiterals('(^|[ :])bg-(linear|radial|conic|gradient)(-|$| )|gradient\\(')
	},
	{
		// A module augmentation is the one place an interface belongs: TypeScript merges declarations only into interfaces.
		message: 'Declare a type, not an interface.',
		selector: 'TSInterfaceDeclaration:not(TSModuleDeclaration TSInterfaceDeclaration)'
	},
	{
		message:
			"A negative margin pulls a box out of its parent's layout; change the parent's layout, or the primitive's size, instead.",
		selector: classLiterals('(^|[\\s:])-m[xytrblse]{0,2}-')
	},
	{
		message:
			'An arbitrary variant writes a selector or condition by hand, and `*:` styles children from outside them; put the class on the element itself, choose its primitive variant, or name the condition once with @custom-variant.',
		selector: classLiterals('(^|[\\s:])(\\[[^\\s]*\\]|\\*{1,2}):')
	}
]
