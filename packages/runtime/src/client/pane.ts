import {Array, Cause, DateTime, Equal, Number, Option, Predicate, String, Struct, pipe} from 'effect'

import {AsyncResult} from 'effect/reactivity'

import {inZone} from '@deslop/components/format'
import {LOADING, PaneRead, READY, RETRY} from '@deslop/components/panes'
import type {Notice} from '@deslop/components/panes'

import {expired, noAccess} from '#client/account.ts'
import {blockingFailure, isDropped, isOutage, isOutdated} from '#client/live-stream.ts'
import {outsideTailnet} from '#client/sign-out.ts'
import {isSavedRead, liveCause} from '#client/snapshot.ts'
import {mismatchSaid} from '#client/version.ts'
import type {Mismatch} from '#client/version.ts'

// How long a failure's own words may run: one short line, the rest cut.
const CAUSE_LENGTH = 80

export type Read = AsyncResult.AsyncResult<unknown, unknown>

// The part of a page that reads, in the app that draws it: what it lists, and whether the app and its server are different versions.
export type Part = {
	readonly app: string
	readonly noun: string
	readonly session: {readonly mismatch: Option.Option<Mismatch>}
}

export type Place = Omit<Part, 'noun'>

// Why a read failed: the app cannot be reached, else the first line of the failure's own words, else the app's service to check. No app words it.
export function readCause(cause: Cause.Cause<unknown>, app: string) {
	if (isOutdated(cause)) return `${app} sent an answer this app can’t read.`
	const error = Cause.squash(cause)
	const reason = Option.getOrUndefined(
		Array.findFirst([outsideTailnet, expired, noAccess], item => Equal.equals(error, item))
	)
	if (Predicate.isNotUndefined(reason)) return reason.message
	if (isDropped(error)) return `${app} can’t be reached.`
	return pipe(
		Option.liftPredicate(error, Predicate.hasProperty('message')),
		Option.map(Struct.get('message')),
		Option.filter(Predicate.isString),
		Option.flatMap(message => Array.head(String.split(String.trim(message), /\r?\n/u))),
		Option.map(String.trim),
		Option.filter(String.isNonEmpty),
		Option.map(line =>
			line.length > CAUSE_LENGTH ? `${String.trimEnd(String.slice(line, 0, Number.decrement(CAUSE_LENGTH)))}…` : line
		),
		Option.getOrElse(() => `Check the ${app} service.`)
	)
}

// How one part of a page stands on the reads it needs: failed with nothing to show, waiting for its first answer, or ready. The part that draws it says why and offers Retry, after which an outage has to be found again before it shows.
export function paneRead(reads: readonly Read[], part: Part) {
	const failures = Array.getSomes(Array.map(reads, read => blockingFailure(read)))
	const asked = Array.some(reads, read => read.waiting && Option.exists(blockingFailure(read), isOutage))
	return pipe(
		failures,
		Array.findFirst(cause => !asked || !isOutage(cause)),
		Option.match({
			onNone: () => (Array.some(reads, read => Option.isNone(AsyncResult.value(read))) ? LOADING : READY),
			onSome: cause =>
				pipe(
					part.session.mismatch,
					// Once Update can help, it is what helps any failure but an outage.
					Option.filter(mismatch => isOutdated(cause) || (mismatch.standing === 'Ready' && !isOutage(cause))),
					Option.match({
						onNone: () => PaneRead.Failed({cause: readCause(cause, part.app), noun: part.noun}),
						onSome: mismatch => PaneRead.Outdated(Struct.pick(mismatchSaid(mismatch), ['act', 'cause']))
					})
				)
		})
	)
}

// Why what a part still shows may not be current: a copy saved on the device, or a refresh that failed; none while its first answer is on the way. Another version of the server comes before both.
export function paneNotice(reads: readonly Read[], part: Place) {
	// Out of reach, nobody knows what the server runs by now.
	const away = Array.some(
		reads,
		read =>
			AsyncResult.isFailure(read) &&
			Option.exists(isSavedRead(read) ? liveCause(read) : Option.some(read.cause), isOutage)
	)
	const mismatch = pipe(
		part.session.mismatch,
		Option.filter(() => !away),
		Option.map(known => Struct.pick(mismatchSaid(known), ['act', 'text']))
	)
	const told = Array.findFirst(reads, read => {
		if (!AsyncResult.isFailure(read) || Option.isSome(blockingFailure(read))) return Option.none<string>()
		if (!isSavedRead(read)) return Option.some(readCause(read.cause, part.app))
		if (read.waiting) return Option.none<string>()
		return Option.map(read.previousSuccess, copy => {
			const at = DateTime.makeUnsafe(copy.timestamp)
			return pipe(
				[`Saved ${inZone(at, 'day')}, ${inZone(at, 'minute')}`],
				Array.appendAll(
					pipe(
						liveCause(read),
						Option.map(cause => readCause(cause, part.app)),
						Option.toArray
					)
				),
				Array.join('. ')
			)
		})
	})
	return Option.orElse(mismatch, () => Option.map(told, text => ({act: Option.some(RETRY), text}) satisfies Notice))
}

// How a screen stands on the reads it cannot do without: what it says of them, and what the shell asks of every screen.
export function screenReads(reads: readonly Read[], part: Part) {
	const read = paneRead(reads, part)
	return {
		notice: paneNotice(reads, part),
		read,
		reads,
		shown: Option.liftPredicate(reads, () => PaneRead.is('Ready')(read))
	}
}
