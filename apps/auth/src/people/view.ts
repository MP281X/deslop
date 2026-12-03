import {Array, Boolean, Filter, Function, Option, pipe} from 'effect'

import type {Selection, SheetOptions, ToolbarOptions} from '@deslop/components/model'
import {workspace} from '@deslop/components/shell'
import {colors, styles} from '@deslop/components/styles'

import type {AuthUi, Kind} from '#view'

import {Mark} from './screen.ts'
import type {Detail, Entry, Group} from './screen.ts'

const DEVICES = {
	computer:
		'data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHdpZHRoPSIyNCIgaGVpZ2h0PSIyNCIgdmlld0JveD0iMCAwIDI0IDI0IiBmaWxsPSJub25lIiBzdHJva2U9ImJsYWNrIiBzdHJva2Utd2lkdGg9IjEuNyIgc3Ryb2tlLWxpbmVjYXA9InJvdW5kIiBzdHJva2UtbGluZWpvaW49InJvdW5kIj48cGF0aCBkPSJNNCA1aDE2djEySDR6IE0yIDIwaDIwIi8+PC9zdmc+',
	phone:
		'data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHdpZHRoPSIyNCIgaGVpZ2h0PSIyNCIgdmlld0JveD0iMCAwIDI0IDI0IiBmaWxsPSJub25lIiBzdHJva2U9ImJsYWNrIiBzdHJva2Utd2lkdGg9IjEuNyIgc3Ryb2tlLWxpbmVjYXA9InJvdW5kIiBzdHJva2UtbGluZWpvaW49InJvdW5kIj48cGF0aCBkPSJNOCAzaDhxMSAwIDEgMXYxNnEwIDEtMSAxSDhxLTEgMC0xLTFWNHEwLTEgMS0xeiBNMTEgMThoMiIvPjwvc3ZnPg=='
} as const

// The people list's row, with what each row opens or answers with.
export type Listed = {choose: ToolbarOptions['choose']; selection: Omit<Selection, 'back'>}

// A person's picture is round, the shape of their GitHub avatar.
export function avatarStyle(size: number) {
	return {
		alignItems: 'center',
		backgroundColor: colors.control,
		borderRadius: size / 2,
		display: 'flex',
		flexShrink: 0,
		height: size,
		justifyContent: 'center',
		overflow: 'hidden',
		position: 'relative',
		width: size
	} as const
}

function cover<H, C, S>(host: H, ui: AuthUi<H, C, S>, mark: Mark, size: number) {
	if (Mark.isAnyOf(['Glyph'])(mark)) return ui.chip(host, {size, symbol: mark.symbol})
	if (Mark.isAnyOf(['Device'])(mark)) return ui.chip(host, {image: {pixel: false, source: DEVICES[mark.device]}, size})
	return ui.avatar(host, mark, size)
}

