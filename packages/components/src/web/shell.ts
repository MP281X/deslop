import './system.css'

import {Equal, Function, Option, Predicate, Struct} from 'effect'

import type {View} from 'effect/ui'
import type {Html} from 'effect/ui/html'

import {Button, Kbd, Search, SearchInput} from './controls.ts'
import {Empty} from './feedback.ts'
import {NavigateMenu} from './focus.ts'
import {Icon} from './icon.ts'
import {OfferJumps} from './keyboard.ts'
import type {JumpOptions} from './keyboard.ts'
import {ROW_OPEN, RowLink} from './menu.ts'
import {KeepPage, KeepPlace, ListPlace, TABLE_BONES, loadingPane} from './place.ts'
import type {BonesOptions} from './place.ts'
import {Avatar} from './status.ts'

import {appMarks} from '#src/shared/marks.ts'
import {Profile, accountLabel} from '#src/shared/model.ts'
import type {Press, SignedIn} from '#src/shared/model.ts'
import {LOADING, PaneRead, paneProblem} from '#src/shared/panes.ts'
import {STATE_SYMBOLS} from '#src/shared/sections.ts'

const NO_JUMPS: readonly JumpOptions[] = []
// What a failed refresh's warning opens.
const NOTICE = 'ui-notice'

// The bar's field before it is focused, in every app.
export const SEARCH_OR_JUMP = 'Search or jump to…'
const appIcons: Readonly<Record<string, string>> = appMarks

// The shortcut that opens the command bar; `Kbd` writes it as this platform does.
const COMMAND_KEYS = '⌘K'

export type PaneOptions<M> = {
	// The shape of the rows its first read will fill, such as two-line rows with marks under a tag rail, so the bones stand where those rows land. Without it, a table's header line and rows.
	readonly bones?: BonesOptions | undefined
	readonly content: () => View.Input<M>
	// Its controls at the bar's end: the range menu and, last, the primary action.
	readonly controls?: View.Input<M>
	// What narrows the list, after the app's name in the bar, such as its tags.
	readonly filters?: View.Input<M>
	readonly read: PaneRead
	// What the column is called, to a screen reader.
	readonly title: string
	// What a pointer finds under a right click and the keys, such as an open note's Delete, in the bar for a finger alone.
	readonly touch?: View.Input<M> | undefined
	// What the column draws while its read loads, when it has more than rows to wait for: its static controls and what it already holds. Drawn in the content's own place, so the controls keep focus when the read lands.
	readonly waiting?: (() => View.Input<M>) | undefined
}

// Where Back leads while an item is chosen: the actual parent route. Plain and modified clicks follow the same address.
export type BackOptions = {
	// Folded, one press leads to the address even from deeper than its child, where `press` would take a step at a time.
	readonly follows?: boolean | undefined
	readonly href: string
	readonly label: string
	readonly press: Press
}

// The signed-in account as the shell's account menu draws it, and its way to sign in or out: the screen's `accountSignOut` and `authenticate`.
export type AccountOptions = {
	readonly account: Option.Option<SignedIn>
	readonly pending: boolean
	readonly press: Press
	readonly signIn: Press
}

// An attribute that is there or not.
function present(options: {readonly on: boolean}) {
	return options.on ? '' : undefined
}

