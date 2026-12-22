import './system.css'

import {Array, Function, Option, Predicate, String, Struct, pipe} from 'effect'

import type {View} from 'effect/ui'
import type {Html} from 'effect/ui/html'

import {Button, Kbd, Search, SearchInput} from './controls.ts'
import {Empty} from './feedback.ts'
import {NavigateMenu} from './focus.ts'
import {Icon} from './icon.ts'
import {ROW_OPEN, RowLink} from './menu.ts'
import {DetailDrawn, KeepPage, KeepPlace, ListPlace, TABLE_BONES, loadingPane} from './place.ts'
import type {BonesOptions} from './place.ts'
import {MOD_KEY, keyLabel} from './platform.ts'
import {Avatar} from './status.ts'

import {countFormat} from '#src/shared/format.ts'
import {appMarks} from '#src/shared/marks.ts'
import {Profile, accountLabel} from '#src/shared/model.ts'
import type {Press, SignedIn, SymbolName} from '#src/shared/model.ts'
import {LOADING, PaneRead, paneProblem} from '#src/shared/panes.ts'
import {NO_LINE, STATE_SYMBOLS} from '#src/shared/sections.ts'
import type {Section, SectionLine} from '#src/shared/sections.ts'

const PAGES = 'ui-pages'

// The account menu's themes: the system's, or light or dark whatever it says.
const THEMES = ['system', 'light', 'dark'] as const

// The bar's field before it is focused, in every app.
export const SEARCH_OR_JUMP = 'Search or jump to…'
const appIcons: Readonly<Record<string, string>> = appMarks

// The shortcut that opens the command bar; `Kbd` writes it as this platform does.
const COMMAND_KEYS = '⌘K'
const SIDEBAR_LABEL = `Toggle sidebar (${keyLabel('⌘\\')})`

export type PaneOptions<M> = {
	// The shape of the rows its first read will fill, such as two-line rows with marks under a tag rail, so the bones stand where those rows land. Without it, a table's header line and rows.
	readonly bones?: BonesOptions | undefined
	// The title is an identifier, such as an operation's name.
	readonly code?: boolean | undefined
	readonly content: () => View.Input<M>
	// The page's controls at the end of its header: the view switch, the range menu and, last, the primary action.
	readonly controls?: View.Input<M>
	// Controls after the title, such as a segmented filter with counts.
	readonly filters?: View.Input<M>
	// A mark before the title, such as the open item's. The title names it, so VoiceOver skips it.
	readonly lead?: View.Input<M> | undefined
	readonly read: PaneRead
	// The open item's state beside its title, from `Chip`.
	readonly status?: View.Input<M> | undefined
	// Quiet facts after the title, such as a count or a range; a narrow bar drops them first.
	readonly subtitle?: string | undefined
	// A list whose line comes and goes, such as how current it is, keeps the line's room in every state, as the iPhone's does, so a narrow header that puts it on its own line never changes height and the rows under it never move when it lands or leaves.
	readonly subtitled?: boolean | undefined
	readonly title: string
	// Its facts on a second line under the title from the first frame, at every width, so a page whose title, facts and controls cannot share one line in a 420 px list, such as Deploy's machine, never cuts them or changes height when an item opens beside it.
	readonly twoLine?: boolean | undefined
	// What the column draws while its read loads, when it has more than rows to wait for: its static controls and what it already holds. Drawn in the content's own place, so the controls keep focus when the read lands.
	readonly waiting?: (() => View.Input<M>) | undefined
}

// Where Back leads while an item is chosen: the actual parent route. Plain and modified clicks follow the same address.
export type BackOptions = {readonly href: string; readonly label: string; readonly press: Press}

// A page of the current app that is not one of its sections, such as one of Scope's apps, in a labelled group under them.
export type NavPage = {
	readonly count: Option.Option<number>
	readonly current: boolean
	readonly href: string
	readonly label: string
	// A picture before the label, such as a series' cover.
	readonly mark: Option.Option<string>
	// Opens the page in place on a plain click, as a row link does; without it the link loads the page.
	readonly press: Option.Option<Press>
	// A glyph before the label where the page has no picture.
	readonly symbol: Option.Option<SymbolName>
}

// One of the app's sections in its sidebar: what `SECTIONS` declares, its live figure, and where it leads.
export type NavSection = {
	readonly current: boolean
	readonly href: string
	readonly line: SectionLine
	readonly press: Press
	readonly section: Section
}

