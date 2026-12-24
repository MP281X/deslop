import {Array, Function, Option, Predicate, Record, String, Struct, pipe} from 'effect'

import type {Context, ESTree} from 'vite-plus/lint/plugins'

import {BLUE_MESSAGE, blueString} from '#lib/blue.ts'
import {colourLiteral, FADE_MESSAGE, fades, literalColour, offScale, stylesheetFindings} from '#lib/design-scale.ts'
import {
	ancestors,
	called,
	importOf,
	isFunction,
	matches,
	nameOf,
	optionOf,
	propertyName,
	resolve,
	spelled,
	textOf,
	variableOf
} from '#lib/node.ts'
import type {Slot} from '#lib/node.ts'
import {APP, rule, visitRule} from '#lib/rule.ts'
import {SYMBOL_ONLY_MESSAGE, SYSTEM_CONTROL_SYMBOLS} from '#lib/system-controls.ts'

// A module that draws web views.
const WEB = /^(?:effect\/ui\/html|@deslop\/components\/web(?:\/.*)?)$/u
// Text a person reads: not a module's path, a key, or the name of a case that a test, a literal schema, a `_tag`, a comparison or a type names.
const CASES = '/^(?:is|isTagged|tag|tags|Literal|Literals|TaggedStruct|TaggedClass|TaggedError)$/'
const COMPOSE =
	"Compose a primitive from @deslop/components/web, extending one there when none fits: an app's view builds no element of its own."
const VIEW = /\/(?:apps\/[^/]+|tools\/create\/app\/template)\/src\/(?!iphone\/)(?!.*(?:\/iphone|\.test)\.ts$)/u
// What the view helper offers besides elements: element ids, a Command's run, a cached node and the props.
const HELPER = '/^(?:id|isRunning|lazy|props)$/'
const FAILURE =
	"Draw a failed write as failureToast(h, failureAlert({title, cause, dismiss, retry})) from @deslop/components, the web's side of the iPhone's alert: one surface for every app."
const MCP_VIEW = /\/(?:apps\/[^/]+|tools\/create\/app\/template)\/src\/(?:.*\/)?mcp-app\.ts$/u
const REGION =
	"An mcp-app.ts only chooses which page region to show: call the page's own list or detail function, imported from the app's web module, with the page's screen model. Rows, wording, primitives and controls stay the page's."
const RE_EXPORT =
	"Import the web's primitives from @deslop/components where they are used; an app module never hands them on, so a view can't reach one through it."
// An app's own module that draws a page's regions, or the mcp-app.ts that chooses one of them. esquery ends a pattern at its first slash.
const PAGE = '(?:\\.{1,2}\\x2F|#)(?:.*\\x2F)?(?:web|view|mcp-app)\\.ts'

// An app's iPhone screens, and the shared native views they are built from.
const SCREEN = /\/(?:apps\/[^/]+|tools\/create\/app\/template)\/src\/(?:iphone\/.*|.*\/iphone\.ts$)/u
const NATIVE = new RegExp(`${SCREEN.source}|/packages/components/src/native/[^/]+\\.ts$`, 'u')

function drawsWeb(context: Context) {
	return Array.some(
		context.sourceCode.ast.body,
		node => node.type === 'ImportDeclaration' && WEB.test(node.source.value)
	)
}

// What a value can start with, wherever a choice, a concatenation or a const it reads leads.
function openings(context: Context, node: Slot): string[] {
	if (Predicate.isNullish(node)) return []
	const value = resolve(context, node)
	if (value.type === 'BinaryExpression') return openings(context, value.left)
	if (value.type === 'ConditionalExpression') {
		return [...openings(context, value.consequent), ...openings(context, value.alternate)]
	}
	if (value.type === 'MemberExpression') return openings(context, optionOf(context, value.object, propertyName(value)))
	const text = textOf(value.type === 'Identifier' ? undefined : value)
	return value.type === 'TemplateLiteral' && String.startsWith(text, '·')
		? openings(context, value.expressions[0])
		: [text]
}

