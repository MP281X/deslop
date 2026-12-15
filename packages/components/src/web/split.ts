import './split.css'

import {Array, Function, HashSet, Number, Option, Predicate, String, Struct, pipe} from 'effect'

import type {View} from 'effect/ui'
import type {Html} from 'effect/ui/html'
import {Button} from 'effect/ui/kit'

import {Menu, narrowOverflow, readNotice, webLabel} from './controls.ts'
import {RoveRows, RoveSegments} from './focus.ts'
import {ROW_OPEN, RowLink} from './menu.ts'
import {MirrorChart} from './mirror.ts'
import type {MirrorOptions} from './mirror.ts'
import {DetailDrawn, KeepPlace, skeleton} from './place.ts'
import {meter} from './row.ts'
import {ICON_SIZE, Icon} from './style.ts'

import {APP_NAMES, APP_TITLES} from '#src/shared/apps.gen.ts'
import {countFormat, rangeLabel} from '#src/shared/format.ts'
import {Control, checkedActions} from '#src/shared/model.ts'
import type {Press, SymbolName, ToolbarOptions} from '#src/shared/model.ts'
import {PaneRead} from '#src/shared/panes.ts'
import {drawsChart} from '#src/shared/slots.ts'
import {colors} from '#src/shared/tokens.ts'
import {container, muted, shrinks, statusMessage, wraps} from '#src/web/styles.ts'

const SIDEBAR = 'split-apps'

export type ColumnOptions<M> = {
	// The title is an identifier, drawn in mono, such as an operation's name.
	readonly code?: boolean | undefined
	// The title where the sidebar's pages are hidden, folded and on the rail, such as the app's name over a page's own title; the subtitle goes with the wide title.
	readonly compactTitle?: string | undefined
	readonly content: () => View.Input<M>
	// Controls at the end of the column's header, such as the range or the account menu.
	readonly controls?: View.Input<M>
	// A mark before the title, such as the open item's or the app's icon. The title names it, so VoiceOver skips it.
	readonly lead?: View.Input<M> | undefined
	readonly read: PaneRead
	// The column's search field, from `searchField`: before the controls while the header has room, on its own line under the title when it does not.
	readonly search?: View.Input<M>
	// The open item's state beside its title, from `Row.State`, such as Online or Failing.
	readonly status?: View.Input<M> | undefined
	readonly subtitle?: string | undefined
	readonly title: string
	// What the column draws while its read loads, when it has more than rows to wait for: its static controls and what it already holds, with bones only where data is still on its way. Drawn in the content's own place, so the controls keep focus when the read lands.
	readonly waiting?: (() => View.Input<M>) | undefined
}

// The list's address, and the press that returns to it in place.
export type Back = {readonly href: string; readonly press: Press}

// A page of the current app, listed under it in the sidebar.
export type NavPage = {
	readonly count: Option.Option<number>
	readonly current: boolean
	readonly href: string
	readonly label: string
	// A picture before the label, such as a series' cover.
	readonly mark: Option.Option<string>
	// Opens the page in place on a plain click, as a row link does; without it the link loads the page.
	readonly press: Option.Option<Press>
	// The page's part of the busiest page, drawn as a short bar before its count, such as a tag's saves.
	readonly share: Option.Option<number>
}

// Another app's address: this page's host with its first label swapped, as `scope.example.com` from `deploy.example.com`. A host without a parent domain, such as a local preview, reaches no other app.
function appOrigin(app: string, current: string) {
	if (app === current) return Option.some('')
	if (!String.startsWith(location.hostname, `${current}.`)) return Option.none()
	return Option.some(`${location.protocol}//${app}.${String.slice(location.host, Number.increment(current.length))}`)
}