// The account's door, the bar's last control: its picture, or a person while signed out, opening its name, the shortcuts and Sign out last. Signed out, it offers Sign in with GitHub.
function accountMenu<M>(h: Html.H<M>, account: AccountOptions, options: {readonly shortcuts: boolean}) {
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
					options.shortcuts &&
						h.button
							.key('shortcuts')
							.class('ui-menu-item')
							.attrs({'data-menu-item': '', 'data-shortcuts-open': '', type: 'button'})
							.children(Icon(h, 'keyboard'), h.span.children('Keyboard shortcuts'), Kbd(h, '?')),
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

// The app's one bar over both columns, the same on every page of every app: Back while an item covers the list, the app's mark and name and what narrows its list; at its end a failed refresh's notice, the controls, search, which waits for ⌘K, and the account's picture.
function appBar<M>(
	h: Html.H<M>,
	options: {
		readonly account: AccountOptions
		readonly app: string
		readonly back: Option.Option<BackOptions>
		readonly controls: readonly View.Input<M>[]
		readonly filters: View.Input<M>
		readonly jumps?: readonly JumpOptions[] | undefined
		readonly name: string
		readonly notice: Option.Option<string>
		readonly retry: Press
		// None leaves the field out; inside it, the app's own field, else one that only jumps.
		readonly search: Option.Option<Option.Option<View.Input<M>>>
	}
) {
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
				// Folded, the way from an open item to what it was opened from.
				Option.getOrUndefined(
					Option.map(options.back, back =>
						back
							.press(
								RowLink(h, Option.some(back.href))
									.key('back')
									.class('ui-icon-button ui-back')
									.attrs({
										'aria-label': `Back to ${back.label}`,
										'data-back': '',
										'data-follows': present({on: back.follows === true}),
										title: back.label
									}),
								ROW_OPEN
							)
							.children(Icon(h, 'chevron.left'))
					)
				),
				h.span.class('ui-home').children(mark, h.span.children(options.name)),
				Predicate.isNotUndefined(options.filters) && h.div.class('ui-bar-filters').children(options.filters)
			),
			h.div.class('ui-bar-end').children(
				// A refresh that failed since the page drew: a warning that opens the whole of why, its words beside it where they fit.
				Option.getOrUndefined(
					Option.map(options.notice, notice =>
						h.span
							.key('notice')
							.class('ui-bar-notice')
							.children(
								h.button
									.attrs({'aria-label': notice, popovertarget: NOTICE, title: notice, type: 'button'})
									.children(
										Icon(h, 'exclamationmark.triangle', 14),
										h.span.attr('aria-hidden', 'true').children(notice)
									),
								h.span
									.attrs({id: NOTICE, popover: 'auto', role: 'status'})
									.children(notice, options.retry(Button(h), 'click').children('Retry'))
							)
					)
				),
				...options.controls,
				Option.getOrUndefined(
					Option.map(options.search, search =>
						h.div
							.key('command')
							.class('ui-command')
							.attr('data-command', '')
							.onMount(OfferJumps({jumps: options.jumps ?? NO_JUMPS}))
							.children(
								Search(
									h,
									Option.getOrElse(search, () => SearchInput(h, {label: SEARCH_OR_JUMP})),
									{shortcut: COMMAND_KEYS}
								)
							)
					)
				),
				// Without rows to search or move through, there are none to list.
				accountMenu(h, options.account, {shortcuts: Option.isSome(options.search)})
			)
		)
}

// A column: what its read answered, or bones, or why it failed.
function column<M>(
	h: Html.H<M>,
	pane: PaneOptions<M>,
	place: {
		readonly contentKey: string
		// The list's key, such as its section, whose scroll offset it returns to.
		readonly listKey?: string | undefined
		readonly name: string
		readonly retry: Press
	}
) {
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
			'aria-label': pane.title,
			'data-pane': place.name
		})
		.children(paneBody)
}

// What an item shows. Beside a list still waiting for its first answer it `waits` with it, in bones at its own width.
function detailColumn<M>(
	h: Html.H<M>,
	pane: PaneOptions<M>,
	place: {
		readonly back: Option.Option<BackOptions>
		readonly detailKey: Option.Option<string>
		readonly retry: Press
		readonly waits: boolean
	}
) {
	return column(h, place.waits && Option.isNone(place.back) ? {...pane, read: LOADING, waiting: undefined} : pane, {
		contentKey: Option.match(place.detailKey, {onNone: Function.constant('default'), onSome: key => `detail:${key}`}),
		name: 'detail',
		retry: place.retry
	})
}

// An app's page: its shell, or a reader, and what opens over it, such as a dialog or a toast.
export function Screen<M>(h: Html.H<M>) {
	return h.div
}

