import {Array, Function, HashSet, Number, Option, Predicate, String, pipe} from 'effect'

const OWN_CURVE =
	/\.(?:bouncy|easeIn|easeInOut|easeOut|interactiveSpring|interpolatingSpring|linear|numericText|smooth|snappy|spring|timingCurve)\(|\bwithAnimation\b|\bUIView\.animate\b|\.animation\((?!Motion\.)/u
const OWN_CORNER = /\b(?:cornerRadius|cornerSize): [^,)]*\d/u
// Swift source as tokens: comments drop out, a string is one token, interpolations and the strings inside them included.
const SWIFT_TOKEN =
	/(?<skip>\/\/[^\n]*|\/\*[\s\S]*?\*\/)|(?<string>"""[\s\S]*?"""|"(?:\\\((?:[^()"]|"(?:\\.|[^"\\\n])*"|\([^()]*\))*\)|\\.|[^"\\\n])*")|(?<word>[A-Za-z_]\w*)|(?<mark>\S)/gu
const OPENERS = ['(', '[', '{']
const CLOSERS = [')', ']', '}']
const CONTROLS = ['Button', 'Menu']

// The standard system controls whose symbol alone says what they do, as iOS draws them: Close, Back, a disclosure's chevron that turns as it opens, the sort's chevrons, Share, the keyboard's Dismiss, Confirm's checkmark and Delete's trash. Every other action shows its word beside its symbol. `@deslop/components` draws a toolbar action with one of these symbols as its symbol alone from its own copy of this list.
const SYSTEM_CONTROL_SYMBOLS = [
	'checkmark',
	'chevron.backward',
	'chevron.down',
	'chevron.right',
	'chevron.up',
	'keyboard.chevron.compact.down',
	'square.and.arrow.up',
	'trash',
	'xmark'
]

export const SYMBOL_ONLY_MESSAGE = `Show the action's word beside its symbol: only a standard system control whose symbol is unambiguous (${Array.join(SYSTEM_CONTROL_SYMBOLS, ', ')}) draws its symbol alone.`

export const LOOSE_STYLE_MESSAGE =
	'Set `.labelStyle(.iconOnly)` on the button, menu or label itself, so the symbol it leaves alone can be read.'

type Token = {readonly at: number; readonly depth: number; readonly text: string}
type Source = {readonly text: string; readonly tokens: readonly Token[]}
type Range = {readonly end: number; readonly start: number}
type Closure = Range & {readonly label: Option.Option<string>}
type Modifier = Range & {readonly name: string}
// A call such as `Button("Runs", systemImage: "list.bullet") { … }`, its arguments, its trailing closures and the modifiers chained on it.
type Call = {
	readonly args: Option.Option<Range>
	readonly chain: readonly Modifier[]
	readonly closures: readonly Closure[]
	readonly name: number
}
type Control = {readonly alone: boolean; readonly system: boolean}

function textAt(source: Source, index: number) {
	return pipe(
		source.tokens,
		Array.get(index),
		Option.match({onNone: Function.constant(''), onSome: token => token.text})
	)
}

function depthAt(source: Source, index: number) {
	return pipe(
		source.tokens,
		Array.get(index),
		Option.match({onNone: Function.constant(-1), onSome: token => token.depth})
	)
}

// The closer that ends the opener at `index`.
function closerOf(source: Source, index: number) {
	return pipe(
		source.tokens,
		Array.findFirstIndex(
			(token, at) => at > index && token.depth === depthAt(source, index) && Array.contains(CLOSERS, token.text)
		),
		Option.getOrElse(() => source.tokens.length)
	)
}

// The closures trailing a call from `index`: `{ … }`, then each `label: { … }` after it.
function trailingClosures(source: Source, index: number, label: Option.Option<string>): readonly Closure[] {
	if (textAt(source, index) !== '{') return []
	const end = closerOf(source, index)
	const next = Number.increment(end)
	return [
		{end, label, start: index},
		...(textAt(source, Number.increment(next)) === ':' && textAt(source, next + 2) === '{'
			? trailingClosures(source, next + 2, Option.some(textAt(source, next)))
			: [])
	]
}

// The modifiers chained from `index`, such as `.labelStyle(.iconOnly)` or `.tint(.primary)`.
function chainFrom(source: Source, index: number): readonly Modifier[] {
	const name = textAt(source, Number.increment(index))
	if (textAt(source, index) !== '.' || Option.isNone(String.match(name, /^[A-Za-z_]/u))) return []
	const open = index + 2
	const end = textAt(source, open) === '(' ? closerOf(source, open) : Number.increment(index)
	const next = Option.match(Array.last(trailingClosures(source, Number.increment(end), Option.none())), {
		onNone: () => end,
		onSome: closure => closure.end
	})
	return [{end, name, start: open}, ...chainFrom(source, Number.increment(next))]
}

