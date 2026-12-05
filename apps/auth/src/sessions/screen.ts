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

export type Ending = typeof Ending.Type
// The session a person is asked to end.
const Ending = Schema.Struct({id: Schema.String})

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
	// The session whose end was confirmed, until a read no longer lists it.
	ended: Schema.optional(Schema.String),
	ending: Schema.optional(Ending),
	requests: RequestsRead,
	sessionError: Schema.optional(Schema.String),
	sessions: SessionsRead
}
export const sessionsMessages = {
	AskEndSession: {id: Schema.String},
	CancelEndSession: {},
	EndSession: {id: Schema.String},
	Requests: {range: TimeFrame, result: RequestsRead, viewer: UserId},
	SessionEnded: {failed: Schema.Boolean, viewer: UserId},
	Sessions: {result: SessionsRead, viewer: UserId}
}

function labelOf(session: ListedSession, now: DateTime.Utc) {
	return {
		activity: Option.getOrUndefined(Option.map(session.lastActivityAt, at => activityOf(at, now))),
		address: Option.getOrElse(session.address, Function.constant('Unknown IP')),
		browser: browserOf(session.browser),
		device: Option.getOrElse(deviceOf(session.browser), Function.constant('Browser'))
	} satisfies SessionLabel
}

// The question before a session ends, for as long as that session is listed.
export function endingOf(ending: Ending | Absent, sessions: SessionsRead, now: DateTime.Utc) {
	return pipe(
		Option.fromUndefinedOr(ending),
		Option.flatMap(asked =>
			Option.flatMap(readValue(sessions), rows => Array.findFirst(rows, session => session.id === asked.id))
		),
		Option.map(session => ({description: sessionDescription(labelOf(session, now), session.current), id: session.id})),
		Option.getOrUndefined
	)
}

// A session leads with its browser and device, then its address; the one whose end is under way shows progress until a read no longer lists it.
export function sessionEntries(sessions: SessionsRead, now: DateTime.Utc, ended?: string) {
	const rows = Option.getOrUndefined(readValue(sessions))
	if (rows === undefined && AsyncResult.isInitial(sessions)) return loading('sessions', 3)
	const notices = problem(sessions, 'sessions')
	if (rows === undefined) return notices
	if (Array.isReadonlyArrayEmpty(rows)) return [empty('No browser sessions'), ...notices]
	return [
		...Array.map(rows, session => {
			const label = labelOf(session, now)
			const seen = Boolean.match(session.current, {
				onFalse: () => label.activity,
				onTrue: Function.constant('This browser')
			})
			return row({
				current: session.current,
				item: {
					id: session.id,
					line: label.address,
					// The browser and the device it runs on lead a session.
					title: pipe(
						[label.browser, label.device !== 'Browser' && label.device],
						Array.filter(String.isString),
						Array.join(' · ')
					),
					...(seen !== undefined && {trailing: seen})
				},
				mark: Mark.cases.Device.make({
					device: Boolean.match(label.device === 'iPhone' || label.device === 'iPad' || label.device === 'Android', {
						onFalse: Function.constant('computer'),
						onTrue: Function.constant('phone')
					})
				}),
				pending: session.id === ended,
				session: label
			} satisfies AuthRow)
		}),
		...notices
	]
}