function column<M>(
	h: Html.H<M>,
	pane: ColumnOptions<M>,
	place: {readonly back: Option.Option<Back>; readonly contentKey: string; readonly name: string; readonly retry: Press}
) {
	const heading = String.isEmpty(pane.title) ? undefined : `split-title-${place.name}`
	return h.section
		.key(place.name)
		.class('split-column')
		.style({...shrinks, flexDirection: 'column', minHeight: '0'})
		.attrs({
			'aria-busy': PaneRead.is('Loading')(pane.read) ? 'true' : undefined,
			'aria-labelledby': heading,
			'data-pane': place.name
		})
		.children(
			h.header
				.class('split-head')
				.style(container)
				.children(
					place.name === 'list' &&
						h.button
							.key('switch')
							.class('split-switch')
							.attrs({'aria-label': 'Apps', popovertarget: SIDEBAR, type: 'button'})
							.children(h.img.attrs({alt: '', height: '32', src: '/icon', width: '32'}), Icon(h, 'chevron.down', 12)),
					Option.getOrUndefined(
						Option.map(place.back, back =>
							back.press(
								RowLink(h, Option.some(back.href))
									.class('split-back')
									.attr('data-back', '')
									.attr('aria-label', 'Back')
									.children(Icon(h, 'chevron.left', 16)),
								ROW_OPEN
							)
						)
					),
					Predicate.isNotUndefined(pane.lead) &&
						h.span.class('split-lead').attr('aria-hidden', 'true').children(pane.lead),
					Predicate.isNotUndefined(heading) &&
						h.h1
							.attrs({'data-code': pane.code === true ? '' : undefined, id: heading, tabindex: '-1'})
							.children(
								Predicate.isUndefined(pane.compactTitle)
									? pane.title
									: [
											h.span.key('wide').attr('data-wide', '').children(pane.title),
											h.span.key('compact').attr('data-compact', '').children(pane.compactTitle)
										]
							),
					Predicate.isNotUndefined(pane.status) && h.span.class('split-status').children(pane.status),
					Predicate.isNotUndefined(pane.subtitle) &&
						!String.isEmpty(pane.subtitle) &&
						h.span
							.class('split-subtitle')
							.style({...shrinks, ...muted, flex: '1 1 0', textOverflow: 'ellipsis'})
							.children(pane.subtitle),
					pane.search,
					Predicate.isNotUndefined(pane.controls) &&
						h.div
							.class('split-controls')

							.children(pane.controls)
				),
			PaneRead.match(pane.read, {
				Failed: failed =>
					h.div
						.key('problem')
						.class('split-state')
						.style(statusMessage)
						.attr('data-recovery', '')
						.children(
							h.p.attr('role', 'status').children(failed.message),
							failed.retry &&
								place.retry(h.button.class('split-button').attr('type', 'button'), 'click').children('Retry')
						),
				Loading: () =>
					Predicate.isUndefined(pane.waiting)
						? skeleton(h)
						: h.div
								.key(place.contentKey)
								.class('split-content')
								.style({flex: '1', minHeight: '0', overflowY: 'auto', overscrollBehaviorY: 'contain'})
								.attr('data-scroll', '')
								.children(pane.waiting()),
				Ready: () =>
					h.div
						.key(place.contentKey)
						.class('split-content')
						.style({flex: '1', minHeight: '0', overflowY: 'auto', overscrollBehaviorY: 'contain'})
						.attr('data-scroll', '')
						.children(
							// Folded, the list's quiet facts leave the header for a line over its rows.
							place.name === 'list' &&
								Predicate.isNotUndefined(pane.subtitle) &&
								!String.isEmpty(pane.subtitle) &&
								h.p.key('note').class('split-note').children(pane.subtitle),
							// So does the open item's state, so a narrow header keeps its whole title beside its actions.
							Predicate.isNotUndefined(pane.status) && h.p.key('status').class('split-note').children(pane.status),
							pane.content()
						)
			})
		)
}

