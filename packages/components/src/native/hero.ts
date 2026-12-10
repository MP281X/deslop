import {Array, Option} from 'effect'

import {Modifier} from './modifiers.ts'
import {section} from './pane.ts'
import type {ButtonElement, Leaf, NotDrawn, SectionElement} from './pane.ts'
import type {SwiftUI} from './swift-ui.ts'

import type {SFSymbol} from '#src/shared/model.ts'

// A hero spans the list's width, inset a little above and below.
const HERO_FRAME = [
	Modifier.cases.frame.make({alignment: Option.some('leading'), maxWidth: Option.some(Infinity)}),
	Modifier.cases.padding.make({bottom: Option.some(4), top: Option.some(4)})
]

const SECONDARY = Modifier.cases.foregroundStyle.make({style: {hierarchical: 'secondary'}})

export type HeroMetricOptions = {readonly color?: string | undefined; readonly label: string; readonly value: string}

// Compact horizontal KPI strip inside an insetGrouped card: uppercase caption over a monospaced figure.
export function heroMetrics<M>(
	ui: SwiftUI,
	key: string,
	items: readonly HeroMetricOptions[]
): NotDrawn | SectionElement<M> {
	if (Array.isReadonlyArrayEmpty(items)) return false
	return section<M>(
		ui,
		key,
		'',
		ui
			.Stack<M>()
			.key(key)
			.prop('spacing', 12)
			.prop('modifiers', [
				Modifier.cases.frame.make({maxWidth: Option.some(Infinity)}),
				Modifier.cases.padding.make({bottom: Option.some(4), top: Option.some(4)})
			])
			.children(
				Array.map(items, item =>
					ui
						.Column<M>()
						.key(item.label)
						.prop('alignment', 'leading')
						.prop('spacing', 2)
						.prop('modifiers', [
							Modifier.cases.frame.make({alignment: Option.some('leading'), maxWidth: Option.some(Infinity)})
						])
						.children(
							ui
								.Text<M>()
								.prop('text', item.label)
								.prop('modifiers', [
									Modifier.cases.font.make({textStyle: Option.some('caption2'), weight: Option.some('semibold')}),
									SECONDARY,
									Modifier.cases.lineLimit.make({limit: 1})
								]),
							ui
								.Text<M>()
								.prop('text', item.value)
								.prop('modifiers', [
									Modifier.cases.font.make({textStyle: Option.some('headline'), weight: Option.some('semibold')}),
									Modifier.cases.monospacedDigit.make({}),
									Modifier.cases.lineLimit.make({limit: 2}),
									...(item.color === undefined
										? Array.empty<Modifier>()
										: [Modifier.cases.foregroundStyle.make({style: item.color})])
								])
						)
				)
			)
	)
}

export type PassStatusOptions = {readonly color?: string | undefined; readonly text: string}

// Apple Wallet-style boarding pass card: carrier/status bar, large IATA route codes, and key facts strip.
export function boardingPassHero<M>(
	ui: SwiftUI,
	options: {
		readonly carrier: string
		readonly facts: readonly HeroMetricOptions[]
		readonly from: {readonly city: string; readonly code: string; readonly time: string}
		readonly hue: string
		readonly status?: PassStatusOptions | undefined
		readonly symbol: SFSymbol
		readonly to: {readonly city: string; readonly code: string; readonly time: string}
	}
): SectionElement<M> {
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
					.Stack<M>()
					.prop('spacing', 8)
					.children(
						ui
							.Text<M>()
							.prop('text', options.carrier)
							.prop('modifiers', [
								Modifier.cases.font.make({textStyle: Option.some('caption'), weight: Option.some('semibold')}),
								Modifier.cases.foregroundStyle.make({style: options.hue})
							]),
						ui.Spacer<M>(),
						options.status !== undefined &&
							ui
								.Text<M>()
								.prop('text', options.status.text)
								.prop('modifiers', [
									Modifier.cases.font.make({textStyle: Option.some('caption'), weight: Option.some('semibold')}),
									...(options.status.color === undefined
										? [SECONDARY]
										: [Modifier.cases.foregroundStyle.make({style: options.status.color})])
								])
					),
				ui
					.Stack<M>()
					.prop('spacing', 12)
					.children(
						ui
							.Column<M>()
							.prop('alignment', 'leading')
							.prop('spacing', 2)
							.children(
								ui
									.Text<M>()
									.prop('text', options.from.code)
									.prop('modifiers', [
										Modifier.cases.font.make({textStyle: Option.some('largeTitle'), weight: Option.some('bold')}),
										Modifier.cases.lineLimit.make({limit: 1})
									]),
								options.from.city !== '' &&
									ui
										.Text<M>()
										.prop('text', options.from.city)
										.prop('modifiers', [
											Modifier.cases.font.make({textStyle: Option.some('caption')}),
											SECONDARY,
											Modifier.cases.lineLimit.make({limit: 1})
										]),
								options.from.time !== '' &&
									ui
										.Text<M>()
										.prop('text', options.from.time)
										.prop('modifiers', [
											Modifier.cases.font.make({textStyle: Option.some('footnote'), weight: Option.some('medium')}),
											Modifier.cases.monospacedDigit.make({})
										])
							),
						ui.Spacer<M>(),
						ui.Image<M>().prop('color', options.hue).prop('size', 22).prop('systemName', options.symbol),
						ui.Spacer<M>(),
						ui
							.Column<M>()
							.prop('alignment', 'trailing')
							.prop('spacing', 2)
							.children(
								ui
									.Text<M>()
									.prop('text', options.to.code)
									.prop('modifiers', [
										Modifier.cases.font.make({textStyle: Option.some('largeTitle'), weight: Option.some('bold')}),
										Modifier.cases.lineLimit.make({limit: 1})
									]),
								options.to.city !== '' &&
									ui
										.Text<M>()
										.prop('text', options.to.city)
										.prop('modifiers', [
											Modifier.cases.font.make({textStyle: Option.some('caption')}),
											SECONDARY,
											Modifier.cases.lineLimit.make({limit: 1})
										]),
								options.to.time !== '' &&
									ui
										.Text<M>()
										.prop('text', options.to.time)
										.prop('modifiers', [
											Modifier.cases.font.make({textStyle: Option.some('footnote'), weight: Option.some('medium')}),
											Modifier.cases.monospacedDigit.make({})
										])
							)
					),
				Array.isReadonlyArrayNonEmpty(options.facts) &&
					ui
						.Stack<M>()
						.prop('spacing', 10)
						.children(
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
												Modifier.cases.lineLimit.make({limit: 1})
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
												Modifier.cases.lineLimit.make({limit: 1})
											])
									)
							)
						)
			)
	)
}

