import {Array, Function, Option, Predicate, String} from 'effect'

import type {View} from 'effect/ui'
import type {Html} from 'effect/ui/html'

import {Button, IconButton} from './controls.ts'
import {Empty} from './feedback.ts'
import {NavigateMenu} from './focus.ts'
import {Icon} from './icon.ts'
import {ROW_OPEN, RowLink} from './menu.ts'
import {DetailDrawn, KeepPlace, loadingPane} from './place.ts'
import {meter} from './status.ts'

import {countFormat} from '#src/shared/format.ts'
import {appMarks} from '#src/shared/marks.ts'
import type {Press, SymbolName} from '#src/shared/model.ts'
import {PaneRead} from '#src/shared/panes.ts'

const PAGES = 'ui-pages'
const appIcons: Readonly<Record<string, string>> = appMarks

export type PaneOptions<M> = {
	// The title is an identifier, such as an operation's name.
	readonly code?: boolean | undefined
	readonly content: () => View.Input<M>
	// Controls at the end of the column's bar: icon buttons, menus and, last, the primary action.
	readonly controls?: View.Input<M>
	// Controls after the title, such as a segmented filter with counts.
	readonly filters?: View.Input<M>
	// A mark before the title, such as the open item's. The title names it, so VoiceOver skips it.
	readonly lead?: View.Input<M> | undefined
	readonly read: PaneRead
	// The column's search field, from `Search`, before its controls.
	readonly search?: View.Input<M>
	// The open item's state beside its title, from `Chip`.
	readonly status?: View.Input<M> | undefined
	// Quiet facts after the title, such as a count or a range; a narrow bar drops them first.
	readonly subtitle?: string | undefined
	readonly title: string
	// What the column draws while its read loads, when it has more than rows to wait for: its static controls and what it already holds. Drawn in the content's own place, so the controls keep focus when the read lands.
	readonly waiting?: (() => View.Input<M>) | undefined
}

// Where Back leads while an item is chosen: the actual parent route. Plain and modified clicks follow the same address.
export type BackOptions = {
	readonly href: string
	readonly label: string
	readonly press: Press
	readonly symbol: SymbolName
}

// A page of the current app, in its sidebar.
export type NavPage = {
	readonly count: Option.Option<number>
	readonly current: boolean
	readonly href: string
	readonly label: string
	// A picture before the label, such as a series' cover.
	readonly mark: Option.Option<string>
	// Opens the page in place on a plain click, as a row link does; without it the link loads the page.
	readonly press: Option.Option<Press>
	// A label over this page and the ones after it, such as Machine.
	readonly section: Option.Option<string>
	// The page's part of the busiest page, drawn as a short bar before its count, such as a tag's saves.
	readonly share: Option.Option<number>
	// A glyph before the label where the page has no picture.
	readonly symbol: Option.Option<SymbolName>
}

function navItem<M>(h: Html.H<M>, page: NavPage) {
	return Option.match(page.press, {
		onNone: () => h.a.attr('href', page.href),
		onSome: press => press(RowLink(h, Option.some(page.href)), ROW_OPEN)
	})
		.key(`page:${page.href}`)
		.class('ui-nav')
		.attrs({'aria-current': page.current ? 'page' : undefined, 'data-menu-item': ''})
		.children(
			Option.match(page.mark, {
				onNone: () => Option.getOrUndefined(Option.map(page.symbol, symbol => Icon(h, symbol))),
				onSome: source => h.img.class('ui-mark').attrs({alt: '', height: '20', src: source, width: '20'})
			}),
			h.span.children(page.label),
			Option.getOrUndefined(
				Option.map(page.share, share =>
					meter(h, share, {
						label: Option.match(page.count, {onNone: () => page.label, onSome: count => countFormat.format(count)})
					})
				)
			),
			Option.getOrUndefined(
				Option.map(page.count, count => h.span.class('ui-count').children(countFormat.format(count)))
			)
		)
}

// Where the app's mark and name lead: its home, such as Deploy's machine or Scope's All apps, opened in place on a plain click.
export type HomeOptions = {readonly current: boolean; readonly href: string; readonly press: Press}