export function splitPane<M>(
	h: Html.H<M>,
	options: {
		// The app's name in the catalog, such as `deploy`.
		readonly app: string
		// Where Back leads while an item is chosen; none shows the overview alone.
		readonly back: Option.Option<Back>
		// The detail has a default, such as the machine or the chapter in progress, so wherever the list has room the detail draws it beside the list before any item is chosen. Folded, the list stands alone.
		readonly beside?: boolean | undefined
		readonly detail: ColumnOptions<M>
		// A fold retains the element and scroll offset. A different selection starts at the top.
		readonly detailKey: Option.Option<string>
		readonly list: ColumnOptions<M>
		readonly notice?: string | undefined
		// The app's own pages, under its name in the sidebar.
		readonly pages?: readonly NavPage[] | undefined
		readonly retry: Press
	}
) {
	return h.main
		.class('split')
		.attr('data-app', options.app)
		.onMount(KeepPlace({}))
		.attrs({
			'data-beside': options.beside === true ? '' : undefined,
			'data-open': Option.isSome(options.back) ? '' : undefined,
			// The rail has room for app icons only, so the list's title opens the app's pages.
			'data-pages': Array.isReadonlyArrayNonEmpty(options.pages ?? []) ? '' : undefined
		})
		.children(
			Predicate.isNotUndefined(options.notice) && readNotice(h, options.notice),
			// Every app, the current one with its pages under it. Folded, the same list opens from the header as a sheet.
			h.nav
				.key('sidebar')
				.class('split-side')
				.attrs({'aria-label': 'Apps', id: SIDEBAR, popover: 'auto'})
				.children(
					Array.flatMap(APP_NAMES, app => {
						const pages = app === options.app ? (options.pages ?? []) : []
						// The app is the page, or holds the current page.
						const here = Array.some(pages, Struct.get('current')) ? 'true' : 'page'
						return Option.match(appOrigin(app, options.app), {
							onNone: Array.empty,
							onSome: origin => [
								h.a
									.key(app)
									.class('split-nav')
									.attrs({
										'aria-current': app === options.app ? here : undefined,
										href: `${origin}/`,
										title: APP_TITLES[app]
									})
									.children(
										h.img.attrs({alt: '', height: '16', src: `${origin}/icon`, width: '16'}),
										h.span.children(APP_TITLES[app])
									),
								...Array.map(pages, page =>
									Option.match(page.press, {
										onNone: () => h.a.attr('href', page.href),
										onSome: press => press(RowLink(h, Option.some(page.href)), ROW_OPEN)
									})
										.key(`page:${page.href}`)
										.class('split-nav')
										.attrs({'aria-current': page.current ? 'page' : undefined, 'data-page': ''})
										.children(
											Option.getOrUndefined(
												Option.map(page.mark, source =>
													h.img.class('split-nav-mark').attrs({alt: '', height: '16', src: source, width: '12'})
												)
											),
											h.span.children(page.label),
											Option.getOrUndefined(Option.map(page.share, share => meter(h, share).class('split-nav-share'))),
											Option.getOrUndefined(
												Option.map(page.count, count => h.span.class('split-count').children(`${count}`))
											)
										)
								)
							]
						})
					})
				),
			column(h, options.list, {back: Option.none(), contentKey: 'content', name: 'list', retry: options.retry}),
			column(h, options.detail, {
				back: options.back,
				contentKey: Option.match(options.detailKey, {
					onNone: Function.constant('default'),
					onSome: key => `detail:${key}`
				}),
				name: 'detail',
				retry: options.retry
			}).onMount(DetailDrawn({}))
		)
}

export function list<M>(
	h: Html.H<M>,
	options: {readonly columns?: boolean; readonly key: string; readonly rows: View.Input<M>}
) {
	return h.div
		.key(options.key)
		.class('split-list')
		.attr('data-columns', options.columns === true ? '' : undefined)
		.children(options.rows)
}

export type SectionOptions<M> = {
	readonly caption?: string | undefined
	readonly count?: number | undefined
	readonly trailing?: View.Input<M>
}

function sectionOf<M>(h: Html.H<M>, key: string, title: string, body: View.Input<M>, options: SectionOptions<M>) {
	return h.div
		.key(key)
		.class('split-section')
		.attr('data-slot', 'section')
		.children(
			!String.isEmpty(title) &&
				h.h2
					.attr('data-slot', 'heading')
					.children(
						h.span.children(title),
						Predicate.isNotUndefined(options.count) &&
							h.span.class('split-count').children(countFormat.format(options.count)),
						Predicate.isNotUndefined(options.caption) && h.span.class('split-count').children(options.caption),
						Predicate.isNotUndefined(options.trailing) && h.span.class('split-trailing').children(options.trailing)
					),
			body
		)
}

