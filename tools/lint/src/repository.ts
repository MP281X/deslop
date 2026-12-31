import {Array, Predicate, Record} from 'effect'

import type {OxlintConfig} from 'vite-plus/lint'
import {definePlugin} from 'vite-plus/lint/plugins'
import type {Plugin} from 'vite-plus/lint/plugins'

import {restrictedGlobals, restrictedImports} from '#restricted.ts'

import {isFunction, matches, readsOf, textOf, variableOf} from '#lib/node.ts'
import {APP, rule} from '#lib/rule.ts'
import {
	appStyles,
	componentsFirst,
	designScale,
	fixedOrFlexibleFrame,
	mcpViewPrimitives,
	mcpViewRegion,
	nativeFirst,
	oneFailureSurface,
	oneRange,
	stateSymbol,
	stateWords
} from '#rules/design.ts'
import {everySoOften} from '#rules/effects.ts'
import {appLayout, featureRpc, noImportSideEffects, topicFileName} from '#rules/layout.ts'
// An app draws with @deslop/components and mounts through it; Effect UI's components, commands and routing stay open.
const APP_UI_IMPORTS = {
	paths: [
		{
			allowImportNames: ['HtmlFiles'],
			message: 'Type a web view with WebHost and mount it with mountWeb from @deslop/components/web/page.',
			name: 'effect/ui/html'
		},
		{
			message: "React Native's setup runs once in @deslop/components/native/app when the phone imports registerPhone.",
			name: 'react-native/setup-env'
		}
	],
	patterns: [
		{
			group: ['effect/ui/html/*', 'effect/ui/kit', 'effect/ui/kit/*', '@effect/ui-native', '@effect/ui-native/**'],
			message:
				'Type an iPhone view with PhoneHost or Content and register it with registerPhone from @deslop/components/native/app.'
		}
	]
}

// An RPC named for a change it makes, such as `notes.remove` or `ai-proxy.setKey`.
const CHANGES = matches(
	/^[a-z-]+\.(?:(?:record|run)|(?:act|add|archive|cancel|capture|clear|create|delete|dismiss|edit|end|expose|import|mark|move|pin|register|remove|rename|repair|restart|retry|revoke|save|send|set|share|stop|update|withdraw|write)(?:[A-Z]\w*)?)$/u
)

