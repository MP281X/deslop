import {Array, Cause, Effect, Equal, Number, Option, Schema, Struct, pipe} from 'effect'

import type {Component, View} from 'effect/ui'

import {deleteQuestion, failureAlert} from '@deslop/components/components'

import {readCause} from '#client/pane.ts'
import {press} from '#client/parts.ts'

// What a screen does to its app's data, the same in every app: an action shows as done the moment it is asked, one that destroys for good asks first, and one the server refuses is taken back with the reason.

// What failed, such as “Couldn’t delete Rome, Sun 3 Jan”, and why. Without a title the cause stands alone.
export class Failure extends Schema.Class<Failure, {readonly brand: unique symbol}>('runtime/Failure')({
	cause: Schema.String,
	title: Schema.OptionFromOptionalKey(Schema.String).pipe(Schema.withConstructorDefault(Effect.succeedNone))
}) {
	static of(error: unknown, what: {readonly app: string; readonly title: string}) {
		return Option.some(Failure.make({cause: readCause(Cause.fail(error), what.app), title: Option.some(what.title)}))
	}
}

// How many actions have ended and how the last one did: the iPhone plays one haptic for each.
export class Writes extends Schema.Class<Writes, {readonly brand: unique symbol}>('runtime/Writes')({
	count: Schema.Natural,
	feedback: Schema.Literals(['error', 'success'])
}) {}

export function actionFields<A>(action: Schema.Codec<A, unknown>) {
	return {
		// Waits for its question to be answered.
		asking: Schema.Option(action),
		failure: Schema.Option(Failure),
		// Shown as done: under way, or answered but not in what the server last said. `heard` is whether the server spoke since it was asked.
		shown: Schema.Array(Schema.Struct({action, answered: Schema.Boolean, heard: Schema.Boolean})),
		writes: Writes
	}
}

export type Actions<A> = {
	readonly asking: Option.Option<A>
	readonly failure: Option.Option<Failure>
	readonly shown: readonly {readonly action: A; readonly answered: boolean; readonly heard: boolean}[]
	readonly writes: Writes
}

export const NO_ACTIONS = {
	asking: Option.none(),
	failure: Option.none(),
	shown: [],
	writes: Writes.make({count: 0, feedback: 'success'})
} satisfies Actions<never>

// The messages of a screen that acts. Its own update runs the command for `Act` and for the `Confirm` of what it asked.
export function actionMessages<A>(action: Schema.Codec<A, unknown>) {
	return {
		Act: {action},
		Answered: {action, failure: Schema.Option(Failure)},
		Ask: {action},
		Confirm: {},
		DismissFailure: {},
		DismissQuestion: {}
	}
}

export function begun<A>(model: Actions<A>, action: A) {
	return {
		asking: Option.none<A>(),
		failure: Option.none<Failure>(),
		shown: Array.append(model.shown, {action, answered: false, heard: false})
	}
}

// One that failed is no longer shown as done, so what it changed stands again beside the reason. Neither is one the server spoke of before it answered, unless `awaited` still misses it there.
export function answered<A>(
	model: Actions<A>,
	answer: {readonly action: A; readonly failure: Option.Option<Failure>},
	awaited: (action: NoInfer<A>) => boolean
) {
	const failed = Option.isSome(answer.failure)
	return {
		failure: Option.orElse(answer.failure, () => model.failure),
		shown: Array.flatMap(model.shown, item => {
			if (!Equal.equals(item.action, answer.action)) return [item]
			return failed || (item.heard && !awaited(item.action)) ? [] : [{...item, answered: true}]
		}),
		writes: Writes.make({
			count: Number.increment(model.writes.count),
			feedback: failed ? ('error' as const) : ('success' as const)
		})
	}
}

// Once the server speaks again, an answered action is in what it says, unless `awaited` still misses it there.
export function caughtUp<A>(model: Pick<Actions<A>, 'shown'>, awaited: (action: A) => boolean) {
	return Array.flatMap(model.shown, item => (item.answered && !awaited(item.action) ? [] : [{...item, heard: true}]))
}

export function isShownDone<A>(model: Pick<Actions<A>, 'shown'>, is: (action: A) => boolean) {
	return Array.some(model.shown, item => is(item.action))
}

// What stands over a screen that acts: the question before it destroys something, by its name, while that is still there, and why the last action failed.
export function actionParts<M, Props, V extends View.Elements, A>(
	p: Component.PartsHelper<M, Props, V>,
	model: Actions<A>,
	options: {
		readonly message: {
			readonly Confirm: () => NoInfer<M>
			readonly DismissFailure: () => NoInfer<M>
			readonly DismissQuestion: () => NoInfer<M>
		}
		readonly nameOf: (action: A) => Option.Option<string>
	}
) {
	const dismissFailure = press(p, options.message.DismissFailure())
	return {
		dismissFailure,
		failure: Option.map(model.failure, failed =>
			failureAlert({cause: failed.cause, dismiss: dismissFailure, title: Option.getOrUndefined(failed.title)})
		),
		question: pipe(
			model.asking,
			Option.flatMap(options.nameOf),
			Option.map(name =>
				deleteQuestion(name, {
					confirm: press(p, options.message.Confirm()),
					dismiss: press(p, options.message.DismissQuestion())
				})
			)
		),
		...Struct.pick(model, ['writes'])
	}
}