// An app's sections as its sidebar draws them: the one shown, where each leads, how each opens in place, and what each says now.
export function navSections<Id extends string>(
	list: readonly Section<Id>[],
	options: {
		readonly current: Id
		readonly href: (id: Id) => string
		readonly line?: ((id: Id) => SectionLine) | undefined
		readonly press: (id: Id) => Press
	}
) {
	return Array.map(
		list,
		section =>
			({
				current: section.id === options.current,
				href: options.href(section.id),
				line: Predicate.isUndefined(options.line) ? NO_LINE : options.line(section.id),
				press: options.press(section.id),
				section
			}) satisfies NavSection
	)
}

// A sidebar item's figure at its end. The box starts at its right edge and holds its words in their own order, so a figure that gains a digit, as `9 new` becoming `10 new`, grows to the left without moving where it starts.
function navCount<M>(h: Html.H<M>, figure: string) {
	return h.span.class('ui-count').children(h.span.children(figure))
}

// The signed-in account as the shell's account menu draws it, and its way to sign in or out: the screen's `accountSignOut` and `authenticate`.
export type AccountOptions = {
	readonly account: Option.Option<SignedIn>
	readonly pending: boolean
	readonly press: Press
	readonly signIn: Press
}

function navLink<M>(h: Html.H<M>, href: string, press: Option.Option<Press>) {
	return Option.match(press, {
		onNone: () => h.a.attr('href', href),
		onSome: open => open(RowLink(h, Option.some(href)), ROW_OPEN)
	})
}

function navItem<M>(h: Html.H<M>, page: NavPage) {
	return navLink(h, page.href, page.press)
		.key(`page:${page.href}`)
		.class('ui-nav')
		.attrs({'aria-current': page.current ? 'page' : undefined, 'data-menu-item': ''})
		.children(
			Option.match(page.mark, {
				onNone: () => Option.getOrUndefined(Option.map(page.symbol, found => Icon(h, found))),
				onSome: source => h.img.class('ui-mark').attrs({alt: '', height: '20', src: source, width: '20'})
			}),
			h.span.children(page.label),
			Option.getOrUndefined(Option.map(page.count, count => navCount(h, countFormat.format(count))))
		)
}

// A section's row: its symbol, its label, and its figure at the end, the G jump's letter on it for the keys and the command bar.
function sectionItem<M>(h: Html.H<M>, nav: NavSection) {
	return navLink(h, nav.href, Option.some(nav.press))
		.key(`section:${nav.section.id}`)
		.class('ui-nav')
		.attrs({
			'aria-current': nav.current ? 'page' : undefined,
			'aria-keyshortcuts': `G ${String.toUpperCase(nav.section.key)}`,
			'data-menu-item': '',
			'data-section-key': nav.section.key
		})
		.children(
			Icon(h, nav.section.symbol),
			h.span.children(nav.section.label),
			Option.getOrUndefined(Option.map(nav.line.figure, figure => navCount(h, figure)))
		)
}

