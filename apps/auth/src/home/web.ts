import {Number, Array, Function, HashSet, Option, Predicate, pipe} from 'effect'

import {momentLabel, slotCaption, slotIndex, ticksOf} from '@deslop/components/board'
import '@deslop/components/web/auth.css'
import {compactCountFormat} from '@deslop/components/format'
import {PaneRead} from '@deslop/components/panes'
import type {MirrorBar} from '@deslop/components/slots'
import {colors} from '@deslop/components/tokens'
import {Icon} from '@deslop/components/web'
import {ROW_OPEN} from '@deslop/components/web/menu'
import type {RowLink} from '@deslop/components/web/menu'
import {BoardState} from '@deslop/components/web/mirror'
import type {MirrorOptions} from '@deslop/components/web/mirror'
import type {WebHost} from '@deslop/components/web/page'
import {Row} from '@deslop/components/web/row'
import {chartCell, facts, figureSection, headerActions, legend, list, section} from '@deslop/components/web/split'
import type {ColumnOptions} from '@deslop/components/web/split'
import {mono} from '@deslop/components/web/styles'
import {LogoTile} from '@deslop/components/web/tile'

import {AuthRoute} from '#reads'

import {
	NO_SESSIONS,
	Pane,
	SESSION_LABELS,
	detailRead,
	itemRead,
	paneId,
	sessionBars,
	sessionName,
	sessionState,
	totalOf
} from './screen.ts'
import type {Board, BoardRow, Count} from './screen.ts'

import type {ListedScreen} from '#identity/screen.ts'
import {personCommands} from '#people/screen.ts'
import type {AuthRow} from '#people/screen.ts'
import {deviceSymbol} from '#sessions/shared.ts'
import {endAction} from '#sessions/web.ts'

// What both columns draw from: the board of the viewer's own sessions over the range, and the people.
export type Directory = {readonly board: Option.Option<Board>; readonly people: readonly AuthRow[]}

type Picked = {readonly at: Option.Option<number>; readonly watch: MirrorOptions['watch']}

// Where a person's or session's row leads, and whether it is the one the detail shows.
function opening(screen: ListedScreen, pane: Pane) {
	const id = paneId(pane)
	return {
		active: Option.exists(screen.shown, found => paneId(found) === id),
		id,
		link: {
			href: AuthRoute.Home.href({
				search: Pane.match(pane, {
					Person: found => ({person: Option.some(found.id)}),
					Session: found => ({session: Option.some(found.id)})
				})
			}),
			open: (link: ReturnType<typeof RowLink<never>>) => screen.directory.open(link, ROW_OPEN, pane)
		}
	}
}

// Bars over the board's slots under round gridlines, time along the foot; a tap or the arrow keys choose a slot, and a second tap on it the whole range again.
function boardChart(
	board: Board,
	screen: ListedScreen,
	picked: Picked,
	options: {
		readonly counts: readonly Count[]
		readonly down: readonly MirrorBar[]
		readonly height: MirrorOptions['height']
		readonly label: string
		readonly up: readonly MirrorBar[]
	}
) {
	const index = Option.getOrElse(picked.at, () => Number.decrement(board.slots))
	const count = options.counts[index]
	return {
		down: options.down,
		grid: value => compactCountFormat.format(value),
		height: options.height,
		label: `${options.label}, last ${screen.home.range}`,
		moment: {
			index,
			text: `${momentLabel(board, screen.home.range, index)}, ${count?.allowed ?? 0} allowed, ${count?.denied ?? 0} denied`
		},
		picked: Option.getOrUndefined(picked.at),
		slots: board.slots,
		ticks: ticksOf(board, screen.home.range),
		up: options.up,
		...(Predicate.isNotUndefined(picked.watch) && {watch: picked.watch})
	} satisfies MirrorOptions
}

