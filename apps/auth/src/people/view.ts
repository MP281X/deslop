import {Array, Boolean, Filter, Function, Option, pipe} from 'effect'

import type {Selection, SheetOptions, ToolbarOptions} from '@deslop/components/model'
import {workspace} from '@deslop/components/shell'
import {colors, styles} from '@deslop/components/styles'

import type {AuthUi, Kind} from '#view'

import {Mark} from './screen.ts'
import type {Detail, Entry, Group} from './screen.ts'

// Device marks, sized for 3× displays, each in a neutral chip.
const DEVICES = {
	android:
		'data:image/png;base64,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',
	apple:
		'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAADEAAAA8CAQAAABlC5pJAAADjUlEQVRYw7WYS2xUVRjHf/e2pdMSKD6DtlEplbCqaUOiCfERNJgKiWFjND4SGmLUuDAxhg3GTWNMWBuCgq8YF2CU0AVFS/DRkFAjILIAKVGQtgq2Nhb6mtKfi2k7c2emoO2Z/13MvZMv93e+75zz/04uzFtmrlW+4WEvu32uuPL5A4A6WnmWesqBqvkPdq4MIlvsNqu20IAyX/RSDuCam0NnsNkhczVgc1jEQ/aZVKeLQwJusjMPkHaLQXPY4kQeostbQyJq/C4P8LcbwubwsMMJwLjbLAuL2JoAjLnd6oAAED/IAfT7ulVBAWCZ+2ZnYI9rjWTGreZSUY8qFh5lfqb4mTou8yMH+YGx3GjzY4s+ZcOWUkcty4gY5DwXGZ0NSVHJGOPTT0uoZxW1LCbNABfooZeJ5IujAkA5zTzJI6ykhgogzQCn+IoOznAtJzjFfbTwKKtZNluLUS5xjP0c4M8i45+uaKO7vGwxXfQTN1lrpVWutNV2/7K40nb7vKmC+RErbPWc19OYp+3wkOed9Poa8T3vSEDElG95xZBqt85EBm86FhSgutdbsojn8mwhjPp9cAaw2l9KAPjJ9WbWmuXuKAHgqI3T0y2uSXThMDpt88x6iol4itv+n1PdUMNs49jM1otZzvrAAPic/dm9HbOGhsCAAXYykTWPmLVUB0Z0cTzXnWKaCt1qQZJDGa/NIlYEzmGEk8k/4uCr6R/6k2WJg8/EeE77mkZUBEYUdKKYycCAqvy6xPlpLVhLqU12u5ihwIgUTflZ9AdGRDxG4vgWcy4wAh7g/mQWp5gKjKjhVXLOuTEnGAmexwZeyDn2ebdnStDzem3JtqS+fE8Jojt5l42Z419Mmm8JfH4HYAW7eI0lEAmNdAY3w4zSdLA7AlPsZWNJEAC9MTDGl8GdKqvDMQAHOVsiwBCfxhBBL3tKMuXwPV3x9O1n/FYCwCgfcjUGiOAsHwU3EviGr2fvxTqPB97hQz6eqL74jFcDAqbcYUU+otKdTgVDnLS+YAWJd3k0WJE2FV2i4jr/CACY9G3L50JEvuLIghH7vHnObSZW+o7pBQGO2JALyPsGEuE4baR4mUUF/Cn66OF3rrCI22ngnqLfZo/wEj032C9itVvtT4xs0HZbvdfq6W/MFS73Cd/3QmINDvux9f4XLxIj1/mFg06Z9ld3u97FUnCV2WSb3Q466iUP+HRmCEn9C+kW3wd3T5HPAAAAAElFTkSuQmCC',
	browser:
		'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAADwAAAA8AQAAAAASh+TfAAAAAnRSTlMAAHaTzTgAAAAPSURBVCjPY2AYBaMAOwAAAhwAATv0so4AAAAASUVORK5CYII=',
	linux:
		'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAADQAAAA8CAQAAACDIlENAAADB0lEQVRYw93YS0hUURjA8f84zsMZ369RKamscOypkgsLgxBrUdCyRYuohVAUSbuWQdTW1kERrdpEi1pZLoqB0sDAbCgGQSvLMSRznBmbuaeF6cy165xzH276zmaY83F+9557+e53rwsz4ecQx2mnGR+LRBniKd9NraAUu7lHHA2xNlK8pNdpZi9v8ojcmOaEk0wZjw0ZgWCUrc5Bp1naENK4Jl+gSIlxcZKSArOnKHMGqmB/wfkw25yBqmkoOF/FTmegMkoLznvkt4MaVIRLktHoDCQQkgyfM1CGrCTD7Qy0SEKSIdtaRShJUpKhOQNp8oWcgYIEJBk1ss1Tg0JUSTLCsgw1aA/lkoxWuuxDxfRK76og5wuUXcXoZGbDR0RuJDhrj/FyV4ERCKKSGi+JMywoQoJn1Fnfto/KjEBjUF71jCLEkAlm5UpdMM+4ua1rrtRGjINmoT5+mGYEgkcEzTC1DFtiBEnOmYEGyFiEBG9pUmV28MEyI8hyRRW6boMRCCLSMgxAI+9sQgn69EsaF9UewmYup0EEOCqHXPThsQlBu75GGEHVdNhmYIu+6TSCGtRvzgLhxy+D6iUNsFqsa2iMII+8HVSIBZZk0Jw+xWJE+SWDPvPFNpNlWL51s7xw4HyGVNI6mLZVFzJcVT2iy6RsQCPqvUMVr2xAN8zscj/LFpm4rGvVRzlPLEL3jSpl8T//uKhkG22EqTdzXGuRIkIJGcT6ZfN/N9DNMbrYTqXl6iCYZ5IRnhNhBoN331ZuMk7a5gMvN9JMcIs2/euBl35iFno42dCY5FJ+Fb9IwnFkdSQZWGUqeb1pjEAwRs1KrUsTt3jh1SJOevXnYSY27Xyi+jZlHw+YdxyZ5yEH1p+gjyMMMk7SoVvgPXfoyXVC+pdgFyHa6aaTXYQIKr6z50IjwSyfGCXCGN8Q+UsbhY86mmmhhWaaqKWCAEHcFOH++0lNoJFFI0uCJX4yx1emiBFjKv/iy6D8eQ8BApRSjhcffrwUAxmWSZFmmQUWSZLgN7JPbf9Z/AGp6ZeIDGhv6AAAAABJRU5ErkJggg==',
	windows:
		'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAADwAAAA8CAMAAAANIilAAAACTFBMVEUAAAAAre8Are8Are8Are8Are8Are8Are8Are8Are8Are8Are8Are8Are8Are8Are8Are8Are8Are8Are8Are8Are8Are8Are8Are8Are8Are8Are8Are8Are8Are8Are8Are8Are8Are8Are8Are8Are8Are8Are8Are8Are8Are8Are8Are8Are8Are8Are8Are8Are8Are8Are8Are8Are8Are8Are8Are8Are8Are8Are8Are8Are8Are8Are8Are8Are8Are8Are8Are8Are8Are8Are8Are8Are8Are8Are8Are8Are8Are8Are8Are8Are8Are8Are8Are8Are8Are8Are8Are8Are8Are8Are8Are8Are8Are8Are8Are8Are8Are8Are8Are8Are8Are8Are8Are8Are8Are8Are8Are8Are8Are8Are8Are8Are8Are8Are8Are8Are8Are8Are8Are8Are8Are8Are8Are8Are8Are8Are8Are8Are8Are8Are8Are8Are8Are8Are8Are8Are8Are8Are8Are8Are8Are8Are8Are8Are8Are8Are8Are8Are8Are8Are8Are8Are8Are8Are8Are8Are8Are8Are8Are8Are8Are8Are8Are8Are8Are8Are8Are8Are8Are8Are8Are8Are8Are8Are8Are8Are8Are8Are8Are8Are8Are8Are8Are8Are8Are8Are8Are8Are8Are8Are8Are8Are8Are8Are9f+etjAAAAw3RSTlMAAAIOJENcbIaw4gYNFD9pk6TG5fwBChw1S1hxl8ns9wMJDx45YY2aqcHj/gUvUGeQwtrf5/QECCA7hHcTshJAVHWhzdO0C1p7h9X1+/3Ab5jEy+Dy+vn4Hfao6+nh3dvY1tTR0M7MyMW/vr28u1VXVlNSUT4wREE9Ojg2MzEuLSsqKCclIyEfGxoZFxYVoqempaOgdhBzcG5ta2poZmVkY2Jg5oKM6EiKue1OrMrvIkaL3PCAtdIpQn+q1xhJm7MmX6v0FA57AAACRUlEQVRIx2NgIBUwMjIxs7CysXNwcpGki5uHl4WPX0CQU0hY5DAQEKdNVExcQlJKWkaWS1hO/jAcELBLQVFJWUVVTV1DU0v7MAbAqU1HlFFXT9/A0MjYxBSLPiyaGRkZzcyVLCxVrQSsbRhtD2vj0oaqGWiVHYuEvYOjk7OLkTDQLk1xRtfDBAADI5OZm7iEu4enDKeXt4+IL8wuP2I0+wcEBrkEh2C4jyjNPji8RZRmXEFClGZfHBJEBRhFmkUGTLMPJZpDB0xz2IBpDschYUiR5ggiNMsPmObIAdPsPbg0a/se1oxgjAqJjjER1oo1jos3SkhMcklOSU0Lkk0Xygg01MzMys7JZciTygeCAiDIgwOHwqLiEkXG0rJyvgrLyqpqiZra0rr6hsam5haW1jaL9gjxjs6u7p5eYIFNcj2JAH39EyZMnDhRUHDSpEl9fX1OTk6TQaBvylRGvWnT/f1nzJjJzj5r1uzZ/Pxz5ujrz503b/78BQsWLlRVXbQIZ5bM7GDk1A4LhwB5CIiEAm8IMMUZz1mdFCSSEam5gwLNmaOaSdPsN3CaiakxBp9mompJeUo0Jy8OJ19zM+vsJUud/JaF+ohok6wZ1FoWFeusq1y+cMXK5MTgVSIkaUb0WnTEeupWW6sFrFm7jkTNSB0LpfVVG/jcGDduihPeLEKSZoQp3MydtQ5bZPq2bjMlWTO8/8C7fYee6s5du7VM1oVpk6QZZgaT4tQ9jXun7Zu4P32ZNoma4YYoTD2w4eAsq0OxQBMAVnY1JFsyt+MAAAAASUVORK5CYII='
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
		if (ui.device !== undefined && entry.row.session !== undefined) {
			return ui.device(
				host,
				entry.row.item.id,
				entry.row.session.address,
				entry.row.session.device,
				entry.row.current === true
			)
		}
		if (listed !== undefined && ui.device !== undefined && entry.row.answers !== undefined) {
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
		const row = ui.row(host, {
			active: entry.row.item.id === listed?.selection.id,
			cover: cover(host, ui, mark, 36),
			item: entry.row.item,
			...(listed !== undefined &&
				entry.row.answers !== undefined && {actions: {choose: listed.choose, items: entry.row.answers}}),
			...(listed !== undefined && {select: listed.selection.select}),
			...(entry.row.current === true &&
				entry.row.item.trailing !== undefined && {
					trailing: ui.view(
						host,
						{style: {alignItems: 'flex-end', display: 'flex', flexDirection: 'column', flexShrink: 0, gap: 2}},
						[
							ui.view(host, {style: {...styles.chip, borderRadius: 9, paddingInline: 6}}, [
								ui.text(host, {...styles.line, color: colors.ink, fontSize: 12, fontWeight: '600'}, 'This device')
							]),
							ui.text(host, styles.figure, entry.row.item.trailing)
						]
					)
				})
		})

		return Boolean.match(entry.row.current === true, {
			onFalse: () => row,
			onTrue: () => ui.view(host, {key: entry.row.item.id, style: {overflowWrap: 'anywhere'}}, [row])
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
		return Boolean.match(ui.device !== undefined, {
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
	const title = Boolean.match(ui.device !== undefined && group.title === 'Sessions', {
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
							Boolean.match(ui.device !== undefined, {onFalse: Function.constant(56), onTrue: Function.constant(92)})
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
	const groups = Boolean.match(ui.device !== undefined, {
		onFalse: () => screen.groups,
		onTrue: () =>
			Array.flatten(
				Array.partition(
					screen.groups,
					Filter.fromPredicate(group => group.title === 'Waiting')
				)
			)
	})
	return workspace(host, ui, screen, {
		detail: Option.match(Option.fromUndefinedOr(screen.detail), {
			onNone: () => {
				if (!screen.loading || screen.selection.id === undefined) return undefined
				return {state: {state: 'loading'}} as const
			},
			onSome: detail => ({
				content: detailView(host, ui, detail, screen.reload),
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
			toolbar: screen.toolbar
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
							...(ui.device !== undefined && {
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
