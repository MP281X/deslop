import {Array, DateTime, Function, Option, Schema, String, pipe} from 'effect'

import {AsyncResult} from 'effect/reactivity'

import {agoOf, inZone} from '@deslop/components/format'
import {SessionId, UserId} from '@deslop/runtime/shared/auth'
import {ListedSession, SlotRequests} from '@deslop/runtime/shared/identity'

import {GatewayReadFailure, readValue} from '#reads'

import {browserOf, deviceOf} from './shared.ts'

export type SessionsRead = typeof SessionsRead.Type
export const SessionsRead = AsyncResult.Schema({error: GatewayReadFailure, success: Schema.Array(ListedSession)})
export type RequestsRead = typeof RequestsRead.Type
export const RequestsRead = AsyncResult.Schema({error: GatewayReadFailure, success: Schema.Array(SlotRequests)})

// Where the question before a session ends was asked, so it opens from there: the session's row in the list, or its own page.
export type EndSource = typeof EndSource.Type
export const EndSource = Schema.Literals(['list', 'page'])
// The session a person is asked to end.
export class Ending extends Schema.Class<Ending, {readonly brand: unique symbol}>('gateway/Ending')({
	from: EndSource,
	id: SessionId
}) {}

export type EndAsk = typeof EndAsk.Type
// What a session's End names: `end:<list|page>:<session>`.
export const EndAsk = Schema.TemplateLiteralParser(['end:', EndSource, ':', SessionId])

export function endId(from: Ending['from'], id: SessionId) {
	return `end:${from}:${id}` as const
}

// Older sessions predate activity tracking. A sign-in is known, even when no app request was recorded.
export function sessionTime(session: ListedSession, now: DateTime.Utc) {
	const at = Option.getOrElse(session.lastActivityAt, () => session.createdAt)
	const signedIn = Option.isNone(session.lastActivityAt) || DateTime.Equivalence(at, session.createdAt)
	const age = agoOf(at, now)
	const label = signedIn ? 'Signed in' : 'Last active'
	return {
		label,
		short: age,
		spoken: `${label} ${age === 'Just now' ? 'just now' : age}`,
		value: `${inZone(at, 'day')} · ${inZone(at, 'minute')}`
	}
}

// What the question before a session ends says it is: its browser and device, where it is from, and when it last did anything.
function sessionDescription(session: ListedSession, now: DateTime.Utc) {
	return pipe(
		[
			browserOf(session.browser),
			...Option.toArray(deviceOf(session.browser)),
			Option.getOrElse(session.address, Function.constant('Unknown IP')),
			session.current && 'This browser',
			sessionTime(session, now).spoken
		],
		Array.filter(String.isString),
		Array.join(' · ')
	)
}

// The browser sessions of whoever is signed in, the one they are asked to end, with the messages that fill them.
export const sessionsFields = {
	// The session whose end failed, which its page says until another is chosen or asked to end.
	endFailed: Schema.OptionFromOptional(Schema.Struct({error: Schema.String, id: SessionId})),
	// The sessions whose end is on its way: each row waits in place until the read drops it or its end fails.
	endPending: Schema.HashSet(SessionId),
	ending: Schema.OptionFromOptional(Ending),
	requests: RequestsRead,
	sessions: SessionsRead
}
export const sessionsMessages = {
	AskEndSession: {from: EndSource, id: SessionId},
	CancelEndSession: {},
	EndSession: {id: SessionId},
	Requests: {result: RequestsRead, viewer: UserId},
	SessionEndFailed: {error: Schema.String, id: SessionId, viewer: UserId},
	SessionEnded: {viewer: UserId},
	Sessions: {result: SessionsRead, viewer: UserId}
}

export function isListed(sessions: SessionsRead, id: string) {
	return Option.exists(readValue(sessions), rows => Array.some(rows, session => session.id === id))
}

// The question before a session ends, for as long as that session is listed.
export function endingOf(ending: Option.Option<Ending>, sessions: SessionsRead, now: DateTime.Utc) {
	return pipe(
		ending,
		Option.flatMap(asked =>
			Option.flatMap(readValue(sessions), rows => Array.findFirst(rows, session => session.id === asked.id))
		),
		Option.map(session => ({
			description: sessionDescription(session, now),
			from: Option.match(ending, {onNone: Function.constant('list' as const), onSome: asked => asked.from}),
			id: session.id
		}))
	)
}
