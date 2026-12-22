import {Array, Option, Predicate, Schema} from 'effect'

import {PlatformColor} from 'react-native'

import {Modifier} from './modifiers.ts'
import {neutralTint} from './swift-ui.ts'
import type {SwiftUI} from './swift-ui.ts'

import {Control} from '#src/shared/model.ts'
import type {MenuItem, SFSymbol, ToolbarAction, ToolbarOptions} from '#src/shared/model.ts'

// A standard system control drawn as its symbol alone, as iOS draws Close and Back; VoiceOver reads its word. `action-symbol` allows it only beside such a control's symbol.
export function iconModifiers(label: string) {
	return [Modifier.cases.labelStyle.make({style: 'iconOnly'}), Modifier.cases.accessibilityLabel.make({label})]
}

// An action's symbol and word as one label, for a toolbar. A bar draws the system's label as its symbol alone, and the Duo moves it into the rail beside the screen; this one keeps its word and its place in the bar. VoiceOver reads the word.
export function titledLabel<M>(ui: SwiftUI, label: string, symbol: Option.Option<SFSymbol>) {
	return ui
		.Stack<M>()
		.prop('spacing', 6)
		.children(
			...Option.toArray(
				Option.map(symbol, name =>
					ui
						.Image<M>()
						.prop('systemName', name)
						.prop('modifiers', [Modifier.cases.accessibilityHidden.make({hidden: true})])
				)
			),
			ui
				.Text<M>()
				.prop('text', label)
				.prop('modifiers', [Modifier.cases.lineLimit.make({limit: 1})])
		)
}

// The SF Symbol the iPhone draws: the control's own, else the one the web shares.
export function symbolOf(item: MenuItem | ToolbarAction) {
	return Option.getOrUndefined(Option.orElse(item.nativeSymbol, () => item.symbol))
}

// A swiped action's fill: red for what can't be undone, the app's tint for any other, as Mail fills its own.
function swipeTint(item: {readonly destructive: boolean}, tint: Option.Option<string>) {
	if (item.destructive) return Option.some(Modifier.cases.tint.make({tint: PlatformColor('systemRed')}))
	return Option.map(tint, found => Modifier.cases.tint.make({tint: found}))
}

export function command<M>(
	ui: SwiftUI,
	item: MenuItem,
	choose: ToolbarOptions['choose'],
	look: {neutral?: boolean; swiped?: {readonly tint: Option.Option<string>}; titled?: boolean} = {}
) {
	const neutral = look.neutral === true ? [neutralTint] : Array.empty<Modifier>()
	if (Control.isAnyOf(['Choice'])(item)) {
		return choose(
			// A menu's choice as the system draws it: every label in one column, the system's check beside the chosen one.
			ui
				.Toggle<M>()
				.key(item.id)
				.prop('label', item.label)
				.prop('systemImage', symbolOf(item))
				.prop('isOn', item.checked)
				.prop('modifiers', [Modifier.cases.disabled.make({disabled: item.disabled})]),
			'isOnChange',
			() => (item.disabled ? Option.none() : Option.some(item.id))
		)
	}
	const destructive = Control.isAnyOf(['Command'])(item) && item.destructive
	return choose(
		(look.titled === true
			? ui
					.Button<M>()
					.key(item.id)
					.children(
						titledLabel<M>(
							ui,
							item.label,
							Option.orElse(item.nativeSymbol, () => item.symbol)
						)
					)
			: ui.Button<M>().key(item.id).prop('label', item.label).prop('systemImage', symbolOf(item))
		)
			// A destructive role in a swipe lets UIKit take the row out at once, before the confirmation, so the later removal finds one row fewer than the list holds: the swipe takes the red tint alone.
			.prop('buttonRole', destructive && Predicate.isUndefined(look.swiped) ? 'destructive' : undefined)
			.prop('modifiers', [
				...(look.titled === true ? [Modifier.cases.accessibilityLabel.make({label: item.label})] : Array.empty()),
				...(destructive && Predicate.isUndefined(look.swiped)
					? [
							Modifier.cases.foregroundStyle.make({style: PlatformColor('systemRed')}),
							Modifier.cases.tint.make({tint: PlatformColor('systemRed')})
						]
					: neutral),
				...Option.toArray(
					Option.flatMap(Option.fromUndefinedOr(look.swiped), swiped => swipeTint({destructive}, swiped.tint))
				),
				Modifier.cases.disabled.make({disabled: item.disabled})
			]),
		'buttonPress',
		payload => {
			if (Schema.is(Schema.Struct({target: Schema.Finite, timeStamp: Schema.Finite}))(payload) && !item.disabled) {
				return Option.some(item.id)
			}
			return Option.none()
		}
	)
}