export const noBlue = rule([
	{message: BLUE_MESSAGE, selector: 'Literal, TemplateElement', when: node => blueString(textOf(node))}
])

export const noGradient = rule([
	{message: FADE_MESSAGE, selector: ':matches(Literal, TemplateLiteral)', when: node => fades(textOf(node))},
	// A gradient as React Native's styles write it: `{colorStops: […], type: 'linear-gradient'}`.
	{
		message: FADE_MESSAGE,
		selector: 'Property > Literal.value[value=/^(?:repeating-)?(?:conic|linear|radial)-gradient$/iu]'
	},
	{message: FADE_MESSAGE, selector: 'Identifier[name=/^(?:angular|conic|elliptical|linear|mesh|radial)Gradient$/i]'}
])

export const fixedOrFlexibleFrame = rule([
	{
		message: 'Expo ignores a minimum or maximum beside a fixed height or width. Give each its own frame.',
		selector:
			'CallExpression[callee.property.name="make"][callee.object.property.name="frame"] > ObjectExpression:has(> Property[key.name=/^(?:height|width)$/]):has(> Property[key.name=/^(?:max|min)(?:Height|Width)$/])'
	}
])

// An iPhone screen, and every shared native view it is built from, draws with the system's text styles and the appearance's own colours.
export const nativeFirst = rule([
	{
		files: SCREEN,
		message: "A palette read by name keeps one appearance. Index iphonePalettes by the theme's scheme.",
		selector:
			'MemberExpression[object.name="iphonePalettes"]:matches([property.name=/^(?:dark|light)$/], [property.value=/^(?:dark|light)$/])'
	},
	{
		files: NATIVE,
		message: 'A point size does not follow Dynamic Type. Give the font a textStyle instead.',
		selector:
			'CallExpression[callee.property.name="make"][callee.object.property.name="font"] > ObjectExpression > Property[key.name="size"]'
	}
])

// Nothing asks before it acts, since Undo takes it back.
export const confirmQuestion = rule([
	{
		files: APP,
		message:
			'Do this at once, and offer Undo with `offeredUndo` from `@deslop/components/undo` where it can be taken back.',
		selector: ':matches(Literal, TemplateLiteral)',
		when: node => matches(/^(?:Delete|Deny|Discard|End|Remove|Revoke|Sign out)\b.*\?$/su)(textOf(node))
	}
])

export const oneRange = rule([
	{
		files: APP,
		message:
			'Offer the shared `Range` from `@deslop/components/range`, so every range menu holds the same spans in every app.',
		selector:
			'CallExpression[callee.object.name="Schema"][callee.property.name="Literals"]:has(Literal[value=/^(?:10m|1h|24h|7d|30d)$/])'
	}
])

const STATE_CALLS = matches(/^(?:.*\.)?(?:Empty|listMessage|unavailable|unavailableView)$/u)

// A symbol written out in place, or a choice between such symbols.
function spelledSymbol(node: ESTree.Node): boolean {
	if (node.type === 'ConditionalExpression') return spelledSymbol(node.consequent) || spelledSymbol(node.alternate)
	return node.type !== 'Identifier' && String.isNonEmpty(textOf(node))
}

export const stateSymbol = rule([
	{
		files: APP,
		message:
			"Draw an empty or failed state with its section's symbol, `sectionOf(SECTIONS, id).symbol`, or a shared `STATE_SYMBOLS` entry (search, missing, offline, failed), so one state reads one way in every app.",
		selector: 'CallExpression',
		when: (node, context) =>
			node.type === 'CallExpression' &&
			STATE_CALLS(called(node)) &&
			Array.some(node.arguments, argument =>
				Array.some(
					spelled(context, argument).properties,
					property => propertyName(property) === 'symbol' && spelledSymbol(property.value)
				)
			)
	},
	{
		files: APP,
		message:
			"A chevron belongs to the shared primitives: a row's disclosure or the shell's Back, so it turns and points one way in every app.",
		selector: 'Literal[value=/^chevron\\.(?:backward|down|forward|left|right|up)$/]'
	}
])

