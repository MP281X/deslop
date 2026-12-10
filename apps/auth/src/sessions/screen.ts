import {Array, Function, Option, Schema, String, pipe} from 'effect'
import type {DateTime} from 'effect'

import {AsyncResult} from 'effect/reactivity'

import {ageOf} from '@deslop/components/format'
import {SessionId, UserId} from '@deslop/runtime/shared/auth'
import {TimeFrame} from '@deslop/runtime/shared/time'

import {AuthReadFailure, readValue} from '#reads'

import {ListedSession, SlotRequests} from './contract.ts'
import {browserOf, deviceOf} from './shared.ts'

const SessionsRead = AsyncResult.Schema({error: AuthReadFailure, success: Schema.Array(ListedSession)})
export type SessionsRead = typeof SessionsRead.Type
const RequestsRead = AsyncResult.Schema({error: AuthReadFailure, success: Schema.Array(SlotRequests)})
type RequestsRead = typeof RequestsRead.Type

export type Ending = typeof Ending.Type
// The session a person is asked to end.
const Ending = Schema.Struct({id: SessionId})

// How long ago a session did something a person would notice.
export function activityOf(at: DateTime.Utc, now: DateTime.Utc) {
	const age = ageOf(at, now)
	return age === 'now' ? 'Just now' : `${age} ago`
}

// What the question before a session ends says it is: its browser and device, where it is from, and when it last did anything.
function sessionDescription(session: ListedSession, now: DateTime.Utc) {
	return pipe(
		[
			browserOf(session.browser),
			...Option.toArray(deviceOf(session.browser)),
			Option.getOrElse(session.address, Function.constant('Unknown IP')),
			session.current && 'This browser',
			...Option.toArray(Option.map(session.lastActivityAt, at => `Last active: ${activityOf(at, now)}`))
		],
		Array.filter(String.isString),
		Array.join(' · ')
	)
}

// The browser sessions of whoever is signed in, the one they are asked to end, with the messages that fill them.
export const sessionsFields = {
	// The session whose end failed, which its page says until another is chosen or asked to end.
	endFailed: Schema.OptionFromOptional(SessionId),
	ending: Schema.OptionFromOptional(Ending),
	requests: RequestsRead,
	sessions: SessionsRead
}
export const sessionsMessages = {
	AskEndSession: {id: SessionId},
	CancelEndSession: {},
	EndSession: {id: SessionId},
	Requests: {range: TimeFrame, result: RequestsRead, viewer: UserId},
	SessionEndFailed: {id: SessionId, viewer: UserId},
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
		Option.map(session => ({description: sessionDescription(session, now), id: session.id}))
	)
}
