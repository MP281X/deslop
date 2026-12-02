import {Array, Boolean, Function, Option, Schema} from 'effect'

import {AsyncResult} from 'effect/reactivity'

import {UserId} from '@deslop/runtime/shared/auth'

import {AuthReadFailure, readValue} from '#reads'

import {ListedSession} from './contract.ts'
import {deviceOf} from './shared.ts'

import {Mark, empty, loading, problem, row} from '#people/screen.ts'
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

export function sessionEntries(sessions: SessionsRead) {
	const rows = Option.getOrUndefined(readValue(sessions))
	if (rows === undefined && AsyncResult.isInitial(sessions)) return loading('sessions', 3)
	const notices = problem(sessions, 'sessions')
	if (rows === undefined) return notices
	if (Array.isReadonlyArrayEmpty(rows)) return [empty('No browser sessions'), ...notices]
	return [
		...Array.map(rows, session => {
			const address = Option.getOrElse(session.address, Function.constant('Unknown IP'))
			const device = Option.getOrElse(deviceOf(session.browser), Function.constant('Browser'))
			return row({
				current: session.current,
				item: {id: session.id, line: '', title: address},
				mark: Mark.cases.Device.make({
					device: Boolean.match(device === 'iPhone' || device === 'iPad' || device === 'Android', {
						onFalse: Function.constant('computer'),
						onTrue: Function.constant('phone')
					})
				}),
				session: {address, device}
			} satisfies AuthRow)
		}),
		...notices
	]
}
