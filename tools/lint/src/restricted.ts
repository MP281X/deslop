import {Array, pipe} from 'effect'

import {rule} from '#lib/rule.ts'

const SECRET_FIELD = 'Property[key.name=/(?:token|secret|password|verifier|session)$/i]'
const RAW_STRING = 'MemberExpression[object.name="Schema"][property.name=/String$/]'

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
		message:
			"Use Record or Struct from 'effect' (e.g. Record.map, Struct.pick/omit, or object spread instead of Object.assign).",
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
		message: 'Keep the Option; Schema.OptionFromOptionalKey encodes it for the wire, Schema.OptionFromNullOr for SQL.',
		object: 'Option',
		property: 'getOrNull'
	},
	{message: 'Use Number.min.', object: 'Math', property: 'min'},
	{message: 'Use Number.round.', object: 'Math', property: 'round'},
	{message: "Use Schema.TaggedStruct('Tag', {...}).", object: 'Schema', property: 'TaggedClass'},
	{
		message: "Use `class A extends Schema.Class<A, {readonly brand: unique symbol}>('<scope>/A')({...}) {}`.",
		object: 'Data',
		property: 'Class'
	},
	{
		message:
			"Use `class E extends Schema.TaggedError<E, {readonly brand: unique symbol}>()('E', {message: Schema.String}) {}`.",
		object: 'Data',
		property: 'Error'
	},
	{message: "Use Schema.TaggedStruct('Tag', {...}).", object: 'Data', property: 'TaggedClass'},
	{
		message: 'Choose a value with `condition ? whenTrue : whenFalse`, and an action with `if (condition) return …`.',
		object: 'Boolean',
		property: 'match'
	},
	{
		message:
			'Discriminate typed unions with isAnyOf or match; schema guards validate the entire value, including model identity.',
		property: 'guards'
	},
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
		{
			message: "Configure Node's HTTP client through NodeHttpClient, such as NodeHttpClient.makeDispatcherOptions.",
			name: '@effect/platform-node/Undici'
		}
	],
	patterns: [{group: ['@*/*/src', '@*/*/src/**'], message: 'Use public package exports.'}]
}

export const SYNTAX = {
	'actionable-message': rule([
		{
			message: 'Keep the cause for diagnostics and give this boundary its own actionable message.',
			selector:
				'CallExpression[callee.property.name=/^(make|json|jsonUnsafe|mapError|catch|catchTag|catchTags|catchCause|catchIf)$/] Property[key.name="message"] MemberExpression[property.name="message"], NewExpression[callee.name=/Error$/] MemberExpression[property.name="message"]'
		}
	]),
	'const-bindings': rule([
		{
			message:
				'Use const with Effect combinators (Array.map, filterMap, mapAccum), or MutableRef.make for genuine local mutation.',
			selector: 'VariableDeclaration[kind="let"]'
		}
	]),
	'exhaustive-match': rule([
		{
			message: 'Decide with Match.value(x).pipe(Match.when(…), Match.exhaustive) instead of switch.',
			selector: 'SwitchStatement:not([discriminant.property.name="_tag"])'
		}
	]),
	'force-kill-after': rule([
		{
			// The spawner sends SIGTERM on interrupt or timeout, then waits for exit with no bound.
			message:
				"Name forceKillAfter in the command's options, such as `forceKillAfter: '5 seconds'`, so a child that ignores SIGTERM cannot hold its scope open forever.",
			selector:
				'CallExpression[callee.object.name="ChildProcess"][callee.property.name="make"]:not(:has(Property[key.name="forceKillAfter"])), TaggedTemplateExpression[tag.object.name="ChildProcess"][tag.property.name="make"]'
		}
	]),
	'heard-worker': rule([
		{
			message:
				"Listen for 'error' and 'messageerror' in the function that makes the worker, and fail or replace it there: one that does not load, crashes or answers what cannot be read says nothing else, and whoever waits for it waits forever.",
			// The nearest function that lacks either; a class field or a constant of the module has none.
			selector:
				':matches(:function:not(:has(Literal[value="error"])), :function:not(:has(Literal[value="messageerror"]))) NewExpression[callee.name="Worker"][arguments.0.callee.name="URL"], :matches(PropertyDefinition, VariableDeclarator) > NewExpression[callee.name="Worker"][arguments.0.callee.name="URL"]:not(:function *)'
		}
	]),
	'launch-layer': rule([
		{
			message: RUN_MESSAGE,
			selector:
				'MemberExpression[object.name="Effect"][property.name="runFork"]:not(MemberExpression[object.name="Layer"][property.name="launch"] + MemberExpression)'
		}
	]),
	'match-tags': rule([
		{
			message: 'Decide a tagged union with an exhaustive Match.valueTags or Match.tagsExhaustive.',
			selector: 'SwitchStatement[discriminant.property.name="_tag"]'
		}
	]),
	'nested-switch-map': rule([
		{
			// The outer one ends its inner stream at once, but a later one ends its own only when something new reaches it.
			message:
				'Nest the later Stream.switchMap in the stream the first one returns, so a switch to an empty or waiting stream also ends the work started downstream.',
			selector:
				':matches(CallExpression[callee.name=/^(?:flow|pipe)$/], CallExpression[callee.property.name="pipe"]) > CallExpression.arguments[callee.object.name="Stream"][callee.property.name="switchMap"] ~ CallExpression.arguments[callee.object.name="Stream"][callee.property.name="switchMap"]'
		}
	]),
	'redacted-secret': rule([
		{
			message:
				'Decode a token, secret, password, verifier or session secret with Schema.RedactedFromValue, so it never prints in a log, a span or an error.',
			// A raw string field, directly or inside an Option schema.
			selector: `${SECRET_FIELD} > ${RAW_STRING}.value, ${SECRET_FIELD} > CallExpression.value[callee.object.name="Schema"][callee.property.name=/^Option/] > ${RAW_STRING}.arguments`
		}
	]),
	'rpc-fields': rule([
		{
			message: "Pass an RPC's payload fields directly: Rpc.make('notes.read', {payload: {id: NoteId}}).",
			selector:
				'CallExpression[callee.object.name="Rpc"][callee.property.name="make"] > ObjectExpression > Property[key.name="payload"] > CallExpression.value[callee.object.name="Schema"][callee.property.name="Struct"]'
		}
	]),
	'schema-literal': rule([
		{
			message: "Use Schema.Literal('value') for a single literal.",
			selector:
				'CallExpression[callee.object.name="Schema"][callee.property.name="Literals"] > ArrayExpression.arguments[elements.length=1]'
		}
	]),
	'type-alias': rule([
		{
			// A module augmentation is the one place an interface belongs: TypeScript merges declarations only into interfaces.
			message: 'Declare a type, not an interface.',
			selector: 'TSInterfaceDeclaration:not(TSModuleDeclaration TSInterfaceDeclaration)'
		}
	]),
	'typed-error-mapper': rule([
		{
			message: 'Keep the source error typed; do not widen an error mapper to unknown.',
			selector:
				'CallExpression[callee.property.name="mapError"] > ArrowFunctionExpression > Identifier[typeAnnotation.typeAnnotation.type="TSUnknownKeyword"]'
		}
	])
}