// Rows the arrow keys move through with one Tab stop, such as a section's or an open group's inside a row.
export function rowList<M>(h: Html.H<M>) {
	return h.div.attr('role', 'list').onMount(RoveRows({}))
}

// A group of rows under its name, its count, a caption that reads its marks, such as per 1 h, and, at its end, what holds for all of it, such as All passing; a hairline parts it from the group before. Its rows are a list the arrow keys move through.
export function section<M>(
	h: Html.H<M>,
	key: string,
	title: string,
	rows: View.Input<M>,
	options: SectionOptions<M> = {}
) {
	return sectionOf(h, key, title, rowList(h).children(rows), options)
}

// A group that holds one figure instead of rows, such as a chart, a waterfall or a passage, under the same heading; it is no list, so VoiceOver reads the figure as itself.
export function figureSection<M>(
	h: Html.H<M>,
	key: string,
	title: string,
	figure: View.Input<M>,
	options: SectionOptions<M> = {}
) {
	return sectionOf(h, key, title, h.div.children(figure), options)
}

// A chart's key at its heading's end: a square of each series' colour beside its quiet name, such as passed and failed.
export function legend<M>(h: Html.H<M>, series: readonly {readonly color: string; readonly label: string}[]) {
	return h.span
		.class('split-legend')
		.children(
			Array.map(series, item => h.span.key(item.label).children(h.i.style({background: item.color}), item.label))
		)
}

// A sheet's primary action, the one control filled in ink, can submit a named form or run an independent command.
export function PrimaryButton<M>(h: Html.H<M>, options: {readonly disabled?: boolean; readonly form?: string}) {
	return Button(h, {
		props: {disabled: options.disabled === true, type: Predicate.isUndefined(options.form) ? 'button' : 'submit'}
	})
		.class('split-button')
		.attrs({'data-prominent': '', form: options.form})
}

// One segment: a word, or a symbol that its label names.
export type SegmentOptions = {readonly id: string; readonly label: string; readonly symbol?: SymbolName}

// A segmented control: every choice a segment, the chosen one pressed. A choice drawn as a symbol carries its name for VoiceOver and the pointer.
export function segments<M>(
	h: Html.H<M>,
	options: {
		readonly choices: readonly SegmentOptions[]
		readonly choose: ToolbarOptions['choose']
		readonly label: string
		readonly lead?: SymbolName
		readonly selected: string
	}
) {
	return h.div
		.class('split-segments')
		.attrs({'aria-label': options.label, role: 'group'})
		.onMount(RoveSegments({}))
		.children(
			// The symbol sits in its own box, so a narrow header can drop it and give its width to the segments.
			Predicate.isNotUndefined(options.lead) && h.span.key('lead').children(Icon(h, options.lead, 14)),
			Array.map(options.choices, choice =>
				options.choose(
					h.button
						.key(choice.id)
						.attrs({
							'aria-label': Predicate.isUndefined(choice.symbol) ? undefined : choice.label,
							'aria-pressed': choice.id === options.selected ? 'true' : 'false',
							'data-symbol': Predicate.isUndefined(choice.symbol) ? undefined : '',
							title: Predicate.isUndefined(choice.symbol) ? undefined : choice.label,
							type: 'button'
						})
						.children(Predicate.isUndefined(choice.symbol) ? choice.label : Icon(h, choice.symbol, 14)),
					'click',
					() => (choice.id === options.selected ? Option.none() : Option.some(choice.id))
				)
			)
		)
}

// The same buttons move under the title when the header runs out of room.
export function rangeControl<M>(
	h: Html.H<M>,
	options: {readonly choose: ToolbarOptions['choose']; readonly ranges: readonly string[]; readonly selected: string}
) {
	return h.div
		.class('split-range')
		.children(
			segments(h, {
				choices: Array.map(options.ranges, range => ({id: range, label: rangeLabel(range)})),
				choose: options.choose,
				label: 'Time range',
				lead: 'clock',
				selected: options.selected
			})
		)
}