// The account's door, the bar's last control: its picture, or a person while signed out, opening its name, the shortcuts, the theme and Sign out last. Signed out, it offers Sign in with GitHub.
function accountMenu<M>(h: Html.H<M>, account: AccountOptions) {
	const profile = Option.flatMap(account.account, Struct.get('profile'))
	const signsOut = Option.exists(account.account, Struct.get('signOut'))
	const pendingFlag = account.pending ? '' : undefined
	return h.div
		.key('account')
		.class('ui-account')
		.attr('data-account', '')
		.children(
			h.button
				.class('ui-icon-button')
				.attrs({
					'aria-controls': 'ui-account-menu',
					'aria-label': Option.match(profile, {
						onNone: () => (Option.isSome(account.account) ? 'Account' : 'Sign in'),
						onSome: found => `Account, ${accountLabel(found.name)}`
					}),
					popovertarget: 'ui-account-menu',
					title: 'Account',
					type: 'button'
				})
				.children(
					Option.match(profile, {
						onNone: () => Icon(h, 'person.crop.circle'),
						onSome: found => Avatar(h, {initial: Profile.initial(found), url: found.avatar})
					})
				),
			h.div
				.class('ui-menu')
				.onMount(NavigateMenu({}))
				.attrs({'aria-label': 'Account', 'data-menu': '', id: 'ui-account-menu', popover: 'auto', role: 'group'})
				.children(
					...Option.toArray(
						Option.map(profile, found =>
							h.div
								.key('who')
								.class('ui-menu-account')
								.children(
									Avatar(h, {initial: Profile.initial(found), url: found.avatar}),
									h.span.children(accountLabel(found.name), h.small.children('Signed in with GitHub'))
								)
						)
					),
					h.button
						.key('shortcuts')
						.class('ui-menu-item')
						.attrs({'data-menu-item': '', 'data-shortcuts-open': '', type: 'button'})
						.children(Icon(h, 'keyboard'), h.span.children('Keyboard shortcuts'), Kbd(h, '?')),
					h.div
						.key('theme')
						.class('ui-menu-theme')
						.attrs({'aria-label': 'Theme', role: 'group'})
						.children(
							Icon(h, 'circle.lefthalf.filled'),
							h.span.children('Theme'),
							Array.map(THEMES, theme =>
								h.button
									.key(theme)
									.attrs({'aria-pressed': 'false', 'data-menu-item': '', 'data-theme-choice': theme, type: 'button'})
									.children(String.capitalize(theme))
							)
						),
					Option.isSome(account.account)
						? signsOut &&
								account
									.press(
										h.button
											.key('sign-out')
											.class('ui-menu-item')
											.attrs({'data-menu-item': '', disabled: pendingFlag, type: 'button'}),
										'click'
									)
									.children(Icon(h, 'rectangle.portrait.and.arrow.right'), h.span.children('Sign out'))
						: account
								.signIn(
									h.button.key('sign-in').class('ui-menu-item').attrs({'data-menu-item': '', type: 'button'}),
									'click'
								)
								.children(Icon(h, 'github'), h.span.children('Sign in with GitHub'))
				)
		)
}

// Folded, the way from an open item to what it was opened from.
function backLink<M>(h: Html.H<M>, back: BackOptions) {
	return back
		.press(
			RowLink(h, Option.some(back.href))
				.key('back')
				.class('ui-icon-button ui-back')
				.attrs({'aria-label': `Back to ${back.label}`, 'data-back': '', title: back.label}),
			ROW_OPEN
		)
		.children(Icon(h, 'chevron.left'))
}

// A refresh that failed since the page drew: a warning in its bar that opens the whole of why, its words beside it where they show once.
function headNotice<M>(h: Html.H<M>, notice: string, options: {readonly name: string; readonly worded: boolean}) {
	return h.span
		.key('notice')
		.class('ui-head-notice')
		.children(
			h.button
				.attrs({'aria-label': notice, popovertarget: `ui-notice-${options.name}`, title: notice, type: 'button'})
				.children(
					Icon(h, 'exclamationmark.triangle', 14),
					// The detail beside the list leaves the words to the list's bar, so they show once.
					options.worded && h.span.attr('aria-hidden', 'true').children(notice)
				),
			h.span.attrs({id: `ui-notice-${options.name}`, popover: 'auto', role: 'status'}).children(notice)
		)
}

