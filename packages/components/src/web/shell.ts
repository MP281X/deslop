import './system.css'

import {Function, Option, Predicate, Struct} from 'effect'

import type {View} from 'effect/ui'
import type {Html} from 'effect/ui/html'

import {Button, Search} from './controls.ts'
import {Empty} from './feedback.ts'
import {NavigateMenu} from './focus.ts'
import {Icon} from './icon.ts'
import {ROW_OPEN, RowLink} from './menu.ts'
import {KeepPlace, ListPlace, bones} from './place.ts'
import type {BonesOptions} from './place.ts'
import {Avatar} from './status.ts'

import {appMarks} from '#src/shared/marks.ts'
import {Profile, accountLabel} from '#src/shared/model.ts'
import type {Press, SignedIn} from '#src/shared/model.ts'
import {PaneRead, paneProblem} from '#src/shared/panes.ts'
import {STATE_SYMBOLS} from '#src/shared/sections.ts'

// What a failed refresh's warning opens.
const NOTICE = 'ui-notice'

const appIcons: Readonly<Record<string, string>> = appMarks

export type PaneOptions<M> = {
	// A page of its own that this one leads to, such as what is over, before the search in the bar.
	readonly aside?: View.Input<M>
	readonly content: () => View.Input<M>
	// What narrows the page, after the app's name in the bar, such as its series.
	readonly filters?: View.Input<M>
	readonly read: PaneRead
	// What the page is called, to a screen reader.
	readonly title: string
	// What stands where its first read will land: tiles of a shape, or the page's own drawing.
	readonly waiting: BonesOptions | (() => View.Input<M>)
}

// The page opened in an app, as its bar names it.
export type CrumbOptions<M> = {
	// Where the app's icon leads back to, none while nobody opened it, such as the first of a list beside it.
	readonly back: Option.Option<{readonly href: string; readonly label: string; readonly press: Press}>
	readonly lead?: View.Input<M>
	readonly title: string
}

// The signed-in account as the shell's account menu draws it, and its way out: the screen's `accountSignOut`.
export type AccountOptions = {
	readonly account: Option.Option<SignedIn>
	readonly pending: boolean
	readonly press: Press
}

// An attribute that is there or not.
function present(options: {readonly on: boolean}) {
	return options.on ? '' : undefined
}

// The account's door, the bar's last control: its picture, or a person until the server says who it is, opening its name and Sign out. Signed out, the sign-in stands in place of the whole shell.
function accountMenu<M>(h: Html.H<M>, account: AccountOptions) {
	const profile = Option.map(account.account, Struct.get('profile'))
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
						onNone: Function.constant('Account'),
						onSome: found => `Account, ${accountLabel(found.name)}`
					}),
					// Nobody to name yet.
					disabled: present({on: Option.isNone(account.account)}),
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
					signsOut &&
						account
							.press(
								h.button
									.key('sign-out')
									.class('ui-menu-item')
									.attrs({'data-menu-item': '', disabled: pendingFlag, type: 'button'}),
								'click'
							)
							.children(Icon(h, 'rectangle.portrait.and.arrow.right'), h.span.children('Sign out'))
				)
		)
}

// How a bar starts: the app's icon and name, then the page opened in it, as in Deploy / Machine. The icon leads back, and what stands beside it says where: the app, or what holds the page, as in Helpers / Proxy.
export function crumbs<M>(
	h: Html.H<M>,
	options: {readonly app: string; readonly name: string; readonly opened: Option.Option<CrumbOptions<M>>}
) {
	const back = Option.flatMap(options.opened, Struct.get('back'))
	const label = Option.getOrUndefined(Option.map(back, found => `Back to ${found.label}`))
	const [app, title] = Option.isSome(back) ? [h.span, h.h1] : [h.h1, h.h2]
	const home = RowLink(h, Option.map(back, Struct.get('href')))
		.key('home')
		.class('ui-home')
		.attrs({'aria-label': label, 'data-back': present({on: Option.isSome(back)}), 'data-home': '', title: label})
	return [
		Option.match(back, {onNone: () => home, onSome: found => found.press(home, ROW_OPEN)}).children(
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
			app.children(Option.match(back, {onNone: () => options.name, onSome: Struct.get('label')}))
		),
		...Option.toArray(
			Option.map(options.opened, page =>
				title.key('crumb').class('ui-crumb').attr('title', page.title).children(page.lead, h.span.children(page.title))
			)
		)
	]
}

