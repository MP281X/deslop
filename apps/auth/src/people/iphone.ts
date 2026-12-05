import {Array, Boolean, Function, Number, Option, pipe} from 'effect'

import type {View} from 'effect/ui'

import {destructiveConfirmation, sectionRows} from '@deslop/components/components'
import type {Absent} from '@deslop/components/model'
import type {ExpoUi} from '@deslop/components/native/expo-ui'
import {systemText} from '@deslop/components/native/recycled'
import type {Scheme} from '@deslop/components/styles'

import {Mark, firstRequest, waitingLast} from './screen.ts'
import type {AuthRow, Detail, Entry} from './screen.ts'

import type {DirectoryScreen, ListedScreen} from '#identity/screen.ts'
import {marks} from '#identity/shared.ts'
import {SessionRow} from '#sessions/iphone.ts'
import type {Drawing, PhoneHost, PhoneLeaf, PhoneUi} from '#sessions/iphone.ts'

const SECONDARY = {$type: 'foregroundStyle', style: {hierarchical: 'secondary', type: 'hierarchical'}}
const PORTRAITS = {dark: '#2c2c2e', light: '#e5e5ea'}
const COVER = 36
const SESSIONS_HEADING = 'Browser sessions'

// Someone's picture in a circle, or their initial where they have none.
export function Portrait(
	system: ExpoUi,
	scheme: Scheme,
	person: {readonly initial: string; readonly url?: string | Absent},
	size: number
) {
	return system
		.Group<never>()
		.prop('modifiers', [
			{$type: 'frame', height: size, width: size},
			{$type: 'background', style: {color: PORTRAITS[scheme], type: 'color'}},
			{$type: 'clipShape', shape: 'circle'}
		])
		.children(
			Option.match(Option.fromUndefinedOr(person.url), {
				onNone: () =>
					system
						.Text<never>()
						.prop('text', person.initial)
						.prop('modifiers', [{$type: 'font', size: Number.round(size * 0.4, 0), weight: 'bold'}]),
				onSome: url => system.sourceImage<never>(url, [{$type: 'aspectRatio', contentMode: 'fill'}])
			})
		)
}

function Cover(drawing: Drawing, mark: Mark, size: number) {
	return Mark.match(mark, {
		Avatar: avatar => Portrait(drawing.system, drawing.scheme, avatar, size),
		Device: () => Portrait(drawing.system, drawing.scheme, {initial: ''}, size),
		Glyph: glyph =>
			drawing.system
				.Group<never>()
				.prop('modifiers', [
					{$type: 'frame', height: size, width: size},
					{$type: 'background', style: {color: PORTRAITS[drawing.scheme], type: 'color'}},
					{$type: 'clipShape', shape: 'circle'}
				])
				.children(
					drawing.system
						.Image<never>()
						.prop('systemName', glyph.symbol)
						.prop('modifiers', [{$type: 'font', size: size * 0.4}, SECONDARY])
				)
	})
}

// The picture beside a title, sized to its own frame.
export function Leading(drawing: Drawing, mark: Mark, size: number) {
	return drawing.system
		.Host<never>()
		.style({height: size, width: size})
		.children(Cover(drawing, mark, size))
}

// What is not a row: a notice to retry, a line that says there is nothing, or a read still arriving.
function Line(
	drawing: Drawing,
	ui: PhoneUi,
	screen: ListedScreen,
	entry: Exclude<Entry, {kind: 'row'}>,
	clear?: DirectoryScreen['chooseRow']
) {
	if (entry.kind === 'skeleton') return ui.skeleton(drawing.h)
	if (entry.kind === 'empty') {
		return ui.empty(drawing.h, {
			line: entry.text,
			mark: marks.auth,
			...(clear !== undefined &&
				entry.filtered === true && {press: (el, event) => clear(el, event, Function.constant('all'))})
		})
	}
	const target = entry.retry
	if (target === undefined) return ui.notice(drawing.h, entry.text)
	return ui.notice(drawing.h, entry.text, (el, event) => screen.reload(el, event, target))
}