// The app's one bar, the same on every page of every app: on top where the window is open, at the thumb's foot where it is folded. The app's mark and name lead home, its sections stand as tabs, and at its end search waits behind one button, ⌘K on a keyboard, growing into the command bar in place, then the account's picture. A sidebar's toggle leads only where the app has pages beyond its sections. An app of one section keeps only its end, the account over its column's header, and no bar of its own. Nothing page-specific stands in it, so nothing in it moves between pages.
function appBar<M>(
	h: Html.H<M>,
	options: {
		readonly account: AccountOptions
		readonly app: string
		// Where Back leads and what a failed refresh says, where the bar stands over columns with no header of their own.
		readonly back: Option.Option<BackOptions>
		// What the open item, or the page, puts at the bar's end, and what narrows the list after the app's name, where the bar stands for both columns.
		readonly controls: View.Input<M>
		readonly filters: View.Input<M>
		readonly home: Option.Option<NavSection>
		readonly listControls: View.Input<M>
		readonly name: string
		readonly notice: Option.Option<string>
		readonly search: Option.Option<View.Input<M>>
		readonly sections: readonly NavSection[]
		readonly sidebar: boolean
	}
) {
	const home = Option.getOrUndefined(options.home)
	const homeCurrent = home?.current === true ? 'page' : undefined
	const mark = h.span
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
		)
	return h.header
		.key('bar')
		.class('ui-bar')
		.onMount(KeepPage({}))
		.children(
			h.div.class('ui-bar-start').children(
				Option.getOrUndefined(Option.map(options.back, back => backLink(h, back))),
				options.sidebar &&
					h.button
						.class('ui-icon-button')
						.attrs({
							'aria-controls': PAGES,
							'aria-keyshortcuts': `${MOD_KEY}+Backslash`,
							'aria-label': SIDEBAR_LABEL,
							'data-sidebar-toggle': '',
							title: SIDEBAR_LABEL,
							type: 'button'
						})
						.children(Icon(h, 'sidebar.left')),
				Predicate.isUndefined(home)
					? h.span.class('ui-home').children(mark, h.span.children(options.name))
					: home
							.press(RowLink(h, Option.some(home.href)), ROW_OPEN)
							.class('ui-home')
							.attrs({'aria-current': homeCurrent})
							.children(mark, h.span.children(options.name)),
				Predicate.isNotUndefined(options.filters) &&
					options.filters !== false &&
					h.div.class('ui-bar-filters').children(options.filters)
			),
			h.nav
				.key('tabs')
				.class('ui-tabs')
				.attrs({'aria-label': options.name, 'data-pages': ''})
				.children(Array.map(options.sections, nav => sectionItem(h, nav))),
			h.div.class('ui-bar-end').children(
				...Option.toArray(Option.map(options.notice, notice => headNotice(h, notice, {name: 'bar', worded: true}))),
				options.controls,
				options.listControls,
				h.div
					.class('ui-command')
					.attr('data-command', '')
					.children(
						Search(
							h,
							Option.getOrElse(options.search, () => SearchInput(h, {label: SEARCH_OR_JUMP})),
							{shortcut: COMMAND_KEYS}
						)
					),
				accountMenu(h, options.account)
			)
		)
}

// A column's bar: Back where the column stands alone, the title, its facts and state, then its controls at the end.
function head<M>(
	h: Html.H<M>,
	pane: PaneOptions<M>,
	place: {
		readonly back: Option.Option<BackOptions>
		// The section's live figure beside its title where no bar of the app's own shows it, such as Stash's `40`.
		readonly count: Option.Option<string>
		readonly heading: Option.Option<string>
		readonly name: string
		readonly notice?: string | undefined
	}
) {
	const title = h.h1
		.attrs({
			'data-code': pane.code === true ? '' : undefined,
			id: Option.getOrUndefined(place.heading),
			tabindex: '-1',
			title: pane.title
		})
		.children(pane.title)
	return h.header
		.class('ui-head')
		.attr('data-two-line', pane.twoLine === true ? '' : undefined)
		.children(
			Option.getOrUndefined(Option.map(place.back, back => backLink(h, back))),
			Predicate.isNotUndefined(pane.lead) && h.span.class('ui-lead').attr('aria-hidden', 'true').children(pane.lead),
			Option.isSome(place.heading) && title,
			Option.getOrUndefined(Option.map(place.count, figure => h.span.class('ui-count').children(figure))),
			Predicate.isNotUndefined(pane.status) && pane.status,
			(pane.subtitled === true || (Predicate.isNotUndefined(pane.subtitle) && !String.isEmpty(pane.subtitle))) &&
				h.span.class('ui-subtitle').children(pane.subtitle ?? ''),
			pane.filters,
			h.span.class('ui-end'),
			// A refresh that failed after the column drew, such as a lost connection: a warning in its bar, saying why in the list's and opening the whole of it, so the rows stay where they are. It sits at the bar's end before the controls, so a subtitle that changes never moves it.
			Predicate.isNotUndefined(place.notice) &&
				headNotice(h, place.notice, {name: place.name, worded: place.name === 'list'}),
			pane.controls
		)
}

