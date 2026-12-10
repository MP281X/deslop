import {Array, pipe} from 'effect'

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
		message: 'Keep the Option; Schema.OptionFromOptionalKey encodes it for the wire.',
		object: 'Option',
		property: 'getOrNull'
	},
	{message: 'Use Number.min.', object: 'Math', property: 'min'},
	{message: 'Use Number.round.', object: 'Math', property: 'round'},
	{message: 'Use Schema.Struct({...}) paired with `type T = typeof T.Type`.', object: 'Schema', property: 'Class'},
	{message: "Use a branded schema: Schema.String.pipe(Schema.brand('Id')).", object: 'Schema', property: 'Opaque'},
	{
		message: "Use Schema.TaggedStruct('Tag', {...}) paired with `type T = typeof T.Type`.",
		object: 'Schema',
		property: 'TaggedClass'
	},
	{message: 'Use Schema.Struct({...}) paired with `type T = typeof T.Type`.', object: 'Data', property: 'Class'},
	{
		message: "Use `class E extends Schema.TaggedError<E>()('E', {message: Schema.String}) {}`.",
		object: 'Data',
		property: 'Error'
	},
	{
		message: "Use Schema.TaggedStruct('Tag', {...}) paired with `type T = typeof T.Type`.",
		object: 'Data',
		property: 'TaggedClass'
	},
	{
		message: "Use `class E extends Schema.TaggedError<E>()('E', {message: Schema.String}) {}`.",
		object: 'Data',
		property: 'TaggedError'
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
		{
			message: "Configure Node's HTTP client through NodeHttpClient, such as NodeHttpClient.makeDispatcherOptions.",
			name: 'undici'
		},
		{
			message: "Configure Node's HTTP client through NodeHttpClient, such as NodeHttpClient.makeDispatcherOptions.",
			name: '@effect/platform-node/Undici'
		},
		{
			message:
				'A phone updates through TestFlight: Release uploads a build when its native fingerprint or JavaScript changes.',
			name: 'expo-updates'
		}
	],
	patterns: [
		{group: ['@*/*/src', '@*/*/src/**'], message: 'Use public package exports.'},
		// Components' Expo UI adapter is the one module that speaks Expo UI's wire format.
		{
			group: ['@expo/ui', '@expo/ui/**', '@deslop/components/native/expo-ui'],
			message:
				'Draw SwiftUI with the views in @deslop/components/native/swift-ui and the Modifier union in @deslop/components/native/modifiers.'
		},
		// The root exports React Native's public API; a Libraries path is for a setup or module it does not export, each typed in a react-native.d.ts.
		{
			group: [
				'react-native/Libraries/**',
				'!react-native/Libraries/Core/setUpTimers',
				'!react-native/Libraries/Core/setUpXHR',
				'!react-native/Libraries/Components/Clipboard/Clipboard',
				'!react-native/Libraries/NativeModules/specs/NativeSourceCode',
				'!react-native/Libraries/WebSocket/WebSocket'
			],
			message: "Import React Native's public API from 'react-native'."
		},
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

// An app draws with @deslop/components and mounts through it; Effect UI's components, commands and routing stay open.
export const appUiImports = {
	paths: [
		{
			allowImportNames: ['HtmlFiles'],
			message: 'Type a web view with WebHost and mount it with mountWeb from @deslop/components/web/page.',
			name: 'effect/ui/html'
		},
		...Array.map(['setUpTimers', 'setUpXHR'], setup => ({
			message:
				"React Native's setup runs once in @deslop/runtime's iPhone shell and @deslop/components; an app entry provides its layers.",
			name: `react-native/Libraries/Core/${setup}`
		}))
	],
	patterns: [
		{
			group: ['effect/ui/html/*', 'effect/ui/kit', 'effect/ui/kit/*', '@effect/ui-native', '@effect/ui-native/**'],
			message:
				'Type an iPhone view with PhoneHost or Content and register it with registerPhone from @deslop/components/native/app.'
		}
	]
}

export const restrictedSyntax = [
	{
		message: 'Build a SwiftUI modifier with Modifier.cases.<name>.make from @deslop/components/native/modifiers.',
		selector: 'Property[key.name="$type"], Property[key.value="$type"]'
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
	{
		message:
			'Use const with Effect combinators (Array.map, filterMap, mapAccum), or MutableRef.make for genuine local mutation.',
		selector: 'VariableDeclaration[kind="let"]'
	},
	{
		message: RUN_MESSAGE,
		selector:
			'MemberExpression[object.name="Effect"][property.name="runFork"]:not(MemberExpression[object.name="Layer"][property.name="launch"] + MemberExpression)'
	},
	{
		message: 'Decide a tagged union with an exhaustive Match.valueTags or Match.tagsExhaustive.',
		selector: 'SwitchStatement[discriminant.property.name="_tag"]'
	},
	{
		message: 'Decide with Match.value(x).pipe(Match.when(…), Match.exhaustive) instead of switch.',
		selector: 'SwitchStatement:not([discriminant.property.name="_tag"])'
	},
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
	},
	{
		message:
			'Decode a token, secret, password, verifier or session secret with Schema.RedactedFromValue, so it never prints in a log, a span or an error.',
		// A raw string field, directly or inside an Option schema.
		selector: `${SECRET_FIELD} > ${RAW_STRING}.value, ${SECRET_FIELD} > CallExpression.value[callee.object.name="Schema"][callee.property.name=/^Option/] > ${RAW_STRING}.arguments`
	},
	{
		// Providing a client, as a stand-in or a shell does, is not fetching with it.
		message:
			'Fetch with fetchDecoded from @deslop/runtime/shared/fetch: one deadline covers the request, its status and its body, and only the decoded value leaves it.',
		selector:
			'MemberExpression[object.name="HttpClient"][property.name="HttpClient"]:not(CallExpression[callee.property.name=/^(?:effect|get|mock|provideService|provideServiceEffect|succeed|updateService)$/] > *), MemberExpression[object.name="HttpClient"][property.name=/^(?:get|post|put|patch|del|head|options|execute)$/]'
	},
	{
		// The spawner sends SIGTERM on interrupt or timeout, then waits for exit with no bound.
		message:
			"Name forceKillAfter in the command's options, such as `forceKillAfter: '5 seconds'`, so a child that ignores SIGTERM cannot hold its scope open forever.",
		selector:
			'CallExpression[callee.object.name="ChildProcess"][callee.property.name="make"]:not(:has(Property[key.name="forceKillAfter"])), TaggedTemplateExpression[tag.object.name="ChildProcess"][tag.property.name="make"]'
	}
]
