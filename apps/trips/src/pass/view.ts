import {Array, Boolean, Option, String} from 'effect'

import {colors, styles} from '@deslop/components/styles'

import type {TripsScreen} from '#app'

import type {BoardingPass} from './screen.ts'

import type {FlightRow} from '#itinerary/screen.ts'
import type {TripsUi} from '#itinerary/view.ts'
import {
	COLUMN,
	START,
	END,
	ACROSS,
	present,
	when,
	dot,
	flightRow,
	section,
	travelNotice,
	figure
} from '#itinerary/view.ts'
// An airport's code large with its city and time under it, lined up to the side the airport is on.
function place<H, C, S>(host: H, ui: TripsUi<H, C, S>, at: BoardingPass['from'], side: typeof END | typeof START) {
	const [time, day] = String.split(at.time, ' ')
	return ui.view(host, {style: {...COLUMN, flex: 1, minWidth: 0, ...side}}, [
		ui.text(host, {color: colors.ink, fontSize: 40, fontWeight: '700', lineHeight: 46}, at.code),
		...when(at.city !== at.code, () => ui.text(host, styles.line, at.city)),
		ui.view(host, {style: {...ACROSS, alignItems: 'baseline', gap: 4}}, [
			ui.text(host, styles.headline, time),
			...present(day, mark => ui.text(host, styles.title, mark))
		]),
		...present(at.moved?.was, was => ui.text(host, {...styles.line, textDecorationLine: 'line-through'}, was))
	])
}

// The flight's pass, the steps of its day, the connection and the travellers.
export function boardingPassView<H, C, S>(host: H, ui: TripsUi<H, C, S>, screen: TripsScreen, pass: BoardingPass) {
	function rows(items: readonly FlightRow[]) {
		return Array.map(items, item => flightRow(host, ui, screen, item, {wide: false}))
	}
	function notice() {
		return Boolean.match(pass.toAirport, {onFalse: Array.empty, onTrue: () => travelNotice(host, ui, screen)})
	}
	return ui.posture(
		host,
		[
			Option.match(Option.fromUndefinedOr(ui.ticket), {
				onNone: () =>
					ui.view(host, {style: {...styles.card, ...COLUMN, borderRadius: 26, gap: 16, padding: 20}}, [
						ui.view(host, {style: {...ACROSS, gap: 10}}, [
							ui.chip(host, {size: 30, text: pass.airlineCode}),
							ui.view(host, {style: {flex: 1, minWidth: 0}}, [
								ui.text(host, {...styles.title, fontWeight: '600'}, `${pass.airline} · ${pass.flightNumber}`)
							]),
							...present(pass.status, state =>
								ui.view(host, {style: {...ACROSS, gap: 6}}, [
									...present(state.problem, found => dot(host, ui, colors[found])),
									ui.text(host, styles.line, state.text)
								])
							)
						]),
						ui.view(host, {style: {...ACROSS, alignItems: 'flex-start', gap: 12, justifyContent: 'space-between'}}, [
							place(host, ui, pass.from, START),
							ui.view(host, {style: {paddingTop: 8}}, [ui.chip(host, {size: 28, symbol: 'airplane'})]),
							place(host, ui, pass.to, END)
						]),
						// The terminal, gate, seat and group under a dashed tear, when any is known.
						...Array.match(pass.facts, {
							onEmpty: Array.empty,
							onNonEmpty: facts => [
								ui.view(
									host,
									{
										decorative: true,
										style: {
											borderBottomWidth: 0,
											borderColor: colors.rule,
											borderLeftWidth: 0,
											borderRightWidth: 0,
											borderStyle: 'dashed',
											borderTopWidth: 1,
											marginInline: -20
										}
									},
									[]
								),
								ui.view(
									host,
									{style: {...ACROSS, alignItems: 'flex-start', gap: 8}},
									Array.map(facts, fact =>
										ui.view(host, {key: fact.label, style: {...COLUMN, flex: 1, gap: 2}}, [
											ui.text(host, {...styles.line, fontSize: 12}, fact.label),
											ui.text(host, styles.heading, fact.value)
										])
									)
								)
							]
						})
					]),
				onSome: draw => draw(host, pass)
			}),
			Option.match(Option.fromUndefinedOr(ui.timeline), {
				onNone: () =>
					ui.section(
						host,
						'Steps',
						ui.view(host, {}, [
							figure(host, ui, pass.hero, {block: 14, inline: 16}, pass.note),
							...notice(),
							...rows(pass.steps)
						])
					),
				onSome: draw => draw(host, pass, notice())
			}),
			...present(pass.connection, found => section(host, ui, 'Then', rows([found]))),
			...when(Array.isReadonlyArrayNonEmpty(pass.travellers), () =>
				section(host, ui, 'Travellers', rows(pass.travellers))
			)
		],
		Option.getOrUndefined(
			Option.map(Option.fromUndefinedOr(screen.halfStep), step =>
				figure(host, ui, step.hero, {block: 12, inline: 0}, Option.getOrUndefined(step.line), notice())
			)
		)
	)
}
