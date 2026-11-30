import {Boolean, Function, Option, pipe} from 'effect'

import type {Components} from '#src/shared/components.ts'
import type {Absent, ListOptions, Press, Selection} from '#src/shared/model.ts'

export type Problem = {readonly back: boolean; readonly signIn: boolean; readonly text: string}

// The screen in place of an app's content when the shell finds a refusal or a sign-in to make, a link that leads nowhere, or the app has a read to retry.
export function problemScreen<H, C, S>(
	host: H,
	ui: Components<H, C, S>,
	problem: {
		readonly back?: Press
		readonly retry?: Press
		readonly signIn?: {readonly press: Press; readonly running: boolean}
		readonly signOutProblem?: string | Absent
		readonly text: string
	}
) {
	const signingIn = problem.signIn?.running === true
	return ui.layout(host, {
		content: ui.message(
			host,
			Boolean.match(signingIn, {onFalse: Function.constant(problem.text), onTrue: Function.constant('Signing in…')}),
			[
				...pipe(
					Option.fromUndefinedOr(problem.signIn),
					Option.filter(() => !signingIn),
					Option.map(signIn => ui.button(host, {label: 'Continue with GitHub', press: signIn.press})),
					Option.toArray
				),
				...pipe(
					Option.fromUndefinedOr(problem.retry),
					Option.map(press => ui.button(host, {label: 'Retry', press})),
					Option.toArray
				),
				...pipe(
					Option.fromUndefinedOr(problem.back),
					Option.map(press => ui.button(host, {label: 'Back', press})),
					Option.toArray
				),
				...pipe(
					Option.fromUndefinedOr(problem.signOutProblem),
					Option.map(text => ui.notice(host, text)),
					Option.toArray
				)
			]
		)
	})
}

// The shell's own problem as a screen, if the app has one: its sign-in, its refusal, or its link that leads nowhere.
export function shellProblem<H, C, S>(
	host: H,
	ui: Components<H, C, S>,
	screen: {
		readonly authenticate: Press
		readonly problem: Problem | Absent
		readonly selection: Pick<Selection, 'back'>
		readonly signingIn: boolean
		readonly signOutProblem?: string | Absent
	}
) {
	if (screen.problem === undefined) return undefined
	return problemScreen(host, ui, {
		signOutProblem: screen.signOutProblem,
		text: screen.problem.text,
		...Boolean.match(screen.problem.back, {onFalse: () => ({}), onTrue: () => ({back: screen.selection.back})}),
		...Boolean.match(screen.problem.signIn, {
			onFalse: () => ({}),
			onTrue: () => ({signIn: {press: screen.authenticate, running: screen.signingIn}})
		})
	})
}

// An app's whole screen: the shell's problem when there is one, else its list beside its detail.
export function workspace<H, C, S>(
	host: H,
	ui: Components<H, C, S>,
	screen: {
		readonly authenticate: Press
		readonly id: string | Absent
		readonly loading: boolean
		readonly problem: Problem | Absent
		readonly selection: Selection
		readonly signingIn: boolean
	},
	options: {
		readonly detail: ListOptions<C>['detail']
		readonly detailToolbar?: ListOptions<C>['detailToolbar']
		readonly list?: ListOptions<C>['list']
		readonly mark?: ListOptions<C>['mark']
		readonly name?: ListOptions<C>['name']
		readonly sheet?: ListOptions<C>['sheet']
		readonly toolbar?: ListOptions<C>['toolbar']
	}
) {
	const problem = shellProblem(host, ui, screen)
	if (problem !== undefined) return problem
	return ui.listDetail(host, {
		defaultId: screen.id,
		detailToolbar: options.detailToolbar,
		...Option.match(Option.fromUndefinedOr(options.detail), {
			onNone: () => ({}),
			onSome: content => ({detail: content})
		}),
		list: options.list,
		loading: screen.loading,
		mark: options.mark,
		name: options.name,
		selection: screen.selection,
		sheet: options.sheet,
		toolbar: options.toolbar
	})
}
