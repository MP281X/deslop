import {Equal, Function, Option, Predicate, Struct, pipe} from 'effect'

import type {WriteFeedback} from './modifiers.ts'
import type {Leaf} from './pane.ts'
import {packageView, system} from './swift-ui.ts'
import {encodeJson} from './tiles.ts'

import {Profile} from '#src/shared/model.ts'
import type {Press, SFSymbol, SignedIn} from '#src/shared/model.ts'
import {MismatchBar, RETRY} from '#src/shared/panes.ts'
import type {Notice} from '#src/shared/panes.ts'

// One item of the sidebar and what it opens.
export type SidebarItemOptions = {
	// How many of something wait there, such as new chapters.
	readonly count: number
	readonly id: string
	readonly symbol: SFSymbol
	// What VoiceOver reads.
	readonly title: string
}

// The account behind the sidebar's button: the screen's `accountSignOut`.
export type AccountOptions = {
	readonly account: Option.Option<SignedIn>
	readonly pending: boolean
	readonly press: Press
	readonly signIn: Press
	readonly signsIn: boolean
}

// Each completed write as one haptic: `count` grows by one per write, `feedback` says how the last one ended.
export type Writes = {readonly count: number; readonly feedback: WriteFeedback}

const page = packageView<{
	readonly accent: string
	readonly account: string
	readonly items: string
	readonly mismatch: string
	readonly notice: string
	readonly selected: string
	readonly writeCount: number
	readonly writeFeedback: string
}>('SidebarPageView', ['open', 'retry', 'signIn', 'signOut'])

// The page itself, or what stands over it once nothing else does, such as an alert.
export const pagePart = packageView<{readonly over: boolean}>('PagePartView', [])

// The items a page moves between, and what hears the one chosen, made with `chooseRow`.
export type SidebarItemsOptions = {
	readonly items: readonly SidebarItemOptions[]
	readonly open: Press
	readonly selected: string
}

// A notice as the iPhone draws it: a warning's words, or the version mismatch its own bar tells.
export function noticeOf(notice: Option.Option<Notice>) {
	const retries = Option.exists(notice, told => Equal.equals(told.act, Option.some(RETRY)))
	return {
		mismatch: pipe(
			notice,
			Option.filter(() => !retries),
			Option.map(told => MismatchBar.make(told))
		),
		warning: pipe(
			notice,
			Option.filter(() => retries),
			Option.map(Struct.get('text'))
		)
	}
}

// The version mismatch as a Swift view's own bar reads it; what covers the page shows it too.
export function mismatchProp(notice: Option.Option<Notice>) {
	return Option.match(noticeOf(notice).mismatch, {
		onNone: Function.constant(''),
		onSome: bar => encodeJson({act: Option.getOrUndefined(bar.act), text: bar.text})
	})
}

// One page under the Duo's sidebar: the account at its top and any items under it, or along the top on the open Duo in portrait. A tap opens an item, and a slide opens each it passes at once, so `open` may come several times in quick succession.
export function sidebarPage<M>(options: {
	// The app's own colour, such as `APP_TINTS.stash.dark`.
	readonly accent: string
	readonly account: AccountOptions
	readonly main: Leaf<M>
	// Why the page may be out of date, such as the server out of reach: a warning in the sidebar, whose menu says it and offers Retry. Another version of the server stands at the page's foot, with Update.
	readonly notice: Option.Option<Notice>
	// The system's alert or question, over everything.
	readonly over?: Leaf<M> | undefined
	// Asks again for what the notice is about.
	readonly retry: Press
	readonly sidebar?: SidebarItemsOptions | undefined
	readonly writes?: Writes | undefined
}) {
	const view = page<M>()
		.prop('accent', options.accent)
		.prop('items', encodeJson(options.sidebar?.items ?? []))
		.prop('mismatch', mismatchProp(options.notice))
		.prop('notice', Option.getOrElse(noticeOf(options.notice).warning, Function.constant('')))
		.prop('selected', options.sidebar?.selected ?? '')
		.prop(
			'account',
			pipe(
				options.account.account,
				Option.match({
					onNone: () => ({signsOut: false}),
					onSome: signedIn => ({
						avatar: Option.getOrUndefined(signedIn.profile.avatar),
						initial: Profile.initial(signedIn.profile),
						name: signedIn.profile.name,
						signsOut: signedIn.signOut
					})
				}),
				shown => encodeJson({...shown, signingOut: options.account.pending, signsIn: options.account.signsIn})
			)
		)
		.prop('writeCount', options.writes?.count ?? 0)
		.prop('writeFeedback', options.writes?.feedback ?? 'success')
		.children(pagePart<M>().key('main').children(options.main), options.over)
	const opens = Predicate.isUndefined(options.sidebar) ? view : options.sidebar.open(view, 'open')
	const asks = options.retry(options.account.signIn(options.account.press(opens, 'signOut'), 'signIn'), 'retry')
	return system.Host<M>().key('page').style({flex: 1}).children(asks)
}
