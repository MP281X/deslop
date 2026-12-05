import {Array, Boolean, Function, Option, pipe} from 'effect'

import {updateBar} from '@deslop/components/native'
import {FlightArc} from '@deslop/components/native/arc'
import type {ExpoUi} from '@deslop/components/native/expo-ui'
import {hosted} from '@deslop/components/native/expo-ui'
import {Rail} from '@deslop/components/native/rail'
import {refreshing} from '@deslop/components/native/refresh'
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
const TAP = [{$type: 'contentShape', shape: 'rectangle'}, {$type: 'onTapGesture'}]
const TAPPABLE = [{$type: 'frame', height: 58}, ...TAP]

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

// What the iPhone opens on: the next flight's route as an arc, the later flights below it, and the Duo's rail with the way to every flight, a ring that fills as it nears departure and a slider between upcoming and past.
export function TripsBoard(h: PhoneHost, system: ExpoUi, scheme: Scheme, screen: TripsScreen, components: PhoneUi) {
	const home = screen.home
	if (home === undefined) {
		return h.view.style({flex: 1}).children(system.Host<never>().style({flex: 1}).children(system.Progress<never>()))
	}
	const upcoming = screen.when === 'upcoming'
	const shown = Boolean.match(upcoming, {onFalse: () => home.past, onTrue: () => home.later})
	const secondary = palettes[scheme].secondary
	const content = system
		.Column<never>()
		.prop('alignment', 'leading')
		.prop('spacing', 0)
		.prop('modifiers', [
			{$type: 'frame', alignment: 'leading', maxWidth: 10_000},
			{$type: 'padding', horizontal: 16, top: 8}
		])
		.children(
			Array.map(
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
							Boolean.match(screen.local || screen.stale, {
								onFalse: Function.constUndefined,
								onTrue: () => screen.reload
							})
						)
					)
			),
			upcoming &&
				home.next !== undefined &&
				screen.selection
					.select(
						system.Column<never>().key('next').prop('alignment', 'leading').prop('spacing', 2).prop('modifiers', TAP),
						'globalEvent',
						home.next.id
					)
					.children(
						system
							.Column<never>()
							.prop('modifiers', [{$type: 'frame', height: ARC_HEIGHT, maxWidth: 10_000}])
							.children(FlightArc<never>({label: home.next.label, progress: home.next.progress})),
						system
							.Stack<never>()
							.prop('alignment', 'firstTextBaseline')
							.children(
								end(
									system,
									'leading',
									home.next.departure.code,
									`${home.next.departure.clock} · ${home.next.departure.city}`
								),
								system.Spacer<never>(),
								end(
									system,
									'trailing',
									home.next.arrival.code,
									`${home.next.arrival.city} · ${home.next.arrival.clock}`
								)
							),
						system
							.Stack<never>()
							.prop('modifiers', [{$type: 'padding', bottom: 22, top: 16}])
							.children(
								Array.flatMap(
									[
										{label: undefined, symbol: 'door.left.hand.open', value: home.next.gate},
										{label: undefined, symbol: 'carseat.right.fill', value: home.next.seat},
										{label: home.next.step.label, symbol: home.next.step.symbol, value: home.next.step.value}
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
					),
			upcoming &&
				home.next === undefined &&
				text(system, 'No upcoming flights', [{$type: 'font', size: 13}, SECONDARY]).key('upcoming'),
			!upcoming &&
				Array.isReadonlyArrayEmpty(shown) &&
				text(system, 'No past flights', [{$type: 'font', size: 13}, SECONDARY]).key('past'),
			Array.map(shown, row =>
				screen.selection
					.select(
						system
							.Stack<never>()
							.key(row.id)
							.prop('alignment', 'center')
							.prop('spacing', 12)
							.prop('modifiers', TAPPABLE),
						'globalEvent',
						row.id
					)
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
			),
			!screen.local &&
				screen
					.paste(
						system
							.Stack<never>()
							.key('add')
							.prop('alignment', 'center')
							.prop('spacing', 12)
							.prop('modifiers', TAPPABLE),
						'globalEvent'
					)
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
							glyphs: Array.map(When.literals, when => GLYPHS[when]),
							icon: {id: FLIGHTS, label: 'All flights', source: MARK},
							rings: [{fill: home.next?.fill ?? 0, symbol: GLYPHS.upcoming}],
							selected: pipe(
								When.literals,
								Array.findFirstIndex(when => when === screen.when),
								Option.getOrElse(Function.constant(0))
							),
							stops: When.literals
						},
						refreshing<never, never>(
							h,
							Boolean.match(screen.tracker.enabled, {
								onFalse: Function.constUndefined,
								onTrue: () => screen.tracker.list
							}),
							bind => {
								const scroll = system
									.Scroll<never>()
									.prop(
										'modifiers',
										Boolean.match(bind === undefined, {onFalse: () => [{$type: 'refreshable'}], onTrue: Array.empty})
									)
								return (bind?.(scroll) ?? scroll).children(content)
							}
						)
					)
				)
			),
		updateBar(h, system)
	)
}
