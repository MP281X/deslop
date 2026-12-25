import {Array, Cache, DateTime, Effect, Equal, Filter, HashSet, Option, Ref, Schema, Struct, pipe} from 'effect'

import {Series, keyOf} from './contract.ts'
import type {ChapterIdentity, ChapterRepair} from './contract.ts'
import {makeProviderRead} from './provider-read.ts'
import {chapterSources} from './providers.ts'

// The two kinds of sites: the readers have a chapter first, the community indexes follow days or months behind.
export type SourceKind = typeof SourceKind.Type
export const SourceKind = Schema.Literals(['readers', 'indexes'])

const discoveryRound = Effect.fnUntraced(function* (
	sources: ReturnType<typeof chapterSources>,
	saved: readonly ChapterIdentity[],
	due: readonly SourceKind[],
	confirmed: readonly ChapterRepair[]
) {
	const now = yield* DateTime.now
	const known = HashSet.fromIterable(saved)
	// A site that is not due is asked only for the series of a dead page.
	function seriesFrom(kind: SourceKind, broken: readonly ChapterRepair[]) {
		return Array.contains(due, kind) ? Series.literals : Array.dedupe(Array.map(broken, entry => entry.chapter.series))
	}
	const gone = HashSet.fromIterable(Array.map(confirmed, Struct.get('src')))
	// A saved chapter is read again only for a repair.
	const settled = HashSet.difference(known, HashSet.fromIterable(Array.map(confirmed, Struct.get('chapter'))))
	const releases = yield* sources.releases(seriesFrom('readers', confirmed))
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
	const unrepaired = Array.filter(confirmed, entry => !HashSet.has(covered, entry.chapter))
	// What only a community lists fills a gap or stands in for a dead page.
	const spare = Array.filter(
		yield* sources.indexed(seriesFrom('indexes', unrepaired), saved, now),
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
	const reported = yield* Ref.make(HashSet.empty<ChapterRepair>())
	// Every device that shows a page reports it, so its host is asked about it once in ten minutes.
	const probes = yield* Cache.make({
		capacity: 1024,
		lookup: (page: ChapterRepair) => provider.probe(page.src),
		timeToLive: '10 minutes'
	})
	return {
		// The reported pages that are gone, of those a chapter still shows. A timeout is not evidence of it.
		dead: Effect.fnUntraced(function* <E>(shown: (page: ChapterRepair) => Effect.Effect<boolean, E>) {
			return yield* pipe(
				yield* Ref.getAndSet(reported, HashSet.empty()),
				Effect.filter(shown, {concurrency: 1}),
				Effect.flatMap(Effect.filter(page => Cache.get(probes, page), {concurrency: 4}))
			)
		}),
		// Whether the page is news, for a round to look into.
		report: Effect.fnUntraced(function* (page: ChapterRepair) {
			if (yield* Cache.has(probes, page)) return false
			yield* Ref.update(reported, HashSet.add(page))
			return true
		}),
		// Reads the sites that are due, and those that may have a dead page.
		round: (saved: readonly ChapterIdentity[], due: readonly SourceKind[], dead: readonly ChapterRepair[]) =>
			discoveryRound(sources, saved, due, dead)
	}
})
