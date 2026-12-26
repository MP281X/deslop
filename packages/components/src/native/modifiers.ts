import {Effect, Predicate, Schema} from 'effect'

import {DynamicColorIOS, PlatformColor} from 'react-native'
import type {NativeColorValue} from 'react-native'

import {iphonePalettes} from '#src/shared/tokens.ts'

// A colour SwiftUI draws: a CSS-style string or a system colour from PlatformColor.
export const Color = Schema.Union([
	Schema.String,
	Schema.declare((input): input is NativeColorValue => Predicate.isObject(input))
])

export const Shape = Schema.Literals(['capsule', 'roundedRectangle'])
export const TextStyle = Schema.Literals(['caption2', 'footnote', 'headline', 'subheadline', 'title', 'title3'])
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
	background: {cornerRadius: optional(Schema.Finite), shape: optional(Shape), style: Color},
	bold: {},
	buttonStyle: {style: Schema.Literals(['glass', 'plain'])},
	contentShape: {shape: Shape},
	disabled: {disabled: Schema.Boolean},
	font: {
		design: optional(Schema.Literal('monospaced')),
		textStyle: optional(TextStyle),
		weight: optional(Schema.Literals(['bold', 'medium', 'semibold']))
	},
	foregroundStyle: {style: Schema.Union([Color, Schema.Struct({hierarchical: Schema.Literal('secondary')})])},
	frame: {
		alignment: optional(Schema.Literals(['leading', 'topLeading'])),
		height: optional(Schema.Finite),
		// oxlint-disable-next-line effecttsgo/schema-number -- Infinity is SwiftUI's .infinity: fill what the parent offers.
		maxHeight: optional(Schema.Number),
		// oxlint-disable-next-line effecttsgo/schema-number -- Infinity is SwiftUI's .infinity: fill what the parent offers.
		maxWidth: optional(Schema.Number),
		minWidth: optional(Schema.Finite),
		width: optional(Schema.Finite)
	},
	// Around `sidebarPage` as the root of a `Navigation` that pushes over it: the page then finds the Duo's strip itself.
	ignoreSafeArea: {},
	italic: {},
	lineLimit: {limit: Schema.Int},
	minimumScaleFactor: {factor: Schema.Finite},
	padding: {
		bottom: optional(Schema.Finite),
		leading: optional(Schema.Finite),
		top: optional(Schema.Finite),
		trailing: optional(Schema.Finite)
	},
	// Deslop's own: the reader hides the navigation bars and the home indicator.
	readerChrome: {hidden: Schema.Boolean},
	resizable: {},
	textSelection: {value: Schema.Boolean},
	tint: {tint: Color},
	underline: {isActive: Schema.Boolean}
})

// The quiet ink of a line under a title, opaque and adaptive.
const secondary = DynamicColorIOS({dark: iphonePalettes.dark.ink2, light: iphonePalettes.light.ink2})
export const SECONDARY = Modifier.cases.foregroundStyle.make({
	style: Schema.is(Color)(secondary) ? secondary : PlatformColor('secondaryLabel')
})
