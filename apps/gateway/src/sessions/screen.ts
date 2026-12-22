import {Array, DateTime, Duration, Schema, String, pipe} from 'effect'

import {AsyncResult} from 'effect/reactivity'

import {ageOf, agoOf, dayOf} from '@deslop/components/format'
import type {SFSymbol} from '@deslop/components/model'

import {GatewayReadFailure} from '#reads'

import {ListedSession} from './contract.ts'

import type {SignedBrowser} from '#revokes/shared.ts'

export type SessionsRead = typeof SessionsRead.Type
export const SessionsRead = AsyncResult.Schema({error: GatewayReadFailure, success: Schema.Array(ListedSession)})

// The browsers signed in, with the message that fills them.
export const sessionsFields = {sessions: SessionsRead}
export const sessionsMessages = {Sessions: {result: SessionsRead}}

// Safari's compass, a phone for the iPhone app itself, a globe for any other browser.
function seatSymbol(session: SignedBrowser) {
	if (String.startsWith(session.title, 'Safari')) return 'safari' as const
	if (Array.contains(['This iPhone', 'iPhone'], session.title)) return 'iphone' as const
	return 'globe' as const
}

// A browser as a line: `Safari on Mac`, and `18h` since it was last active, or the day; `label` says it whole, for a screen reader.
export function seatOf(session: SignedBrowser, now: DateTime.Utc) {
	const today = pipe(session.at, DateTime.distance(now), Duration.isLessThan(Duration.days(1)))
	const value = today ? ageOf(session.at, now) : dayOf(session.at, now)
	const last = today ? String.toLowerCase(agoOf(session.at, now)) : value
	return {
		label: session.current ? `${session.title}, active now` : `${session.title}, last active ${last}`,
		symbol: seatSymbol(session) satisfies SFSymbol,
		title: session.title,
		value: session.current || value === 'now' ? 'Now' : value
	}
}
