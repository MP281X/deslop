import {Array, Function, Option, Schema, String, pipe} from 'effect'
import type {DateTime} from 'effect'

import {AsyncResult} from 'effect/reactivity'

import {ageOf, rangeLabel} from '@deslop/components/format'
import {SessionId, UserId} from '@deslop/runtime/shared/auth'
import {TimeFrame} from '@deslop/runtime/shared/time'

import {AuthReadFailure, readValue} from '#reads'

import {ListedSession, EndIdleParams} from './contract.ts'
import {browserOf, deviceOf} from './shared.ts'

export type SessionsRead = typeof SessionsRead.Type
export const SessionsRead = AsyncResult.Schema({error: AuthReadFailure, success: Schema.Array(ListedSession)})
export class IdleQuestion extends Schema.Class<IdleQuestion, {readonly brand: unique symbol}>('auth/IdleQuestion')({
	action: Schema.String,
	description: Schema.String,
	input: EndIdleParams,
	label: Schema.String,
	title: Schema.String
}) {}

// Where the question before a session ends was asked, so it opens from there: the session's row in the list, or its own page.
export type EndSource = typeof EndSource.Type
export const EndSource = Schema.Literals(['list', 'page'])
// The session a person is asked to end.
export class Ending extends Schema.Class<Ending, {readonly brand: unique symbol}>('auth/Ending')({
	from: EndSource,
	id: SessionId
}) {}

export type EndAsk = typeof EndAsk.Type
// What a session's End names: `end:<list|page>:<session>`.
export const EndAsk = Schema.TemplateLiteralParser(['end:', EndSource, ':', SessionId])

export function endId(from: Ending['from'], id: SessionId) {
	return `end:${from}:${id}` as const
}

// How long ago a session did something a person would notice.
export function activityOf(at: DateTime.Utc, now: DateTime.Utc) {
	const age = ageOf(at, now)
	return age === 'now' ? 'Just now' : `${rangeLabel(age)} ago`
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
	// The sessions whose end is on its way: each row waits in place until the read drops it or its end fails.
	endPending: Schema.HashSet(SessionId),
	ending: Schema.OptionFromOptional(Ending),
	idleFailed: Schema.Boolean,
	idleQuestion: Schema.OptionFromOptional(IdleQuestion),
	sessions: SessionsRead
}
export const sessionsMessages = {
	AskEndSession: {from: EndSource, id: SessionId},
	AskIdle: {question: IdleQuestion},
	CancelEndSession: {},
	EndIdle: {input: EndIdleParams},
	EndSession: {id: SessionId},
	IdleEndFailed: {viewer: UserId},
	SessionEndFailed: {id: SessionId, viewer: UserId},
	SessionEnded: {viewer: UserId},
	Sessions: {range: TimeFrame, result: SessionsRead, viewer: UserId}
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