// The call whose name is the token at `index`, when one follows it.
function callAt(source: Source, index: number) {
	const open = Number.increment(index)
	if (textAt(source, open) !== '(' && textAt(source, open) !== '{') return Option.none<Call>()
	const args = Option.liftPredicate({end: closerOf(source, open), start: open}, () => textAt(source, open) === '(')
	const closures = trailingClosures(
		source,
		Option.match(args, {onNone: () => open, onSome: range => Number.increment(range.end)}),
		Option.none()
	)
	return Option.some<Call>({
		args,
		chain: chainFrom(
			source,
			Number.increment(
				Option.match(Array.last(closures), {
					onNone: () => Option.match(args, {onNone: () => index, onSome: range => range.end}),
					onSome: closure => closure.end
				})
			)
		),
		closures,
		name: index
	})
}

// The argument a call labels `label`, such as `systemImage: "xmark"`, as the range of its value.
function argument(source: Source, call: Call, label: string) {
	return Option.flatMap(call.args, range => {
		const commas = Array.filter(
			Array.range(Number.increment(range.start), Number.decrement(range.end)),
			at => textAt(source, at) === ',' && depthAt(source, at) === Number.increment(depthAt(source, range.start))
		)
		return pipe(
			Array.zip([range.start, ...commas], [...commas, range.end]),
			Array.findFirst(
				bounds => textAt(source, Number.increment(bounds[0])) === label && textAt(source, bounds[0] + 2) === ':'
			),
			Option.map(bounds => ({end: bounds[1], start: bounds[0] + 3}))
		)
	})
}

function styledIconOnly(source: Source, chain: readonly Modifier[]) {
	return Array.some(
		chain,
		modifier =>
			modifier.name === 'labelStyle' &&
			textAt(source, Number.increment(modifier.start)) === '.' &&
			textAt(source, modifier.start + 2) === 'iconOnly'
	)
}

// The calls named `name` in a range's closure bodies, such as each `Label` in a button's label, but not a `Text` an `accessibilityLabel` reads.
function callsIn(source: Source, range: Range, name: string) {
	return Array.flatMap(Array.range(Number.increment(range.start), Number.decrement(range.end)), at =>
		textAt(source, at) === name &&
		textAt(source, Number.decrement(at)) !== '.' &&
		pipe(
			source.tokens,
			Array.findLastIndex(
				(token, before) =>
					before < at && token.depth === Number.decrement(depthAt(source, at)) && Array.contains(OPENERS, token.text)
			),
			Option.exists(opener => textAt(source, opener) === '{')
		)
			? Option.toArray(callAt(source, at))
			: []
	)
}

// Each symbol a control leaves alone is a standard system control's, written as one plain string: a variable or an interpolation can't be read.
function systemSymbols(source: Source, symbols: readonly Range[]) {
	return Array.every(symbols, symbol =>
		pipe(
			Option.liftPredicate(textAt(source, symbol.start), () => symbol.end === Number.increment(symbol.start)),
			Option.flatMap(text => String.match(text, /^"(?<name>[^"\\]*)"$/u)),
			Option.flatMap(found => Option.fromUndefinedOr(found.groups?.['name'])),
			Option.exists(name => Array.contains(SYSTEM_CONTROL_SYMBOLS, name))
		)
	)
}

// A control's label closure: words with their symbol, or symbols alone. A label it can't read, such as a view built elsewhere, says nothing.
function labelOf(source: Source, closure: Range, options: {readonly own: boolean}) {
	if (Array.isReadonlyArrayNonEmpty(callsIn(source, closure, 'Text'))) return Option.none<Control>()
	const labels = callsIn(source, closure, 'Label')
	if (Array.isReadonlyArrayNonEmpty(labels)) {
		return Option.some<Control>({
			alone: options.own || Array.some(labels, label => styledIconOnly(source, label.chain)),
			system: systemSymbols(
				source,
				Array.flatMap(labels, label => Option.toArray(argument(source, label, 'systemImage')))
			)
		})
	}
	const images = Array.flatMap(callsIn(source, closure, 'Image'), image =>
		Option.toArray(argument(source, image, 'systemName'))
	)
	return Option.liftPredicate<Control>({alone: true, system: systemSymbols(source, images)}, () =>
		Array.isReadonlyArrayNonEmpty(images)
	)
}

// What a button or menu draws: the symbols it names, and whether it leaves them alone.
function controlOf(source: Source, call: Call) {
	const own = styledIconOnly(source, call.chain)
	const action = Option.isSome(argument(source, call, 'action')) && textAt(source, call.name) === 'Button'
	return Option.match(argument(source, call, 'systemImage'), {
		onNone: () =>
			pipe(
				call.closures,
				Array.findFirst(closure => (action ? Option.isNone(closure.label) : Option.contains(closure.label, 'label'))),
				Option.flatMap(closure => labelOf(source, closure, {own}))
			),
		onSome: symbol => Option.some<Control>({alone: own, system: systemSymbols(source, [symbol])})
	})
}

