import {Array, DateTime, Equal, Function, HashMap, Option, Order, Predicate, Result, Struct, pipe} from 'effect'

import {
	Manifest,
	Position,
	ProgressPoint,
	ReadingChapter,
	ReadingIntent,
	byReadTime,
	readingAt
} from '#chapters/contract.ts'
import type {ChapterKey, ProgressVersion} from '#chapters/contract.ts'
import {Progress, TimedPosition, Unsent, baseOf} from '#chapters/shared.ts'
import type {PlannedSave} from '#chapters/shared.ts'

function positionOf(place: TimedPosition) {
	return Position.make({done: place.done, page: place.page})
}

export type UnsentPlaces = HashMap.HashMap<ChapterKey, Unsent>

// Nothing is left to send: the server stands where the phone does.
export function isSettled(place: Unsent) {
	return Array.isReadonlyArrayEmpty(place.sent) && Option.contains(place.seen, place.position)
}

// When a page turned now is read: after every place shown, even where this phone's clock says otherwise, so its chapter is always the one read last.
export function turnedAt(shown: Progress, now: DateTime.Utc) {
	return pipe(
		Array.fromIterable(HashMap.values(shown.positions)),
		Array.map(Struct.get('readAt')),
		Array.reduce(Option.none<DateTime.Utc>(), Order.max(byReadTime)),
		Option.match({
			onNone: Function.constant(now),
			onSome: latest => DateTime.max(now, DateTime.add(latest, {milliseconds: 1}))
		})
	)
}

// A place kept by an app from before times were noted was read after the server's last word, and before anything read since.
export function datedAfter(heard: DateTime.Utc) {
	const next = DateTime.add(heard, {milliseconds: 1})
	function dated(place: TimedPosition) {
		return TimedPosition.make(Struct.assign(place, {readAt: Option.orElseSome(place.readAt, Function.constant(next))}))
	}
	// All alike, so a page already sent is still known as the same one.
	return (place: Unsent) =>
		Unsent.make(
			Struct.assign(place, {
				position: dated(place.position),
				seen: Option.map(place.seen, dated),
				sent: Array.map(place.sent, dated)
			})
		)
}

// Turning back keeps a chapter finished, as it does on the server. A page is read on from the place kept, sent or not, unless it was turned over a later one in the same run of the server.
export function recorded(places: UnsentPlaces, save: PlannedSave, readAt: DateTime.Utc): UnsentPlaces {
	const key = save.intent.chapter
	const from = pipe(
		HashMap.get(places, key),
		Option.filter(
			kept => !isSettled(kept) || kept.base.epoch !== save.base.epoch || kept.base.version >= save.base.version
		),
		Option.match({
			onNone: () => {
				const seen = Option.map(save.seen, position => TimedPosition.make(position))
				return {base: save.base, position: seen, seen, sent: []}
			},
			onSome: kept => ({base: kept.base, position: Option.some(kept.position), seen: kept.seen, sent: kept.sent})
		})
	)
	return pipe(
		Position.commit(save.intent, save.pages, Option.map(from.position, positionOf)),
		Result.getOrElse(Option.none<Position>),
		Option.match({
			onNone: () => places,
			onSome: position =>
				HashMap.set(
					places,
					key,
					Unsent.make({
						base: from.base,
						key,
						// A page turned to again was read later; a Finish that changes nothing leaves the place and its time as they are.
						position: pipe(
							from.position,
							Option.filter(
								kept => !ReadingIntent.isAnyOf(['Turn'])(save.intent) && Equal.equals(positionOf(kept), position)
							),
							Option.getOrElse(() => TimedPosition.make(Struct.assign(position, {readAt: Option.some(readAt)})))
						),
						seen: from.seen,
						sent: from.sent
					})
				)
		})
	)
}

// The places the live progress does not show yet. One the server took leaves once its commit arrives.
export function stillUnsent(places: UnsentPlaces, progress: Option.Option<Progress>) {
	return HashMap.filter(
		places,
		place =>
			!isSettled(place) ||
			!Option.exists(progress, shown => shown.epoch === place.base.epoch && shown.version >= place.base.version)
	)
}

// The place to send again over where the server stands now, or none when another reader moved or reset the chapter and theirs holds.
// Within one run of the server its version tells: only this phone's own unanswered save may have moved it. A restart begins the versions again, so there the place itself is compared, page and finished together.
export function rebased(place: Unsent, server: {base: ProgressVersion; reading: Option.Option<Position>}) {
	const own = Array.findFirst(place.sent, sent => Option.contains(server.reading, positionOf(sent)))
	const unmoved =
		server.base.epoch !== place.base.epoch && Equal.equals(server.reading, Option.map(place.seen, positionOf))
	// Refused at the very version it was sent over: the chapter no longer has the page.
	if (Equal.equals(server.base, place.base) || (Option.isNone(own) && !unmoved)) return Option.none<Unsent>()
	// Of the times one page was read, the server is only sure to have the first; the others go again, which changes nothing where they arrived.
	return Option.some(Unsent.make(Struct.assign(place, {base: server.base, seen: unmoved ? place.seen : own, sent: []})))
}

// The places that hold after what the server just said. One it says nothing newer about stays as it is; the others go on from where it stands now, or leave when another reader moved or reset the chapter.
export function reconciled(places: UnsentPlaces, progress: Progress): UnsentPlaces {
	return HashMap.filterMap(places, (place, key) => {
		const base = baseOf(progress, key)
		if (base.epoch === place.base.epoch && base.version <= place.base.version) return Result.succeed(place)
		return Result.fromOption(rebased(place, {base, reading: readingAt(progress.positions, key)}), Function.constVoid)
	})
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
						readAt: place.position.readAt,
						reading: Option.some(positionOf(place.position)),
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

// A chapter's page list opens at the place the phone kept for it. One the server took counts only over a page list from before that, never over a later change made elsewhere.
export function manifestWithUnsent(places: UnsentPlaces) {
	return (manifest: Manifest) => {
		const place = Option.getOrUndefined(HashMap.get(places, manifest.key))
		if (Predicate.isUndefined(place) || !Manifest.isAnyOf(['Selected'])(manifest)) return manifest
		const listed: ProgressVersion = manifest.chapter.base
		if (isSettled(place) && (place.base.epoch !== listed.epoch || place.base.version <= listed.version)) return manifest
		return {
			...manifest,
			chapter: ReadingChapter.make(Struct.assign(manifest.chapter, {reading: Option.some(positionOf(place.position))}))
		} satisfies Manifest
	}
}
