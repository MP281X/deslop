import {Array, DateTime, Duration, Schema, String, pipe} from 'effect'

import {AsyncResult} from 'effect/reactivity'

import {ageOf, agoOf, dayOf} from '@deslop/components/format'
import type {SFSymbol} from '@deslop/components/model'
import {UserId} from '@deslop/runtime/shared/auth'
import {ListedSession} from '@deslop/runtime/shared/identity'

import {GatewayReadFailure} from '#reads'

import {DirectorySession} from './contract.ts'

import type {SignedBrowser} from '#home/revocable.ts'

export type SessionsRead = typeof SessionsRead.Type
export const SessionsRead = AsyncResult.Schema({error: GatewayReadFailure, success: Schema.Array(ListedSession)})

function isToday(at: DateTime.Utc, now: DateTime.Utc) {
	return pipe(at, DateTime.distance(now), Duration.isLessThan(Duration.days(1)))
}

// When something was last active, in the line under its name: how long ago within a day, else the day.
export function lastActiveOf(at: DateTime.Utc, now: DateTime.Utc) {
	return isToday(at, now) ? String.toLowerCase(agoOf(at, now)) : dayOf(at, now)
}

export type OthersRead = typeof OthersRead.Type
export const OthersRead = AsyncResult.Schema({error: GatewayReadFailure, success: Schema.Array(DirectorySession)})

// The browser sessions of whoever is signed in and, for an admin, everyone else's, with the messages that fill them.
export const sessionsFields = {others: OthersRead, sessions: SessionsRead}
export const sessionsMessages = {
	Others: {result: OthersRead, viewer: UserId},
	Sessions: {result: SessionsRead, viewer: UserId}
}

export type Seat = {
	// The words a screen reader says for it.
	readonly label: string
	readonly symbol: SFSymbol
	readonly title: string
	readonly value: string
}

// Safari's compass, a phone for the iPhone app itself, a globe for any other browser.
function seatSymbol(session: SignedBrowser) {
	if (String.startsWith(session.title, 'Safari')) return 'safari'
	return Array.contains(['This iPhone', 'iPhone'], session.title) ? 'iphone' : 'globe'
}

// A browser as a line under its person: `Safari on Mac`, and `18h` since it was last active or the day.
export function seatOf(session: SignedBrowser, now: DateTime.Utc) {
	const value = isToday(session.at, now) ? ageOf(session.at, now) : dayOf(session.at, now)
	return {
		label: session.current
			? `${session.title}, active now`
			: `${session.title}, last active ${lastActiveOf(session.at, now)}`,
		symbol: seatSymbol(session),
		title: session.title,
		value: session.current || value === 'now' ? 'Now' : value
	} satisfies Seat
}