// A row, a row-shaped skeleton or a notice, in the list or the detail.
export function entryView<H, C, S>(
	host: H,
	ui: AuthUi<H, C, S>,
	entry: Entry,
	reload: Kind<'directory'>['reload'],
	listed?: Listed
) {
	if (entry.kind === 'row') {
		if (entry.row.session !== undefined) {
			return ui.device(host, entry.row.item.id, entry.row.session, entry.row.current === true, () =>
				ui.row(host, {active: false, cover: cover(host, ui, entry.row.mark, 36), item: entry.row.item})
			)
		}
		if (listed !== undefined && ui.mark === undefined && entry.row.answers !== undefined) {
			const row = ui.row(host, {
				active: entry.row.item.id === listed.selection.id,
				cover: cover(host, ui, entry.row.mark, 40),
				item: {...entry.row.item, problem: undefined, title: `${entry.row.item.title} wants access`},
				select: listed.selection.select
			})
			return ui.view(
				host,
				{key: entry.row.item.id, style: {backgroundColor: colors.raised, borderRadius: 16, gap: 8, padding: 12}},
				[
					row,
					ui.view(
						host,
						{style: {display: 'flex', flexDirection: 'row', gap: 8}},
						Array.map(entry.row.answers, item =>
							ui.button(host, {
								destructive: item.destructive,
								disabled: item.disabled,
								label: Boolean.match(item.destructive === true, {
									onFalse: Function.constant('Approve'),
									onTrue: Function.constant('Deny')
								}),
								press: (el, event) => listed.choose(el, event, () => item.id)
							})
						)
					)
				]
			)
		}
		const mark = Boolean.match(entry.row.answers !== undefined, {
			onFalse: () => entry.row.mark,
			onTrue: () => Mark.cases.Glyph.make({symbol: 'clock'})
		})
		return ui.row(host, {
			active: entry.row.item.id === listed?.selection.id,
			cover: cover(host, ui, mark, 36),
			item: entry.row.item,
			...(listed !== undefined &&
				entry.row.answers !== undefined && {actions: {choose: listed.choose, items: entry.row.answers}}),
			...(listed !== undefined && {select: listed.selection.select})
		})
	}
	if (entry.kind === 'skeleton') {
		function bar(width: number | `${number}%`, height: number, borderRadius = 4) {
			return ui.view(
				host,
				{decorative: true, style: {backgroundColor: styles.control.backgroundColor, borderRadius, height, width}},
				[]
			)
		}
		return ui.view(host, {decorative: true, key: entry.id, style: styles.row}, [
			bar(36, 36, 9),
			ui.view(host, {style: {...styles.lead, gap: 6}}, [bar('58%', 12), bar('36%', 10)]),
			bar(30, 8)
		])
	}
	if (entry.kind === 'empty') {
		if (entry.filtered === true && listed !== undefined) {
			return ui.view(host, {style: styles.rows}, [
				ui.notice(host, entry.text),
				ui.button(host, {
					label: 'Clear filter',
					press: (el, event) => listed.choose(el, event, Function.constant('all'))
				})
			])
		}
		return Boolean.match(ui.mark === undefined, {
			onFalse: () => ui.notice(host, entry.text),
			onTrue: () => ui.empty(host, {line: entry.text, mark: ''})
		})
	}
	const target = entry.retry
	if (target === undefined) return ui.notice(host, entry.text)
	return ui.notice(host, entry.text, (element, event) => reload(element, event, target))
}

// A titled card of entries; entries without a title sit in a card of their own.
function groupView<H, C, S>(
	host: H,
	ui: AuthUi<H, C, S>,
	group: Group,
	reload: Kind<'directory'>['reload'],
	listed?: Listed
) {
	const title = Boolean.match(ui.mark === undefined && group.title === 'Sessions', {
		onFalse: () => group.title,
		onTrue: Function.constant('Devices')
	})
	return ui.section(
		host,
		title,
		ui.view(
			host,
			{key: group.title, style: {overflowWrap: 'anywhere'}},
			Array.map(group.entries, entry => entryView(host, ui, entry, reload, listed))
		)
	)
}

// A person's headline, the cards under it and the notices below them; `inset` pads the headline where the pane has no padding of its own.
export function detailView<H, C, S>(
	host: H,
	ui: AuthUi<H, C, S>,
	detail: Detail,
	reload: Kind<'directory'>['reload'],
	inset = 0
) {
	return [
		...Array.map(Option.toArray(Option.fromUndefinedOr(detail.person)), person =>
			ui.view(
				host,
				{key: 'headline', style: {paddingBottom: 4, paddingLeft: inset, paddingRight: inset, paddingTop: inset / 2}},
				[
					ui.headline(host, {
						lead: cover(
							host,
							ui,
							person.mark,
							Boolean.match(ui.mark === undefined, {onFalse: Function.constant(56), onTrue: Function.constant(92)})
						),
						line: person.item.line,
						title: person.item.title
					})
				]
			)
		),
		...Array.map(detail.groups, group => groupView(host, ui, group, reload)),
		...Array.map(detail.notes, entry => entryView(host, ui, entry, reload))
	]
}

