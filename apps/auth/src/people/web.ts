import {Array, Function, Option, pipe} from 'effect'

import type {View} from 'effect/ui'

import {destructiveConfirmation, sectionRows} from '@deslop/components/components'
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
		Avatar: avatar => RosterAvatar(h, {initial: avatar.initial, size, url: Option.getOrUndefined(avatar.url)}),
		Device: () => RosterAvatar(h, {initial: '', size}),
		Glyph: glyph => RosterAvatar(h, {content: Icon(h, glyph.symbol, size / 2), initial: '', size})
	})
}

// What is not a row: a notice to retry, a line that says there is nothing, or a read still arriving.
function Line(h: WebHost, screen: ListedScreen, entry: Exclude<Entry, {kind: 'row'}>) {
	if (entry.kind === 'skeleton') return ui.skeleton(h)
	if (entry.kind === 'empty') {
		return ui.empty(h, {line: entry.text, mark: marks.auth})
	}
	return Option.match(entry.retry, {
		onNone: () => ui.notice(h, entry.text, Option.none()),
		onSome: target =>
			ui.notice(
				h,
				entry.text,
				Option.some((el, event) => screen.reload(el, event, target))
			)
	})
}

// The people an admin lists, those waiting for approval first. Each person opens as a link; those waiting answer in their row's menu.
export function PeopleRows(h: WebHost, screen: DirectoryScreen) {
	return [
		...Array.flatMap(screen.groups, group =>
			Array.map(group.entries, entry => {
				if (entry.kind !== 'row') return Line(h, screen, entry)
				const person = entry.row
				return ui.row(h, {
					actions: pipe(
						person.answers,
						Option.map(items => ({choose: screen.chooseRow, items, label: person.item.title})),
						Option.getOrUndefined
					),
					active: pipe(
						screen.selection.id,
						Option.orElse(() => screen.id),
						Option.contains(person.item.id)
					),
					cover: Cover(h, Option.isNone(person.answers) ? person.mark : Mark.cases.Glyph.make({symbol: 'clock'}), 36),
					href: AuthRoute.Home.href({
						search: {pane: Option.some('detail'), person: Option.some(UserId.make(person.item.id))}
					}),
					item: {
						...person.item,
						line: Option.match(person.item.problem, {onNone: () => person.item.line, onSome: problem => problem.reason})
					},
					motionKey: person.item.id,
					select: screen.selection.select
				})
			})
		),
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
				group.title === 'Sessions' ? SESSIONS_HEADING : group.title,
				Array.map(group.entries, entry => {
					if (entry.kind !== 'row') return Line(h, screen, entry)
					return Option.match(entry.row.session, {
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
export function PersonHeading(h: WebHost, person: Option.Option<AuthRow>) {
	return pipe(
		person,
		Option.map(found => ({leading: Cover(h, found.mark, 56), subtitle: found.item.line, title: found.item.title})),
		Option.getOrUndefined
	)
}

// The question before a waiting person is turned away; it stays mounted while closed, so it fades out.
export function DenySheet(h: WebHost, screen: DirectoryScreen) {
	return pipe(
		screen.deny,
		Option.filter(deny => Option.isSome(deny.prompt)),
		Option.map(deny =>
			destructiveConfirmation<WebHost, WebLeaf>(h, ui, {
				action: 'Deny',
				confirm: deny.confirm,
				dismiss: deny.cancel,
				label: Option.match(deny.prompt, {onNone: Function.constant('Deny request?'), onSome: prompt => prompt.label}),
				message: 'Their request for access is declined.',
				open: Option.isSome(deny.prompt),
				pending: false,
				pendingLabel: 'Denying…'
			})
		)
	)
}
