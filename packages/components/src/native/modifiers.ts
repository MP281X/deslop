import {Effect, Option, Predicate, Schema} from 'effect'

import {DynamicColorIOS, type NativeColorValue, PlatformColor} from 'react-native'

import {iphonePalettes} from '#src/shared/tokens.ts'

// A colour SwiftUI draws: a CSS-style string or a system colour from PlatformColor.
export type Color = typeof Color.Type
export const Color = Schema.Union([
	Schema.String,
	Schema.declare((input): input is NativeColorValue => Predicate.isObject(input))
])

export type ShapeStyle = typeof ShapeStyle.Type
// What fills a foreground, a tint or a background: a colour, or a level of the system's text hierarchy.
export const ShapeStyle = Schema.Union([
	Color,
	Schema.Struct({hierarchical: Schema.Literals(['primary', 'secondary', 'tertiary'])})
])

export type Shape = typeof Shape.Type
export const Shape = Schema.Literals(['capsule', 'circle', 'rectangle', 'roundedRectangle'])
export type Edges = typeof Edges.Type
export const Edges = Schema.Literals(['all', 'bottom', 'top', 'vertical'])
export type TextStyle = typeof TextStyle.Type
export const TextStyle = Schema.Literals([
	'body',
	'callout',
	'caption',
	'caption2',
	'footnote',
	'headline',
	'largeTitle',
	'subheadline',
	'title',
	'title2',
	'title3'
])
export type FontWeight = typeof FontWeight.Type
export const FontWeight = Schema.Literals([
	'black',
	'bold',
	'heavy',
	'light',
	'medium',
	'regular',
	'semibold',
	'thin',
	'ultraLight'
])
export type WriteFeedback = typeof WriteFeedback.Type
export const WriteFeedback = Schema.Literals(['error', 'success'])

// A parameter Swift may go without: a constructor leaves it out unless given.
function optional<S extends Schema.Top>(schema: S) {
	return Schema.OptionFromOptionalKey(schema).pipe(Schema.withConstructorDefault(Effect.succeedNone))
}

