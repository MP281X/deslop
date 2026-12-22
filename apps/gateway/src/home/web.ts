import {Array, Option, Record, Result, Struct, pipe} from 'effect'

import {SIGN_OUT} from '@deslop/components/components'
import {noneWithin} from '@deslop/components/format'
import {Control} from '@deslop/components/model'
import {Answer} from '@deslop/components/web/answer'
import {Button, Segmented, SegmentButton} from '@deslop/components/web/controls'
import {List} from '@deslop/components/web/list'
import type {ListColumnOptions} from '@deslop/components/web/list'
import {ROW_OPEN} from '@deslop/components/web/menu'
import type {WebHost} from '@deslop/components/web/page'
import type {PaneOptions} from '@deslop/components/web/shell'
import {Avatar} from '@deslop/components/web/status'
import {Cell, Meta, RowTarget, Swap, TableRow, Text} from '@deslop/components/web/table'
import type {Target} from '@deslop/components/web/table'
import type {UserId} from '@deslop/runtime/shared/auth'
import {ACTS} from '@deslop/runtime/shared/identity'

import {GatewayRoute} from '#reads'

import {EVERYONE, PEOPLE_GROUPS} from './screen.ts'
import type {Person} from './screen.ts'

import type {ListedScreen} from '#identity/screen.ts'
import {requestPath} from '#people/contract.ts'
import {answerId} from '#people/screen.ts'
import {personAction} from '#people/web.ts'
import {SpendRange} from '#usage/contract.ts'
import {spendBars, spendFlow, spendLead} from '#usage/web.ts'

const NAME = {label: 'Person', width: 'minmax(0, 1fr)'} satisfies ListColumnOptions
const END = {end: true, label: 'Last active', width: '80px'} satisfies ListColumnOptions

export type Request = ListedScreen['requests'][number]
export type Seat = Person['seats'][number] & {readonly owner: string; readonly person: UserId}
// Someone waiting for an answer, or what someone with access is signed in on.
export type PeopleRow = {readonly id: string; readonly shown: Result.Result<Seat, Request>}

// Deny and Allow answer at once; the row keeps its place until the directory has it.
function requestRow(h: WebHost, screen: ListedScreen, person: Request) {
	// Its two answers need more room than a time does.
	return TableRow(h, {busy: Option.contains(screen.answering, person.id), key: person.id, lines: 1})
		.style({'--columns': `${NAME.width} 128px`})
		.children(
			Cell(h, NAME, {name: true}).children(
				Avatar(h, {initial: person.mark.initial, url: person.mark.url}),
				RowTarget(
					h,
					{href: requestPath(person.id), open: link => screen.openRequest(link, ROW_OPEN, person.id)},
					{
						current: Option.exists(screen.linked, linked => linked.id === person.id),
						label: `${person.name}, ${person.line}`
					}
				)
					.attr('title', person.name)
					.children(person.name),
				Meta(h, person.brief).attrs({'aria-label': person.line, title: person.line})
			),
			Cell(h, END).children(
				Option.isNone(person.answered) && [
					personAction(h, screen, person, 'deny'),
					personAction(h, screen, person, 'approve')
				]
			)
		)
}

// Someone's name, and each of their devices, opens what they spent.
function personTarget(screen: ListedScreen, person: UserId) {
	return {
		href: GatewayRoute.print(GatewayRoute.Home({search: {person: Option.some(person)}})),
		open: link => screen.openPerson(link, ROW_OPEN, person)
	} satisfies Target<never>
}

// What a person spent, and for a member an admin may remove, Remove in its place and in the heading's menu.
function personEnd(h: WebHost, screen: ListedScreen, person: Person) {
	const spent = Option.getOrUndefined(Option.flatMap(screen.usage, usage => Record.get(usage.people, person.id)))
	if (!person.removable) return {trailing: spent}
	const id = answerId('remove', person)
	const label = `${ACTS.remove.label} ${person.name}`
	const disabled = Option.isSome(screen.answering)
	return {
		menu: {
			choose: screen.rowChoice,
			items: [
				Control.cases.Command.make({
					destructive: true,
					disabled,
					id,
					label: ACTS.remove.label,
					symbol: Option.some(ACTS.remove.symbol)
				})
			],
			label: person.name
		},
		trailing: disabled
			? spent
			: Swap(h, {
					act: {
						label,
						press: (el, event) => screen.rowChoice(el, event, () => Option.some(id)),
						text: ACTS.remove.label
					},
					rest: spent
				})
	}
}

