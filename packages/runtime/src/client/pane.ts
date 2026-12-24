import {Array, Cause, Number, Option, Predicate, String, Struct, pipe} from 'effect'

import {AsyncResult} from 'effect/reactivity'

import {updateToRead} from '@deslop/components/format'
import {LOADING, PaneRead, READY} from '@deslop/components/panes'

import {blockingFailure, isDropped, isOutdated} from '#client/live-stream.ts'
import {isSavedRead, savedNotice} from '#client/snapshot.ts'

// How long a failure's own words may run: one short line, the rest cut.
const CAUSE_LENGTH = 80

export type Read = AsyncResult.AsyncResult<unknown, unknown>

// Why a read failed: Reconnecting… only while a dropped connection opens again by itself, else the first line of the failure's own words, else the app's service to check. No app words it.
function readCause(cause: Cause.Cause<unknown>, app: string) {
	if (isOutdated(cause)) return updateToRead(app)
	const error = Cause.squash(cause)
	if (isDropped(error)) return 'Reconnecting…'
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

// How one part of a page stands on the reads it needs: failed with nothing to show, waiting for its first answer, or ready. The part that draws it says why and offers Retry.
export function paneRead(reads: readonly Read[], part: {readonly app: string; readonly noun: string}) {
	return pipe(
		reads,
		Array.map(read => blockingFailure(read)),
		Array.getSomes,
		Array.head,
		Option.match({
			onNone: () => (Array.some(reads, read => Option.isNone(AsyncResult.value(read))) ? LOADING : READY),
			onSome: cause =>
				isOutdated(cause)
					? PaneRead.Outdated(part)
					: PaneRead.Failed({cause: readCause(cause, part.app), noun: part.noun})
		})
	)
}

// Why what a part still shows may not be current: a copy saved on the device, or a refresh that failed; none while its first answer is on the way.
export function paneNotice(reads: readonly Read[], app: string) {
	return Array.findFirst(reads, read => {
		if (!AsyncResult.isFailure(read) || Option.isSome(blockingFailure(read))) return Option.none<string>()
		return isSavedRead(read) ? savedNotice(read) : Option.some(readCause(read.cause, app))
	})
}
