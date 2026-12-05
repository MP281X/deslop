import {Array, Boolean, Filter, Function, Option, String, pipe} from 'effect'

import type {ExpoUi} from '@deslop/components/native/expo-ui'
import {hosted} from '@deslop/components/native/expo-ui'
import type {Scheme} from '@deslop/components/styles'
import {colors, palettes, styles} from '@deslop/components/styles'

import type {TripsScreen} from '#app'

import {MARKS} from './screen.ts'
import type {BoardingPass} from './screen.ts'

import {dot, flightRow, section, travelNotice} from '#itinerary/iphone.ts'
import type {PhoneHost, PhoneLeaf, PhoneUi} from '#itinerary/iphone.ts'
import type {FlightRow} from '#itinerary/screen.ts'
import {ACROSS, COLUMN, END, START, present, when} from '#itinerary/shared.ts'

type Draw = {compact: boolean; scheme: Scheme; system: ExpoUi}

// A line drawing as a template image in the secondary colour.
function mark(draw: Draw, source: string, size: number) {
	return draw.system
		.Host<never>()
		.style({height: size, width: size})
		.prop('accessibilityElementsHidden', true)
		.children(
			draw.system.sourceImage<never>(
				source,
				[
					{$type: 'aspectRatio', contentMode: 'fit'},
					{$type: 'foregroundStyle', style: {color: palettes[draw.scheme].secondary, type: 'color'}}
				],
				true
			)
		)
}

// Two sides of the pass, the first from the leading edge and the second to the trailing one, with an item between when there is one.
function strip(
	host: PhoneHost,
	draw: Draw,
	parts: {centre?: PhoneLeaf; end: readonly PhoneLeaf[]; start: readonly PhoneLeaf[]}
) {
	return draw.system
		.Host<never>()
		.prop('matchContentsVertical', true)
		.children(
			draw.system
				.Stack<never>()
				.prop('alignment', 'center')
				.prop('spacing', 6)
				.children(
					draw.system
						.Column<never>()
						.prop('alignment', 'leading')
						.children(Array.map(parts.start, content => hosted(host, draw.system, content))),
					draw.system.Spacer<never>(),
					parts.centre !== undefined && hosted(host, draw.system, parts.centre),
					parts.centre !== undefined && draw.system.Spacer<never>(),
					draw.system
						.Column<never>()
						.prop('alignment', 'trailing')
						.children(Array.map(parts.end, content => hosted(host, draw.system, content)))
				)
		)
}

// An airport's code large with its city and time under it, lined up to the side the airport is on.
function place(host: PhoneHost, ui: PhoneUi, at: BoardingPass['from'], side: typeof END | typeof START) {
	const [time, day] = String.split(at.time, ' ')
	return ui.view(host, {style: {...COLUMN, flex: 1, minWidth: 0, ...side}}, [
		ui.text(host, {color: colors.ink, fontSize: 40, fontWeight: '700', lineHeight: 46}, at.code),
		...when(at.city !== at.code, () => ui.text(host, styles.line, at.city)),
		ui.view(host, {style: {...ACROSS, alignItems: 'baseline', gap: 4}}, [
			ui.text(host, styles.headline, time),
			...present(day, text => ui.text(host, styles.title, text))
		]),
		...present(at.moved?.was, was => ui.text(host, {...styles.line, textDecorationLine: 'line-through'}, was))
	])
}

function airport(host: PhoneHost, ui: PhoneUi, at: BoardingPass['from']) {
	return [
		ui.text(host, styles.heading, at.code),
		ui.text(host, styles.title, at.time),
		ui.text(
			host,
			styles.line,
			Boolean.match(at.city === at.name, {onFalse: () => `${at.city} · ${at.name}`, onTrue: () => at.name})
		),
		...present(at.moved?.was, was => ui.text(host, {...styles.line, textDecorationLine: 'line-through'}, was))
	]
}

