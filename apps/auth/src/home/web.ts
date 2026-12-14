import {Array, Filter, Function, HashSet, Option, pipe} from 'effect'

import '@deslop/components/web/auth.css'
import {countFormat, rangeLabel} from '@deslop/components/format'
import type {SymbolName} from '@deslop/components/model'
import {PaneRead} from '@deslop/components/panes'
import {Icon} from '@deslop/components/web'
import {kpiStrip} from '@deslop/components/web/hero'
import {ROW_OPEN} from '@deslop/components/web/menu'
import type {RowLink} from '@deslop/components/web/menu'
import type {WebHost} from '@deslop/components/web/page'
import {Row} from '@deslop/components/web/row'
import {facts, headerActions, list, section} from '@deslop/components/web/split'
import type {ColumnOptions} from '@deslop/components/web/split'

import {AuthRoute} from '#reads'

import {NO_SESSIONS, Pane, detailRead, itemRead, paneId, sessionName} from './screen.ts'
import type {SessionRow} from './screen.ts'

import type {ListedScreen} from '#identity/screen.ts'
import {answerId} from '#people/screen.ts'
import type {AnswerName, AuthRow} from '#people/screen.ts'
import {personPage} from '#people/web.ts'
import {endId} from '#sessions/screen.ts'
import {deviceSymbol} from '#sessions/shared.ts'

// A waiting person's answers on their row, Deny first so Approve sits under the thumb.
const ANSWERS = [
	{label: 'Deny', name: 'deny', symbol: 'xmark'},
	{label: 'Approve', name: 'approve', symbol: 'checkmark'}
] as const satisfies readonly {readonly label: string; readonly name: AnswerName; readonly symbol: SymbolName}[]

export function listHref(screen: ListedScreen, people = screen.home.peoplePage) {
	return AuthRoute.Home.href({
		search: {page: people ? Option.some('people') : Option.none(), range: Option.some(screen.home.range)}
	})
}

// Where a person's or session's row leads, and whether it is the one the detail shows.
function opening(screen: ListedScreen, pane: Pane) {
	const id = paneId(pane)
	return {
		active: Option.exists(screen.shown, found => paneId(found) === id),
		id,
		link: {
			href: AuthRoute.Home.href({
				search: {
					range: Option.some(screen.home.range),
					...Pane.match(pane, {
						Person: found => ({person: Option.some(found.id)}),
						Session: found => ({session: Option.some(found.id)})
					})
				}
			}),
			open: (link: ReturnType<typeof RowLink<never>>) => screen.directory.open(link, ROW_OPEN, pane)
		}
	}
}

// A person waiting to join, first: their face and name over their handle and how long ago they asked, and Deny and Approve beside them. Deny asks first; while an answer is on its way the row waits in place.
function requestRow(h: WebHost, screen: ListedScreen, person: AuthRow) {
	const place = opening(screen, Pane.cases.Person.make({id: person.item.id}))
	const pending = Option.contains(screen.answering, person.item.id)
	const disabled = Option.isSome(screen.answering)
	return Row.Root(h, {busy: pending, key: place.id}).children(
		Row.Content(h, {current: place.active, target: place.link}).children(
			Row.Avatar(h, person.mark),
			Row.Labels(h).children(
				Row.Title(h, {text: person.item.title}),
				Option.getOrUndefined(Option.map(person.asked, line => Row.Line(h).children(line)))
			)
		),
		screen.kind === 'directory' &&
			Option.isSome(screen.deny) &&
			h.div
				.class('auth-answers')
				.attrs({'aria-label': 'Answer', role: 'group'})
				.children(
					Array.map(ANSWERS, answer =>
						screen.toolbar
							.choose(
								h.button
									.key(answer.name)
									.class('split-button')
									.attrs({
										'aria-label': `${answer.label} ${person.item.title}`,
										'data-answer': answer.name,
										title: answer.label,
										type: 'button'
									})
									.disabled(disabled),
								'click',
								() => (disabled ? Option.none() : Option.some(answerId(answer.name, person.item.id)))
							)
							.children(Icon(h, answer.symbol, 16))
					)
				)
	)
}

function sessionRow(h: WebHost, screen: ListedScreen, session: SessionRow) {
	const place = opening(screen, Pane.cases.Session.make({id: session.id}))
	const seen = Option.getOrElse(session.seen, Function.constant('—'))
	const name = sessionName(session)
	const requests = countFormat.format(session.requests)
	return Row.Root(h, {busy: HashSet.has(screen.endPending, session.id), key: place.id}).children(
		Row.Content(h, {
			current: place.active,
			label: `${name}, ${session.address}, last active ${seen}, ${requests} requests`,
			target: place.link
		})
			.class('auth-columns')
			.children(
				h.span
					.class('auth-device')
					.children(h.span.children(Icon(h, deviceSymbol(session.device), 16)), Row.Title(h, {text: name})),
				h.span.class('auth-address').attr('title', session.address).children(session.address),
				Row.Value(h, {text: seen, tone: Option.isNone(session.seen) ? 'secondary' : undefined}),
				Row.Value(h, {text: requests, tone: session.requests === 0 ? 'secondary' : undefined})
			)
	)
}