// The app's mark and name over its pages, grouped under their labels; the mark and name open the app's home.
function sidebar<M>(
	h: Html.H<M>,
	options: {readonly app: string; readonly home: HomeOptions; readonly name: string; readonly pages: readonly NavPage[]}
) {
	return h.nav
		.key('pages')
		.class('ui-sidebar')
		.onMount(NavigateMenu({}))
		.attrs({'aria-label': options.name, id: PAGES, popover: 'auto'})
		.children(
			h.div.class('ui-head').children(
				options.home
					.press(RowLink(h, Option.some(options.home.href)), ROW_OPEN)
					.key('home')
					.class('ui-home')
					.attrs({'aria-current': options.home.current ? 'page' : undefined, 'data-menu-item': ''})
					.children(
						h.span
							.class('ui-mark')
							.attr('data-plain', '')
							.children(
								h.img.attrs({
									alt: '',
									'data-pixel': '',
									height: '20',
									src: appIcons[options.app] ?? '/apple-touch-icon.png',
									width: '20'
								})
							),
						h.h2.children(options.name)
					)
			),
			h.div.class('ui-sidebar-body').children(
				Array.flatMap(options.pages, (page, index) => [
					Option.getOrUndefined(
						Option.map(page.section, section =>
							h.div
								.key(`section:${section}`)
								.class('ui-nav-label', index > 0 && 'ui-sidebar-foot')
								.children(section)
						)
					),
					navItem(h, page)
				])
			)
		)
}

// A column's bar: Back where the column stands alone, the title, its facts and state, then its controls at the end.
function head<M>(
	h: Html.H<M>,
	pane: PaneOptions<M>,
	place: {
		readonly back: Option.Option<BackOptions>
		readonly heading: Option.Option<string>
		readonly name: string
		readonly notice?: string | undefined
		readonly pages: boolean
	}
) {
	const title = h.h1
		.attrs({
			'data-code': pane.code === true ? '' : undefined,
			id: Option.getOrUndefined(place.heading),
			tabindex: '-1',
			title: pane.title
		})
		.children(
			place.pages
				? h.button
						.key('switch')
						.class('ui-switch')
						.attrs({popovertarget: PAGES, type: 'button'})
						.children(h.span.children(pane.title), Icon(h, 'chevron.down', 14))
				: pane.title
		)
	return h.header.class('ui-head').children(
		Option.getOrUndefined(
			Option.map(place.back, back =>
				back
					.press(
						RowLink(h, Option.some(back.href))
							.class('ui-icon-button ui-back')
							.attrs({'aria-label': `Back to ${back.label}`, 'data-back': '', title: back.label}),
						ROW_OPEN
					)
					.children(Icon(h, 'chevron.left'))
			)
		),
		Predicate.isNotUndefined(pane.lead) && h.span.class('ui-lead').attr('aria-hidden', 'true').children(pane.lead),
		Option.isSome(place.heading) && title,
		Predicate.isNotUndefined(pane.status) && pane.status,
		Predicate.isNotUndefined(pane.subtitle) &&
			!String.isEmpty(pane.subtitle) &&
			h.span.class('ui-subtitle').children(pane.subtitle),
		// A refresh that failed after the column drew, such as a lost connection: a warning in its bar, saying why in the list's and opening the whole of it, so the rows stay where they are.
		Predicate.isNotUndefined(place.notice) &&
			h.span
				.key('notice')
				.class('ui-head-notice')
				.children(
					h.button
						.attrs({
							'aria-label': place.notice,
							popovertarget: `ui-notice-${place.name}`,
							title: place.notice,
							type: 'button'
						})
						.children(
							Icon(h, 'exclamationmark.triangle', 14),
							// The detail beside the list leaves the words to the list's bar, so they show once.
							place.name === 'list' && h.span.attr('aria-hidden', 'true').children(place.notice)
						),
					h.span.attrs({id: `ui-notice-${place.name}`, popover: 'auto', role: 'status'}).children(place.notice)
				),
		pane.filters,
		h.span.class('ui-end'),
		pane.search,
		// The list's bar names the palette, so its shortcut can be found without knowing it.
		place.name === 'list' &&
			IconButton(h, {label: 'Jump to an app, row or action (⌘K, or Ctrl+K)', symbol: 'magnifyingglass'})
				.key('palette')
				.attr('data-palette-open', ''),
		pane.controls
	)
}

