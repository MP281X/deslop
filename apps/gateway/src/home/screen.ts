import {Array, Cause, Number, Option, Predicate, Schema, pipe} from 'effect'
import type {DateTime} from 'effect'

import {AsyncResult} from 'effect/reactivity'
import {UiSchema} from 'effect/ui'

import {RECONNECTING} from '@deslop/components/format'
import {LOADING, PaneRead, READY} from '@deslop/components/panes'
import {blockingFailure} from '@deslop/runtime/client/live-stream'
import {isSavedRead, savedNotice} from '@deslop/runtime/client/snapshot'
import {AuthError} from '@deslop/runtime/shared/auth'
import {Account} from '@deslop/runtime/shared/schema'

import type {ShellScreen} from '#app'
import {GatewayReadFailure, GatewayRoute} from '#reads'

import {keysFields, keysMessages} from '#ai-proxy/screen.ts'
import {canRevoke, listed, revokeFields, revokeMessages} from '#revokes/screen.ts'
import {Revocable} from '#revokes/shared.ts'
import {seatOf, sessionsFields, sessionsMessages} from '#sessions/screen.ts'
import {usageFields, usageMessages} from '#usage/screen.ts'

// What the list beside the spend is of.
export const BROWSERS = 'Browsers'

// How many key saves and revokes have finished, and how the last one ended: the iPhone plays one haptic for each.
export class Writes extends Schema.Class<Writes, {readonly brand: unique symbol}>('gateway/Writes')({
	count: Schema.Finite,
	feedback: Schema.Literals(['error', 'success'])
}) {
	static next(writes: Writes, feedback: Writes['feedback']) {
		return Writes.make({count: Number.increment(writes.count), feedback})
	}
}

export type AccountRead = typeof AccountRead.Type
export const AccountRead = AsyncResult.Schema({error: GatewayReadFailure, success: Account})

export type Model = typeof Model.Type
// oxlint-disable-next-line @deslop/lint/schema-class -- effect/ui's evolve rebuilds the model as a plain record.
export const Model = Schema.Struct({
	...keysFields,
	...revokeFields,
	...sessionsFields,
	...usageFields,
	account: AccountRead,
	route: GatewayRoute,
	writes: Writes
})

export type Message = typeof Message.Type
export const Message = UiSchema.TaggedEnum({
	...keysMessages,
	...revokeMessages,
	...sessionsMessages,
	...usageMessages,
	Account: {result: AccountRead},
	Back: {},
	// How many failed revokes its alert told of.
	DismissFailure: {refused: Schema.Int},
	Highlight: {model: Schema.String},
	Route: {route: GatewayRoute}
})

export type GatewayScreen = ReturnType<typeof gatewayScreen>
// The screen inside the shell: a sign-in that came back here says why it failed until the next one does.
export function gatewayScreen(screen: ShellScreen) {
	return {
		...screen,
		problem: Option.map(screen.problem, problem =>
			Option.match(screen.signInError, {
				onNone: () => problem,
				onSome: text => (problem.signIn && !problem.signInFailed ? {...problem, signInFailed: true, text} : problem)
			})
		)
	}
}

// Why a read shows nothing new, in the line above the page.
function noticeOf(read: AsyncResult.AsyncResult<unknown, unknown>, what: string) {
	if (!AsyncResult.isFailure(read)) return Option.none<string>()
	if (isSavedRead(read)) return savedNotice(read)
	const error = Option.getOrUndefined(Cause.findErrorOption(read.cause))
	if (Schema.is(AuthError)(error) && Predicate.isTagged(error.reason, 'Failed')) return Option.some(error.message)
	return Option.some(Option.isSome(blockingFailure(read)) ? RECONNECTING : `Couldn’t refresh ${what}`)
}

// Whether the page can be drawn without moving again. The reads wait for the account, so one that is out of reach is why there is nothing yet.
function readOf(model: Model) {
	if (!(
		AsyncResult.isInitial(model.keys) ||
		AsyncResult.isInitial(model.sessions) ||
		AsyncResult.isInitial(model.usage)
	)) {
		return READY
	}
	return Option.isSome(blockingFailure(model.account))
		? PaneRead.Failed({cause: RECONNECTING, noun: 'Gateway'})
		: LOADING
}

// How the page stands, and what it last failed to read. One read's outage never hides another's data.
export function homeOf(model: Model) {
	return {
		read: readOf(model),
		stale: Array.head(
			Array.getSomes([
				noticeOf(model.usage, 'usage'),
				noticeOf(model.keys, 'keys'),
				noticeOf(model.sessions, 'browsers')
			])
		)
	}
}

// The browsers signed in, each with when it was last active and, but for the one in use, which signs out from the account, whether it can be signed out now.
export function browsersOf(model: Model, now: DateTime.Utc) {
	return pipe(
		listed(model),
		Array.filter(Revocable.isAnyOf(['Session'])),
		Array.map(row => ({
			...seatOf(row.session, now),
			id: row.id,
			signOut: Option.liftPredicate(
				{id: `sign-out:${row.id}`, ready: canRevoke(model, row)},
				() => !row.session.current
			)
		}))
	)
}

export type Browser = ReturnType<typeof browsersOf>[number]

// The writes that failed and are not dismissed yet, in one alert; `count` tells one with more in it apart.
export function failureOf(refused: Model['refused']) {
	if (!Array.isReadonlyArrayNonEmpty(refused)) return Option.none()
	if (refused.length === 1) return Option.some({...Array.headNonEmpty(refused), count: 1})
	return Option.some({
		count: refused.length,
		text: pipe(
			refused,
			Array.map(found => `${found.title}. ${found.text}`),
			Array.join('\n')
		),
		title: 'Some changes failed'
	})
}