export function home(h: WebHost, screen: ListedScreen) {
	if (screen.home.peoplePage) {
		const [members, waiting] = Array.partition(
			screen.people,
			Filter.fromPredicate((person: AuthRow) => !person.waiting)
		)
		return list(h, {
			key: 'people',
			rows: [
				Array.isReadonlyArrayEmpty(screen.people) && h.p.children('Nobody else yet'),
				Array.isReadonlyArrayNonEmpty(waiting) &&
					section(
						h,
						'answer',
						'Access requests',
						Array.map(waiting, person => requestRow(h, screen, person))
					),
				Array.isReadonlyArrayNonEmpty(members) &&
					section(
						h,
						'members',
						'People',
						Array.map(members, person => {
							const place = opening(screen, Pane.cases.Person.make({id: person.item.id}))
							return Row.Root(h, {key: place.id}).children(
								Row.Content(h, {current: place.active, target: place.link}).children(
									Row.Avatar(h, person.mark),
									Row.Title(h, {text: person.item.title}),
									Row.Value(h, {text: person.facts.role})
								)
							)
						})
					)
			]
		})
	}
	const sessions = Option.getOrElse(screen.home.sessions, Array.empty)
	return h.div
		.class('split-section auth-sessions')
		.children(
			h.h2.children(
				'Sessions',
				h.span.children(countFormat.format(sessions.length)),
				...Option.toArray(
					Option.map(screen.idle, idle =>
						idle.ask(Row.Action(h, {disabled: idle.pending}).class('split-small'), 'click').children(idle.label)
					)
				)
			),
			screen.idleFailed && h.p.attr('role', 'alert').children('Couldn’t end idle sessions. Try again.'),
			Array.isReadonlyArrayEmpty(sessions)
				? h.p.children(NO_SESSIONS.cause)
				: [
						h.div
							.class('auth-columns')
							.children(
								h.span.children('Device'),
								h.span.children('Address'),
								h.span.children('Last active'),
								h.span.children('Requests')
							),
						h.div.attr('role', 'list').children(Array.map(sessions, session => sessionRow(h, screen, session)))
					]
		)
}

// A detail with nothing to show: one centred line.
function unavailable(line: string) {
	return {
		content: Function.constUndefined,
		read: PaneRead.Failed({message: line, retry: false}),
		title: ''
	} satisfies ColumnOptions<never>
}

function sessionColumn(h: WebHost, screen: ListedScreen, pane: Pane, session: SessionRow) {
	const pending = HashSet.has(screen.endPending, session.id)
	return {
		content: () =>
			h.div.class('auth-session').children(
				kpiStrip(h, 'figures', [
					{label: `Requests · ${rangeLabel(screen.home.range)}`, value: countFormat.format(session.requests)},
					{label: 'Last active', value: Option.getOrElse(session.seen, Function.constant('—'))}
				]),
				facts(h, 'facts', [
					{label: 'Browser', value: [session.browser, session.current && ' · This browser']},
					{label: 'Device', value: session.device},
					{label: 'Address', value: h.span.class('auth-address').children(session.address)},
					...(session.denied > 0 ? [{label: 'Denied', value: countFormat.format(session.denied)}] : [])
				])
			),
		controls: session.current
			? undefined
			: screen
					.chooseSession(Row.Action(h, {disabled: pending}).class('split-small').attr('data-danger', ''), 'click', () =>
						Option.some(endId('page', session.id))
					)
					.children('End session'),
		lead: Icon(h, deviceSymbol(session.device), 16),
		read: itemRead(screen, pane),
		subtitle: session.address,
		title: sessionName(session)
	} satisfies ColumnOptions<never>
}

// A selected row opens over the list when folded. Wide screens preview the first row.
export function detail(h: WebHost, screen: ListedScreen) {
	const read = detailRead(screen)
	if (!PaneRead.is('Ready')(read)) {
		return {content: Function.constUndefined, read, title: ''} satisfies ColumnOptions<never>
	}
	return Option.match(screen.shown, {
		onNone: () => unavailable(screen.home.peoplePage ? 'Nobody else yet' : NO_SESSIONS.title),
		onSome: pane =>
			Pane.match(pane, {
				Person: found =>
					pipe(
						screen.people,
						Array.findFirst(person => person.item.id === found.id),
						Option.match({
							onNone: () => unavailable('Not found'),
							onSome: person =>
								({
									content: () => list(h, {columns: true, key: `person:${person.item.id}`, rows: personPage(h, person)}),
									controls:
										screen.kind === 'directory'
											? headerActions(h, {actions: screen.detailToolbar, choose: screen.toolbar.choose})
											: undefined,
									read: itemRead(screen, pane),
									subtitle: person.item.line,
									title: person.item.title
								}) satisfies ColumnOptions<never>
						})
					),
				Session: found =>
					pipe(
						screen.home.sessions,
						Option.flatMap(rows => Array.findFirst(rows, session => session.id === found.id)),
						Option.match({
							onNone: () => unavailable('Not found'),
							onSome: shown => sessionColumn(h, screen, pane, shown)
						})
					)
			})
	})
}