// A choice between a few views drawn as symbols, such as a list or pictures. Folded, one button shows the next view in place of the track.
export function viewControl<M>(
	h: Html.H<M>,
	options: {
		readonly choose: ToolbarOptions['choose']
		readonly label: string
		readonly selected: string
		readonly views: readonly {readonly id: string; readonly label: string; readonly symbol: SymbolName}[]
	}
) {
	const index = Array.findFirstIndex(options.views, view => view.id === options.selected)
	const next = options.views[Number.increment(Option.getOrElse(index, Function.constant(0))) % options.views.length]
	return h.div.class('split-views').children(
		segments(h, {choices: options.views, choose: options.choose, label: options.label, selected: options.selected}),
		Predicate.isNotUndefined(next) &&
			options.choose(
				h.button
					.class('design-control design-icon-control design-toolbar-symbol')
					.attrs({'aria-label': next.label, title: next.label, type: 'button'})
					.children(Icon(h, next.symbol, ICON_SIZE)),
				'click',
				() => Option.some(next.id)
			)
	)
}

// The search over a list: the field the screen wires, under its glass, with the key that focuses it.
export function searchField<M>(h: Html.H<M>, input: View.Input<M>, options: {readonly shortcut?: string} = {}) {
	return h.label
		.class('split-search')
		.attr('role', 'search')
		.children(
			Icon(h, 'magnifyingglass', 14),
			input,
			Predicate.isNotUndefined(options.shortcut) && h.kbd.attr('aria-hidden', 'true').children(options.shortcut)
		)
}

// One fact: its label, after the symbol that names its kind where it has one, and its value.
export type FactOptions<M> = {
	readonly label: string
	readonly symbol?: SymbolName | undefined
	readonly value: View.Input<M>
}

// What an item is, as labels and their values straight on the pane, such as when a save was made and its tags.
export function facts<M>(h: Html.H<M>, key: string, rows: readonly FactOptions<M>[]) {
	return h.dl
		.key(key)
		.class('split-facts')
		.children(
			Array.flatMap(rows, fact => [
				h.dt
					.key(`${fact.label}:label`)
					.children(Predicate.isNotUndefined(fact.symbol) && Icon(h, fact.symbol, 14), fact.label),
				h.dd.key(fact.label).children(fact.value)
			])
		)
}

export function headerActions<M>(h: Html.H<M>, toolbar: ToolbarOptions) {
	if (Array.isReadonlyArrayEmpty(toolbar.actions)) return undefined
	const narrow = narrowOverflow(checkedActions(toolbar.actions))
	const folded = HashSet.fromIterable(Array.map(narrow.folded, Struct.get('id')))
	const narrowId = `design-menu-split-${narrow.id}`
	const leadId = Option.getOrUndefined(
		pipe(
			toolbar.actions,
			Array.findFirst(action => action.primary && !(Control.isAnyOf(['Command'])(action) && action.destructive)),
			Option.map(Struct.get('id'))
		)
	)
	return h.div
		.class('design-toolbar')
		.style(wraps)
		.attrs({
			'aria-label': toolbar.actions.length > 1 ? 'Actions' : undefined,
			role: toolbar.actions.length > 1 ? 'group' : undefined
		})
		.children(
			Array.map(toolbar.actions, action => {
				const past = HashSet.has(folded, action.id) && 'design-toolbar-past'
				const label = webLabel(action)
				const content = Option.match(action.symbol, {
					onNone: () => label,
					onSome: name => [
						Icon(h, name, ICON_SIZE),
						action.primary &&
							h.span
								.class('split-action-label')
								// The action a header leads with keeps its word at every width, as the iPhone's Approve does; a destructive one reads as its symbol in red where the header is narrow.
								.attr('data-lead', action.id === leadId ? '' : undefined)
								.children(label)
					]
				})
				if (Control.isAnyOf(['Link'])(action) && !action.disabled) {
					return h.a
						.key(action.id)
						.class('design-control design-icon-control', Option.isSome(action.symbol) && 'design-toolbar-symbol', past)
						.attrs({'aria-label': label, href: action.href, rel: 'noreferrer', target: '_blank', title: label})
						.children(content)
				}
				const button = Button(h, {props: {disabled: action.disabled}})
					.class('design-control design-icon-control', Option.isSome(action.symbol) && 'design-toolbar-symbol')
					.style(Control.isAnyOf(['Command'])(action) && action.destructive ? {color: colors.error} : {})
					.attrs({'aria-label': label, title: label})
					.children(content)
				if (!Control.isAnyOf(['Menu'])(action)) {
					return toolbar.choose(button.class(past).key(action.id), 'click', () =>
						action.disabled ? Option.none() : Option.some(action.id)
					)
				}
				const id = `design-menu-split-${encodeURIComponent(action.id)}`
				return h.div
					.key(action.id)
					.class(past)
					.attr('data-action', action.id)
					.children(
						button.attrs({'aria-controls': id, popovertarget: id}),
						Menu(h, {choose: toolbar.choose, id, items: action.items, label: action.label}).attr('popover', 'auto')
					)
			}),
			Array.isReadonlyArrayNonEmpty(narrow.items) &&
				h.div
					.key('narrow-more')
					.class('design-toolbar-overflow')
					.children(
						Button(h, {props: {}})
							.class('design-control design-icon-control design-toolbar-symbol')
							.attrs({'aria-controls': narrowId, 'aria-label': 'More', popovertarget: narrowId, title: 'More'})
							.children(Icon(h, 'ellipsis', ICON_SIZE)),
						Menu(h, {choose: toolbar.choose, id: narrowId, items: narrow.items, label: 'More'}).attr('popover', 'auto')
					)
		)
}

