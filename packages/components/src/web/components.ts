import './system.css'

import {Option, Predicate} from 'effect'

import type {View} from 'effect/ui'
import type {Html} from 'effect/ui/html'

import {Button} from './controls.ts'
import {Empty, Notice, Toast} from './feedback.ts'
import {Icon} from './icon.ts'
import {Page} from './shell.ts'
import {ReadStatus} from './status.ts'

import {MESSAGE_SYMBOLS, SIGN_IN, SIGN_OUT, SIGN_OUT_FAILED, appMarkOf, failureAlert} from '#src/shared/components.ts'
import type {Components, SignInOptions} from '#src/shared/components.ts'
import type {FailureAlertOptions, PaneLeaf, Press} from '#src/shared/model.ts'

// The app's sign-in, as the iPhone draws it: its mark on a tile, its name, how one signs in, then one full-width Continue with GitHub that waits while the sign-in runs.
function signInView<M>(h: Html.H<M>, options: SignInOptions) {
	return h.div.class('ui-sign-in').children(
		h.span
			.class('ui-sign-in-mark')
			.attr('aria-hidden', 'true')
			.children(
				Option.match(appMarkOf(options.app), {
					onNone: () => Icon(h, 'person.crop.circle'),
					onSome: source => h.img.attrs({alt: '', 'data-pixel': '', height: '40', src: source, width: '40'})
				})
			),
		h.h2.children(options.app),
		h.p.children(SIGN_IN.subtitle),
		...Option.toArray(
			Option.map(options.failure, cause => h.p.attrs({'data-tone': 'error', role: 'alert'}).children(cause))
		),
		options
			.press(Button(h, {disabled: options.running, variant: 'primary'}), 'click')
			.attr('aria-busy', options.running ? 'true' : undefined)
			.children(
				options.running ? h.span.class('ui-spinner').attr('aria-hidden', 'true') : Icon(h, 'github'),
				options.running ? SIGN_IN.running : SIGN_IN.action
			),
		...Option.toArray(
			Option.map(options.signOut, signOut =>
				signOut
					.press(Button(h, {disabled: signOut.pending, variant: 'ghost'}), 'click')
					.children(Icon(h, SIGN_OUT.symbol), SIGN_OUT.label)
			)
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
				.children(Icon(h, options.symbol), options.label),
		layout: (h, options) => Page(h, {content: options.content, status: ReadStatus(h, {}), title: document.title}),
		// A message with nothing to press is one the screen waits on, such as a sign-in; failed and empty states sit centred in their column.
		message: (h, options, actions) =>
			Empty(h, {
				actions,
				busy: options.kind === 'busy',
				cause: options.cause,
				symbol: options.kind === 'busy' ? undefined : MESSAGE_SYMBOLS[options.kind],
				title: options.title,
				tone: options.kind === 'failure' || options.kind === 'refused' ? 'error' : undefined
			}),
		notice: (h, text) => Notice(h, {text, tone: 'error'}),
		signIn: signInView
	}
}

// A failed write, the one way every app's web says so: the iPhone's `failureAlert` as a toast at the page's foot, its title and cause in one line, OK to close it and Retry when asking again can help.
export function failureToast<M>(h: Html.H<M>, alert: FailureAlertOptions) {
	return Toast(h, {
		action: [
			alert.dismiss(Button(h), 'click').children('OK'),
			Predicate.isNotUndefined(alert.failure.retry) && alert.failure.retry(Button(h), 'click').children('Retry')
		],
		text: Predicate.isUndefined(alert.failure.cause) ? alert.label : `${alert.label}. ${alert.failure.cause}`,
		tone: 'error'
	})
}

// A sign-out the server did not confirm can leave an admitted account usable: the failed write's toast, where the iPhone shows `accountAlert`.
export function accountNotice<M>(
	h: Html.H<M>,
	account: {readonly acknowledge: Press; readonly problem: Option.Option<string>}
) {
	return Option.map(account.problem, cause =>
		failureToast(h, failureAlert({cause, dismiss: account.acknowledge, title: SIGN_OUT_FAILED}))
	)
}