// The app's one bar, the same in every app: its icon and name, the page opened in it and what narrows that; at its end a failed refresh's notice, search and the account's picture.
function appBar<M>(
	h: Html.H<M>,
	options: {
		readonly account: AccountOptions
		readonly app: string
		readonly aside: View.Input<M>
		readonly filters: View.Input<M>
		readonly name: string
		readonly notice: Option.Option<string>
		readonly opened: Option.Option<CrumbOptions<M>>
		readonly retry: Press
		readonly search: View.Input<M>
	}
) {
	return h.header
		.key('bar')
		.class('ui-bar')
		.children(
			h.div
				.class('ui-bar-start')
				.children(
					...crumbs(h, options),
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
				options.aside,
				Predicate.isNotUndefined(options.search) && Search(h, options.search),
				accountMenu(h, options.account)
			)
		)
}

// The page: what its read answered, what stands in its place, or why it failed.
function pageBody<M>(
	h: Html.H<M>,
	pane: PaneOptions<M>,
	options: {readonly listKey?: string | undefined; readonly retry: Press}
) {
	const body = h.div
		.key(`content:${options.listKey ?? ''}`)
		.class('ui-pane-body')
		.attr('data-scroll', '')
	const scroller = Predicate.isUndefined(options.listKey) ? body : body.onMount(ListPlace({key: options.listKey}))
	return Option.match(paneProblem(pane.read), {
		onNone: () => {
			if (PaneRead.is('Ready')(pane.read)) return scroller.children(pane.content())
			return Predicate.isFunction(pane.waiting)
				? scroller.children(pane.waiting())
				: h.div.key('loading').class('ui-pane-body').children(bones(h, pane.waiting))
		},
		onSome: problem =>
			h.div
				.key('problem')
				.class('ui-pane-body')
				.attr('data-recovery', '')
				.children(
					Empty(h, {
						actions: problem.retry ? [options.retry(Button(h), 'click').children('Retry')] : [],
						cause: problem.cause,
						symbol: STATE_SYMBOLS.failed,
						title: problem.title,
						tone: 'error'
					})
				)
	})
}

// An app's page: its shell, or a reader, and what opens over it, such as a dialog or a toast.
export function Screen<M>(h: Html.H<M>) {
	return h.div
}

// The shell: the one bar over the page.
export function Shell<M>(
	h: Html.H<M>,
	options: {
		readonly account: AccountOptions
		// The app's name in the catalog, such as `deploy`.
		readonly app: string
		// Kept mounted while something covers it, such as the covers under a reader, so Back restores its scroll.
		readonly hidden?: boolean | undefined
		readonly list: PaneOptions<M>
		// What the page shows, such as its series: each key returns to where it was last left.
		readonly listKey?: string | undefined
		// The app's name in its bar, such as Deploy.
		readonly name: string
		readonly notice?: string | undefined
		// The page opened in it, which its bar names.
		readonly opened?: Option.Option<CrumbOptions<M>>
		readonly retry: Press
		// The app's search field, from `SearchInput`, wired to its query.
		readonly search?: View.Input<M> | undefined
	}
) {
	return h.main
		.class('ui-shell')
		.onMount(KeepPlace({}))
		.attrs({'data-app': options.app, hidden: present({on: options.hidden === true})})
		.children(
			appBar(h, {
				account: options.account,
				app: options.app,
				aside: options.list.aside,
				filters: options.list.filters,
				name: options.name,
				// The page already says it in full.
				notice: Option.filter(Option.fromUndefinedOr(options.notice), () =>
					Option.isNone(paneProblem(options.list.read))
				),
				opened: options.opened ?? Option.none(),
				retry: options.retry,
				search: options.search
			}),
			h.section
				.key('list')
				.class('ui-pane')
				.attrs({
					'aria-busy': PaneRead.is('Loading')(options.list.read) ? 'true' : undefined,
					'aria-label': options.list.title,
					'data-pane': ''
				})
				.children(pageBody(h, options.list, options))
		)
}

// A page with one column and no bar, such as a sign-in or a problem: its title over what it says.
export function Page<M>(h: Html.H<M>, options: {readonly content: View.Input<M>; readonly title: string}) {
	return h.main.class('ui-lone').children(
		h.section
			.class('ui-pane')
			.attr('aria-labelledby', 'ui-title-page')
			.children(
				h.header.class('ui-head').children(h.h1.attrs({id: 'ui-title-page', tabindex: '-1'}).children(options.title)),
				h.div.class('ui-pane-body').children(options.content)
			)
	)
}
