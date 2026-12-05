import {Array, Boolean, Function, Option} from 'effect'

import type {View} from 'effect/ui'

import {destructiveConfirmation, sectionRows} from '@deslop/components/components'
import type {Absent} from '@deslop/components/model'
import {Icon} from '@deslop/components/web'
import {RosterAvatar} from '@deslop/components/web/roster'
import {UserId} from '@deslop/runtime/shared/auth'

import {AuthRoute} from '#reads'

import {Mark} from './screen.ts'
import type {AuthRow, Detail, Entry} from './screen.ts'

import type {DirectoryScreen, ListedScreen} from '#identity/screen.ts'
import {marks} from '#identity/shared.ts'
import {SessionRow, ui} from '#sessions/web.ts'
import type {WebHost, WebLeaf} from '#sessions/web.ts'

const SESSIONS_HEADING = 'Browser sessions'

// A person's picture, or the glyph of what they are waiting for.
export function Cover(h: WebHost, mark: Mark, size: number) {
	return Mark.match(mark, {
		Avatar: avatar => RosterAvatar(h, {initial: avatar.initial, size, url: avatar.url}),
		Device: () => RosterAvatar(h, {initial: '', size}),
		Glyph: glyph => RosterAvatar(h, {content: Icon(h, glyph.symbol, size / 2), initial: '', size})
	})
}

// What is not a row: a notice to retry, a line that says there is nothing, or a read still arriving.
function Line(
	h: WebHost,
	screen: ListedScreen,
	entry: Exclude<Entry, {kind: 'row'}>,
	clear?: DirectoryScreen['chooseRow']
) {
	if (entry.kind === 'skeleton') return ui.skeleton(h)
	if (entry.kind === 'empty') {
		return ui.empty(h, {
			line: entry.text,
			mark: marks.auth,
			...(clear !== undefined &&
				entry.filtered === true && {press: (el, event) => clear(el, event, Function.constant('all'))})
		})
	}
	const target = entry.retry
	if (target === undefined) return ui.notice(h, entry.text)
	return ui.notice(h, entry.text, (el, event) => screen.reload(el, event, target))
}

// The people an admin lists: those in, then those waiting for approval, each a section. Each person opens as a link; those waiting answer in their row's menu.
export function PeopleRows(h: WebHost, screen: DirectoryScreen) {
	return [
		...Array.flatMap(screen.groups, group => {
			const rows = Array.map(group.entries, entry => {
				if (entry.kind !== 'row') return Line(h, screen, entry, screen.chooseRow)
				const person = entry.row
				return ui.row(h, {
					actions: Option.getOrUndefined(
						Option.map(Option.fromUndefinedOr(person.answers), items => ({
							choose: screen.chooseRow,
							items,
							label: person.item.title
						}))
					),
					active: person.item.id === (screen.selection.id ?? screen.id),
					cover: Cover(
						h,
						Boolean.match(person.answers === undefined, {
							onFalse: () => Mark.cases.Glyph.make({symbol: 'clock'}),
							onTrue: () => person.mark
						}),
						36
					),
					href: AuthRoute.Home.href({search: {pane: 'detail', person: UserId.make(person.item.id)}}),
					item: {...person.item, line: person.item.problem?.reason ?? person.item.line},
					motionKey: person.item.id,
					select: screen.selection.select
				})
			})
			if (group.title === '') return rows
			return sectionRows<WebHost, WebLeaf, View.Content<never>>(h, ui, group.title, group.title, rows)
		}),
		...Array.map(screen.accountNotes, note => Line(h, screen, note))
	]
}

// A person's sessions and the notices under them; the headline is the detail's heading.
export function PersonContent(h: WebHost, screen: ListedScreen, detail: Detail) {
	return [
		...Array.flatMap(detail.groups, group =>
			sectionRows<WebHost, WebLeaf, View.Content<never>>(
				h,
				ui,
				group.title,
				Boolean.match(group.title === 'Sessions', {
					onFalse: () => group.title,
					onTrue: Function.constant(SESSIONS_HEADING)
				}),
				Array.map(group.entries, entry => {
					if (entry.kind !== 'row') return Line(h, screen, entry)
					return Option.match(Option.fromUndefinedOr(entry.row.session), {
						onNone: () => ui.skeleton(h),
						onSome: session => SessionRow(h, screen, entry.row, session)
					})
				})
			)
		),
		...Array.flatMap(detail.notes, note => {
			if (note.kind === 'row') return []
			return [Line(h, screen, note)]
		})
	]
}

// A person's picture, name and line above everything else of theirs.
export function PersonHeading(h: WebHost, person: AuthRow | Absent) {
	if (person === undefined) return undefined
	return {leading: Cover(h, person.mark, 56), subtitle: person.item.line, title: person.item.title}
}

// The question before a waiting person is turned away; it stays mounted while closed, so it fades out.
export function DenySheet(h: WebHost, screen: DirectoryScreen) {
	if (screen.deny === undefined) return undefined
	return destructiveConfirmation<WebHost, WebLeaf>(h, ui, {
		action: 'Deny',
		confirm: screen.deny.confirm,
		dismiss: screen.deny.cancel,
		label: screen.deny.prompt?.label ?? 'Deny request?',
		message: 'Their request for access is declined.',
		open: screen.deny.prompt !== undefined,
		pending: false,
		pendingLabel: 'Denying…'
	})
}
