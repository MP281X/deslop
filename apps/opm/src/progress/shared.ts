import {Array, Equal, Function, HashMap, Option, Predicate, Result, Struct, pipe} from 'effect'

import {Manifest, Position, ProgressPoint, ReadingChapter, readingAt} from '#chapters/contract.ts'
import type {ChapterKey, ProgressVersion} from '#chapters/contract.ts'
import {Progress, Unsent} from '#chapters/shared.ts'
import type {PlannedSave} from '#chapters/shared.ts'

export type UnsentPlaces = HashMap.HashMap<ChapterKey, Unsent>

// Reading on from the place kept, or from the one the server last showed. Turning back keeps a chapter finished, as it does on the server.
export function recorded(places: UnsentPlaces, save: PlannedSave, progress: Option.Option<Progress>): UnsentPlaces {
	const key = save.intent.chapter
	const kept = Option.getOrUndefined(HashMap.get(places, key))
	const seen = kept?.seen ?? Option.flatMap(progress, shown => readingAt(shown.positions, key))
	return pipe(
		Position.commit(save.intent, save.pages, Predicate.isUndefined(kept) ? seen : Option.some(kept.position)),
		Result.getOrElse(Option.none<Position>),
		Option.match({
			onNone: () => places,
			onSome: position =>
				HashMap.set(
					places,
					key,
					Unsent.make({base: kept?.base ?? save.base, key, position, seen, sent: kept?.sent ?? []})
				)
		})
	)
}

// Nothing is left to send: the server stands where the phone does.
export function isSettled(place: Unsent) {
	return Array.isReadonlyArrayEmpty(place.sent) && Option.contains(place.seen, place.position)
}

// The places the live progress does not show yet. One the server took leaves once its commit arrives.
export function stillUnsent(places: UnsentPlaces, progress: Option.Option<Progress>) {
	return HashMap.filter(
		places,
		place =>
			!isSettled(place) ||
			!Option.exists(progress, shown => shown.epoch !== place.base.epoch || shown.version >= place.base.version)
	)
}

// The place to send again over where the server stands now, or none when another reader moved or reset the chapter and theirs holds.
// Within one run of the server its version tells: only this phone's own unanswered save may have moved it. A restart begins the versions again, so there the place itself is compared, page and finished together.
export function rebased(place: Unsent, server: {base: ProgressVersion; reading: Option.Option<Position>}) {
	const own = Option.exists(server.reading, reading => Array.contains(place.sent, reading))
	const unmoved = server.base.epoch !== place.base.epoch && Equal.equals(server.reading, place.seen)
	// Refused at the very version it was sent over: the chapter no longer has the page.
	if (Equal.equals(server.base, place.base) || !(own || unmoved)) return Option.none<Unsent>()
	return Option.some(Unsent.make(Struct.assign(place, {base: server.base, seen: server.reading, sent: []})))
}

// What the phone shows: its own places over the ones the server last sent.
export function withUnsent(progress: Progress, places: UnsentPlaces) {
	if (HashMap.isEmpty(places)) return progress
	return Progress.make(
		Struct.assign(progress, {
			positions: HashMap.reduce(places, progress.positions, (positions, place, key) =>
				HashMap.set(
					positions,
					key,
					ProgressPoint.make({
						key,
						reading: Option.some(place.position),
						version: pipe(
							positions,
							HashMap.get(key),
							Option.match({onNone: Function.constant(0), onSome: point => point.version})
						)
					})
				)
			)
		})
	)
}

// A chapter's page list opens at the place the phone kept for it.
export function manifestWithUnsent(places: UnsentPlaces) {
	return (manifest: Manifest) => {
		const place = Option.getOrUndefined(HashMap.get(places, manifest.key))
		if (Predicate.isUndefined(place) || !Manifest.isAnyOf(['Selected'])(manifest)) return manifest
		return {
			...manifest,
			chapter: ReadingChapter.make(Struct.assign(manifest.chapter, {reading: Option.some(place.position)}))
		} satisfies Manifest
	}
}
