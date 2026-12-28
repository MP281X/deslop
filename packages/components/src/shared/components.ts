import {Array, Option, Predicate, Record, Schema, String, pipe} from 'effect'

import {APP_TITLES} from '#src/shared/apps.gen.ts'
import {appMarks} from '#src/shared/marks.ts'
import type {
	ButtonOptions,
	FailureAlertOptions,
	PaneLeaf,
	Press,
	QuestionOptions,
	QuestionPresses,
	SymbolName
} from '#src/shared/model.ts'
import {STATE_SYMBOLS} from '#src/shared/sections.ts'

// What a whole-screen message is about, which picks its symbol: a refusal, a wait for somebody's decision, or a link that leads nowhere.
export type MessageKind = typeof MessageKind.Type
export const MessageKind = Schema.Literals(['missing', 'refused', 'waiting'])

// Each whole-screen message's symbol, the same on the web and the iPhone.
export const MESSAGE_SYMBOLS = {
	missing: STATE_SYMBOLS.missing,
	refused: 'lock',
	waiting: 'clock'
} as const satisfies Record<MessageKind, SymbolName>

// A whole-screen message: a short title, and the one-line cause under it.
export type MessageOptions = {cause?: string | undefined; kind: MessageKind; title: string}

// The screen an app opens on before it knows who is there, worded alike in every app on both platforms: the app's mark and name, how one signs in, and one full-width way in.
export const SIGN_IN = {
	action: 'Continue with GitHub',
	running: 'Signing in…',
	subtitle: 'Sign in with your Gateway account'
} as const

// An app's sign-in: its name, such as Deploy, whose mark leads the screen, why the last attempt failed, and the way in, which waits while a sign-in runs.
export type SignInOptions = {
	readonly app: string
	readonly failure: Option.Option<string>
	readonly press: Press
	readonly running: boolean
}

// Sign out, worded and drawn alike wherever a session can end.
export const SIGN_OUT = {label: 'Sign out', symbol: 'rectangle.portrait.and.arrow.right'} as const satisfies {
	readonly label: string
	readonly symbol: SymbolName
}

// An app's own mark by its name, such as `Deploy` or `OPM`, where the catalog draws one.
export function appMarkOf(app: string) {
	return Record.get<string, string>(appMarks, String.toLowerCase(app))
}

// An app's name as a person reads it, such as OPM; one without a title by its words, as `my-app` reads My App.
export function appTitle(app: string) {
	return (
		Option.getOrUndefined(Record.get<string, string>(APP_TITLES, app)) ??
		pipe(String.split(app, '-'), Array.map(String.capitalize), Array.join(' '))
	)
}

// What a screen's view draws with, implemented once per host: `H` is the host's element builders and `C` its content.
export type Components<H, C, S> = {
	button: (host: H, options: ButtonOptions) => PaneLeaf<C>
	layout: (host: H, options: {content: C}) => S
	message: (host: H, options: MessageOptions, actions: readonly C[]) => PaneLeaf<C>
	signIn: (host: H, options: SignInOptions) => PaneLeaf<C>
}

// Delete, for what is owned and goes for good, worded and drawn alike in every app's rows, toolbars, swipes and questions.
export const DELETE = {label: 'Delete', symbol: 'trash'} as const satisfies {
	readonly label: string
	readonly symbol: SymbolName
}

// Takes back what somebody was given.
export const REMOVE = {label: 'Remove', symbol: 'xmark'} as const satisfies {
	readonly label: string
	readonly symbol: SymbolName
}

// The question before a delete, worded alike in every app: `Delete “Milano to Udine”?`.
export function deleteTitle(name: string) {
	return `${DELETE.label} “${name}”?`
}

export function deleteQuestion(name: string, presses: QuestionPresses) {
	return {...presses, act: DELETE, title: deleteTitle(name)} satisfies QuestionOptions
}

// What a sign-out the server did not confirm and a failed sign-in are titled, on every surface.
export const SIGN_OUT_FAILED = 'Couldn’t finish signing out'
export const SIGN_IN_FAILED = 'Couldn’t sign in'

// A failed action as the iPhone's system alert, and on the web as `failureToast`: `title` names what failed, such as “Couldn’t delete FR 206”, with the cause under it, or without one the cause stands alone; OK closes it.
export function failureAlert(options: {cause: string; dismiss: Press; title?: string | undefined}) {
	return {
		cause: Predicate.isUndefined(options.title) ? undefined : options.cause,
		dismiss: options.dismiss,
		label: options.title ?? options.cause
	} satisfies FailureAlertOptions
}
