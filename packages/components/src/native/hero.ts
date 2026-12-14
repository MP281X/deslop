import {String, Array, Option, Predicate} from 'effect'

import {Modifier, SECONDARY} from './modifiers.ts'
import {section} from './pane.ts'
import type {ButtonElement, Leaf, SectionElement} from './pane.ts'
import type {ColumnAlignment, SwiftUI} from './swift-ui.ts'
import type {Theme} from './theme.ts'

import type {SFSymbol} from '#src/shared/model.ts'

// A hero spans the list's width, inset a little above and below.
const HERO_FRAME = [
	Modifier.cases.frame.make({alignment: Option.some('leading'), maxWidth: Option.some(Infinity)}),
	Modifier.cases.padding.make({bottom: Option.some(4), top: Option.some(4)})
]

export type PassStatusOptions = {readonly color?: string | undefined; readonly text: string}

// One end of a pass's route; `was` is the booked time once the one expected moved from it.
export type PassEndOptions = {
	readonly city: string
	readonly code: string
	readonly time: string
	readonly was?: string | undefined
}

// One fact on the pass's strip, such as `Gate` and `B33`.
export type PassFactOptions = {readonly label: string; readonly value: string}

// One end of the route: its code large, the place under it, then its time with the booked one struck through beside it once it moved.
function passEnd<M>(ui: SwiftUI, end: PassEndOptions, alignment: ColumnAlignment) {
	return ui
		.Column<M>()
		.prop('alignment', alignment)
		.prop('spacing', 2)
		.children(
			ui
				.Text<M>()
				.prop('text', end.code)
				.prop('modifiers', [
					Modifier.cases.font.make({
						textStyle: Option.some(end.code.length > 4 ? 'headline' : 'largeTitle'),
						weight: Option.some('bold')
					}),
					Modifier.cases.fixedSize.make({horizontal: false})
				]),
			!String.isEmpty(end.city) &&
				ui
					.Text<M>()
					.prop('text', end.city)
					.prop('modifiers', [
						Modifier.cases.font.make({textStyle: Option.some('caption')}),
						SECONDARY,
						Modifier.cases.lineLimit.make({limit: 1})
					]),
			!String.isEmpty(end.time) &&
				ui
					.Stack<M>()
					.prop('alignment', 'firstTextBaseline')
					.prop('spacing', 4)
					.children(
						ui
							.Text<M>()
							.prop('text', end.time)
							.prop('modifiers', [
								Modifier.cases.font.make({textStyle: Option.some('footnote'), weight: Option.some('medium')}),
								Modifier.cases.monospacedDigit.make({}),
								Modifier.cases.contentTransition.make({transitionType: 'numericText'})
							]),
						Predicate.isNotUndefined(end.was) &&
							ui
								.Text<M>()
								.prop('text', end.was)
								.prop('modifiers', [
									Modifier.cases.font.make({textStyle: Option.some('footnote')}),
									Modifier.cases.monospacedDigit.make({}),
									Modifier.cases.foregroundStyle.make({style: {hierarchical: 'tertiary'}}),
									Modifier.cases.strikethrough.make({isActive: true, pattern: 'solid'})
								])
					)
		)
}

