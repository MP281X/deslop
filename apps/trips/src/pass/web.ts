import {Array, Boolean, Function, Option, pipe} from 'effect'

import {colors, styles} from '@deslop/components/styles'
import {NamedActions} from '@deslop/components/web/components'

import type {TripsScreen} from '#app'

import {MARKS} from './screen.ts'
import type {BoardingPass} from './screen.ts'

import {ACROSS, COLUMN, END, START, present, when} from '#itinerary/shared.ts'
import {dot, figure, flightRow, travelNotice} from '#itinerary/web.ts'
import type {WebHost, WebLeaf, WebUi} from '#itinerary/web.ts'

// A line drawing as a template mask, in the secondary colour.
function mark(host: WebHost, ui: WebUi, source: string, size: number) {
	return ui.view(
		host,
		{
			decorative: true,
			style: {
				backgroundColor: colors.secondary,
				flexShrink: 0,
				height: size,
				mask: `url("${source}") center / contain no-repeat`,
				width: size
			}
		},
		[]
	)
}

// Two sides of the pass, the first from the start and the second to the end, over one rule.
function strip(
	host: WebHost,
	ui: WebUi,
	parts: {centre?: WebLeaf; end: readonly WebLeaf[]; start: readonly WebLeaf[]}
) {
	return ui.view(
		host,
		{
			style: {
				...ACROSS,
				borderBottomColor: colors.rule,
				borderBottomStyle: 'solid',
				borderBottomWidth: 1,
				gap: 12,
				justifyContent: 'space-between',
				paddingBottom: 12
			}
		},
		[
			ui.view(host, {style: {...COLUMN, ...START, flex: 1, minWidth: 0}}, parts.start),
			...Option.toArray(Option.fromUndefinedOr(parts.centre)),
			ui.view(host, {style: {...COLUMN, ...END, flex: 1, minWidth: 0, textAlign: 'right'}}, parts.end)
		]
	)
}

function airport(host: WebHost, ui: WebUi, at: BoardingPass['from']) {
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

// The flight's pass: the gate and boarding, the route, who sits where and what is next.
export function boardingPassView(host: WebHost, ui: WebUi, screen: TripsScreen, pass: BoardingPass) {
	const links = pipe(
		screen.detailToolbar,
		Array.flatMap(action => action.menu),
		Array.filter(item => item.id === 'directions' || item.id === 'ride')
	)
	const half = Option.getOrUndefined(
		Option.map(Option.fromUndefinedOr(screen.halfStep), step =>
			figure(
				host,
				ui,
				step.hero,
				{block: 12, inline: 0},
				Option.getOrUndefined(step.line),
				Boolean.match(pass.toAirport, {onFalse: Array.empty, onTrue: () => travelNotice(host, ui, screen)})
			)
		)
	)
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
		...Option.toArray(
			Option.map(Option.fromUndefinedOr(half), step =>
				host.div.class('design-boarding-pass-half').children(step, NamedActions(host, links, screen.toolbar.choose))
			)
		),
		host.div
			.class('design-ticket-layout')
			.attr(
				'data-half-step',
				Boolean.match(half !== undefined, {onFalse: Function.constUndefined, onTrue: Function.constant('')})
			)
			.children(
				host.div.children(
					[
						ui.view(host, {style: {...COLUMN, gap: 12, maxWidth: 960, width: '100%'}}, [
							strip(host, ui, {
								end: [
									ui.text(host, styles.heading, boarding.time),
									ui.text(host, styles.line, detail),
									...present(boarding.was, was =>
										ui.text(host, {...styles.line, textDecorationLine: 'line-through'}, was)
									)
								],
								start: [
									ui.text(host, styles.line, 'Gate'),
									ui.view(host, {style: {...ACROSS, gap: 8}}, [
										mark(host, ui, MARKS.gate, 18),
										ui.text(
											host,
											styles.headline,
											Option.match(gate, {onNone: Function.constant('—'), onSome: fact => fact.value})
										)
									]),
									...present(Option.getOrUndefined(terminal), fact => ui.caption(host, `Terminal ${fact.value}`))
								]
							}),
							strip(host, ui, {
								centre: ui.view(host, {style: {...ACROSS, gap: 8}}, [
									routeRule,
									mark(host, ui, MARKS.plane, 16),
									routeRule
								]),
								end: airport(host, ui, pass.to),
								start: airport(host, ui, pass.from)
							}),
							...Array.map(pass.travellers, person =>
								ui.view(host, {key: person.item.id, style: {...ACROSS, flexWrap: 'wrap', gap: 8}}, [
									mark(host, ui, MARKS.seat, 16),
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
									mark(host, ui, MARKS.seat, 16),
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
					],
					NamedActions(host, links, screen.toolbar.choose)
				)
			)
	]
}
