import {Array} from 'effect'

import {buttonStyle, font, foregroundStyle, frame, lineLimit, monospacedDigit, tint} from '@expo/ui/swift-ui/modifiers'

import type {ExpoUi} from './expo-ui.ts'
import type {Modifier} from './host.ts'
import {section} from './pane.ts'
import type {ButtonElement, Leaf, NotDrawn, SectionElement} from './pane.ts'

import type {SFSymbol} from '#src/shared/model.ts'

const SECONDARY = foregroundStyle({style: 'secondary', type: 'hierarchical'})

export type HeroMetricOptions = {readonly color?: string | undefined; readonly label: string; readonly value: string}

// Compact horizontal KPI strip inside an insetGrouped card: uppercase caption over a monospaced figure.
export function heroMetrics<M>(
	ui: ExpoUi,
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
			.prop('modifiers', [frame({maxWidth: Infinity}), {$type: 'padding', bottom: 4, top: 4}])
			.children(
				Array.map(items, item =>
					ui
						.Column<M>()
						.key(item.label)
						.prop('alignment', 'leading')
						.prop('spacing', 2)
						.prop('modifiers', [frame({alignment: 'leading', maxWidth: Infinity})])
						.children(
							ui
								.Text<M>()
								.prop('text', item.label)
								.prop('modifiers', [font({textStyle: 'caption2', weight: 'semibold'}), SECONDARY, lineLimit(1)]),
							ui
								.Text<M>()
								.prop('text', item.value)
								.prop('modifiers', [
									font({textStyle: 'headline', weight: 'semibold'}),
									monospacedDigit(),
									lineLimit(2),
									...(item.color === undefined ? Array.empty<Modifier>() : [foregroundStyle(item.color)])
								])
						)
				)
			)
	)
}

export type PassStatusOptions = {readonly color?: string | undefined; readonly text: string}

// Apple Wallet-style boarding pass card: carrier/status bar, large IATA route codes, and key facts strip.
export function boardingPassHero<M>(
	ui: ExpoUi,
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
			.prop('modifiers', [frame({alignment: 'leading', maxWidth: Infinity}), {$type: 'padding', bottom: 4, top: 4}])
			.children(
				ui
					.Stack<M>()
					.prop('spacing', 8)
					.children(
						ui
							.Text<M>()
							.prop('text', options.carrier)
							.prop('modifiers', [font({textStyle: 'caption', weight: 'semibold'}), foregroundStyle(options.hue)]),
						ui.Spacer<M>(),
						options.status !== undefined &&
							ui
								.Text<M>()
								.prop('text', options.status.text)
								.prop('modifiers', [
									font({textStyle: 'caption', weight: 'semibold'}),
									...(options.status.color === undefined ? [SECONDARY] : [foregroundStyle(options.status.color)])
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
									.prop('modifiers', [font({textStyle: 'largeTitle', weight: 'bold'}), lineLimit(1)]),
								options.from.city !== '' &&
									ui
										.Text<M>()
										.prop('text', options.from.city)
										.prop('modifiers', [font({textStyle: 'caption'}), SECONDARY, lineLimit(1)]),
								options.from.time !== '' &&
									ui
										.Text<M>()
										.prop('text', options.from.time)
										.prop('modifiers', [font({textStyle: 'footnote', weight: 'medium'}), monospacedDigit()])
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
									.prop('modifiers', [font({textStyle: 'largeTitle', weight: 'bold'}), lineLimit(1)]),
								options.to.city !== '' &&
									ui
										.Text<M>()
										.prop('text', options.to.city)
										.prop('modifiers', [font({textStyle: 'caption'}), SECONDARY, lineLimit(1)]),
								options.to.time !== '' &&
									ui
										.Text<M>()
										.prop('text', options.to.time)
										.prop('modifiers', [font({textStyle: 'footnote', weight: 'medium'}), monospacedDigit()])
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
									.prop('modifiers', [frame({alignment: 'leading', maxWidth: Infinity})])
									.children(
										ui
											.Text<M>()
											.prop('text', fact.label)
											.prop('modifiers', [font({textStyle: 'caption2', weight: 'semibold'}), SECONDARY, lineLimit(1)]),
										ui
											.Text<M>()
											.prop('text', fact.value)
											.prop('modifiers', [
												font({textStyle: 'subheadline', weight: 'semibold'}),
												monospacedDigit(),
												lineLimit(1)
											])
									)
							)
						)
			)
	)
}

// Apple Books-style series hero card: cover artwork beside the title, chapter summary, and glassProminent CTA.
export function seriesHero<M>(
	ui: ExpoUi,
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
			.prop('modifiers', [frame({alignment: 'leading', maxWidth: Infinity}), {$type: 'padding', bottom: 4, top: 4}])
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
							.prop('modifiers', [font({textStyle: 'title3', weight: 'bold'}), lineLimit(2)]),
						ui
							.Text<M>()
							.prop('text', options.subtitle)
							.prop('modifiers', [font({textStyle: 'footnote'}), SECONDARY, lineLimit(1)]),
						options.action
					)
			)
	)
}

// A secondary Liquid Glass capsule action button with an optional SF Symbol, such as quick profile links.
export function glassAction<M>(
	ui: ExpoUi,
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
				buttonStyle('glass'),
				{$type: 'buttonBorderShape', shape: 'capsule'},
				{$type: 'controlSize', size: 'small'},
				tint(options.hue)
			])
	)
}

// Profile header card: name, role, location, and horizontal Liquid Glass quick-action pills.
export function profileHero<M>(
	ui: ExpoUi,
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
			.prop('modifiers', [frame({alignment: 'leading', maxWidth: Infinity}), {$type: 'padding', bottom: 4, top: 4}])
			.children(
				ui
					.Text<M>()
					.prop('text', options.name)
					.prop('modifiers', [font({textStyle: 'title2', weight: 'bold'})]),
				ui
					.Text<M>()
					.prop('text', options.role)
					.prop('modifiers', [font({textStyle: 'subheadline'}), SECONDARY]),
				ui
					.Stack<M>()
					.prop('spacing', 4)
					.children(
						ui.Image<M>().prop('size', 11).prop('systemName', 'mappin.and.ellipse').prop('modifiers', [SECONDARY]),
						ui
							.Text<M>()
							.prop('text', options.location)
							.prop('modifiers', [font({textStyle: 'caption'}), SECONDARY])
					),
				Array.isReadonlyArrayNonEmpty(options.actions) &&
					ui
						.Stack<M>()
						.prop('spacing', 8)
						.prop('modifiers', [{$type: 'padding', top: 4}])
						.children(options.actions)
			)
	)
}