function sessionRow(h: WebHost, screen: ListedScreen, board: Board, session: BoardRow) {
	const place = opening(screen, Pane.cases.Session.make({id: session.id}))
	// One tick per calendar day, scaled to this browser’s busiest day.
	const totals = Array.map(session.counts, totalOf)
	const peak = Array.reduce(totals, 1, Number.max)
	const requests = Number.sumAll(totals)
	const activity = h.span
		.class('auth-activity')
		.attrs({'aria-label': `${requests} requests in 30 days`, role: 'img'})
		.children(
			Array.map(totals, (count, index) => {
				const day = momentLabel(board, screen.home.range, index)
				return h.i
					.key(`${index}`)
					.attrs({'data-active': count > 0 ? '' : undefined, title: `${day} · ${count} requests`})
					.style({height: `${(count / peak) * 100}%`})
			})
		)
	return Row.Root(h, {busy: HashSet.has(screen.endPending, session.id), key: place.id})
		.class('auth-session')
		.children(
			Row.Content(h, {current: place.active, target: place.link}).children(
				h.span
					.class('auth-browser')
					.attr('title', sessionName(session))
					.children(
						Icon(h, deviceSymbol(session.device), 16),
						Row.Title(h, {text: session.browser}),
						session.current &&
							h.span.class('auth-current').attrs({'aria-label': 'This browser', role: 'img', title: 'This browser'})
					),
				h.span.class('auth-device').children(session.device),
				activity,
				h.time
					.attrs({'aria-label': session.time.spoken, title: `${session.time.label} · ${session.time.value}`})
					.children(session.time.short)
			)
		)
}

function sessionsList(h: WebHost, screen: ListedScreen, board: Board) {
	if (Array.isReadonlyArrayEmpty(board.rows)) {
		return section(
			h,
			'sessions',
			'Sessions',
			Row.Root(h, {key: 'no-sessions'}).children(Row.Content(h).children(Row.Title(h, {text: NO_SESSIONS.title})))
		)
	}
	return section(
		h,
		'sessions',
		`Sessions · ${board.rows.length}`,
		Array.map(board.rows, session => sessionRow(h, screen, board, session)),
		{
			trailing: [
				h.span.class('auth-device').children('Device'),
				h.span.children(`Requests · ${screen.home.range}`),
				h.span.children('Age')
			]
		}
	).class('auth-sessions')
}

function personRow(h: WebHost, screen: ListedScreen, person: AuthRow) {
	const place = opening(screen, Pane.cases.Person.make({id: person.id}))
	const pending = Option.contains(screen.answering, person.id)
	const root = Row.Root(h, {busy: pending, key: place.id}).class('auth-person')
	const identity = [
		Row.Avatar(h, person.mark),
		Row.Labels(h).children(Row.Title(h, {text: person.name}), Row.Line(h).children(person.line))
	]
	if (!person.waiting || screen.kind !== 'directory' || Option.isNone(screen.ask)) {
		return root.children(Row.Content(h, {current: place.active, target: place.link}).children(identity))
	}
	const actions = personCommands(person, {disabled: Option.isSome(screen.answering)})
	return root
		.class('auth-request')
		.children(
			Row.Content(h).children(identity),
			h.span
				.class('auth-decisions')
				.children(
					Array.map(actions, action =>
						screen.choose(
							Row.Action(h, {disabled: action.disabled, prominent: !action.destructive})
								.key(action.id)
								.attr('aria-label', `${action.label} ${person.handle}`)
								.children(action.label),
							'click',
							() => Option.some(action.id)
						)
					)
				)
		)
}

// Requests stay in reach even when there are no sessions for this browser.
export function home(h: WebHost, screen: ListedScreen, directory: Directory) {
	return list(h, {
		key: 'home',
		rows: [
			Array.isReadonlyArrayNonEmpty(screen.waiting) &&
				section(
					h,
					'answer',
					'Access requests',
					Array.map(screen.waiting, person => personRow(h, screen, person)),
					{count: screen.waiting.length}
				),
			Option.getOrUndefined(Option.map(directory.board, board => sessionsList(h, screen, board))),
			Array.isReadonlyArrayNonEmpty(screen.members) &&
				section(
					h,
					'people',
					'People',
					Array.map(screen.members, person => personRow(h, screen, person))
				)
		]
	})
}

// A detail with nothing to show: one centred line.
function unavailable(line: string) {
	return {
		content: Function.constUndefined,
		read: PaneRead.Failed({message: line, retry: false}),
		title: ''
	} satisfies ColumnOptions<never>
}