// Every SwiftUI modifier a Deslop view applies, by the name and parameters Swift reads; build one with `Modifier.cases.<name>.make`.
export type Modifier = typeof Modifier.Type
export const Modifier = Schema.TaggedUnion({
	accessibilityAddTraits: {traits: Schema.Array(Schema.Literals(['isHeader', 'isSelected']))},
	// A view VoiceOver reads as one element: `ignore` drops what is inside for the view's own label, `combine` joins it.
	accessibilityElement: {children: Schema.Literals(['combine', 'ignore'])},
	accessibilityHidden: {hidden: Schema.Boolean},
	accessibilityLabel: {label: Schema.String},
	// The system's snappy motion whenever `animatedValue` changes, such as a disclosure turning as it opens.
	animation: {animatedValue: Schema.Boolean, animation: Schema.Struct({type: Schema.Literal('snappy')})},
	aspectRatio: {contentMode: Schema.Literals(['fill', 'fit']), ratio: optional(Schema.Finite)},
	autocorrectionDisabled: {disabled: Schema.Boolean},
	background: {cornerRadius: optional(Schema.Finite), shape: optional(Shape), style: ShapeStyle},
	border: {content: ShapeStyle, width: Schema.Finite},
	buttonBorderShape: {shape: Shape},
	buttonStyle: {style: Schema.Literals(['bordered', 'glass', 'glassProminent', 'plain'])},
	clipShape: {shape: Shape},
	clipped: {},
	contentShape: {shape: Shape},
	contentTransition: {transitionType: Schema.Literal('numericText')},
	controlSize: {size: Schema.Literals(['small', 'large'])},
	cornerRadius: {radius: Schema.Finite},
	// Where a scroll view opens, and where it stays as its content grows: at the bottom, the newest line in view.
	defaultScrollAnchor: {anchor: Schema.Literal('bottom')},
	disabled: {disabled: Schema.Boolean},
	dynamicTypeSize: {max: Schema.Literals(['large', 'xxxLarge'])},
	// Deslop's own: a sheet's list sets the sheet as tall as its content, and lets a long one reach the full height.
	fittedSheet: {},
	// `vertical` keeps a wrapping text at its full height where a flexible sibling, such as a timeline's line, would squeeze it.
	fixedSize: {horizontal: Schema.Boolean, vertical: optional(Schema.Boolean)},
	font: {
		design: optional(Schema.Literals(['default', 'monospaced'])),
		size: optional(Schema.Finite),
		textStyle: optional(TextStyle),
		weight: optional(FontWeight)
	},
	foregroundStyle: {style: ShapeStyle},
	frame: {
		alignment: optional(Schema.Literals(['center', 'leading', 'trailing'])),
		height: optional(Schema.Finite),
		// oxlint-disable-next-line effecttsgo/schema-number -- Infinity is SwiftUI's .infinity: fill what the parent offers.
		maxHeight: optional(Schema.Number),
		// oxlint-disable-next-line effecttsgo/schema-number -- Infinity is SwiftUI's .infinity: fill what the parent offers.
		maxWidth: optional(Schema.Number),
		minHeight: optional(Schema.Finite),
		minWidth: optional(Schema.Finite),
		width: optional(Schema.Finite)
	},
	// Liquid Glass behind a control that floats over content, such as the jump bar at the foot of a page.
	glassEffect: {
		glass: Schema.Struct({interactive: Schema.Boolean, variant: Schema.Literal('regular')}),
		shape: Schema.Literal('capsule')
	},
	// A child of a scrolling page that its position names, such as `experience`.
	// oxlint-disable-next-line @deslop/lint/typed-id -- Swift names the part by this id and each page decodes its own part union
	id: {id: Schema.String},
	// Around `sidebarPage` as the root of a `Navigation` that pushes over it: the page then finds the Duo's strip itself.
	ignoreSafeArea: {edges: optional(Edges)},
	imageScale: {scale: Schema.Literals(['small', 'medium', 'large'])},
	keyboardDismiss: {},
	keyboardType: {keyboardType: Schema.Literals(['decimal-pad', 'url'])},
	// A label's symbol alone, for a standard system control only.
	labelStyle: {style: Schema.Literal('iconOnly')},
	labelsHidden: {},
	// The label enlarged on a long press at the accessibility sizes, for a control that keeps its size, as the system's tab bar does.
	largeContentViewer: {},
	// Which sibling a stack sizes first when they cannot all fit, such as a name over the date beside it.
	layoutPriority: {priority: Schema.Finite},
	lineLimit: {limit: Schema.Finite},
	listRowBackground: {color: Color},
	// A row's own insets inside its list, such as a sideways rail reaching its group's edges; an edge left out is 0.
	listRowInsets: {
		bottom: optional(Schema.Finite),
		leading: optional(Schema.Finite),
		top: optional(Schema.Finite),
		trailing: optional(Schema.Finite)
	},
	listRowSeparator: {visibility: Schema.Literal('hidden')},
	// A screen's list is plain, rows full-bleed between hairlines as Mail and Linear draw them; a sheet's form stays inset grouped.
	listStyle: {style: Schema.Literals(['insetGrouped', 'plain'])},
	meterRows: {},
	meterTrack: {},
	minimumScaleFactor: {factor: Schema.Finite},
	monospacedDigit: {},
	navigationBarTitleDisplayMode: {displayMode: Schema.Literals(['inline', 'large'])},
	navigationTitle: {title: Schema.String},
	offset: {x: Schema.Finite, y: Schema.Finite},
	// The view tells its host it came on screen as a `globalEvent` under `onAppear`, such as the last row of a list asking for the next page.
	onAppear: {},
	// The view reports its size to its host as a `globalEvent` under `onGeometryChange`.
	onGeometryChange: {},
	// A tap anywhere in the view reaches its host as a `globalEvent`.
	onTapGesture: {},
	opacity: {value: Schema.Finite},
	padding: {
		all: optional(Schema.Finite),
		bottom: optional(Schema.Finite),
		leading: optional(Schema.Finite),
		top: optional(Schema.Finite),
		trailing: optional(Schema.Finite)
	},
	// Deslop's own, on a scrolling page's column: room under its last part so that part's first line reaches the top, and whether the page stands at its first line, where its title may hold it under the whole large title.
	pageRoom: {atTop: Schema.Boolean},
	// Deslop's own: the first line of a page's last part, which the page's room is measured from.
	pageTail: {},
	// The list's style: plain and without cards, its rows beside the detail losing their lines and the `selected` ones taking a rounded fill, as the web's sidebar; or `grouped`, Apple's inset groups on the black canvas.
	paneList: {grouped: optional(Schema.Boolean), selected: Schema.Array(Schema.String)},
	pickerStyle: {style: Schema.Literals(['inline', 'segmented'])},
	presentationDetents: {detents: Schema.Array(Schema.Literals(['medium', 'large']))},
	// Deslop's own: the reader hides the navigation bars and the home indicator.
	readerChrome: {hidden: Schema.Boolean},
	// The system's placeholder look: text and pictures drawn as grey shapes of their size, so a first read keeps the rows it will fill.
	redacted: {reasons: Schema.Array(Schema.Literal('placeholder'))},
	resizable: {},
	// Turned by `angle` degrees clockwise, such as a disclosure's chevron pointing down while it shows what it holds.
	rotationEffect: {angle: Schema.Finite},
	// `selects` is the selection tag the row carries, so the list's selection can fill it.
	rowAnchor: {key: Schema.String, selects: optional(Schema.String)},
	scrollEdgeEffectStyle: {edges: Edges, style: Schema.Literals(['hard', 'soft'])},
	// The child of a scrolling page at its top, as the id of the shared text object holding its `id`: scrolling writes it, and setting it scrolls there. A fold keeps the same child at the top.
	scrollPosition: {anchor: Schema.Literal('top'), id: Schema.Finite},
	scrollTargetLayout: {},
	searchScopes: {
		// oxlint-disable-next-line @deslop/lint/typed-id -- Swift echoes the id as a searchScope event and the screen decodes its own scope union
		scopes: Schema.Array(Schema.Struct({id: Schema.String, label: Schema.String})),
		selected: Schema.String
	},
	// The field's text is the id of the shared text object that holds it.
	searchable: {placement: Schema.Literal('automatic'), prompt: Schema.String, text: Schema.Finite},
	// A time that no longer holds, struck through beside the one that replaced it.
	strikethrough: {isActive: Schema.Literal(true), pattern: Schema.Literal('solid')},
	tabViewStyle: {indexDisplayMode: Schema.Literal('never'), type: Schema.Literal('page')},
	tag: {tag: Schema.Union([Schema.String, Schema.Finite])},
	textInputAutocapitalization: {autocapitalization: Schema.Literal('never')},
	timelineMark: {first: Schema.Boolean, inset: Schema.Finite, last: Schema.Boolean, stop: Schema.Boolean},
	tint: {tint: ShapeStyle},
	// Where a line too long to fit gives way: the middle keeps an identifier's distinct end in view, such as the last part of a service name.
	truncationMode: {mode: Schema.Literals(['middle', 'tail'])},
	// Deslop's own: the system's success or error haptic, played each time `count` changes.
	writeHaptic: {count: Schema.Finite, feedback: WriteFeedback}
})

// Hierarchical secondary compounds the dimming in a List header. Use the same
// opaque, adaptive ink for the header, row subtitle and trailing figures.
const secondary = DynamicColorIOS({dark: iphonePalettes.dark.ink2, light: iphonePalettes.light.ink2})
export const SECONDARY = Modifier.cases.foregroundStyle.make({
	style: Schema.is(Color)(secondary) ? secondary : PlatformColor('secondaryLabel')
})

export const LIST_SURFACE = [
	Modifier.cases.paneList.make({selected: []}),
	Modifier.cases.scrollEdgeEffectStyle.make({edges: 'vertical', style: 'soft'})
] as const

// A list's base surface with the rows it selects, and taller rows where a row draws its meters.
export function listSurface(options: {
	readonly grouped?: boolean | undefined
	readonly meterRows: boolean
	readonly selected: readonly string[]
}) {
	return [
		Modifier.cases.paneList.make({
			grouped: Option.liftPredicate(true, () => options.grouped === true),
			selected: options.selected
		}),
		LIST_SURFACE[1],
		...(options.meterRows ? [Modifier.cases.meterRows.make({})] : [])
	]
}