function lineOf(source: Source, index: number) {
	const at = pipe(
		source.tokens,
		Array.get(index),
		Option.match({onNone: Function.constant(0), onSome: token => token.at})
	)
	return pipe(source.text, String.slice(0, at), String.split('\n')).length
}

// A Swift source's controls that draw an action's symbol alone, as findings. A button or menu reads as its symbol alone when its label is `Image(systemName:)` only, or when `.labelStyle(.iconOnly)` is set on it or on the `Label` it draws; each symbol it leaves alone must be a standard system control's, written as a plain string. A `.labelStyle(.iconOnly)` set anywhere else, such as on a stack of buttons, is refused too, so every symbol drawn alone is one this reads.
// What it can't see: a label made outside the control's own call, such as a view in a variable or a helper, or a style that hides the title, such as a custom `LabelStyle`.
export function swiftSymbolOnly(file: string, text: string) {
	// Each token's nesting: an opener and its closer share the depth outside them.
	const tokens = pipe(
		Array.fromIterable(String.matchAll(text, SWIFT_TOKEN)),
		Array.filter(match => Predicate.isUndefined(match.groups?.['skip'])),
		Array.mapAccum(0, (depth, match) => {
			const at = match.index ?? 0
			if (Array.contains(OPENERS, match[0])) return [Number.increment(depth), {at, depth, text: match[0]}]
			return Array.contains(CLOSERS, match[0])
				? [Number.decrement(depth), {at, depth: Number.decrement(depth), text: match[0]}]
				: [depth, {at, depth, text: match[0]}]
		})
	)[1]
	const source: Source = {text, tokens}
	const indexes = Array.range(0, Number.decrement(tokens.length))
	const calls = Array.flatMap(indexes, at =>
		Array.contains([...CONTROLS, 'Label'], textAt(source, at)) && textAt(source, Number.decrement(at)) !== '.'
			? Option.toArray(callAt(source, at))
			: []
	)
	// The styles set on a button, a menu or a label, which this reads, by their names' places.
	const read = HashSet.fromIterable(
		Array.flatMap(calls, call =>
			Array.flatMap(call.chain, modifier => (modifier.name === 'labelStyle' ? [Number.decrement(modifier.start)] : []))
		)
	)
	const alone = Array.filter(
		calls,
		call =>
			Array.contains(CONTROLS, textAt(source, call.name)) &&
			Option.exists(controlOf(source, call), control => control.alone && !control.system)
	)
	const loose = Array.filter(
		indexes,
		at =>
			textAt(source, at) === 'labelStyle' &&
			textAt(source, Number.decrement(at)) === '.' &&
			textAt(source, at + 3) === 'iconOnly' &&
			!HashSet.has(read, at)
	)
	return [
		...Array.map(alone, call => `${file}:${lineOf(source, call.name)}: ${SYMBOL_ONLY_MESSAGE}`),
		...Array.map(loose, at => `${file}:${lineOf(source, at)}: ${LOOSE_STYLE_MESSAGE}`)
	]
}

// Expo hosts every view, and there SwiftUI's scene phase stays "background" while the app is open.
export function swiftScenePhase(file: string, text: string) {
	return pipe(
		String.split(text, '\n'),
		Array.map((line, at) => ({at: Number.increment(at), line})),
		Array.filter(found => String.includes(found.line, '\\.scenePhase')),
		Array.map(
			found =>
				`${file}:${found.at}: Hear UIApplication's didBecomeActiveNotification and willResignActiveNotification: in a view Expo hosts, scenePhase never says active.`
		)
	)
}

// Every corner on the iPhone is one of `Shape.swift`'s, so a tile is as round in each app.
export function swiftCorner(file: string, text: string) {
	if (String.endsWith(file, '/Shape.swift')) return []
	return pipe(
		String.split(text, '\n'),
		Array.map((line, at) => ({at: Number.increment(at), line})),
		Array.filter(found => OWN_CORNER.test(String.replace(found.line, /\/\/.*/u, ''))),
		Array.map(
			found =>
				`${file}:${found.at}: Round with a shape from \`Shape.swift\`, such as \`.tile\` or \`.icon(side)\`, never a number of its own.`
		)
	)
}

// Every movement on the iPhone is one of `Motion`'s, so none is a curve of its own or runs for whoever asked for less.
export function swiftMotion(file: string, text: string) {
	if (String.endsWith(file, '/Motion.swift')) return []
	return pipe(
		String.split(text, '\n'),
		Array.map((line, at) => ({at: Number.increment(at), line})),
		Array.filter(found => OWN_CURVE.test(String.replace(found.line, /\/\/.*/u, ''))),
		Array.map(
			found =>
				`${file}:${found.at}: Move with \`Motion.change\`, \`Motion.swap\` or \`Motion.press\`, never a curve of its own: what a tap changed moves, and data that arrived stands there at once.`
		)
	)
}
