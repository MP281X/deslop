import {Effect, Predicate, Schema} from 'effect'

import {DynamicColorIOS, type NativeColorValue, PlatformColor} from 'react-native'

import {iphonePalettes} from '#src/shared/tokens.ts'

// A colour SwiftUI draws: a CSS-style string or a system colour from PlatformColor.
export type Color = typeof Color.Type
export const Color = Schema.Union([
	Schema.String,
	Schema.declare((input): input is NativeColorValue => Predicate.isObject(input))
])

export type Shape = typeof Shape.Type
export const Shape = Schema.Literals(['capsule', 'circle', 'rectangle', 'roundedRectangle'])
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
	accessibilityAddTraits: {traits: Schema.Array(Schema.Literal('isHeader'))},
	accessibilityHidden: {hidden: Schema.Boolean},
	accessibilityLabel: {label: Schema.String},
	aspectRatio: {contentMode: Schema.Literals(['fill', 'fit'])},
	background: {cornerRadius: optional(Schema.Finite), shape: optional(Shape), style: Color},
	buttonStyle: {style: Schema.Literals(['glass', 'plain'])},
	clipped: {},
	contentShape: {shape: Shape},
	disabled: {disabled: Schema.Boolean},
	font: {textStyle: optional(TextStyle), weight: optional(FontWeight)},
	foregroundStyle: {style: Color},
	frame: {
		height: optional(Schema.Finite),
		// oxlint-disable-next-line effecttsgo/schema-number -- Infinity is SwiftUI's .infinity: fill what the parent offers.
		maxHeight: optional(Schema.Number),
		// oxlint-disable-next-line effecttsgo/schema-number -- Infinity is SwiftUI's .infinity: fill what the parent offers.
		maxWidth: optional(Schema.Number),
		minHeight: optional(Schema.Finite),
		width: optional(Schema.Finite)
	},
	// Around `sidebarPage` as the root of a `Navigation` that pushes over it: the page then finds the Duo's strip itself.
	ignoreSafeArea: {},
	padding: {
		bottom: optional(Schema.Finite),
		leading: optional(Schema.Finite),
		top: optional(Schema.Finite),
		trailing: optional(Schema.Finite)
	},
	// Deslop's own: the reader hides the navigation bars and the home indicator.
	readerChrome: {hidden: Schema.Boolean},
	resizable: {},
	tint: {tint: Color}
})

// The quiet ink of a line under a title, opaque and adaptive.
const secondary = DynamicColorIOS({dark: iphonePalettes.dark.ink2, light: iphonePalettes.light.ink2})
export const SECONDARY = Modifier.cases.foregroundStyle.make({
	style: Schema.is(Color)(secondary) ? secondary : PlatformColor('secondaryLabel')
})