export function authTitle<H, C, S>(host: H, ui: AuthUi<H, C, S>) {
	return {
		leading: Option.getOrUndefined(
			Option.map(Option.fromUndefinedOr(ui.mark), source => ui.image(host, {pixel: true, size: 22, source}))
		),
		title: 'Auth'
	}
}

// The people beside the person: an admin's whole screen.
export function directory<H, C, S>(host: H, screen: Kind<'directory'>, ui: AuthUi<H, C, S>) {
	const groups: readonly Group[] = Boolean.match(ui.mark === undefined, {
		onFalse: () => screen.groups,
		onTrue: () =>
			Array.flatten(
				Array.partition(
					screen.groups,
					Filter.fromPredicate(group => group.title === 'Waiting')
				)
			)
	})
	const request = pipe(
		groups,
		Array.findFirst(group => group.title === 'Waiting'),
		Option.flatMap(group => Array.findFirst(group.entries, entry => entry.kind === 'row'))
	)
	return workspace(host, ui, screen, {
		detail: Option.match(Option.fromUndefinedOr(screen.detail), {
			onNone: () => {
				if (!screen.loading || screen.selection.id === undefined) return undefined
				return {state: {state: 'loading'}} as const
			},
			onSome: detail => ({
				content: detailView(
					host,
					ui,
					Boolean.match(ui.hideColdPerson === true && screen.loading && detail.person === undefined, {
						onFalse: () => detail,
						onTrue: () => ({
							...detail,
							groups: Array.filter(detail.groups, group =>
								Array.some(group.entries, entry => entry.kind !== 'skeleton')
							)
						})
					}),
					screen.reload
				),
				state: {state: 'ready'},
				toolbar: {actions: screen.detailToolbar, choose: screen.toolbar.choose}
			})
		}),
		list: {
			...authTitle(host, ui),
			rows: (active, wide) => [
				...Array.map(groups, group =>
					groupView(host, ui, group, screen.reload, {
						choose: screen.chooseRow,
						selection: {id: active, select: screen.selection.select}
					})
				),
				...pipe(
					wide,
					Boolean.match({onFalse: () => screen.accountNotes, onTrue: () => []}),
					Array.map(entry => entryView(host, ui, entry, screen.reload))
				)
			],
			state: {
				state: Boolean.match(screen.loading, {
					onFalse: Function.constant('ready'),
					onTrue: Function.constant('loading')
				})
			},
			toolbar: screen.toolbar,
			top: Option.getOrUndefined(
				Option.map(request, entry =>
					ui.section(
						host,
						'Access request',
						ui.row(host, {
							active: false,
							chevron: 'right',
							item: {id: 'access-request', line: 'Review request', title: 'Waiting for approval'},
							select: (el, event) => screen.selection.select(el, event, entry.row.item.id)
						})
					)
				)
			)
		},
		sheet: Option.getOrUndefined(
			Option.flatMap(Option.fromUndefinedOr(screen.deny), deny =>
				Option.map(
					Option.fromUndefinedOr(deny.prompt),
					prompt =>
						({
							actions: [
								ui.button(host, {label: 'Cancel', press: deny.cancel}),
								ui.button(host, {destructive: true, label: 'Deny', press: deny.confirm})
							],
							...(ui.mark === undefined && {
								confirmation: {action: 'Deny', confirm: deny.confirm, message: 'Their request for access is declined.'}
							}),
							body: ui.view(host, {style: {display: 'flex', flexDirection: 'column', gap: 8}}, [
								ui.paragraph(host, 'Their request for access is declined.')
							]),
							dismiss: deny.cancel,
							height: ui.regularSheetHeight,
							label: prompt.label,
							open: true
						}) satisfies SheetOptions<C>
				)
			)
		)
	})
}