// A session's page: its requests over the range and when it was last active, its requests as bars, allowed up and denied down; then what it is and where from. End session unless it is this browser.
function sessionColumn(h: WebHost, screen: ListedScreen, pane: Pane, board: Board, session: BoardRow) {
	const status = sessionState(session)
	const bars = sessionBars(session, colors.healthy, colors.error)
	return {
		// The board's slot a tap chose, kept by the chart's state.
		content: () =>
			BoardState(h, {
				key: `detail:${session.id}`,
				props: {first: board.first, range: screen.home.range},
				view: state => {
					const picked: Picked = {
						at: Option.flatMap(Option.fromUndefinedOr(state.slot), slot => slotIndex(board, slot)),
						watch: state.watch
					}
					return list(h, {
						key: `session:${session.id}`,
						rows: [
							session.hasRequests &&
								figureSection(
									h,
									'requests',
									'Requests',
									chartCell(h, {
										chart: boardChart(board, screen, picked, {
											...bars,
											counts: session.counts,
											height: 'clamp(120px, 20dvh, 240px)',
											label: `${sessionName(session)} requests`
										}),
										total: Option.none()
									}),
									{
										// How long one bar is beside the heading, or the picked bar's moment, and the allowed requests green over the denied ones red, keyed at its end, as every chart says them.
										caption: slotCaption(board, screen.home.range, picked.at),
										trailing: legend(h, [
											{color: colors.healthy, label: 'allowed'},
											{color: colors.error, label: 'denied'}
										])
									}
								),
							facts(h, 'facts', [
								{label: session.time.label, symbol: 'clock', value: session.time.value},
								...(session.time.label === 'Signed in'
									? []
									: [{label: 'Signed in', symbol: 'clock' as const, value: session.signedIn}]),
								...(session.hasRequests
									? []
									: [{label: 'Requests', symbol: 'waveform.path.ecg' as const, value: SESSION_LABELS.empty}]),
								{
									label: SESSION_LABELS.browser,
									symbol: 'globe',
									value: session.current ? `${session.browser} · This browser` : session.browser
								},
								{label: SESSION_LABELS.device, symbol: deviceSymbol(session.device), value: session.device},
								{label: SESSION_LABELS.address, symbol: 'link', value: h.span.style(mono).children(session.address)}
							])
						]
					})
				}
			}),
		controls: session.current
			? undefined
			: headerActions(h, {actions: [endAction(session)], choose: screen.chooseSession}),
		lead: LogoTile(h, {symbol: deviceSymbol(session.device), tint: colors.ink2}),
		read: itemRead(screen, pane),
		status: Row.State(h, status.state, status.label),
		title: session.browser
	} satisfies ColumnOptions<never>
}

// The detail beside or over the list: the person or session chosen, else this browser, else the first item; while the reads it comes from wait or failed, it says so itself.
export function detail(h: WebHost, screen: ListedScreen, directory: Directory) {
	const read = detailRead(screen)
	if (!PaneRead.is('Ready')(read)) {
		return {content: Function.constUndefined, read, title: ''} satisfies ColumnOptions<never>
	}
	return Option.match(screen.shown, {
		onNone: () => unavailable(NO_SESSIONS.title),
		onSome: pane =>
			Pane.match(pane, {
				Person: found =>
					pipe(
						directory.people,
						Array.findFirst(person => person.id === found.id),
						Option.match({
							onNone: () => unavailable('Not found'),
							onSome: person =>
								({
									content: () => list(h, {key: `person:${person.id}`, rows: facts(h, 'person', person.facts)}),
									controls:
										screen.kind === 'directory'
											? headerActions(h, {actions: screen.detailToolbar, choose: screen.toolbar.choose})
											: undefined,
									lead: Row.Avatar(h, person.mark),
									read: itemRead(screen, pane),
									status: Row.State(h, person.state.tone, person.state.text),
									title: person.name
								}) satisfies ColumnOptions<never>
						})
					),
				Session: found =>
					Option.match(
						Option.all({
							board: directory.board,
							session: Option.flatMap(directory.board, board =>
								Array.findFirst(board.rows, session => session.id === found.id)
							)
						}),
						{
							onNone: () => unavailable('Not found'),
							onSome: shown => sessionColumn(h, screen, pane, shown.board, shown.session)
						}
					)
			})
	})
}
