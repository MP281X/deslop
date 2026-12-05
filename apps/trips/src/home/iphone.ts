import {Array, Boolean, Function, Option, pipe} from 'effect'

import {updateBar} from '@deslop/components/native'
import {FlightArc} from '@deslop/components/native/arc'
import type {ExpoUi} from '@deslop/components/native/expo-ui'
import {hosted} from '@deslop/components/native/expo-ui'
import {unavailable} from '@deslop/components/native/navigation'
import {Rail} from '@deslop/components/native/rail'
import {refreshing} from '@deslop/components/native/refresh'
import {NO_SEPARATOR} from '@deslop/components/native/row-action'
import {LogoTile} from '@deslop/components/native/tile'
import {palettes} from '@deslop/components/styles'
import type {Scheme} from '@deslop/components/styles'
import {systemColor} from '@deslop/components/system-colors'

import type {TripsScreen} from '#app'

import {ACCENT, FLIGHTS, GLYPHS, MARK, When} from './screen.ts'

import type {PhoneHost, PhoneUi} from '#itinerary/iphone.ts'

const SECONDARY = {$type: 'foregroundStyle', style: {hierarchical: 'secondary', type: 'hierarchical'}}
const ONE_LINE = {$type: 'lineLimit', limit: 1, reservesSpace: false}
const ARC_HEIGHT = 104
const PLAIN = {$type: 'buttonStyle', style: 'plain'}
// The whole row answers a tap, not only its text.
const HIT = {$type: 'contentShape', shape: 'rectangle'}

function rounded(size: number, weight: string) {
	return {$type: 'font', design: 'rounded', size, weight}
}

function text(system: ExpoUi, value: string, modifiers: readonly object[]) {
	return system
		.Text<never>()
		.prop('text', value)
		.prop('modifiers', [ONE_LINE, ...modifiers])
}

// An airport's code large with its time and city under it, lined up to the side the airport is on.
function end(system: ExpoUi, alignment: string, code: string, line: string) {
	return system
		.Column<never>()
		.key(code)
		.prop('alignment', alignment)
		.prop('spacing', 0)
		.children(text(system, code, [rounded(30, 'heavy')]), text(system, line, [{$type: 'font', size: 13}, SECONDARY]))
}

// A list row that is a system button, its label drawn by the children and named for VoiceOver by `name`.
function button(system: ExpoUi, key: string, name: string) {
	return system
		.Button<never>()
		.key(key)
		.prop('modifiers', [PLAIN, NO_SEPARATOR, {$type: 'accessibilityLabel', label: name}])
}

