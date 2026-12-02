import {Array, Boolean, Filter, Function, Option, String, pipe} from 'effect'

import type {Selection, SheetOptions, ToolbarOptions} from '@deslop/components/model'
import {workspace} from '@deslop/components/shell'
import {colors, styles} from '@deslop/components/styles'

import type {AuthUi, Kind} from '#view'

import {Mark, peopleCommands, withoutColdPlaceholders} from './screen.ts'
import type {AuthRow, Detail, Entry, Group} from './screen.ts'

import {browserMarks} from '#sessions/screen.ts'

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

function cover<H, C, S>(host: H, ui: AuthUi<H, C, S>, mark: Mark, size: number, waiting = false) {
	if (Mark.isAnyOf(['Glyph'])(mark)) return ui.chip(host, {size, symbol: mark.symbol})
	if (Mark.isAnyOf(['Device'])(mark)) return ui.chip(host, {image: {pixel: false, source: DEVICES[mark.device]}, size})
	return ui.avatar(host, mark, size, waiting)
}

const rows = {
	session<H, C, S>(
		host: H,
		ui: AuthUi<H, C, S>,
		row: AuthRow,
		session: NonNullable<AuthRow['session']>,
		compact: boolean
	) {
		const current = row.current === true
		return ui.device(
			host,
			row.item.id,
			session,
			current,
			() => {
				const drawing = Boolean.match(compact, {
					onFalse: () => ({cover: cover(host, ui, row.mark, 36), item: row.item}),
					onTrue: () => ({
						cover: pipe(
							session.browser,
							Option.liftPredicate(name => name === 'Chrome' || name === 'Safari'),
							Option.match({
								onNone: () => cover(host, ui, row.mark, 24),
								onSome: name => ui.image(host, {pixel: false, size: 24, source: browserMarks[name]})
							})
						),
						item: {
							id: row.item.id,
							line: Boolean.match(session.device === 'Browser', {
								onFalse: () => session.device,
								onTrue: Function.constant('')
							}),
							title: session.browser,
							trailing: pipe(
								[current && 'This browser', session.activity],
								Array.filter(String.isString),
								Array.join(' · ')
							)
						}
					})
				})
				return ui.row(host, {active: false, ...drawing})
			},
			compact
		)
	},

	person<H, C, S>(host: H, ui: AuthUi<H, C, S>, row: AuthRow, compact: boolean, listed?: Listed) {
		const waiting = compact && listed !== undefined && row.answers !== undefined
		function draw(leading: Mark, size: number, value: AuthRow['item'], menu = false) {
			return ui.row(host, {
				active: row.item.id === listed?.selection.id,
				cover: cover(host, ui, leading, size, waiting),
				item: value,
				...(waiting && {lineTone: 'warning' as const}),
				...(menu &&
					listed !== undefined &&
					row.answers !== undefined && {actions: {choose: listed.choose, items: row.answers}}),
				...(listed !== undefined && {select: listed.selection.select})
			})
		}
		if (compact && listed !== undefined) {
			const person = draw(row.mark, 24, {
				id: row.item.id,
				line: Boolean.match(row.answers === undefined, {
					onFalse: () => row.item.trailing ?? '',
					onTrue: Function.constant('')
				}),
				title: row.item.title
			})
			if (row.answers === undefined) return person
			return ui.rowWithAction(
				host,
				row.item.id,
				person,
				ui.view(
					host,
					{style: {alignItems: 'center', flexDirection: 'row', flexShrink: 0, gap: 5, paddingRight: 8}},
					pipe(
						row.answers,
						Array.reverse,
						Array.map(answer =>
							ui.requestAction(
								host,
								{...answer, label: String.replace(answer.label, /^Deny /u, 'Discard ')},
								(el, event) => listed.choose(el, event, () => answer.id)
							)
						)
					)
				)
			)
		}
		if (listed !== undefined && ui.mark === undefined && row.answers !== undefined) {
			return ui.view(
				host,
				{key: row.item.id, style: {backgroundColor: colors.raised, borderRadius: 16, gap: 8, padding: 12}},
				[
					draw(row.mark, 40, {...row.item, problem: undefined, title: `${row.item.title} wants access`}),
					ui.view(
						host,
						{style: {display: 'flex', flexDirection: 'row', gap: 8}},
						Array.map(row.answers, answer =>
							ui.button(host, {
								destructive: answer.destructive,
								disabled: answer.disabled,
								label: Boolean.match(answer.destructive === true, {
									onFalse: Function.constant('Approve'),
									onTrue: Function.constant('Deny')
								}),
								press: (el, event) => listed.choose(el, event, () => answer.id)
							})
						)
					)
				]
			)
		}
		return draw(
			Boolean.match(row.answers !== undefined, {
				onFalse: () => row.mark,
				onTrue: () => Mark.cases.Glyph.make({symbol: 'clock'})
			}),
			36,
			row.item,
			true
		)
	}
}