// The flight's pass, drawn for the screen the Duo gives it: on a narrow one the airline and where it stands, the route, the gate and seat, then the steps of the day, the connection and the travellers; on the open Duo the gate and boarding, the route, who sits where and what is next.
export function boardingPassView(
	host: PhoneHost,
	ui: PhoneUi,
	screen: TripsScreen,
	pass: BoardingPass,
	draw: {compact: boolean; scheme: Scheme; system: ExpoUi}
) {
	function rows(items: readonly FlightRow[]) {
		return Array.map(items, item => flightRow(host, ui, screen, item, {wide: false}))
	}
	const [arrivalAtAirport, rest] = Array.partition(
		pass.steps,
		Filter.fromPredicate(step => step.item.id === 'airport-by')
	)
	const steps = [...arrivalAtAirport, ...rest]
	if (!draw.compact) {
		return [
			ui.view(host, {style: {...COLUMN, gap: 16, paddingBlock: 8}}, [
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
				// The terminal, gate, seat and group, when any is known.
				...Array.match(pass.facts, {
					onEmpty: Array.empty,
					onNonEmpty: facts => [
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
			...present(pass.incoming, found => flightRow(host, ui, screen, found, {wide: false})),
			ui.section(
				host,
				'Steps',
				ui.view(host, {}, [
					...Boolean.match(pass.toAirport, {onFalse: Array.empty, onTrue: () => travelNotice(host, ui, screen)}),
					...Array.map(steps, (step, index) =>
						ui.view(host, {key: step.item.id, style: {...ACROSS, alignItems: 'flex-start', gap: 10}}, [
							ui.view(host, {style: {width: 54}}, [
								ui.text(host, styles.figure, step.item.trailing ?? ''),
								...present(step.moved, moved =>
									ui.text(host, {...styles.line, textDecorationLine: 'line-through'}, moved.was)
								)
							]),
							ui.view(host, {decorative: true, style: {alignItems: 'center', gap: 0, paddingTop: 6}}, [
								ui.view(
									host,
									{style: {backgroundColor: colors.accent.trips, borderRadius: 4, height: 8, width: 8}},
									[]
								),
								...when(index < steps.length - 1, () =>
									ui.view(host, {style: {backgroundColor: colors.rule, height: 38, width: 1}}, [])
								)
							]),
							ui.view(host, {style: {flex: 1, paddingBottom: 10}}, [
								ui.text(host, styles.heading, step.item.title),
								ui.text(host, styles.line, step.item.problem?.reason ?? step.item.line)
							])
						])
					),
					...present(pass.note, note => ui.caption(host, note))
				])
			),
			...present(pass.connection, found => section(host, ui, 'Then', rows([found]))),
			...when(Array.isReadonlyArrayNonEmpty(pass.travellers), () =>
				section(host, ui, 'Travellers', rows(pass.travellers))
			)
		]
	}
	const routeRule = ui.view(host, {decorative: true, style: {backgroundColor: colors.rule, height: 1, width: 40}}, [])
	const facts = Array.filter(pass.facts, fact => fact.value !== '—')
	const gate = Array.findFirst(facts, fact => fact.label === 'Gate')
	const terminal = Array.findFirst(facts, fact => fact.label === 'Terminal')
	const seats = Array.filter(facts, fact => fact.label === 'Seat' || fact.label === 'Group')
	const boarding = pass.boarding
	const detail = Boolean.match(boarding.estimated, {
		onFalse: () =>
			Option.match(Option.fromUndefinedOr(boarding.left), {
				onNone: Function.constant('Boarding'),
				onSome: left => `Boards ${left}`
			}),
		onTrue: Function.constant('Estimated boarding')
	})
	return [
		ui.view(host, {style: {...COLUMN, gap: 12, maxWidth: 960, width: '100%'}}, [
			strip(host, draw, {
				end: [
					ui.text(host, styles.heading, boarding.time),
					ui.text(host, styles.line, detail),
					...present(boarding.was, was => ui.text(host, {...styles.line, textDecorationLine: 'line-through'}, was))
				],
				start: [
					ui.text(host, styles.line, 'Gate'),
					ui.view(host, {style: {...ACROSS, gap: 8}}, [
						mark(draw, MARKS.gate, 18),
						ui.text(
							host,
							styles.headline,
							Option.match(gate, {onNone: Function.constant('—'), onSome: fact => fact.value})
						)
					]),
					...present(Option.getOrUndefined(terminal), fact => ui.caption(host, `Terminal ${fact.value}`))
				]
			}),
			strip(host, draw, {
				centre: ui.view(host, {style: {...ACROSS, gap: 8}}, [routeRule, mark(draw, MARKS.plane, 16), routeRule]),
				end: airport(host, ui, pass.to),
				start: airport(host, ui, pass.from)
			}),
			...Array.map(pass.travellers, person =>
				ui.view(host, {key: person.item.id, style: {...ACROSS, flexWrap: 'wrap', gap: 8}}, [
					mark(draw, MARKS.seat, 16),
					...present(person.item.trailing, seat => ui.text(host, styles.title, seat)),
					ui.text(
						host,
						{
							...styles.line,
							color: Boolean.match(person.item.problem === undefined, {
								onFalse: Function.constant(colors.error),
								onTrue: Function.constant(colors.secondary)
							})
						},
						pipe(
							[person.item.title, person.item.problem?.reason ?? person.item.line],
							Array.filter(text => text !== ''),
							Array.join(' · ')
						)
					)
				])
			),
			...when(Array.isReadonlyArrayEmpty(pass.travellers) && Array.isReadonlyArrayNonEmpty(seats), () =>
				ui.view(host, {style: {...ACROSS, gap: 8}}, [
					mark(draw, MARKS.seat, 16),
					ui.text(
						host,
						styles.title,
						pipe(
							seats,
							Array.map(fact => `${fact.label} ${fact.value}`),
							Array.join(' · ')
						)
					)
				])
			),
			...present(pass.connection, connection => flightRow(host, ui, screen, connection, {wide: false})),
			...present(pass.status, status =>
				ui.view(host, {style: {...ACROSS, gap: 6}}, [
					...present(status.problem, problem => dot(host, ui, colors[problem])),
					ui.text(host, styles.line, status.text)
				])
			),
			...present(pass.aircraft, name => ui.caption(host, name)),
			...present(pass.incoming, incoming => flightRow(host, ui, screen, incoming, {wide: false})),
			...when(pass.toAirport, () =>
				ui.view(host, {style: {...COLUMN, gap: 4}}, [
					ui.text(host, styles.line, `${pass.hero.label} · ${pass.hero.value} · ${pass.hero.right}`),
					...present(Option.getOrUndefined(pass.hero.was), was =>
						ui.text(host, {...styles.line, textDecorationLine: 'line-through'}, was)
					),
					...present(pass.note, note => ui.caption(host, note)),
					...travelNotice(host, ui, screen)
				])
			),
			...pipe(
				pass.steps,
				Array.filter(step => step.item.id === 'inbound'),
				Array.map(step => flightRow(host, ui, screen, step, {wide: false}))
			)
		])
	]
}