// Who wants access, then everyone under their name and what they spent, with what they are signed in on; and the page's one range.
export function directory(h: WebHost, screen: ListedScreen) {
	return {
		content: () =>
			List<never, PeopleRow>(h, {
				columns: [NAME, END],
				// Only a link to one request marks a row, which it then brings into view.
				current: Option.map(screen.linked, Struct.get('id')),
				groups: [
					{
						count: screen.requests.length,
						key: 'waiting',
						rows: Array.map(screen.requests, person => ({id: person.id, shown: Result.fail(person)})),
						title: PEOPLE_GROUPS.waiting
					},
					...Array.map(screen.people, person => ({
						// Someone let in who has no device still spends, and can be removed.
						always: true,
						key: person.id,
						open: personTarget(screen, person.id),
						rows: Array.map(person.seats, seat => ({
							id: seat.id,
							shown: Result.succeed({...seat, owner: person.name, person: person.id})
						})),
						title: person.name,
						...personEnd(h, screen, person)
					}))
				],
				key: 'people',
				label: PEOPLE_GROUPS.members,
				// A request answers from its row; a browser is signed out from its menu.
				menu: row => ({
					choose: screen.rowChoice,
					items: Array.map(
						pipe(Result.getSuccess(row.shown), Option.flatMap(Struct.get('session')), Option.toArray),
						session =>
							Control.cases.Command.make({
								destructive: true,
								disabled: !session.ready,
								id: `sign-out:${session.id}`,
								label: SIGN_OUT.label,
								symbol: Option.some(SIGN_OUT.symbol)
							})
					),
					label: Result.match(row.shown, {onFailure: Struct.get('name'), onSuccess: Struct.get('label')})
				}),
				row: row =>
					Result.match(row.shown, {
						onFailure: person => requestRow(h, screen, person),
						onSuccess: seat =>
							TableRow(h, {key: seat.id, lines: 1}).children(
								Cell(h, NAME, {name: true}).children(
									RowTarget(
										h,
										personTarget(screen, seat.person),
										// Two people may both have a Safari, so what is read out also says whose.
										{label: `${seat.owner}, ${seat.label}`}
									).children(seat.title)
								),
								Cell(h, END).children(
									pipe(
										seat.session,
										Option.filter(Struct.get('ready')),
										Option.match({
											onNone: () => Text(h, {text: seat.value}),
											onSome: session =>
												Swap(h, {
													act: {
														label: `${SIGN_OUT.label} ${seat.owner}, ${seat.title}`,
														press: (el, event) =>
															screen.rowChoice(el, event, () => Option.some(`sign-out:${session.id}`)),
														text: SIGN_OUT.label
													},
													rest: seat.value
												})
										})
									)
								)
							)
					})
			}),
		controls: Segmented(h, 'Range').children(
			Array.map(SpendRange.literals, range =>
				screen.pickSpan(SegmentButton(h, {current: screen.picked.range === range, label: range}), 'click', range)
			)
		),
		read: screen.home.read,
		title: PEOPLE_GROUPS.members
	} satisfies PaneOptions<never>
}

// What was spent: the total, over time, then from app to model to key.
export function spending(h: WebHost, screen: ListedScreen) {
	const spent = Option.filter(screen.usage, usage => !usage.empty)
	return {
		content: () =>
			Answer(h).children(
				spendLead(h, screen.usage, {
					end: Option.getOrUndefined(
						Option.map(screen.picked.person, () =>
							screen.showEveryone(Button(h, {variant: 'ghost'}), 'click').children(EVERYONE)
						)
					),
					note: Option.exists(screen.usage, Struct.get('empty'))
						? `${screen.spender} · ${noneWithin('AI calls', screen.range)}`
						: screen.spender
				}),
				...Array.map(Option.toArray(spent), usage =>
					spendBars(h, usage, {pending: screen.pending, range: screen.range})
				),
				Array.isReadonlyArrayNonEmpty(screen.flow.targets) && spendFlow(h, screen)
			),
		read: screen.home.read,
		title: screen.spender
	} satisfies PaneOptions<never>
}