// What is asked of him over the panes: a titled modal with its answers at the foot.
export type Sheet<M> = {
	readonly actions: View.Input<M>
	readonly body: View.Input<M>
	readonly dismiss: Press
	readonly label: string
	readonly open: boolean
	// A write in flight, during which Escape and a click outside leave the sheet open.
	readonly pending: boolean
}

// The one sheet, a plain modal over the page, under a caller's shared style, since an element keeps only its last style.
export function sheet<M>(h: Html.H<M>, options: Sheet<M>, style: Html.Style = {}) {
	const dialog = h.dialog
		.modal(options.open)
		.attr('closedby', options.pending ? 'none' : 'any')
		.on('cancel', Function.constUndefined, {preventDefault: 'always'})
	return (options.pending ? dialog : options.dismiss(dialog, 'cancel'))
		.class('split-sheet')
		.style({
			boxSizing: 'border-box',
			maxHeight: 'calc(100dvh - 32px)',
			width: 'min(calc(100% - 32px), 480px)',
			...style
		})
		.attr('aria-label', options.label)
		.children(
			h.h2.children(options.label),
			options.body,
			h.div
				.class('split-sheet-actions')
				.style({gap: '8px', justifyContent: 'flex-end', paddingBlockStart: '8px'})
				.children(options.actions)
		)
}

// The one chart over the range, under its total when it has one, such as `7.1M tokens`.
export function chartCell<M>(
	h: Html.H<M>,
	options: {
		readonly caption?: string
		readonly chart: MirrorOptions
		readonly total: Option.Option<{readonly unit: string; readonly value: string}>
	}
) {
	const drawn = drawsChart(options.chart)
	if (!drawn && Option.isNone(options.total)) return false
	return h.div
		.key('chart')
		.class('split-chart')
		.attr('data-summary', options.chart.summary === true ? '' : undefined)
		.children(
			Option.getOrUndefined(
				Option.map(options.total, total =>
					h.p
						.class('split-total')
						.style({...wraps, alignItems: 'baseline', display: 'flex', gap: '8px', margin: '0 0 8px'})
						.children(h.b.children(total.value), ' ', h.span.children(total.unit))
				)
			),
			drawn && MirrorChart(h, options.chart),
			drawn &&
				Predicate.isNotUndefined(options.caption) &&
				h.small
					.style({...muted, display: 'block', font: '400 12px/16px var(--font-sans)', marginTop: '8px'})
					.children(options.caption)
		)
}