// The shell: the one bar over the list and the detail on one surface; the page under it titles itself. Folded, the list stands alone and an open item's detail is pushed over it with Back; both stay mounted, so a fold keeps each one's scroll, focus and pending work.
export function Shell<M>(
	h: Html.H<M>,
	options: {
		readonly account: AccountOptions
		// The app's name in the catalog, such as `deploy`.
		readonly app: string
		// Where Back leads while an item is chosen; none shows the list alone.
		readonly back: Option.Option<BackOptions>
		// A selected item's detail, or the first row's where a home starts on one, stands beside the list wherever the list has room. Folded, the list stands alone. Set it while the list's first read loads too, when the page will open beside it: the split stands from the first frame, at the window's own width, with bones in the detail, so nothing snaps narrower when the answer lands.
		readonly beside?: boolean | undefined
		// What an item shows beside the list; an app whose rows open elsewhere, such as a reader, has none, and the list takes the width.
		readonly detail?: PaneOptions<M> | undefined
		// A fold retains the element and scroll offset. A different selection starts at the top.
		readonly detailKey?: Option.Option<string> | undefined
		// Kept mounted while something covers it, such as the list under a reader, so Back restores its scroll.
		readonly hidden?: boolean | undefined
		// What a search finds beyond what the page draws, such as the routes of every app in Scope.
		readonly jumps?: readonly JumpOptions[] | undefined
		readonly list: PaneOptions<M>
		// Folded, the list stands alone and an opened item covers it, for items too long to read past, such as a note. Otherwise the page comes first, then the list in the same scroll.
		readonly listAlone?: boolean | undefined
		// The list stands at the page's end, beside what it is about, such as Gateway's people beside what they spent. Folded it still comes after the page, so it marks no current row, which would scroll the page to it.
		readonly listAtEnd?: boolean | undefined
		// What the list shows, such as its section: a fold or a cover keeps the list's scroll offset, and each key returns to where it was last left.
		readonly listKey?: string | undefined
		// The app's name in its bar, such as Deploy.
		readonly name: string
		readonly notice?: string | undefined
		readonly retry: Press
		// The app's search field, from `SearchInput`, wired to its query: the bar draws it, and it grows into the command bar. Without one the bar's field only jumps.
		readonly search?: View.Input<M> | undefined
		// A page with nothing to look for has no field at all.
		readonly searchless?: boolean | undefined
	}
) {
	const detailKey = options.detailKey ?? Option.none()
	// Both columns out of reach for one reason, such as offline before anything was read, or the only one, say it once, over the whole width.
	const problem = paneProblem(options.list.read)
	const failed =
		Option.isSome(problem) &&
		(Predicate.isUndefined(options.detail) || Equal.equals(problem, paneProblem(options.detail.read)))
	const beside = options.beside === true && !failed
	const back = failed ? Option.none() : options.back
	const shownDetail =
		Predicate.isNotUndefined(options.detail) &&
		!failed &&
		detailColumn(h, options.detail, {
			back,
			detailKey,
			retry: options.retry,
			waits: beside && PaneRead.is('Loading')(options.list.read)
		})
	return h.main
		.class('ui-shell')
		.onMount(KeepPlace({}))
		.attrs({
			'data-app': options.app,
			'data-beside': present({on: beside}),
			'data-list-alone': present({on: options.listAlone === true}),
			'data-list-end': present({on: options.listAtEnd === true && !failed}),
			'data-open': Option.isSome(back) ? Option.getOrElse(detailKey, Function.constant('')) : undefined,
			// The ground tiles stand on, also while a search finds none.
			'data-tiles': present({on: Predicate.isNotUndefined(options.list.bones?.tiles)}),
			hidden: present({on: options.hidden === true})
		})
		.children(
			appBar(h, {
				account: options.account,
				app: options.app,
				back,
				controls: [
					options.detail?.controls,
					Predicate.isNotUndefined(options.detail?.touch) &&
						h.div.key('touch').attr('data-touch', '').children(options.detail.touch),
					options.list.controls
				],
				filters: options.list.filters,
				jumps: options.jumps,
				name: options.name,
				// The page already says it in full.
				notice: failed ? Option.none() : Option.fromUndefinedOr(options.notice),
				retry: options.retry,
				search: Option.liftPredicate(Option.fromUndefinedOr(options.search), () => options.searchless !== true)
			}),
			// The page before the list that stands at its end, so Tab and a screen reader go as the eye does.
			options.listAtEnd === true && shownDetail,
			column(h, options.list, {
				contentKey: `content:${options.listKey ?? ''}`,
				listKey: options.listKey,
				name: 'list',
				retry: options.retry
			}),
			options.listAtEnd !== true && shownDetail
		)
}

// A page with one column and no bar, such as a sign-in or a problem: its title over what it says.
export function Page<M>(
	h: Html.H<M>,
	options: {readonly content: View.Input<M>; readonly status?: View.Input<M>; readonly title: string}
) {
	return h.main.class('ui-lone').children(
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