// The people an admin lists: those in, then those waiting for approval, each a section whose rows open the person, swipe to turn a request away and hold to answer it.
export function PeopleRows(drawing: Drawing, screen: DirectoryScreen) {
	return [
		...Array.flatMap(waitingLast(screen.groups), group => {
			const rows = Array.map(group.entries, entry => {
				if (entry.kind !== 'row') return Line(drawing, drawing.list, screen, entry, screen.chooseRow)
				const person = entry.row
				return drawing.list.row(drawing.h, {
					actions: Option.getOrUndefined(
						Option.map(Option.fromUndefinedOr(person.answers), items => ({
							choose: screen.chooseRow,
							items,
							label: person.item.title,
							swipe: `deny:${person.item.id}`
						}))
					),
					active: person.item.id === (screen.selection.id ?? screen.id),
					cover: Cover(
						drawing,
						Boolean.match(person.answers === undefined, {
							onFalse: () => Mark.cases.Glyph.make({symbol: 'clock'}),
							onTrue: () => person.mark
						}),
						COVER
					),
					item: person.item,
					motionKey: person.item.id,
					select: screen.selection.select
				})
			})
			if (group.title === '') return rows
			return sectionRows<PhoneHost, PhoneLeaf, View.Content<never>>(
				drawing.h,
				drawing.list,
				group.title,
				group.title,
				rows
			)
		}),
		...Array.map(screen.accountNotes, note => Line(drawing, drawing.list, screen, note))
	]
}

// A person's sessions and the notices under them, in the list for a member's own and in the detail for an admin's.
export function PersonContent(drawing: Drawing, ui: PhoneUi, screen: ListedScreen, detail: Detail) {
	return [
		...Array.flatMap(detail.groups, group =>
			sectionRows<PhoneHost, PhoneLeaf, View.Content<never>>(
				drawing.h,
				ui,
				group.title,
				Boolean.match(group.title === 'Sessions', {
					onFalse: () => group.title,
					onTrue: Function.constant(SESSIONS_HEADING)
				}),
				Array.map(group.entries, entry => {
					if (entry.kind !== 'row') return Line(drawing, ui, screen, entry)
					return Option.match(Option.fromUndefinedOr(entry.row.session), {
						onNone: () => ui.skeleton(drawing.h),
						onSome: session => SessionRow(drawing, ui, screen, entry.row, session)
					})
				})
			)
		),
		...Array.flatMap(detail.notes, note => {
			if (note.kind === 'row') return []
			return [Line(drawing, ui, screen, note)]
		})
	]
}

// A member's own picture, name and line above their sessions.
export function PersonHeadline(drawing: Drawing, person: AuthRow | Absent) {
	if (person === undefined) return undefined
	return drawing.ui.headline(drawing.h, {
		lead: Leading(drawing, person.mark, 56),
		line: person.item.line,
		title: person.item.title
	})
}

// The question before a waiting person is turned away, as the system's own alert.
export function DenySheet(drawing: Drawing, screen: DirectoryScreen) {
	if (screen.deny?.prompt === undefined) return undefined
	return destructiveConfirmation<PhoneHost, PhoneLeaf>(drawing.h, drawing.ui, {
		action: 'Deny',
		confirm: screen.deny.confirm,
		dismiss: screen.deny.cancel,
		label: screen.deny.prompt.label,
		message: 'Their request for access is declined.',
		open: true,
		pending: false,
		pendingLabel: 'Denying…'
	})
}

// The first request waiting, as a row to open from the top of the list.
export function Request(drawing: Drawing, screen: DirectoryScreen) {
	return pipe(
		firstRequest(screen.groups),
		Option.map(entry =>
			drawing.system
				.Host<never>()
				.key('access-request')
				.prop('matchContentsVertical', true)
				.children(
					screen.selection
						.select(
							drawing.system
								.Stack<never>()
								.prop('spacing', 10)
								.prop('modifiers', [{$type: 'contentShape', shape: 'rectangle'}, {$type: 'onTapGesture'}]),
							'globalEvent',
							entry.row.item.id
						)
						.children(
							drawing.system
								.Column<never>()
								.prop('alignment', 'leading')
								.prop('spacing', 2)
								.children(
									systemText<never>(drawing.system, 'Waiting for approval', 'headline'),
									drawing.system
										.Text<never>()
										.prop('text', 'Review request')
										.prop('modifiers', [{$type: 'font', textStyle: 'subheadline'}, SECONDARY])
								),
							drawing.system.Spacer<never>(),
							drawing.system
								.Image<never>()
								.prop('systemName', 'chevron.right')
								.prop('modifiers', [{$type: 'font', textStyle: 'footnote', weight: 'semibold'}, SECONDARY])
						)
				)
		),
		Option.getOrUndefined
	)
}
