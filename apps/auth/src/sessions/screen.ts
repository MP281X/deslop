import {Array, Function, Option, Schema, String, pipe} from 'effect'
import type {DateTime} from 'effect'

import {AsyncResult} from 'effect/reactivity'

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
	activity: Option.Option<string>
	address: string
	browser: ReturnType<typeof browserOf>
	device: string
}

export type Ending = typeof Ending.Type
// The session a person is asked to end.
const Ending = Schema.Struct({id: Schema.String})

// How long ago a session did something a person would notice.
export function activityOf(at: DateTime.Utc, now: DateTime.Utc) {
	const age = ageOf(at, now)
	return age === 'now' ? 'Just now' : `${age} ago`
}

export function sessionDescription(session: SessionLabel, options: {readonly current: boolean}) {
	return pipe(
		[
			session.browser,
			session.device !== 'Browser' && session.device,
			session.address,
			options.current && 'This browser',
			...Option.toArray(Option.map(session.activity, activity => `Last active: ${activity}`))
		],
		Array.filter(String.isString),
		Array.join(' · ')
	)
}

// The browser sessions of whoever is signed in, the one they are asked to end, with the messages that fill them.
export const sessionsFields = {
	// The session whose end was confirmed, until a read no longer lists it.
	ended: Schema.OptionFromOptional(Schema.String),
	ending: Schema.OptionFromOptional(Ending),
	requests: RequestsRead,
	sessionError: Schema.OptionFromOptional(Schema.String),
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
		activity: Option.map(session.lastActivityAt, at => activityOf(at, now)),
		address: Option.getOrElse(session.address, Function.constant('Unknown IP')),
		browser: browserOf(session.browser),
		device: Option.getOrElse(deviceOf(session.browser), Function.constant('Browser'))
	} satisfies SessionLabel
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
			description: sessionDescription(labelOf(session, now), {current: session.current}),
			id: session.id
		}))
	)
}

// A session leads with its browser and device, then its address; the one whose end is under way shows progress until a read no longer lists it.
export function sessionEntries(sessions: SessionsRead, now: DateTime.Utc, ended: Option.Option<string>) {
	return Option.match(readValue(sessions), {
		onNone: () => (AsyncResult.isInitial(sessions) ? loading('sessions', 3) : problem(sessions, 'sessions')),
		onSome: rows => {
			const notices = problem(sessions, 'sessions')
			if (Array.isReadonlyArrayEmpty(rows)) return [empty('No browser sessions'), ...notices]
			return [
				...Array.map(rows, session => {
					const label = labelOf(session, now)
					return row({
						answers: Option.none(),
						current: session.current,
						item: {
							id: session.id,
							line: label.address,
							overline: Option.none(),
							problem: Option.none(),
							summary: Option.none(),
							// The browser and the device it runs on lead a session.
							title: pipe(
								[label.browser, label.device !== 'Browser' && label.device],
								Array.filter(String.isString),
								Array.join(' · ')
							),
							trailing: session.current ? Option.some('This browser') : label.activity
						},
						mark: Mark.cases.Device.make({
							device:
								label.device === 'iPhone' || label.device === 'iPad' || label.device === 'Android'
									? 'phone'
									: 'computer'
						}),
						pending: Option.contains(ended, session.id),
						session: Option.some(label)
					} satisfies AuthRow)
				}),
				...notices
			]
		}
	})
}