export const LOCAL = {
	'allow-zoom': rule([
		{
			message:
				'Let the page zoom: a viewport that caps its maximum scale at 1 or turns user scaling off blocks pinch zoom.',
			selector:
				'Literal[value=/user-scalable\\s*=\\s*no|maximum-scale\\s*=\\s*1(?:\\.0)?(?![.\\d])/u], TemplateElement[value.raw=/user-scalable\\s*=\\s*no|maximum-scale\\s*=\\s*1(?:\\.0)?(?![.\\d])/u]'
		}
	]),
	'app-layout': appLayout,
	'app-styles': appStyles,
	'append-modifiers': rule([
		{
			message:
				"Setting modifiers on what a helper returned replaces the helper's own, such as a row's selection tag, a meter's tint or an empty state's fill: pass them to the helper, which appends them.",
			selector:
				'CallExpression[callee.property.name="prop"][arguments.0.value="modifiers"] > MemberExpression.callee > CallExpression.object:matches([callee.type="Identifier"][arguments.0.name=/^(?:system|ui)$/u], [callee.property.name="key"][callee.object.callee.type="Identifier"][callee.object.arguments.0.name=/^(?:system|ui)$/u]), CallExpression[callee.property.name="prop"][arguments.0.value="modifiers"] > MemberExpression.callee > ConditionalExpression.object > CallExpression[callee.type="Identifier"][arguments.0.name=/^(?:system|ui)$/u]'
		}
	]),
	'components-first': componentsFirst,
	'count-of': rule([
		{
			files: APP,
			message: 'Write a count with its noun through countOf or nounOf from @deslop/components/format.',
			selector:
				'ConditionalExpression[test.operator="==="][test.right.value=1] > Literal.consequent[value=/^ ?(?:1 )?[a-z]+$/u], ConditionalExpression[test.operator="==="][test.right.value=1] > TemplateLiteral.alternate > TemplateElement:last-child[value.raw=/^ [a-z]+$/u]'
		}
	]),
	'date-in-zone': rule([
		{
			message:
				"Format a date with inZone from @deslop/components/format: a new Intl.DateTimeFormat reads the device's locale, so a US device shows a 12-hour clock beside the 24-hour one.",
			selector: 'NewExpression[callee.object.name="Intl"][callee.property.name="DateTimeFormat"]'
		}
	]),
	'default-cause': rule([
		{
			message:
				"Omit an empty cause: every error's cause defaults to Option.none() through Schema.withConstructorDefault(Effect.succeedNone).",
			selector:
				':matches(NewExpression, CallExpression[callee.property.name="make"]) > ObjectExpression > Property[key.name="cause"] > CallExpression.value[callee.object.name="Option"][callee.property.name="none"]'
		}
	]),
	'design-scale': designScale,
	'device-view': rule([
		{
			message: "Pair the app's live reads with deviceView so its home screen can open from a saved copy.",
			selector:
				'Program:has(CallExpression[callee.property.name="stream"][arguments.0.name="Client"]):not(:has(CallExpression[callee.name="deviceView"], CallExpression[callee.property.name=/^(?:snapshot|withCopy)$/]))'
		}
	]),
	'empty-words': rule([
		{
			files: APP,
			message:
				'Word an empty list with noneOf, noneYetOf, noMatchOf, noneFor or noneWithin from @deslop/components/format, so the web and an MCP view say it alike.',
			// `state-words` owns a title. A short phrase with no full stop, as a note reads, or one built around its noun, `No ${plural}`, `No logs for “${query}”`; a sentence or a log message names its own cause.
			selector:
				':matches(Literal[value=/^(?:No|Nobody|Nothing)(?: [\\w’“”-]+){0,6}$/u], TemplateElement:first-child[value.raw=/^(?:No|Nobody|Nothing) (?:matching |[\\w ]+ (?:for “|in the last ))?$/u]):not(Property[key.name="title"] > Literal[value=/^No /u], Property[key.name="title"] > TemplateLiteral > TemplateElement:first-child[value.raw=/^No /u], CallExpression[callee.object.name="Effect"] > *, CallExpression[callee.object.name="Effect"] > TemplateLiteral > *, TemplateLiteral:has(TemplateElement[value.raw=/\\./u]) > *)'
		}
	]),
	'every-so-often': everySoOften,
	'exact-math': rule([
		{
			files: /\/apps\/signal\/src\/rules\/(?!.*\.test\.ts$)/u,
			message:
				'Compute with the exact functions of #rules/exact.ts, such as exactSin, exactHypot or exactPow: each JavaScript engine rounds its own Math differently, so the page and the server play different fights.',
			// Engines agree on a square, which is one multiplication, and on a whole power of two.
			selector:
				'MemberExpression[object.name="Math"][property.name=/^(?:a?(?:cos|sin|tan)h?|atan2|cbrt|exp|expm1|hypot|log|log1p|log2|log10|pow)$/u], BinaryExpression[operator="**"]:not([right.value=2], [left.value=2]), AssignmentExpression[operator="**="]:not([right.value=2])'
		}
	]),
	'feature-method': rule([
		{
			message: "Name an RPC '<service folder>.<verb>', as in 'metrics.history'.",
			selector:
				'CallExpression[callee.object.name="Rpc"][callee.property.name="make"] > Literal.arguments:first-child:not([value=/^[a-z]+(?:-[a-z]+)*\\.[a-z][A-Za-z]*$/])'
		}
	]),
	'feature-rpc': featureRpc,
	'fetch-decoded': rule([
		{
			// Providing a client, as a stand-in or a shell does, is not fetching with it.
			message:
				'Fetch with fetchDecoded from @deslop/runtime/shared/fetch: one deadline covers the request, its status and its body, and only the decoded value leaves it.',
			selector:
				'MemberExpression[object.name="HttpClient"][property.name="HttpClient"]:not(CallExpression[callee.property.name=/^(?:effect|get|mock|provideService|provideServiceEffect|succeed|updateService)$/] > *), MemberExpression[object.name="HttpClient"][property.name=/^(?:get|post|put|patch|del|head|options|execute)$/]'
		}
	]),
	'find-one-option': rule([
		{
			message: 'Read a row by its id with SqlSchema.findOneOption: findById records one that is gone as a failure.',
			selector: 'MemberExpression[property.name="findById"]'
		}
	]),
	'fixed-or-flexible-frame': fixedOrFlexibleFrame,
	'format-figure': rule([
		{
			files: APP,
			message:
				'Write a figure with its formatter from @deslop/components/format, such as rangeLabel, spanOf, memoryOf or percentOf: it joins the number and its unit with a no-break space, so a line never splits them.',
			// A number written out with its unit, `in 1 h`, or a unit after an interpolated number, `${mib} MB` or `${cpu}%`; a stylesheet's own percentages, as in `inset(${top}% …)`, stay.
			selector:
				'Literal[value=/\\d (?:ms|s|min|h|d|KB|MB|GB|TB|%)(?![\\w])/u], TemplateElement[value.raw=/\\d (?:ms|s|min|h|d|KB|MB|GB|TB|%)(?![\\w])/u], TemplateElement:not(:first-child)[value.raw=/^ ?(?:KB|MB|GB|TB)(?![\\w])/u], TemplateElement:not(:first-child)[value.raw=/^ %/u], TemplateElement:last-child:not(:first-child)[value.raw=/^%$/u]'
		}
	]),
	'format-in-zone': rule([
		{
			message:
				'Format a date with inZone from @deslop/components/format, which keeps one form for every surface: DateTime.format builds its own options, so one date reads two ways.',
			selector: 'CallExpression[callee.object.name="DateTime"][callee.property.name="format"]'
		}
	]),
	'format-span': rule([
		{
			message:
				'Write a length of time with spanOf, windowOf, ageOf or durationOf from @deslop/components/format: each writes its span one way on every surface, a range or an age as one compact token such as `7d`, a duration with a no-break space a line never splits.',
			// After a space, ` min`, or straight after the number, `+${minutes}m`.
			selector:
				'TemplateElement[value.raw=/^ (?:min|h|d|ms)(?![\\w])/u], TemplateElement:not(:first-child)[value.raw=/^(?:m|min|h|d|ms)(?![\\w])/u]'
		}
	]),
	'keyed-lock': rule([
		{
			message: 'Lock per key with keyedLock from @deslop/runtime/shared/keyed-lock.',
			selector:
				'CallExpression[callee.object.name="RcMap"][callee.property.name="make"] > ObjectExpression > Property[key.name="lookup"] > ArrowFunctionExpression > CallExpression.body[callee.object.name="Semaphore"][callee.property.name="make"][arguments.0.value=1]'
		}
	]),
	'layer-migrations': rule([
		{
			message: 'Make and change tables with layerMigrations from @deslop/runtime/server/migrations.',
			selector: 'MemberExpression[object.name="Migrator"][property.name="make"]'
		}
	]),
	'mcp-view-primitives': mcpViewPrimitives,
	'mcp-view-region': mcpViewRegion,
	'native-first': nativeFirst,
	'no-import-side-effects': noImportSideEffects,
	'not-found': rule([
		{
			files: APP,
			message:
				'Say a missing address or item with NOT_FOUND from @deslop/components/format, so it reads one way on every surface.',
			// An HTTP status's own reason phrase, `'404': 'Not Found'`, names the code, not the item.
			selector: 'Literal[value=/^(?:Item |Page )?not found$/iu]:not(Property[key.value=/^\\d+$/u] > Literal)'
		}
	]),
	'one-failure-surface': oneFailureSurface,
	'one-range': oneRange,
	'portable-intl': rule([
		{
			message:
				'Hermes on the iPhone has Intl.Collator, DateTimeFormat and NumberFormat only: any other Intl constructor is undefined there and throws as its module loads. Word it with a helper in @deslop/components/format.',
			selector:
				'MemberExpression[object.name="Intl"][property.name=/^(?:DisplayNames|DurationFormat|ListFormat|Locale|PluralRules|RelativeTimeFormat|Segmenter)$/u]'
		}
	]),
	'ready-empty': rule([
		{
			files: APP,
			message:
				'An empty list or a missing item is a quiet state, not a failure: draw it with Empty under a READY read, as the iPhone draws it with unavailable, so the web never shows it as a red error.',
			// A helper named for an empty or missing state, such as `unavailable(line)`, hides the word behind a parameter.
			selector:
				'CallExpression[callee.object.name="PaneRead"][callee.property.name="Failed"] Property[key.name="message"] > :matches(Identifier[name="NOT_FOUND"], CallExpression[callee.name=/^no(?:ne|Match)/u]), :matches(FunctionDeclaration[id.name=/^(?:unavailable|nothing|missing|empty)/iu], VariableDeclarator[id.name=/^(?:unavailable|nothing|missing|empty)/iu]) CallExpression[callee.object.name="PaneRead"][callee.property.name="Failed"]'
		}
	]),
	'rpc-write': rule([
		{
			message:
				'Ask for a change with shell.write: an answer lost on the way then reads as one that may have been made, where shell.ask calls it a failure and invites a second try.',
			selector: 'CallExpression[callee.property.name="ask"][arguments.0.name=/Client$/u]',
			when: (node, context) => {
				const callback = node.type === 'CallExpression' ? node.arguments[1] : undefined
				if (Predicate.isUndefined(callback) || !isFunction(callback) || Predicate.isUndefined(callback.params[0])) {
					return false
				}
				return Array.some(
					readsOf(variableOf(context, callback.params[0])),
					read =>
						read.parent.type === 'CallExpression' &&
						read.parent.callee === read &&
						CHANGES(textOf(read.parent.arguments[0]))
				)
			}
		}
	]),
	'runtime-address': rule([
		{
			message:
				"Read this app's address and Gateway's and Scope's from the runtime's Origins; runApp derives them from --domain and nothing configures them.",
			selector: 'CallExpression[callee.object.name="Config"] > Literal[value=/^(?:APP|GATEWAY|OTEL)_URL$/]'
		}
	]),
	'runtime-origin': rule([
		{
			files: /(?<!\.test\.ts|packages\/runtime\/src\/(?:shared|server)\/origins\.ts)$/u,
			message:
				"Take another app's origin from Origins on the server or iphoneOrigins on the iPhone; a hard-coded production address breaks every other domain.",
			selector:
				// esquery ends a pattern at its first slash, so the scheme's slashes are written \x2F.
				':matches(Literal[value=/https?:\\x2F\\x2F(?:[\\w-]+\\.)*mp281x\\.xyz/u], TemplateElement[value.raw=/https?:\\x2F\\x2F(?:[\\w-]+\\.)*mp281x\\.xyz/u]), TemplateElement[value.raw=/https?:\\x2F\\x2F[\\w.-]*$/u] + TemplateElement[value.raw=/^\\.(?:[\\w-]+\\.)*mp281x\\.xyz/u]'
		}
	]),
	'screen-cache': rule([
		{
			files: /\/(?:apps\/[^/]+|tools\/create\/app\/template)\/src\/[^/]+\/(?:iphone|mcp|view|web)\.ts$/u,
			message: "Derive once in the feature's screen.ts, keyed by every input; a view keeps no module-level cache.",
			selector:
				':matches(Program, ExportNamedDeclaration) > VariableDeclaration > VariableDeclarator > :matches(NewExpression[callee.name="WeakMap"], CallExpression[callee.object.name=/^Mutable(?:HashMap|HashSet)$/])'
		}
	]),
	'sentence-case': rule([
		{
			files: /(?<!\.test\.ts|packages\/runtime\/src\/(?:shared|server)\/origins\.ts)$/u,
			message:
				'Word a title in sentence case, as the web and every shared word do: “Couldn’t load notes”, with only its first word and names capitalised.',
			// The words a state's title starts with, then a capitalised word, such as `Loading Chapter 3` or `Access Denied`; an HTTP status's own reason phrase, `'404': 'Not Found'`, names the code.
			selector:
				':matches(Literal[value=/^(?:Access|Couldn[’\\u0027]t|Loading|No|Not|Nothing|Opening|Removing|Retrying|Saved|Saving|Send|Session|Shared|Unavailable) [A-Z][a-z]/u], TemplateElement:first-child[value.raw=/^(?:Access|Couldn[’\\u0027]t|Loading|No|Not|Nothing|Opening|Removing|Retrying|Saved|Saving|Send|Session|Shared|Unavailable) [A-Z][a-z]/u], TemplateElement[value.raw=/Couldn[’\\u0027]t [A-Z][a-z]/u], Literal[value=/Couldn[’\\u0027]t [A-Z][a-z]/u]):not(Property[key.value=/^\\d+$/u] > Literal)'
		}
	]),
	'shared-read': rule([
		{
			message:
				'Share a stream through sharedRead of @deslop/runtime/server/shared-read: a shared read that fails otherwise stays ended for as long as one sleeping watcher holds it.',
			selector: 'MemberExpression[object.name="Stream"][property.name="share"]'
		}
	]),
	'shell-account': rule([
		{
			files: APP,
			message:
				"Leave the account and the search to the shell: pass the screen's accountSignOut as the Shell's or sidebarPage's `account`, and the app's search input as the Shell's `search`.",
			selector:
				'Property[key.name="id"][value.value=/^sign-(?:in|out)$/u], Property[key.name="label"][value.value=/^Sign (?:in|out)$/u], CallExpression[callee.name=/^(?:accountMenu|Search)$/u]'
		}
	]),
	'state-symbol': stateSymbol,
	'state-words': stateWords,
	'status-words': rule([
		{
			files: APP,
			message:
				'Name a state with STATUS from @deslop/components/format, or with the screen model that derives it, so a chip reads the same on the web and in an MCP view.',
			selector:
				':matches(Property[key.name=/^(?:label|meta|note|reason|status|text|title|value|verb)$/] > Literal.value, ReturnStatement > Literal, ConditionalExpression > Literal, CallExpression[callee.property.name="constant"] > Literal)[value=/^(?:Cancell?ed|Error|Errored|Failed|Failure|Idle|Live|New|Reading|Running|Starting|Stopped|Stopping|Waiting)$/u]'
		}
	]),
	'topic-file-name': topicFileName,
	'unavailable-state': rule([
		{
			files: APP,
			message:
				"Draw an empty or failed state with unavailable from @deslop/components/native/states, which fills the pane and offers Retry, never the system's Unavailable view directly.",
			selector: 'CallExpression[callee.property.name="Unavailable"]'
		}
	]),
	'watched-page': rule([
		{
			files: /\/apps\/signal\/src\//u,
			message:
				'Wait for somebody to look with pictured, watched or unseen from #stretch/signs.ts: a covered window or a sleeping screen gets no picture while document.hidden stays false.',
			selector:
				'CallExpression[callee.object.name="Stream"][callee.property.name="fromEventListener"][arguments.1.value="visibilitychange"], WhileStatement MemberExpression[object.name="document"][property.name=/^(?:hidden|visibilityState)$/u]'
		}
	])
}
const imports = {
	...restrictedImports,
	patterns: [
		...restrictedImports.patterns,
		// Components' Expo UI adapter is the one module that speaks Expo UI's wire format.
		{
			group: ['@expo/ui', '@expo/ui/**', '@deslop/components/native/expo-ui'],
			message:
				'Draw SwiftUI with the views in @deslop/components/native/swift-ui and the Modifier union in @deslop/components/native/modifiers.'
		},
		// The root exports React Native's public API; a Libraries path is for a module it does not export, each typed in a react-native.d.ts.
		{
			group: [
				'react-native/Libraries/**',
				'!react-native/Libraries/Components/Clipboard/Clipboard',
				'!react-native/Libraries/WebSocket/WebSocket'
			],
			message: "Import React Native's public API from 'react-native'."
		}
	]
}
export const repository: OxlintConfig = {
	jsPlugins: [{name: 'repository', specifier: import.meta.url}],
	overrides: [
		{
			files: ['**/apps/*/src/**', '**/tools/create/app/template/src/**'],
			rules: {
				'eslint/no-restricted-imports': [
					'error',
					{
						paths: [...imports.paths, ...APP_UI_IMPORTS.paths],
						patterns: [...imports.patterns, ...APP_UI_IMPORTS.patterns]
					}
				]
			}
		},
		{
			files: ['**/apps/*/src/*/{handlers,mcp}.ts', '**/tools/create/app/template/src/*/{handlers,mcp}.ts'],
			rules: {
				'eslint/no-restricted-imports': [
					'error',
					{
						paths: [
							...imports.paths,
							...APP_UI_IMPORTS.paths,
							{
								importNames: ['Reactivity'],
								message:
									'Put the watch stream in the feature server.ts; handlers adapt the request and call the service.',
								name: 'effect/reactivity'
							}
						],
						patterns: [
							...imports.patterns,
							...APP_UI_IMPORTS.patterns,
							{
								group: ['effect/sql', 'effect/sql/**'],
								message: 'Put SQL queries and reactive snapshots in the feature server.ts; handlers call the service.'
							}
						]
					}
				]
			}
		},
		{
			files: [
				'**/apps/*/src/app.ts',
				'**/apps/*/src/*/{mcp,screen,view}.ts',
				'**/tools/create/app/template/src/app.ts',
				'**/tools/create/app/template/src/*/{mcp,screen,view}.ts'
			],
			rules: {
				'eslint/no-restricted-globals': [
					'error',
					{
						...restrictedGlobals,
						globals: [
							...restrictedGlobals.globals,
							...Array.map(
								[
									'document',
									'getComputedStyle',
									'HTMLElement',
									'IntersectionObserver',
									'location',
									'ResizeObserver',
									'window'
								],
								name => ({
									message: 'Bind DOM behavior in the web host; pass measurements or actions into shared UI code.',
									name
								})
							)
						]
					}
				]
			}
		}
	],
	rules: {
		...Record.mapEntries(LOCAL, (_, name) => [`repository/${name}`, 'error' as const]),
		'eslint/no-restricted-imports': ['error', imports]
	}
}
const plugin: Plugin = definePlugin({meta: {name: 'repository'}, rules: LOCAL})
// oxlint-disable-next-line import/no-default-export -- Oxlint loads the workspace plugin through its default export.
export default plugin