// A boarding pass as Wallet and the airlines' apps draw it: the carrier, the status as the headline with what it counts down to under it, the two ends large, and a strip of single facts.
export function boardingPassHero<M>(
	ui: SwiftUI,
	theme: Theme,
	options: {
		readonly carrier: string
		// What comes next on the clock, such as `Boarding in 25 min`.
		readonly countdown?: string | undefined
		readonly facts: readonly PassFactOptions[]
		readonly from: PassEndOptions
		readonly status?: PassStatusOptions | undefined
		readonly symbol: SFSymbol
		readonly tint: string
		readonly to: PassEndOptions
	}
): SectionElement<M> {
	const lines = theme.large ? Array.empty<Modifier>() : [Modifier.cases.lineLimit.make({limit: 1})]
	return section<M>(
		ui,
		'pass-hero',
		'',
		ui
			.Column<M>()
			.key('pass-hero')
			.prop('alignment', 'leading')
			.prop('spacing', 14)
			.prop('modifiers', HERO_FRAME)
			.children(
				ui
					.Column<M>()
					.prop('alignment', 'leading')
					.prop('spacing', 2)
					.children(
						ui
							.Text<M>()
							.prop('text', options.carrier)
							.prop('modifiers', [
								Modifier.cases.font.make({textStyle: Option.some('footnote'), weight: Option.some('semibold')}),
								SECONDARY,
								...lines
							]),
						Predicate.isNotUndefined(options.status) &&
							ui
								.Text<M>()
								.prop('text', options.status.text)
								.prop('modifiers', [
									Modifier.cases.font.make({textStyle: Option.some('title2'), weight: Option.some('bold')}),
									Modifier.cases.fixedSize.make({horizontal: false}),
									Modifier.cases.contentTransition.make({transitionType: 'numericText'}),
									...(Predicate.isUndefined(options.status.color)
										? Array.empty<Modifier>()
										: [Modifier.cases.foregroundStyle.make({style: options.status.color})])
								]),
						Predicate.isNotUndefined(options.countdown) &&
							ui
								.Text<M>()
								.prop('text', options.countdown)
								.prop('modifiers', [
									Modifier.cases.font.make({textStyle: Option.some('subheadline')}),
									SECONDARY,
									Modifier.cases.monospacedDigit.make({}),
									...lines,
									Modifier.cases.contentTransition.make({transitionType: 'numericText'})
								])
					),
				theme.large
					? ui
							.Column<M>()
							.prop('alignment', 'leading')
							.prop('spacing', 12)
							.children(passEnd<M>(ui, options.from, 'leading'), passEnd<M>(ui, options.to, 'leading'))
					: ui
							.Stack<M>()
							.prop('spacing', 12)
							.children(
								passEnd<M>(ui, options.from, 'leading'),
								ui.Spacer<M>(),
								ui
									.Image<M>()
									.prop('systemName', options.symbol)
									.prop('modifiers', [
										Modifier.cases.font.make({textStyle: Option.some('title2')}),
										Modifier.cases.foregroundStyle.make({style: options.tint})
									]),
								ui.Spacer<M>(),
								passEnd<M>(ui, options.to, 'trailing')
							),
				Array.isReadonlyArrayNonEmpty(options.facts) &&
					(theme.large
						? ui.Column<M>().prop('alignment', 'leading').prop('spacing', 10)
						: ui.Stack<M>().prop('spacing', 10)
					).children(
						Array.map(options.facts, fact =>
							ui
								.Column<M>()
								.key(fact.label)
								.prop('alignment', 'leading')
								.prop('spacing', 2)
								.prop('modifiers', [
									Modifier.cases.frame.make({alignment: Option.some('leading'), maxWidth: Option.some(Infinity)})
								])
								.children(
									ui
										.Text<M>()
										.prop('text', fact.label)
										.prop('modifiers', [
											Modifier.cases.font.make({textStyle: Option.some('caption2'), weight: Option.some('semibold')}),
											SECONDARY,
											...lines
										]),
									ui
										.Text<M>()
										.prop('text', fact.value)
										.prop('modifiers', [
											Modifier.cases.font.make({
												textStyle: Option.some('subheadline'),
												weight: Option.some('semibold')
											}),
											Modifier.cases.monospacedDigit.make({}),
											...lines,
											Modifier.cases.contentTransition.make({transitionType: 'numericText'})
										])
								)
						)
					)
			)
	)
}

// A secondary Liquid Glass capsule action button with an optional SF Symbol, such as quick profile links.
export function glassAction<M>(
	ui: SwiftUI,
	options: {readonly key: string; readonly label: string; readonly symbol: SFSymbol; readonly tint: string},
	press: (el: ButtonElement<M>) => Leaf<M>
) {
	return press(
		ui
			.Button<M>()
			.key(options.key)
			.prop('label', options.label)
			.prop('systemImage', options.symbol)
			.prop('modifiers', [
				Modifier.cases.buttonStyle.make({style: 'glass'}),
				Modifier.cases.buttonBorderShape.make({shape: 'capsule'}),
				Modifier.cases.controlSize.make({size: 'small'}),
				Modifier.cases.tint.make({tint: options.tint})
			])
	)
}
