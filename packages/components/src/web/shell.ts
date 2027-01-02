import './system.css'

import {Equal, Function, Option, Predicate, Struct, pipe} from 'effect'

import type {View} from 'effect/ui'
import type {Html} from 'effect/ui/html'

import {Menu, Search} from './controls.ts'
import {ActButton, Failed} from './feedback.ts'
import {Icon} from './icon.ts'
import {ROW_OPEN, RowLink} from './menu.ts'
import {KeepPlace, ListPlace} from './place.ts'
import {Avatar} from './status.ts'

import {SIGN_OUT} from '#src/shared/components.ts'
import {appMarks} from '#src/shared/marks.ts'
import {Profile, accountLabel} from '#src/shared/model.ts'
import type {Press, SignedIn} from '#src/shared/model.ts'
import {PaneRead, RETRY, paneProblem} from '#src/shared/panes.ts'
import type {Notice} from '#src/shared/panes.ts'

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
	// What stands where its first read will land.
	readonly waiting: () => View.Input<M>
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

// The account's door, the bar's last control: its picture, or a person until the server says who it is, opening its name and Sign out. Signed out, the sign-in stands in place of the whole shell.
function accountMenu<M>(h: Html.H<M>, account: AccountOptions) {
	const profile = Option.map(account.account, Struct.get('profile'))
	const signsOut = Option.exists(account.account, Struct.get('signOut'))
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
					popovertarget: 'ui-account-menu',
					title: 'Account',
					type: 'button'
				})
				// Nobody to name yet.
				.disabled(Option.isNone(account.account))
				.children(
					Option.match(profile, {
						onNone: () => Icon(h, 'person.crop.circle'),
						onSome: found => Avatar(h, {initial: Profile.initial(found), url: found.avatar})
					})
				),
			Menu(h, {id: 'ui-account-menu', label: 'Account'}).children(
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
								.attrs({'data-menu-item': '', type: 'button'})
								.disabled(account.pending),
							'click'
						)
						.children(Icon(h, SIGN_OUT.symbol), h.span.children(SIGN_OUT.label))
			)
		)
}

export function BarStart<M>(h: Html.H<M>) {
	return h.div.class('ui-bar-start')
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
		.attrs({'aria-label': label, 'data-back': Option.isSome(back) ? '' : undefined, 'data-home': '', title: label})
	return [
		Option.match(back, {onNone: () => home, onSome: found => found.press(home, ROW_OPEN)}).children(
			h.span
				.class('ui-mark')
				.children(h.img.attrs({alt: '', 'data-pixel': '', src: appIcons[options.app] ?? '/apple-touch-icon.png'})),
			app.children(Option.match(back, {onNone: () => options.name, onSome: Struct.get('label')}))
		),
		...Option.toArray(
			Option.map(options.opened, page =>
				title.key('crumb').class('ui-crumb').attr('title', page.title).children(page.lead, h.span.children(page.title))
			)
		)
	]
}

function retries(notice: Notice) {
	return Equal.equals(notice.act, Option.some(RETRY))
}

// The app and its server are different versions, said whole, with Update once it can help; nothing for any other notice. What covers the page's bar shows it too.
export function VersionNotice<M>(h: Html.H<M>, notice: Option.Option<Notice>, press: Press) {
	return pipe(
		notice,
		Option.filter(told => !retries(told)),
		Option.map(told =>
			h.span
				.key('version')
				.class('ui-version')
				.attr('role', 'status')
				.children(
					Icon(h, 'exclamationmark.triangle', 14),
					h.span.children(told.text),
					...Option.toArray(Option.map(told.act, act => ActButton(h, act, press)))
				)
		),
		Option.getOrUndefined
	)
}

// The app's one bar, the same in every app: its icon and name, the page opened in it, a failed refresh's notice and what narrows the page; at its end search and the account's picture.
function appBar<M>(
	h: Html.H<M>,
	options: {
		readonly account: AccountOptions
		readonly app: string
		readonly aside: View.Input<M>
		readonly filters: View.Input<M>
		readonly name: string
		readonly notice: Option.Option<Notice>
		readonly opened: Option.Option<CrumbOptions<M>>
		readonly retry: Press
		readonly search: View.Input<M>
	}
) {
	return h.header
		.key('bar')
		.class('ui-bar')
		.children(
			BarStart(h).children(
				...crumbs(h, options),
				// Keep the warning's place so a lost connection never moves a filter under a finger.
				h.span
					.key('notice')
					.class('ui-bar-notice')
					.children(
						VersionNotice(h, options.notice, options.retry),
						...pipe(
							options.notice,
							Option.filter(retries),
							Option.match({
								onNone: Function.constant([]),
								onSome: told => [
									// Its words open under it, with Retry.
									h.button
										.key('warning')
										.attrs({'aria-label': told.text, popovertarget: NOTICE, title: told.text, type: 'button'})
										.children(
											Icon(h, 'exclamationmark.triangle', 14),
											h.span.attr('aria-hidden', 'true').children(told.text)
										),
									h.span
										.key('words')
										.attrs({id: NOTICE, popover: 'auto', role: 'status'})
										.children(told.text, ActButton(h, RETRY, options.retry))
								]
							})
						)
					),
				Predicate.isNotUndefined(options.filters) &&
					h.div.key('filters').class('ui-bar-filters').children(options.filters)
			),
			h.div
				.class('ui-bar-end')
				.children(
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
		onNone: () => scroller.children(PaneRead.is('Ready')(pane.read) ? pane.content() : pane.waiting()),
		onSome: problem =>
			h.div
				.key('problem')
				.class('ui-pane-body')
				.attr('data-recovery', '')
				.children(Failed(h, problem, options.retry))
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
		readonly notice?: Notice | undefined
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
		.attrs({'data-app': options.app, hidden: options.hidden === true ? '' : undefined})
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

// A bar above a full-bleed surface. Its content can disappear while the hit area stays put.
export function OverlayBar<M>(h: Html.H<M>) {
	return h.header.class('ui-bar').attr('data-overlay', '')
}

export function Subtitle<M>(h: Html.H<M>) {
	return h.span.class('ui-subtitle')
}