function column<M>(
	h: Html.H<M>,
	pane: PaneOptions<M>,
	place: {
		readonly back: Option.Option<BackOptions>
		readonly contentKey: string
		readonly count: Option.Option<string>
		// The app's one bar stands over both columns, so this one draws no header.
		readonly headless: boolean
		// The list's key, such as its section, whose scroll offset it returns to.
		readonly listKey?: string | undefined
		readonly name: string
		readonly notice?: string | undefined
		readonly retry: Press
	}
) {
	const heading = String.isEmpty(pane.title) || place.headless ? undefined : `ui-title-${place.name}`
	const body = h.div.key(place.contentKey).class('ui-pane-body').attr('data-scroll', '')
	const scroller = Predicate.isUndefined(place.listKey) ? body : body.onMount(ListPlace({key: place.listKey}))
	const paneBody = Option.match(paneProblem(pane.read), {
		onNone: () => {
			if (PaneRead.is('Ready')(pane.read)) return scroller.children(pane.content())
			return Predicate.isUndefined(pane.waiting)
				? loadingPane(h, pane.bones ?? TABLE_BONES)
				: scroller.children(pane.waiting())
		},
		onSome: problem =>
			h.div
				.key('problem')
				.class('ui-pane-body')
				.attr('data-recovery', '')
				.children(
					Empty(h, {
						actions: problem.retry ? [place.retry(Button(h), 'click').children('Retry')] : [],
						cause: problem.cause,
						symbol: STATE_SYMBOLS.failed,
						title: problem.title,
						tone: 'error'
					})
				)
	})
	return h.section
		.key(place.name)
		.class('ui-pane')
		.attrs({
			'aria-busy': PaneRead.is('Loading')(pane.read) ? 'true' : undefined,
			'aria-label': place.headless ? pane.title : undefined,
			'aria-labelledby': heading,
			'data-pane': place.name
		})
		.children(!place.headless && head(h, pane, {...place, heading: Option.fromUndefinedOr(heading)}), paneBody)
}

export type PagesOptions = {readonly label: string; readonly pages: readonly NavPage[]}

// The app's other pages under their label, such as Scope's apps, where it has them. They stand in every state, loaded or not, so nothing below them moves when a read lands.
function pagesNav<M>(h: Html.H<M>, extra: PagesOptions) {
	return h.nav
		.key('pages')
		.class('ui-sidebar')
		.onMount(NavigateMenu({}))
		.attrs({'aria-label': extra.label, 'data-pages': '', id: PAGES, popover: 'auto'})
		.children(
			h.div
				.class('ui-sidebar-body')
				.children(
					Array.isReadonlyArrayNonEmpty(extra.pages) && h.div.key('extra').class('ui-nav-label').children(extra.label),
					...Array.map(extra.pages, page => navItem(h, page))
				)
		)
}

// What an item shows. Beside a list still waiting for its first answer it `waits` with it, in bones at its own width.
function detailColumn<M>(
	h: Html.H<M>,
	pane: PaneOptions<M>,
	place: {
		readonly back: Option.Option<BackOptions>
		readonly detailKey: Option.Option<string>
		readonly headless: boolean
		readonly notice?: string | undefined
		readonly retry: Press
		readonly waits: boolean
	}
) {
	return column(h, place.waits && Option.isNone(place.back) ? {...pane, read: LOADING, waiting: undefined} : pane, {
		back: place.back,
		contentKey: Option.match(place.detailKey, {onNone: Function.constant('default'), onSome: key => `detail:${key}`}),
		count: Option.none(),
		headless: place.headless,
		name: 'detail',
		notice: place.notice,
		retry: place.retry
	}).onMount(DetailDrawn({}))
}

// An attribute that is there or not.
function present(options: {readonly on: boolean}) {
	return options.on ? '' : undefined
}

// An app's page: its shell, or a reader, and what opens over it, such as a dialog or a toast.
export function Screen<M>(h: Html.H<M>) {
	return h.div
}

