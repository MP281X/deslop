import {Array, Boolean, Function, Option, Schema, String, pipe} from 'effect'
import type {DateTime} from 'effect'

import {AsyncResult} from 'effect/reactivity'

import type {Absent} from '@deslop/components/model'
import {UserId} from '@deslop/runtime/shared/auth'
import {ageOf} from '@deslop/runtime/shared/format'
import {TimeFrame} from '@deslop/runtime/shared/time'

import {AuthReadFailure, readValue} from '#reads'

import {ListedSession, SlotRequests} from './contract.ts'
import {browserOf, deviceOf} from './shared.ts'

import {Mark, empty, loading, problem, row} from '#people/screen.ts'
import type {AuthRow} from '#people/screen.ts'

const SessionsRead = AsyncResult.Schema({error: AuthReadFailure, success: Schema.Array(ListedSession)})
export type SessionsRead = typeof SessionsRead.Type
const RequestsRead = AsyncResult.Schema({error: AuthReadFailure, success: Schema.Array(SlotRequests)})
type RequestsRead = typeof RequestsRead.Type
export type SessionLabel = {
	address: string
	browser: ReturnType<typeof browserOf>
	device: string
	activity: string | Absent
}

// The session a person is asked to end.
type Ending = typeof Ending.Type
const Ending = Schema.Struct({description: Schema.String, id: Schema.String})

// How long ago a session did something a person would notice.
export function activityOf(at: DateTime.Utc, now: DateTime.Utc) {
	const age = ageOf(at, now)
	return Boolean.match(age === 'now', {onFalse: () => `${age} ago`, onTrue: Function.constant('Just now')})
}

export function sessionDescription(session: SessionLabel, current: boolean) {
	return pipe(
		[
			session.browser,
			session.device !== 'Browser' && session.device,
			session.address,
			current && 'This browser',
			session.activity !== undefined && `Last active: ${session.activity}`
		],
		Array.filter(String.isString),
		Array.join(' · ')
	)
}

// The browser sessions of whoever is signed in, the one they are asked to end, with the messages that fill them.
export const sessionsFields = {
	ending: Schema.optional(Ending),
	requests: RequestsRead,
	sessionError: Schema.optional(Schema.String),
	sessions: SessionsRead
}
export const sessionsMessages = {
	AskEndSession: {description: Schema.String, id: Schema.String},
	CancelEndSession: {},
	EndSession: {id: Schema.String},
	Requests: {range: TimeFrame, result: RequestsRead, viewer: UserId},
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
			const address = Option.getOrElse(session.address, Function.constant('Unknown IP'))
			const device = Option.getOrElse(deviceOf(session.browser), Function.constant('Browser'))
			const activity = Option.getOrUndefined(Option.map(session.lastActivityAt, at => activityOf(at, now)))
			return row({
				current: session.current,
				item: {id: session.id, line: '', title: address},
				mark: Mark.cases.Device.make({
					device: Boolean.match(device === 'iPhone' || device === 'iPad' || device === 'Android', {
						onFalse: Function.constant('computer'),
						onTrue: Function.constant('phone')
					})
				}),
				session: {activity, address, browser: browserOf(session.browser), device}
			} satisfies AuthRow)
		}),
		...notices
	]
}