function column<M>(
	h: Html.H<M>,
	pane: PaneOptions<M>,
	place: {
		readonly back: Option.Option<BackOptions>
		readonly contentKey: string
		readonly name: string
		readonly notice?: string | undefined
		readonly pages: boolean
		readonly retry: Press
	}
) {
	const heading = String.isEmpty(pane.title) ? undefined : `ui-title-${place.name}`
	const scroller = h.div.key(place.contentKey).class('ui-pane-body').attr('data-scroll', '')
	const paneBody = PaneRead.match(pane.read, {
		Failed: failed =>
			h.div
				.key('problem')
				.class('ui-pane-body')
				.attr('data-recovery', '')
				.children(
					Empty(h, {
						actions: failed.retry ? [place.retry(Button(h), 'click').children('Retry')] : [],
						symbol: 'exclamationmark.triangle',
						title: failed.message,
						tone: 'error'
					})
				),
		Loading: () => (Predicate.isUndefined(pane.waiting) ? loadingPane(h) : scroller.children(pane.waiting())),
		Ready: () => scroller.children(pane.content())
	})
	return h.section
		.key(place.name)
		.class('ui-pane')
		.attrs({
			'aria-busy': PaneRead.is('Loading')(pane.read) ? 'true' : undefined,
			'aria-labelledby': heading,
			'data-pane': place.name
		})
		.children(head(h, pane, {...place, heading: Option.fromUndefinedOr(heading)}), paneBody)
}

// An app's page: its shell, or a reader, and what opens over it, such as a dialog or a toast.
export function Screen<M>(h: Html.H<M>) {
	return h.div
}

// The shell: sidebar · list · detail on one surface. Folded, the list stands alone and an open item's detail is pushed over it with Back; both stay mounted, so a fold keeps each one's scroll, focus and pending work.
export function Shell<M>(
	h: Html.H<M>,
	options: {
		// The app's name in the catalog, such as `deploy`.
		readonly app: string
		// Where Back leads while an item is chosen; none shows the list alone.
		readonly back: Option.Option<BackOptions>
		// The detail has a default, such as the machine, so wherever the list has room the detail draws it beside the list before any item is chosen. Folded, the list stands alone.
		readonly beside?: boolean | undefined
		// What an item shows beside the list; an app whose rows open elsewhere, such as a reader, has none, and the list takes the width.
		readonly detail?: PaneOptions<M> | undefined
		// A fold retains the element and scroll offset. A different selection starts at the top.
		readonly detailKey?: Option.Option<string> | undefined
		// Kept mounted while something covers it, such as the list under a reader, so Back restores its scroll.
		readonly hidden?: boolean | undefined
		readonly list: PaneOptions<M>
		// The app's name over its sidebar, such as Deploy.
		readonly name: string
		readonly notice?: string | undefined
		readonly retry: Press
		// The app's own pages, in the sidebar, under its mark and name, which lead to its home. An app with a sidebar passes them even while they load, empty, so the sidebar holds its place and the columns never move when they land.
		readonly sidebar?: {readonly home: HomeOptions; readonly pages: readonly NavPage[]} | undefined
	}
) {
	const detailKey = options.detailKey ?? Option.none()
	const hasPages = Predicate.isNotUndefined(options.sidebar)
	return h.main
		.class('ui-shell')
		.onMount(KeepPlace({}))
		.attrs({
			'data-app': options.app,
			'data-beside': options.beside === true ? '' : undefined,
			'data-open': Option.isSome(options.back) ? Option.getOrElse(detailKey, Function.constant('')) : undefined,
			hidden: options.hidden === true ? '' : undefined
		})
		.children(
			Predicate.isNotUndefined(options.sidebar) &&
				sidebar(h, {app: options.app, home: options.sidebar.home, name: options.name, pages: options.sidebar.pages}),
			column(h, options.list, {
				back: Option.none(),
				contentKey: 'content',
				name: 'list',
				notice: options.notice,
				pages: hasPages,
				retry: options.retry
			}),
			Predicate.isNotUndefined(options.detail) &&
				column(h, options.detail, {
					back: options.back,
					contentKey: Option.match(detailKey, {onNone: Function.constant('default'), onSome: key => `detail:${key}`}),
					name: 'detail',
					notice: options.notice,
					pages: false,
					retry: options.retry
				}).onMount(DetailDrawn({}))
		)
}

// A page with one column, such as a sign-in or a problem: the shell's surface and its bar, with no list beside it.
export function Page<M>(
	h: Html.H<M>,
	options: {readonly content: View.Input<M>; readonly status?: View.Input<M>; readonly title: string}
) {
	return h.main.class('ui-shell').children(
		h.section
			.class('ui-pane')
			.attr('aria-labelledby', 'ui-title-page')
			.children(
				h.header
					.class('ui-head')
					.children(h.h1.attrs({id: 'ui-title-page', tabindex: '-1'}).children(options.title), options.status),
				h.div.class('ui-pane-body').children(options.content)
			)
	)
}