// What the iPhone opens on: the next flight's route as an arc, the later flights below it as list rows, and the Duo's rail with the way to every flight, a ring that fills as it nears departure and the range between upcoming and past.
export function TripsBoard(h: PhoneHost, system: ExpoUi, scheme: Scheme, screen: TripsScreen, components: PhoneUi) {
	const home = screen.home
	const upcoming = screen.when === 'upcoming'
	const shown = Boolean.match(upcoming, {onFalse: () => home?.past ?? [], onTrue: () => home?.later ?? []})
	const secondary = palettes[scheme].secondary
	const empty = Boolean.match(upcoming, {
		onFalse: () => Array.isReadonlyArrayEmpty(shown),
		onTrue: () => home?.next === undefined
	})
	const next = home?.next
	const children = [
		...Array.map(
			Option.toArray(
				Boolean.match(screen.local, {
					onFalse: () => Option.liftPredicate('Couldn’t refresh flights', () => screen.stale),
					onTrue: Function.constant(Option.some('Last known board · Not current'))
				})
			),
			line =>
				hosted(
					h,
					system,
					components.notice(
						h,
						line,
						Boolean.match(screen.local || screen.stale, {onFalse: Function.constUndefined, onTrue: () => screen.reload})
					)
				)
		),
		// A first read that failed keeps the rail and says so here, with Retry.
		screen.failure !== undefined &&
			unavailable(system, screen.failure, 'Retry', screen.reload).key('failed').prop('modifiers', [NO_SEPARATOR]),
		home === undefined &&
			screen.failure === undefined &&
			system
				.Progress<never>()
				.key('loading')
				.prop('modifiers', [NO_SEPARATOR, {$type: 'frame', alignment: 'center', maxWidth: 10_000}])
				.children(text(system, 'Loading flights', [{$type: 'font', size: 13}, SECONDARY])),
		upcoming &&
			next !== undefined &&
			screen.selection
				.select(
					button(
						system,
						'next',
						`${next.departure.code} to ${next.arrival.code}, ${next.label}, gate ${next.gate ?? 'unknown'}, seat ${next.seat ?? 'unknown'}, ${next.step.label} ${next.step.value}`
					),
					'buttonPress',
					next.id
				)
				.children(
					system
						.Column<never>()
						.prop('alignment', 'leading')
						.prop('spacing', 2)
						.prop('modifiers', [{$type: 'frame', alignment: 'leading', maxWidth: 10_000}, HIT])
						.children(
							system
								.Column<never>()
								.prop('modifiers', [{$type: 'frame', height: ARC_HEIGHT, maxWidth: 10_000}])
								.children(FlightArc<never>({label: next.label, progress: next.progress})),
							system
								.Stack<never>()
								.prop('alignment', 'firstTextBaseline')
								.children(
									end(system, 'leading', next.departure.code, `${next.departure.clock} · ${next.departure.city}`),
									system.Spacer<never>(),
									end(system, 'trailing', next.arrival.code, `${next.arrival.city} · ${next.arrival.clock}`)
								),
							system
								.Stack<never>()
								.prop('modifiers', [{$type: 'padding', bottom: 12, top: 16}])
								.children(
									Array.flatMap(
										[
											{label: undefined, symbol: 'door.left.hand.open', value: next.gate},
											{label: undefined, symbol: 'carseat.right.fill', value: next.seat},
											{label: next.step.label, symbol: next.step.symbol, value: next.step.value}
										],
										(fact, index) => [
											index > 0 && system.Spacer<never>(),
											system
												.Stack<never>()
												.key(fact.symbol)
												.prop('spacing', 5)
												.children(
													system
														.Image<never>()
														.prop('systemName', fact.symbol)
														.prop('size', 13)
														.prop('modifiers', [SECONDARY]),
													fact.label !== undefined &&
														text(system, fact.label, [{$type: 'font', size: 13}, SECONDARY]).key('label'),
													text(system, fact.value ?? '—', [rounded(17, 'bold')])
												)
										]
									)
								)
						)
				),
		home !== undefined &&
			empty &&
			unavailable(
				system,
				Boolean.match(upcoming, {
					onFalse: Function.constant('No past flights'),
					onTrue: Function.constant('No upcoming flights')
				}),
				Boolean.match(screen.local, {onFalse: Function.constant('Add booking'), onTrue: Function.constUndefined}),
				Boolean.match(screen.local, {onFalse: () => screen.paste, onTrue: Function.constUndefined})
			)
				.key('empty')
				.prop('modifiers', [NO_SEPARATOR]),
		...Array.map(shown, row =>
			screen.selection
				.select(button(system, row.id, `${row.route}, ${row.flight}, ${row.when}, ${row.left}`), 'buttonPress', row.id)
				.children(
					system
						.Stack<never>()
						.prop('alignment', 'center')
						.prop('spacing', 12)
						.prop('modifiers', [HIT])
						.children(
							LogoTile<never>(system, {scheme, symbol: 'airplane', tint: secondary}),
							system
								.Column<never>()
								.prop('alignment', 'leading')
								.prop('spacing', 2)
								.children(
									system
										.Stack<never>()
										.children(
											text(system, row.route, [rounded(16, 'semibold')]),
											system.Spacer<never>(),
											text(system, row.left, [
												rounded(15, 'semibold'),
												{$type: 'foregroundStyle', style: {color: systemColor(scheme, ACCENT), type: 'color'}}
											])
										),
									system
										.Stack<never>()
										.children(
											text(system, row.when, [{$type: 'font', size: 13}, SECONDARY]),
											system.Spacer<never>(),
											text(system, row.flight, [{$type: 'font', size: 13}, SECONDARY])
										)
								)
						)
				)
		),
		home !== undefined &&
			!empty &&
			!screen.local &&
			screen.paste(button(system, 'add', 'Add booking'), 'buttonPress').children(
				system
					.Stack<never>()
					.prop('alignment', 'center')
					.prop('spacing', 12)
					.prop('modifiers', [{$type: 'frame', alignment: 'leading', maxWidth: 10_000}, HIT])
					.children(
						LogoTile<never>(system, {scheme, symbol: 'plus', tint: secondary}),
						system
							.Column<never>()
							.prop('alignment', 'leading')
							.prop('spacing', 2)
							.children(
								text(system, 'Add booking', [rounded(16, 'semibold')]),
								text(system, 'Paste text or add an image or PDF', [{$type: 'font', size: 13}, SECONDARY])
							)
					)
			)
	]
	return h.view.style({flex: 1}).children(
		system
			.Host<never>()
			.prop('colorScheme', scheme)
			.style({flex: 1})
			.children(
				system.Navigation<never>().children(
					Rail<never>(
						system,
						{
							choose: screen.toolbar.choose,
							icon: {id: FLIGHTS, label: 'All flights', source: MARK},
							rings: [{fill: next?.fill ?? 0, symbol: GLYPHS.upcoming}],
							selected: pipe(
								When.literals,
								Array.findFirstIndex(when => when === screen.when),
								Option.getOrElse(Function.constant(0))
							),
							stops: Array.map(When.literals, when => ({glyph: GLYPHS[when], label: when}))
						},
						refreshing<never, never>(
							h,
							Boolean.match(screen.tracker.enabled, {
								onFalse: Function.constUndefined,
								onTrue: () => screen.tracker.list
							}),
							bind => {
								const list = system
									.List<never>()
									.key('board')
									.prop('modifiers', [
										{$type: 'listStyle', style: 'plain'},
										// Rows come and go with the system's animation.
										{$type: 'animation', animatedValue: shown.length, animation: {type: 'default'}},
										...Boolean.match(bind === undefined, {onFalse: () => [{$type: 'refreshable'}], onTrue: Array.empty})
									])
								return (bind?.(list) ?? list).children(children)
							}
						)
					)
				)
			),
		updateBar(h, system)
	)
}
