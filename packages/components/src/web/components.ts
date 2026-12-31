import './system.css'

import {Option, Predicate} from 'effect'

import {Mount} from 'effect/ui'
import type {View} from 'effect/ui'
import type {Html} from 'effect/ui/html'

import {Button, IconButton} from './controls.ts'
import {Empty} from './feedback.ts'
import {Icon} from './icon.ts'
import {watch} from './layout.ts'
import {Page} from './shell.ts'

import {MESSAGE_SYMBOLS, SIGN_IN, appMarkOf, failureAlert} from '#src/shared/components.ts'
import type {Components, SignInOptions} from '#src/shared/components.ts'
import type {AccountSignOut, FailureAlertOptions, PaneLeaf, Press} from '#src/shared/model.ts'

// The app's sign-in, as the iPhone draws it: its mark on a tile, its name, how one signs in, then one full-width Continue with GitHub that waits while the sign-in runs.
function signInView<M>(h: Html.H<M>, options: SignInOptions) {
	return h.div.class('ui-sign-in').children(
		h.span
			.class('ui-sign-in-mark')
			.attr('aria-hidden', 'true')
			.children(
				Option.match(appMarkOf(options.app), {
					onNone: () => Icon(h, 'person.crop.circle'),
					onSome: source => h.img.attrs({alt: '', 'data-pixel': '', src: source})
				})
			),
		h.h2.children(options.app),
		...Option.toArray(
			Option.map(options.failure, cause => h.p.attrs({'data-tone': 'error', role: 'alert'}).children(cause))
		),
		options
			.press(Button(h, {disabled: options.running, variant: 'primary'}), 'click')
			.attr('aria-busy', options.running ? 'true' : undefined)
			.children(
				options.running ? h.span.class('ui-spinner').attr('aria-hidden', 'true') : Icon(h, 'github'),
				options.running ? SIGN_IN.running : SIGN_IN.action
			)
	)
}

// The drawing for one app on the web.
export function webComponents<M>(): Components<Html.H<M>, PaneLeaf<View.Input<M>>, View.Content<M>> {
	return {
		button: (h, options) =>
			options
				.press(
					Button(h, {disabled: options.disabled, variant: options.destructive === true ? 'danger' : undefined}),
					'click'
				)
				// What Escape presses on a page of its own.
				.attr('data-back', options.symbol === 'chevron.left' ? '' : undefined)
				.children(Icon(h, options.symbol), options.label),
		layout: (h, options) => Page(h, {content: options.content, title: document.title}),
		message: (h, options, actions) =>
			Empty(h, {
				actions,
				cause: options.cause,
				symbol: MESSAGE_SYMBOLS[options.kind],
				title: options.title,
				tone: options.kind === 'refused' ? 'error' : undefined
			}),
		signIn: signInView
	}
}

// A long alert wraps. Leave enough scroll for the last row or chart to clear it.
const NoticeRoom = Mount.makeStream('NoticeRoom', {args: {}}, (node: HTMLElement) =>
	watch<never>(() => {
		const screen = node.parentElement
		const size = new ResizeObserver(() => screen?.style.setProperty('--notice', `${node.offsetHeight}px`))
		size.observe(node)
		return () => {
			size.disconnect()
			screen?.style.removeProperty('--notice')
		}
	})
)

// A failed write, the one way every app's web says so: the iPhone's `failureAlert` as a toast at the page's foot, its title and cause in one line, and OK to close it. It interrupts, as the alert does.
export function failureToast<M>(h: Html.H<M>, alert: FailureAlertOptions) {
	return h.div
		.class('ui-toast')
		.onMount(NoticeRoom({}))
		.children(
			Icon(h, 'exclamationmark.triangle', 14),
			h.p
				.attr('role', 'alert')
				.children(Predicate.isUndefined(alert.cause) ? alert.label : `${alert.label}. ${alert.cause}`),
			alert.dismiss(Button(h), 'click').children('OK')
		)
}

// What came in from elsewhere, such as a booking shared on the iPhone, and the way to it.
export function arrivedToast<M>(
	h: Html.H<M>,
	options: {readonly dismiss: Press; readonly open: Press; readonly text: string}
) {
	return h.div
		.class('ui-toast')
		.onMount(NoticeRoom({}))
		.attr('data-tone', 'healthy')
		.children(
			Icon(h, 'checkmark.circle', 14),
			h.p.attr('role', 'status').children(options.text),
			options.open(Button(h), 'click').children('Show'),
			options.dismiss(IconButton(h, {label: 'Dismiss', symbol: 'xmark'}), 'click')
		)
}

// A sign-out the server did not confirm can leave an admitted account usable: the failed write's toast, where the iPhone shows `accountAlert`.
export function accountNotice<M>(
	h: Html.H<M>,
	account: {readonly acknowledge: Press; readonly problem: AccountSignOut['problem']}
) {
	return Option.map(account.problem, problem =>
		failureToast(h, failureAlert({cause: problem.text, dismiss: account.acknowledge, title: problem.title}))
	)
}