// The shell: the one bar over the sidebar · list · detail on one surface. Folded, the list stands alone and an open item's detail is pushed over it with Back; both stay mounted, so a fold keeps each one's scroll, focus and pending work.
export function Shell<M>(
	h: Html.H<M>,
	options: {
		readonly account: AccountOptions
		// The app's name in the catalog, such as `deploy`.
		readonly app: string
		// Where Back leads while an item is chosen; none shows the list alone.
		readonly back: Option.Option<BackOptions>
		// One bar over both columns, which draw no header of their own, for an app of one page whose content titles itself: the app's mark, its name and the list's `filters`, such as its tags; at its end a failed refresh's notice, the open item's `controls`, the list's, such as its range, and the account.
		readonly bar?: boolean | undefined
		// A selected item's detail, or the first row's where a home starts on one, stands beside the list wherever the list has room. Folded, the list stands alone. Set it while the list's first read loads too, when the page will open beside it: the split stands from the first frame, at the window's own width, with bones in the detail, so nothing snaps narrower when the answer lands.
		readonly beside?: boolean | undefined
		// What an item shows beside the list; an app whose rows open elsewhere, such as a reader, has none, and the list takes the width.
		readonly detail?: PaneOptions<M> | undefined
		// A fold retains the element and scroll offset. A different selection starts at the top.
		readonly detailKey?: Option.Option<string> | undefined
		// Pages that are not sections, such as Scope's apps, under their label after the sections.
		readonly extra?: PagesOptions | undefined
		// Kept mounted while something covers it, such as the list under a reader, so Back restores its scroll.
		readonly hidden?: boolean | undefined
		readonly list: PaneOptions<M>
		// Folded, a one-bar page's list stands alone and an opened item covers it, for items too long to read past, such as a note. Otherwise the page comes first, then the list in the same scroll.
		readonly listAlone?: boolean | undefined
		// The list stands at the page's end, beside what it is about, such as Gateway's people beside what they spent. Folded it still comes after the page, so it marks no current row, which would scroll the page to it.
		readonly listAtEnd?: boolean | undefined
		// What the list shows, such as its section: a fold or a cover keeps the list's scroll offset, and each key returns to where it was last left.
		readonly listKey?: string | undefined
		// Keep logo artwork neutral where colour is reserved for status.
		readonly monochromeMarks?: boolean
		// The app's name in its bar, such as Deploy.
		readonly name: string
		readonly notice?: string | undefined
		readonly retry: Press
		// The app's search field, from `SearchInput`, wired to its query: the bar draws it, and it grows into the command bar. Without one the bar's field only jumps.
		readonly search?: View.Input<M> | undefined
		// The app's sections from its `SECTIONS`, in their order; the first is its home, which the mark and name open.
		readonly sections: readonly NavSection[]
	}
) {
	const detailKey = options.detailKey ?? Option.none()
	// One section and no other pages: the column's header is the one bar, with no bar of the app's own.
	const barred = options.bar === true
	const single = !barred && options.sections.length <= 1 && Predicate.isUndefined(options.extra)
	const shownDetail =
		Predicate.isNotUndefined(options.detail) &&
		detailColumn(h, options.detail, {
			back: options.back,
			detailKey,
			headless: barred,
			notice: options.notice,
			retry: options.retry,
			waits: options.beside === true && PaneRead.is('Loading')(options.list.read)
		})
	return h.main
		.class('ui-shell')
		.onMount(KeepPlace({}))
		.attrs({
			'data-app': options.app,
			'data-bar': present({on: barred}),
			'data-beside': present({on: options.beside === true}),
			'data-list-alone': present({on: options.listAlone === true}),
			'data-list-end': present({on: options.listAtEnd === true}),
			'data-monochrome-marks': present({on: options.monochromeMarks === true}),
			'data-open': Option.isSome(options.back) ? Option.getOrElse(detailKey, Function.constant('')) : undefined,
			'data-single': present({on: single}),
			hidden: present({on: options.hidden === true})
		})
		.children(
			appBar(h, {
				account: options.account,
				app: options.app,
				back: Option.filter(options.back, () => barred),
				controls: barred && options.detail?.controls,
				filters: barred && options.list.filters,
				home: Array.head(options.sections),
				listControls: barred && options.list.controls,
				name: options.name,
				notice: Option.filter(Option.fromUndefinedOr(options.notice), () => barred),
				search: Option.fromUndefinedOr(options.search),
				sections: options.sections,
				sidebar: Predicate.isNotUndefined(options.extra)
			}),
			...Option.toArray(Option.map(Option.fromUndefinedOr(options.extra), extra => pagesNav(h, extra))),
			// The page before the list that stands at its end, so Tab and a screen reader go as the eye does.
			options.listAtEnd === true && shownDetail,
			column(h, options.list, {
				back: Option.none(),
				contentKey: `content:${options.listKey ?? ''}`,
				// The section's figure counts the section, so it stands only beside the section's own name: a search titled Results has its own count.
				count: pipe(
					Array.head(options.sections),
					Option.filter(nav => single && nav.section.label === options.list.title),
					Option.flatMap(nav => nav.line.figure)
				),
				headless: barred,
				listKey: options.listKey,
				name: 'list',
				notice: options.notice,
				retry: options.retry
			}),
			options.listAtEnd !== true && shownDetail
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