const CASE_CALL = `CallExpression:matches([callee.name=${CASES}], [callee.property.name=${CASES}])`
const WORDS = `:matches(Literal, TemplateLiteral):not(ImportDeclaration > *, Property > .key, Property[key.name="_tag"] > *, SwitchCase > *, BinaryExpression > *, TSLiteralType > *, ${CASE_CALL} > *, ${CASE_CALL} > ArrayExpression > *)`

// Each state a read can stand in is worded once in `@deslop/components/format`: the sentence an app writes instead, and the shared word it takes.
export const stateWords = rule([
	...Array.map(
		[
			{
				message:
					'Say `RECONNECTING` from `@deslop/components/format`: the one word, on every surface, for a read whose connection opens again.',
				start: /^(?:Reconnecting\b|Connection lost\b|Waiting for (?:a connection|\S+ to reconnect))/u
			},
			{
				message:
					'Give `PaneRead.Failed` its noun and the shell titles it, or say `couldNotLoad(noun)`: “Couldn’t load notes” reads alike on every surface.',
				start: /^Couldn[’']t load\b/u
			},
			{
				message:
					'Draw what is on its way in the shape of its rows (bones, `loadingView`), or say `READING` for a value inside a row already drawn and `readingOf(thing)` for a thing that takes its place, such as `Reading Chapter 30…`.',
				// `Loading` or `Fetching` and up to three words of what, as `Loading Chapter 30`; `Reading` or `Opening` only with its ellipsis, since `Reading list` and `Opening hours` are names. Never a sentence about it, such as `Fetching chapters failed`.
				start:
					/^(?:(?:Loading|Fetching)(?: (?!(?:failed|took|is|was|has|could)\b)\S+){0,3}…?|(?:Reading|Opening)(?: \S+){0,3}…)$/u
			},
			{
				message:
					'Say how current the figures are with `headLine`, or `updatedAt(clock)` for a clock of its own: `Updated 06:10` reads alike on every surface.',
				start: /^(?:Last updated\b|Updated \S)/u
			}
		],
		word => ({
			files: APP,
			message: word.message,
			selector: WORDS,
			when: (node: ESTree.Node) => word.start.test(textOf(node))
		})
	),
	{
		files: APP,
		message:
			'Word an empty state with `noneOf`, `noneYetOf`, `noneFor` or `noneWithin` from `@deslop/components/format`, so “No …” reads alike on every surface.',
		selector: 'Property[key.name="title"] > .value',
		when: node => String.startsWith(textOf(node), 'No ')
	}
])

// The view helper: `h` by convention, or a parameter typed as the HTML helper, such as WebHost or Html.H<M>, under another name.
function viewHelper(node: Slot, context: Context) {
	if (node?.type !== 'Identifier') return false
	const definition = variableOf(context, node)?.defs[0]
	return (
		node.name === 'h' ||
		(definition?.type === 'Parameter' &&
			matches(/(?:^|\W)(?:H|WebHost|WebVocabulary)\b/u)(
				Option.match(Option.fromNullishOr(definition.name.typeAnnotation), {
					onNone: Function.constant(''),
					onSome: type => context.sourceCode.getText(type)
				})
			))
	)
}

export const componentsFirst = rule([
	{
		files: VIEW,
		message: COMPOSE,
		selector: `MemberExpression:not([property.name=${HELPER}][computed=false])`,
		when: (node, context) => node.type === 'MemberExpression' && viewHelper(node.object, context)
	},
	{
		files: VIEW,
		message: COMPOSE,
		selector: `VariableDeclarator > ObjectPattern > *:not([key.name=${HELPER}])`,
		when: (node, context) => {
			const [, declarator] = ancestors(node)
			return declarator?.type === 'VariableDeclarator' && viewHelper(declarator.init, context)
		}
	}
])

// A dialog's label or title, or the state that opens one, that words a failure: "Couldn’t delete FR 206".
function failureTitle(context: Context, node: Slot) {
	return Array.some(openings(context, node), matches(/^Couldn[’']t /u))
}

// An app draws a failed write one way: never a Toast of its own, an error Notice with a button, or a dialog titled with the failure.
export const oneFailureSurface = rule([
	{
		files: APP,
		message: FAILURE,
		selector:
			'ImportDeclaration[source.value="@deslop/components/web/feedback"] > ImportSpecifier[imported.name="Toast"]'
	},
	{
		files: APP,
		message: FAILURE,
		selector: 'AssignmentPattern[left.name=/^(?:label|title)$/]',
		when: (node, context) => node.type === 'AssignmentPattern' && failureTitle(context, node.right)
	},
	{
		files: APP,
		message: FAILURE,
		selector: 'ObjectExpression > Property[key.name="label"]',
		when: (node, context) => node.type === 'Property' && failureTitle(context, node.value)
	},
	{
		files: APP,
		message: FAILURE,
		selector: 'CallExpression[callee.type="Identifier"]',
		// A Notice in the failure's tone with something to press is a failed write asking to be dismissed or retried; a read's failure says so without one.
		when: (node, context) => {
			if (node.type !== 'CallExpression') return false
			const name = importOf(context, node.callee)?.name
			const options = node.arguments[1]
			return (
				(name === 'Notice' &&
					Predicate.isNotUndefined(optionOf(context, options, 'action')) &&
					// A tone chosen by state, such as a note's, is that state's notice, not a failed write.
					Array.join(openings(context, optionOf(context, options, 'tone')), ' ') === 'error') ||
				(name === 'Dialog' &&
					Array.some(['label', 'title'], key => failureTitle(context, optionOf(context, options, key))))
			)
		}
	}
])

export const mcpViewPrimitives = rule([
	{
		message:
			"Draw the view through its tool's `<tool>_view` (resultView, renderMcp and @deslop/components/web primitives): an MCP view has no script or stylesheet of its own.",
		selector: 'CallExpression[callee.name="layerMcpView"]',
		when: (node, context) =>
			node.type === 'CallExpression' &&
			Array.some(['script', 'style'], key => Predicate.isNotUndefined(optionOf(context, node.arguments[0], key)))
	}
])

// An import or a re-export of a web primitive.
const PRIMITIVE = '[source.value=/^@deslop\\x2Fcomponents\\x2Fweb(?:\\x2F|$)/]'
// The MCP view host, whose `layerMcpView` is the one import a view may take from it.
const MCP_RUNTIME = '[source.value="@deslop/runtime/server/mcp-app"]'

function primitive(node: Slot, context: Context) {
	return (
		Predicate.isNotNullish(node) && matches(/^@deslop\/components\/web(?:\/|$)/u)(importOf(context, node)?.source ?? '')
	)
}

// Whether a renderMcp draws a page's region: the region itself, as in `renderMcp(ReadingSections)`, or a call of it with the screen model.
function drawsRegion(node: ESTree.Node, context: Context) {
	const view = node.type === 'CallExpression' ? node.arguments[0] : undefined
	const body = view?.type === 'ArrowFunctionExpression' ? view.body : view
	const region = body?.type === 'CallExpression' ? body.callee : body
	return (
		Predicate.isNotUndefined(region) && matches(new RegExp(`^${PAGE}$`, 'u'))(importOf(context, region)?.source ?? '')
	)
}

export const mcpViewRegion = rule([
	{
		files: /\/(?:apps\/[^/]+|tools\/create\/app\/template)\/src\/(?!(?:.*\/)?mcp-app\.ts$)/u,
		message: 'Declare an MCP view in its feature’s mcp-app.ts.',
		selector: 'CallExpression[callee.name="layerMcpView"]'
	},
	{
		files: APP,
		message:
			"Draw a tool's view with the page's own region, from the app's web module or the region its mcp-app.ts chooses, not with rows of its own.",
		selector: 'Program:has(ImportSpecifier[imported.name="resultView"]) CallExpression[callee.name="renderMcp"]',
		when: (node, context) => !drawsRegion(node, context)
	},
	{
		files: MCP_VIEW,
		message: REGION,
		// An app's own values reach a view only from a module that draws the page's regions.
		selector: `ImportDeclaration:not([importKind="type"], [source.value="effect"], [source.value=/^${PAGE}$/], ${MCP_RUNTIME}:not(:has(ImportSpecifier:not([importKind="type"], [imported.name="layerMcpView"]))))`
	},
	{
		files: MCP_VIEW,
		message: REGION,
		// Choosing between regions may read an Option or an Array, as `Option.match` does; any other method builds markup of its own.
		selector: 'CallExpression[callee.type="MemberExpression"]',
		when: (node, context) =>
			node.type === 'CallExpression' &&
			node.callee.type === 'MemberExpression' &&
			importOf(context, node.callee.object)?.source !== 'effect'
	},
	{
		files: MCP_VIEW,
		message: REGION,
		selector:
			':matches(Literal[value=/^(?!ui:\\x2F\\x2F)/], TemplateLiteral):not(ImportDeclaration > *, TSLiteralType > *, CallExpression[callee.name="layerMcpView"] *)'
	},
	{files: APP, message: RE_EXPORT, selector: `:matches(ExportAllDeclaration, ExportNamedDeclaration)${PRIMITIVE}`},
	{
		files: APP,
		message: RE_EXPORT,
		selector: 'ExportSpecifier',
		when: (node, context) => node.type === 'ExportSpecifier' && primitive(node.local, context)
	},
	{
		files: APP,
		message: RE_EXPORT,
		selector: 'ExportNamedDeclaration > VariableDeclaration > VariableDeclarator',
		when: (node, context) => node.type === 'VariableDeclarator' && primitive(node.init, context)
	}
])

// Every size, weight, radius and space a web view, or a stylesheet a module writes, sets comes from the design scale.
export const designScale = visitRule(context => ({
	// An MCP App's `style`, or a constant named for a stylesheet, such as MCP_STYLE; an interpolation stands in as a variable.
	':matches(Property[key.name="style"], VariableDeclarator[id.name=/STYLE$/]) > TemplateLiteral': (
		node: ESTree.Node
	) => {
		for (const finding of stylesheetFindings(String.replaceAll(textOf(node), '·', 'var(--interpolated)'))) {
			context.report({message: finding.message, node})
		}
	},
	Property: node => {
		if (
			node.value.type !== 'Literal' ||
			(!drawsWeb(context) && !matches(/\/packages\/components\/src\/web\//u)(context.filename))
		) {
			return
		}
		Option.map(offScale(propertyName(node), `${node.value.value}`), message =>
			context.report({message, node: node.value})
		)
	}
}))

// A class name, wherever a call gives one.
const NAMES_CLASS =
	'Compose a primitive from @deslop/components/web instead of naming a class: an app has no stylesheet, and a system class belongs to its primitive.'
// What a primitive's documented variables leave out.
const RESTYLES =
	'Compose a primitive from @deslop/components/web instead of restyling it: an app sets only the CSS variables a primitive documents.'

// Why an app's call restyles the system, if it does: a class it names, or a style beyond a primitive's documented variables.
function restyling(context: Context, name: string, value: Slot) {
	if (name === 'class') return Option.some(NAMES_CLASS)
	const style = spelled(context, value)
	return Option.liftPredicate(
		RESTYLES,
		() =>
			name === 'style' &&
			!(style.complete && Array.every(style.properties, property => String.startsWith(propertyName(property), '--')))
	)
}

// A style already set on this element: only its own chain counts, since a child passed to .children() has its own style.
function styled(context: Context, node: ESTree.Node, seen: readonly ESTree.Node[] = []): boolean {
	const receiver = resolve(context, node)
	if (receiver.type !== 'CallExpression' || receiver.callee.type !== 'MemberExpression') return false
	if (Array.contains(seen, receiver)) return false
	return propertyName(receiver.callee) === 'style' || styled(context, receiver.callee.object, [...seen, receiver])
}

function twiceSpread(context: Context, node: Slot) {
	const style = Predicate.isNullish(node) ? undefined : resolve(context, node)
	if (style?.type !== 'ObjectExpression') return Option.none<string>()
	return pipe(
		style.properties,
		Array.flatMap(part =>
			part.type === 'SpreadElement'
				? Array.dedupe(Array.map(spelled(context, part.argument).properties, propertyName))
				: []
		),
		Array.groupBy(Function.identity),
		Record.findFirst(names => names.length > 1),
		Option.map(Struct.get(0))
	)
}

// An app's web view looks as the system does, so it neither names classes nor sets styles beyond a primitive's documented variables, as a method or as an attribute.
export const appStyles = visitRule(context => {
	const app = APP.test(context.filename)
	const screen = SCREEN.test(context.filename)
	if (!drawsWeb(context) && !screen && !matches(/\/src\/web\//u)(context.filename)) return {}
	return {
		'CallExpression[callee.type="MemberExpression"]': (node: ESTree.CallExpression) => {
			const method = propertyName(node.callee)
			const [value, second] = node.arguments
			if (Predicate.isUndefined(value)) return
			const attributes = method === 'attrs' ? spelled(context, value).properties : []
			const found = pipe(
				[
					{at: node.callee.type === 'MemberExpression' ? node.callee.property : node, name: method, value},
					...(method === 'attr' ? [{at: value, name: textOf(value), value: second}] : []),
					...Array.map(attributes, property => ({at: property, name: propertyName(property), value: property.value}))
				],
				Array.filter(() => app && !screen),
				Array.map(override =>
					Option.map(restyling(context, override.name, override.value), message => ({message, node: override.at}))
				),
				Array.getSomes
			)
			for (const finding of found) context.report(finding)
			if (Array.isArrayNonEmpty(found)) return
			if (method === 'style' && node.callee.type === 'MemberExpression' && styled(context, node.callee.object)) {
				context.report({
					message: 'HTML replaces a previous style. Compose the base and variant in one .style() call.',
					node
				})
			}
			if (method === 'style') {
				Option.map(twiceSpread(context, value), name =>
					context.report({
						message: `Two spreads both set ${name}. Spread one and set the property once after it.`,
						node: value
					})
				)
			}
			if (
				matches(/^(?:closest|matches|querySelector|querySelectorAll)$/u)(method) &&
				matches(/(?:^|[\s,>+~])\.[a-zA-Z_-]/u)(textOf(resolve(context, value)))
			) {
				context.report({
					message:
						'Use an Effect ref or a semantic attribute to find this control. CSS class names belong to its presentation.',
					node
				})
			}
		},
		Literal: node => {
			const text = textOf(node)
			const key = node.parent.type === 'Property' && node.parent.value === node ? propertyName(node.parent) : ''
			if (
				((app || screen) && matches(/^var\(--[\w-]+\)$/u)(text)) ||
				literalColour(key, text) ||
				(String.startsWith(key, '--') && colourLiteral(text))
			) {
				context.report({message: 'Use the typed colors from @deslop/components/tokens.', node})
			}
		}
	}
})

// Every call on a SwiftUI builder, down its chain and through any call that wraps it, such as `press(ui.Button(), 'buttonPress').prop('label', …)`.
function chained(node: ESTree.Node): readonly {readonly args: readonly ESTree.Node[]; readonly name: string}[] {
	const [parent, call] = ancestors(node)
	if (parent?.type === 'MemberExpression' && call?.type === 'CallExpression' && call.callee === parent) {
		return [{args: call.arguments, name: propertyName(parent)}, ...chained(call)]
	}
	return parent?.type === 'CallExpression' && parent.arguments[0] === node ? chained(parent) : []
}

// A symbol every way the value can turn out is a standard system control's.
function systemSymbol(node: Slot): boolean {
	if (node?.type === 'ConditionalExpression') return systemSymbol(node.consequent) && systemSymbol(node.alternate)
	return node?.type === 'Literal' && Array.contains(SYSTEM_CONTROL_SYMBOLS, textOf(node))
}

// The symbol of an `Image()` builder handed in as content, such as `ui.Image().prop('systemName', 'trash')`.
function imageSymbol(node: ESTree.Node): Option.Option<Slot> {
	if (node.type !== 'CallExpression' || node.callee.type !== 'MemberExpression') return Option.none()
	if (propertyName(node.callee) === 'Image') return Option.some(undefined)
	return Option.map(imageSymbol(node.callee.object), symbol =>
		textOf(node.arguments[0]) === 'systemName' ? node.arguments[1] : symbol
	)
}

// Why a SwiftUI button or menu would show a word alone or a symbol alone, if it would. A menu may draw its own label, such as the account's picture.
function controlFinding(context: Context, node: ESTree.CallExpression) {
	const button = propertyName(node.callee) === 'Button'
	const calls = chained(node)
	function prop(name: string) {
		return Array.findFirst(calls, call => call.name === 'prop' && textOf(call.args[0]) === name)
	}
	const symbol = prop('systemImage')
	const system = Option.exists(symbol, call => systemSymbol(call.args[1]))
	const labelled = Option.isSome(prop('label'))
	if (button && labelled && Option.isNone(symbol)) {
		return Option.some(
			"Give the button its SF Symbol: set `.prop('systemImage', …)` beside its label, so it never shows a word alone."
		)
	}
	// A control handed to a column's toolbar as its `accessory`, outside any function that builds it later. A bar draws it as its symbol alone, and the Duo moves it into the rail beside the screen.
	const inAccessory = pipe(
		ancestors(node),
		Array.takeWhile(parent => !isFunction(parent)),
		Array.some(
			parent =>
				(parent.type === 'Property' && propertyName(parent) === 'accessory') ||
				(parent.type === 'VariableDeclarator' && textOf(parent.id) === 'accessory')
		)
	)
	if (labelled && !system && inAccessory) {
		return Option.some(
			"A toolbar shows a labelled button's symbol alone: draw its symbol and word as its content with `titledLabel`, as `toolbarControl` draws an action."
		)
	}
	const images = pipe(
		calls,
		Array.filter(call => call.name === 'children'),
		Array.flatMap(Struct.get('args')),
		Array.map(imageSymbol)
	)
	const imagesAlone =
		Array.isArrayNonEmpty(images) &&
		Array.every(images, Option.isSome) &&
		!Array.every(images, image => systemSymbol(Option.getOrUndefined(image)))
	const symbolOnly = Option.exists(prop('modifiers'), call =>
		Array.some(call.args, argument => matches(/'iconOnly'|\biconModifiers\(/u)(context.sourceCode.getText(argument)))
	)
	return Option.liftPredicate(SYMBOL_ONLY_MESSAGE, () => (symbolOnly && !system) || (button && imagesAlone))
}

// Every action shows an SF Symbol beside its word, and VoiceOver reads the word. Only a standard system control whose symbol is unambiguous, such as Close or Back, draws its symbol alone.
export const actionSymbol = visitRule(context => ({
	CallExpression: node => {
		if (matches(/^Control\.cases\.(?:Command|Link|Menu)\.make$/u)(nameOf(node.callee))) {
			const options = node.arguments[0]
			const action = spelled(context, options)
			const symbols = Array.filter(action.properties, property =>
				Array.contains(['nativeSymbol', 'symbol'], propertyName(property))
			)
			if (
				(action.complete || Array.isArrayNonEmpty(symbols)) &&
				Array.every(
					symbols,
					property => propertyName(property) === 'symbol' && called(property.value) === 'Option.none'
				)
			) {
				context.report({
					message: 'Give the action an SF Symbol: set `symbol` (or `nativeSymbol`) beside its `label`.',
					node: options ?? node
				})
			}
		}
		if (matches(/\.(?:Button|Menu)$/u)(nameOf(node.callee)) && Array.isArrayEmpty(node.arguments)) {
			Option.map(controlFinding(context, node), message => context.report({message, node}))
		}
	}
}))