// Apple Books-style series hero card: cover artwork beside the title, chapter summary, and glassProminent CTA.
export function seriesHero<M>(
	ui: SwiftUI,
	options: {
		readonly action?: Leaf<M> | undefined
		readonly cover?: Leaf<M> | undefined
		readonly subtitle: string
		readonly title: string
	}
): SectionElement<M> {
	return section<M>(
		ui,
		'series-hero',
		'',
		ui
			.Stack<M>()
			.key('series-hero')
			.prop('spacing', 14)
			.prop('modifiers', HERO_FRAME)
			.children(
				options.cover,
				ui
					.Column<M>()
					.prop('alignment', 'leading')
					.prop('spacing', 4)
					.children(
						ui
							.Text<M>()
							.prop('text', options.title)
							.prop('modifiers', [
								Modifier.cases.font.make({textStyle: Option.some('title3'), weight: Option.some('bold')}),
								Modifier.cases.lineLimit.make({limit: 2})
							]),
						ui
							.Text<M>()
							.prop('text', options.subtitle)
							.prop('modifiers', [
								Modifier.cases.font.make({textStyle: Option.some('footnote')}),
								SECONDARY,
								Modifier.cases.lineLimit.make({limit: 1})
							]),
						options.action
					)
			)
	)
}

// A secondary Liquid Glass capsule action button with an optional SF Symbol, such as quick profile links.
export function glassAction<M>(
	ui: SwiftUI,
	options: {readonly hue: string; readonly key: string; readonly label: string; readonly symbol: SFSymbol},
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
				Modifier.cases.tint.make({tint: options.hue})
			])
	)
}

// Profile header card: name, role, location, and horizontal Liquid Glass quick-action pills.
export function profileHero<M>(
	ui: SwiftUI,
	options: {
		readonly actions: readonly Leaf<M>[]
		readonly location: string
		readonly name: string
		readonly role: string
	}
): SectionElement<M> {
	return section<M>(
		ui,
		'profile-hero',
		'',
		ui
			.Column<M>()
			.key('profile-hero')
			.prop('alignment', 'leading')
			.prop('spacing', 6)
			.prop('modifiers', HERO_FRAME)
			.children(
				ui
					.Text<M>()
					.prop('text', options.name)
					.prop('modifiers', [
						Modifier.cases.font.make({textStyle: Option.some('title2'), weight: Option.some('bold')})
					]),
				ui
					.Text<M>()
					.prop('text', options.role)
					.prop('modifiers', [Modifier.cases.font.make({textStyle: Option.some('subheadline')}), SECONDARY]),
				ui
					.Stack<M>()
					.prop('spacing', 4)
					.children(
						ui.Image<M>().prop('size', 11).prop('systemName', 'mappin.and.ellipse').prop('modifiers', [SECONDARY]),
						ui
							.Text<M>()
							.prop('text', options.location)
							.prop('modifiers', [Modifier.cases.font.make({textStyle: Option.some('caption')}), SECONDARY])
					),
				Array.isReadonlyArrayNonEmpty(options.actions) &&
					ui
						.Stack<M>()
						.prop('spacing', 8)
						.prop('modifiers', [Modifier.cases.padding.make({top: Option.some(4)})])
						.children(options.actions)
			)
	)
}
