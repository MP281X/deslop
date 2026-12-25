import {Array, Cache, DateTime, Effect, Equal, Filter, HashSet, Option, Ref, Schema, pipe} from 'effect'

import {Series, keyOf} from './contract.ts'
import type {ChapterIdentity, ChapterKey} from './contract.ts'
import {makeProviderRead} from './provider-read.ts'
import {chapterSources} from './providers.ts'

// The two kinds of sites: the readers have a chapter first, the community indexes follow days or months behind.
export type SourceKind = typeof SourceKind.Type
export const SourceKind = Schema.Literals(['readers', 'indexes'])

// A page whose host says that it is gone, and its chapter.
type DeadPage = readonly [ChapterKey, string]

const discoveryRound = Effect.fnUntraced(function* (
	sources: ReturnType<typeof chapterSources>,
	saved: readonly ChapterIdentity[],
	due: readonly SourceKind[],
	confirmed: readonly DeadPage[]
) {
	const now = yield* DateTime.now
	const known = HashSet.fromIterable(saved)
	// A dead page asks only the sites of its own series, before they are due.
	const broken = Array.dedupe(Array.map(confirmed, entry => entry[0].series))
	function seriesFrom(kind: SourceKind) {
		return Array.contains(due, kind) ? Series.literals : broken
	}
	const gone = HashSet.fromIterable(Array.map(confirmed, entry => entry[1]))
	// A saved chapter is read again only for a repair.
	const settled = HashSet.difference(known, HashSet.fromIterable(Array.map(confirmed, entry => entry[0])))
	const releases = yield* sources.releases(seriesFrom('readers'))
	const [found, failed] = Array.separate(
		yield* Effect.forEach(
			pipe(
				Array.getSomes(releases),
				Array.flatten,
				Array.filter(post => !HashSet.has(settled, keyOf(post))),
				Array.dedupeWith((left, right) => Equal.equals(keyOf(left), keyOf(right)))
			),
			post => Effect.result(Effect.mapError(sources.chapter(post, now, gone), error => ({error, key: keyOf(post)}))),
			{concurrency: 4}
		)
	)
	const covered = HashSet.union(settled, HashSet.fromIterable(Array.map(found, keyOf)))
	// What only a community lists fills a gap or stands in for a dead page.
	const spare = Array.filter(
		yield* sources.indexed(seriesFrom('indexes'), saved, now),
		chapter => !HashSet.has(covered, keyOf(chapter)) && !Array.some(chapter.pages, page => HashSet.has(gone, page))
	)
	const filled = HashSet.fromIterable(Array.map(spare, keyOf))
	const [fresh, revisions] = Array.partition(
		[...found, ...spare],
		Filter.fromPredicate(chapter => !HashSet.has(known, keyOf(chapter)))
	)
	return {
		fresh,
		readerOutage: Array.isReadonlyArrayNonEmpty(releases) && Array.every(releases, Option.isNone),
		revisions,
		unreadable: Array.filter(failed, entry => !HashSet.has(filled, entry.key))
	}
})

export const makeDiscovery = Effect.gen(function* () {
	const provider = yield* makeProviderRead
	const sources = chapterSources(provider)
	const reported = yield* Ref.make(HashSet.empty<DeadPage>())
	// Every device that shows a page reports it, so its host is asked about it once in ten minutes.
	const probes = yield* Cache.make({capacity: 1024, lookup: provider.probe, timeToLive: '10 minutes'})
	return {
		// The reported pages that are gone. A timeout is not evidence of it.
		dead: Effect.gen(function* () {
			const reports = yield* Ref.getAndSet(reported, HashSet.empty())
			return yield* Effect.filter(reports, page => Cache.get(probes, page[1]), {concurrency: 4})
		}),
		// Whether the page is news, for a round to look into.
		report: Effect.fnUntraced(function* (chapter: ChapterIdentity, src: string) {
			if (yield* Cache.has(probes, src)) return false
			yield* Ref.update(reported, reports => HashSet.add(reports, [keyOf(chapter), src] as const))
			return true
		}),
		// Reads the sites that are due, and those that may have a dead page.
		round: (saved: readonly ChapterIdentity[], due: readonly SourceKind[], dead: readonly DeadPage[]) =>
			discoveryRound(sources, saved, due, dead)
	}
})
