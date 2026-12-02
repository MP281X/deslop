import {Array, Boolean, Function, Match, Option, Schema, pipe} from 'effect'
import type {DateTime} from 'effect'

import {AsyncResult} from 'effect/reactivity'

import {UserId} from '@deslop/runtime/shared/auth'
import {ageOf, clockOf, dayOf} from '@deslop/runtime/shared/format'

import {AuthReadFailure, readValue} from '#reads'

import {ListedSession} from './contract.ts'
import {browserOf, deviceOf} from './shared.ts'

import {Mark, empty, lineOf, loading, problem, row} from '#people/screen.ts'
import type {AuthRow} from '#people/screen.ts'

const SessionsRead = AsyncResult.Schema({error: AuthReadFailure, success: Schema.Array(ListedSession)})
export type SessionsRead = typeof SessionsRead.Type

// The browser sessions of whoever is signed in, with the message that fills them.
export const sessionsFields = {sessionError: Schema.optional(Schema.String), sessions: SessionsRead}
export const sessionsMessages = {
	EndSession: {id: Schema.String},
	SessionEnded: {failed: Schema.Boolean, viewer: UserId},
	Sessions: {result: SessionsRead, viewer: UserId}
}

export function sessionEntries(sessions: SessionsRead, now: DateTime.Utc) {
	const rows = Option.getOrUndefined(readValue(sessions))
	if (rows === undefined && AsyncResult.isInitial(sessions)) return loading('sessions', 3)
	const notices = problem(sessions, 'sessions')
	if (rows === undefined) return notices
	if (Array.isReadonlyArrayEmpty(rows)) return [empty('No browser sessions'), ...notices]
	return [
		...Array.map(rows, session => {
			const address = Option.getOrUndefined(session.address)
			const device = Option.getOrUndefined(deviceOf(session.browser))
			const expires = `Expires ${dayOf(session.expiresAt, now)}, ${clockOf(session.expiresAt)}`
			const activity = Option.match(session.lastActivityAt, {
				onNone: Function.constant('No activity recorded'),
				onSome: at => `Used ${ageOf(at, now)}`
			})
			return row({
				current: session.current,
				item: {
					id: session.id,
					line: Boolean.match(session.current, {onFalse: () => address ?? '', onTrue: Function.constant('')}),
					summary: lineOf([session.current && address, expires]),
					title: lineOf([browserOf(session.browser), device]),
					trailing: activity
				},
				mark: Mark.cases.Device.make({
					device: pipe(
						Match.value(device),
						Match.when(undefined, Function.constant('browser' as const)),
						Match.when('Android', Function.constant('android' as const)),
						Match.when('Linux', Function.constant('linux' as const)),
						Match.when('Windows', Function.constant('windows' as const)),
						Match.orElse(Function.constant('apple' as const))
					)
				}),
				session: {address: address ?? 'Unknown IP', device: device ?? 'Browser'}
			} satisfies AuthRow)
		}),
		...notices
	]
}