// A row, a row-shaped skeleton or a notice, in the list or the detail.
export function entryView<H, C, S>(
	host: H,
	ui: AuthUi<H, C, S>,
	entry: Entry,
	reload: Kind<'directory'>['reload'],
	listed?: Listed,
	compact = false
) {
	if (entry.kind === 'row') {
		if (entry.row.session !== undefined) return rows.session(host, ui, entry.row, entry.row.session, compact)
		return rows.person(host, ui, entry.row, compact, listed)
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
	listed?: Listed,
	compact = false
) {
	const content = ui.view(
		host,
		{key: group.title, style: {overflowWrap: 'anywhere'}},
		Array.map(group.entries, entry => entryView(host, ui, entry, reload, listed, compact))
	)
	if (compact) return content
	if (group.title === 'Sessions' && ui.sessionsHeading !== undefined) {
		return ui.view(host, {key: group.title, style: {gap: 8}}, [ui.sessionsHeading(), content])
	}
	return ui.section(host, group.title, content)
}

// A person's headline, the cards under it and the notices below them; `inset` pads the headline where the pane has no padding of its own.
export function detailView<H, C, S>(
	host: H,
	ui: AuthUi<H, C, S>,
	detail: Detail,
	reload: Kind<'directory'>['reload'],
	options: {cold?: boolean; compact?: boolean; inset?: number; showPerson?: boolean} = {}
) {
	const inset = options.inset ?? 0
	const shown = withoutColdPlaceholders(detail, options.cold === true)
	return [
		...pipe(
			detail.person,
			Option.fromUndefinedOr,
			Option.filter(Function.constant(options.showPerson !== false)),
			Array.fromOption,
			Array.map(person =>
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
			)
		),
		...Array.map(shown.groups, group => groupView(host, ui, group, reload, undefined, options.compact)),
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
export function directoryOptions<H, C, S>(
	host: H,
	screen: Kind<'directory'>,
	ui: AuthUi<H, C, S>,
	compact: boolean
): Parameters<typeof workspace<H, C, S>>[3] {
	const groups: readonly Group[] = Boolean.match(compact || ui.mark === undefined, {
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
		Option.flatMap(group => Array.findFirst(group.entries, entry => entry.kind === 'row')),
		Option.filter(() => !compact)
	)
	return {
		detail: Option.match(Option.fromUndefinedOr(screen.detail), {
			onNone: () => {
				if (!screen.loading || screen.selection.id === undefined) return undefined
				return {state: {state: 'loading'}} as const
			},
			onSome: detail => ({
				content: detailView(host, ui, detail, screen.reload, {
					cold: ui.hideColdPerson === true && screen.loading,
					compact,
					showPerson: !compact && (ui.mark !== undefined || detail.person?.item.id !== screen.id)
				}),
				state: {state: 'ready'},
				toolbar: {actions: screen.detailToolbar, choose: screen.toolbar.choose}
			})
		}),
		list: {
			...authTitle(host, ui),
			...(ui.mark !== undefined && {commands: peopleCommands(groups, screen.selection.select)}),
			rows: (active, wide) => [
				...Array.map(groups, group =>
					groupView(
						host,
						ui,
						group,
						screen.reload,
						{choose: screen.chooseRow, selection: {id: active, select: screen.selection.select}},
						compact
					)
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
	}
}

export function directory<H, C, S>(host: H, screen: Kind<'directory'>, ui: AuthUi<H, C, S>, compact: boolean) {
	return workspace(host, ui, screen, directoryOptions(host, screen, ui, compact))
}
