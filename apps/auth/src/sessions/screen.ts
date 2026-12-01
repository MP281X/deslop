import {Array, Boolean, Function, Option, Schema} from 'effect'
import type {DateTime} from 'effect'

import {AsyncResult} from 'effect/reactivity'

import {UserId} from '@deslop/runtime/shared/auth'
import {ageOf, clockOf, dayOf} from '@deslop/runtime/shared/format'

import {AuthReadFailure, readValue} from '#reads'

import {ListedSession} from './contract.ts'
import {browserOf, deviceOf} from './shared.ts'

import {Mark, lineOf, loading, notice, problem, row} from '#people/screen.ts'
import type {AuthRow} from '#people/screen.ts'

const SessionsRead = AsyncResult.Schema({error: AuthReadFailure, success: Schema.Array(ListedSession)})
export type SessionsRead = typeof SessionsRead.Type

// The browser sessions of whoever is signed in, with the message that fills them.
export const sessionsFields = {sessions: SessionsRead}
export const sessionsMessages = {Sessions: {result: SessionsRead, viewer: UserId}}

function sessionRow(session: ListedSession, now: DateTime.Utc) {
	const address = Option.getOrUndefined(session.address)
	const device = Option.getOrUndefined(deviceOf(session.browser))
	const expires = `Expires ${dayOf(session.expiresAt, now)}, ${clockOf(session.expiresAt)}`
	const activity = Option.match(session.lastActivityAt, {
		onNone: Function.constant('No activity recorded'),
		onSome: at => `Used ${ageOf(at, now)}`
	})
	function logo() {
		if (device === undefined) return 'browser'
		if (device === 'Android') return 'android'
		if (device === 'Linux') return 'linux'
		if (device === 'Windows') return 'windows'
		return 'apple'
	}
	return {
		current: session.current,
		item: {
			id: session.id,
			line: Boolean.match(session.current, {onFalse: () => address ?? '', onTrue: Function.constant('')}),
			summary: lineOf([session.current && address, expires]),
			title: lineOf([browserOf(session.browser), device]),
			trailing: activity
		},
		mark: Mark.cases.Device.make({device: logo()})
	} satisfies AuthRow
}

export function sessionEntries(sessions: SessionsRead, now: DateTime.Utc) {
	const rows = Option.getOrUndefined(readValue(sessions))
	if (rows === undefined && AsyncResult.isInitial(sessions)) return loading('sessions', 3)
	const notices = problem(sessions, 'sessions')
	if (rows === undefined) return notices
	if (Array.isReadonlyArrayEmpty(rows)) return [notice('No browser sessions'), ...notices]
	return [...Array.map(rows, session => row(sessionRow(session, now))), ...notices]
}
