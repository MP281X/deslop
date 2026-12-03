import {Array, Boolean, Filter, Function, Option, String, pipe} from 'effect'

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

// The line artwork from the itinerary card, shared by the two hosts as template masks.
const MARKS = {
	gate: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAEgAAABICAYAAABV7bNHAAACgElEQVR4nOybu07cQBSGjzdRmqSMUiUpclUipUgTKVWapEjqNFAgngTR8ByUFBSUFFAg8QI0gLg2gJCABokSWH4LG2Hw8s94xmsv+3/S0ay8Z8beT54jX2Y7Jh6kY+JBJIggQQQJIkgQ4alPcrfbfY3mgw0eW0mSHFgFEtdEyFlA89sGl3lI+meeOAmCnPdotm3weQtJez4dXGvQd3sc/DBPVKQJXkX6DhOIZWsvvxCTd7ZdmichgtYwn5espaBuvizZ7D1jNMUIEkQImWLe8zkmmEKv0LxDnGCqu16C9LUG1U4mIb1y/4hIr8U+2bWUL4gXt/JmIGnUaqBxQZmE/MfnMu5JIIxgnClIWrXI9E0QfkAq4KdVl8BIx2+VIJ/7uGk041YvSaScArUXacj5bPHknCHWEc8RX83/ePpapJ845n0zP07t+sZ4K4v88zZqzHGaAOn/0cxWOB7XY74hRNCFVSc/E3YRm4idvIWEI6vGRaScAn2pQSWMQcScxaV1NSjkKryOK/hOpJywDsOGBBEkiCBBBAkiSBBBgggSRJAgggQRJIjQ1EP70r4lq0d8VmW07nlQVHqtHsH2SqsyYtHUHXmhb7Z6pNfSmr/4/o15jhmQU6AtZxB7TvPMGiLkLIhWg7IXf4s9ctMptmOeYwbkFGhNDYKEPyVFegPbD61BWvVEETL20exbxDEr5IR1GDYkiCBBBAkiSBBBgggSRJAgggQRJIggQQQJIkgQQYIIEkSQIIIEESSIIEEECSK4PrRfcdwWu2/ImFH263QGlby3cn1XFdQ3ZMxY+/VaeZ69Aj6v8q4qpG/ImKH7Dfk7wVCgIk2QIIIEESSIIEGEKwAAAP//4ttT2gAAAAZJREFUAwBbA6SEiJZjQAAAAABJRU5ErkJggg==',
	plane:
		'data:image/png;base64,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',
	seat: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAEgAAABICAYAAABV7bNHAAAC6klEQVR4nOycP2sUQRjG3w0SLLSxUVCCoqAxooWNGLWy0V4LwS9go+gHELQUa22FWGlvoSD4rwoWakI0ioWGpEmVJqTI5XnhAskw2dmdeXO3PDM/GCY3d5u7++078+xddjMihVpGpFBLERSgCApQBAUoggJEC+r1euNoJ4ScKEEQ8xbdLNo8fn4txFTSEgg5iW7OGb5SVdVHISSmgg57xi4IKXukPX89YxNCSusKwlRSQWvO8GkhJTbFvju3zwkpsYJmnNujWLyPCiFWghTKaRYraNYzRrlQx6SY4qsgSkFRFZRTkqV8WM0iyVIEZZFkloIUummWIiiLJItNMSWLJIuuoFySLPUrV/okSxVEn2TWghSqaZYqiD7JUlJMoU+ypArKIcks/nBInWQWgqiTbDcEKTTTzEIQdZKlpphCnWTJFcSeZFanv9AmmZUg2iTbLUEKxTSzEkSbZBYpptAmmUkFMSdZ6zPMdgKL8jS681uGVtGuyWD5j531WwyxmmLKD9kuaC/aexkw2FGvIOmmGGF5GvCMdIMbkHRPjLAUNC3d4TEkHRIDzAShrHU6fZVusA/tiRhgtkhvgj13Ft0BGSxjaC8845ex4z5JAuaChgV2zEt0t5xhPZ97ApLWJRKmazUeoK04Y6fQ7koCNBWkoIruo3vqDKu0Y6iiZYkgKAhPegTdsC5amccbW2izAV6vfvVyxhmewu+5LRFUgSfTi1auynB5gzd3vemD8ZovofNdNxK1YFc1T3QcnelhewJjeHP/mj7YcsGuW6S7tD6NSjvMFuwdBfU/9L2T4aNT7E+bDfD4JXQPPXc9anuE3fVF+ife7KJEYrFgU8W8CwRdRPfZc9ckJH2RBlBf1NuXMOW567k0hLqClP6a8wttv3PXOATOhbanvyy8ZsE+KA2gr6BNUEl6kDjZv/kM4u402S4nQfoVjB48foOcD023y0ZQLOVfUwQoggIUQQGKoABFUIAiKEARFKAICrABAAD//+PIGrgAAAAGSURBVAMAoEa/+F8lS0AAAAAASUVORK5CYII='
}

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

function airport<H, C, S>(host: H, ui: TripsUi<H, C, S>, at: BoardingPass['from']) {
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
		Boolean.match(ui.compact === true, {
			onFalse: () => {
				const [arrivalAtAirport, rest] = Array.partition(
					pass.steps,
					Filter.fromPredicate(step => step.item.id === 'airport-by')
				)
				const steps = [...arrivalAtAirport, ...rest]
				return [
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
					...present(pass.incoming, found => flightRow(host, ui, screen, found, {wide: false})),
					ui.section(
						host,
						'Steps',
						ui.view(host, {}, [
							...notice(),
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
			},
			onTrue: () => {
				const routeRule = ui.view(
					host,
					{decorative: true, style: {backgroundColor: colors.rule, height: 1, width: 40}},
					[]
				)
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
						ui.strip(host, {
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
									ui.mark(host, MARKS.gate, 18),
									ui.text(
										host,
										styles.headline,
										Option.match(gate, {onNone: Function.constant('—'), onSome: fact => fact.value})
									)
								]),
								...present(Option.getOrUndefined(terminal), fact => ui.caption(host, `Terminal ${fact.value}`))
							]
						}),
						ui.strip(host, {
							centre: ui.view(host, {style: {...ACROSS, gap: 8}}, [
								routeRule,
								ui.mark(host, MARKS.plane, 16),
								routeRule
							]),
							end: airport(host, ui, pass.to),
							start: airport(host, ui, pass.from)
						}),
						...Array.map(pass.travellers, person =>
							ui.view(host, {key: person.item.id, style: {...ACROSS, flexWrap: 'wrap', gap: 8}}, [
								ui.mark(host, MARKS.seat, 16),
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
								ui.mark(host, MARKS.seat, 16),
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
		}),
		Option.getOrUndefined(
			Option.map(Option.fromUndefinedOr(screen.halfStep), step =>
				figure(host, ui, step.hero, {block: 12, inline: 0}, Option.getOrUndefined(step.line), notice())
			)
		)
	)
}
