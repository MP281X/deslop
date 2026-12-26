import {Array, Cache, DateTime, Effect, Equal, Exit, Filter, HashSet, Option, Ref, Struct, pipe} from 'effect'

import {Series, keyOf} from './contract.ts'
import type {ChapterIdentity, ChapterRepair, SourceKind} from './contract.ts'
import {makeProviderRead} from './provider-read.ts'
import {chapterSources} from './providers.ts'

const discoveryRound = Effect.fnUntraced(function* (
	sources: ReturnType<typeof chapterSources>,
	saved: readonly ChapterIdentity[],
	due: readonly SourceKind[],
	repairs: {confirmed: readonly ChapterRepair[]; gone: HashSet.HashSet<string>}
) {
	const now = yield* DateTime.now
	const known = HashSet.fromIterable(saved)
	// A saved chapter is read again only for a repair.
	const settled = HashSet.difference(known, HashSet.fromIterable(Array.map(repairs.confirmed, Struct.get('chapter'))))
	const releases = yield* sources.releases
	const [found, failed] = Array.separate(
		yield* Effect.forEach(
			pipe(
				Array.getSomes(releases),
				Array.flatten,
				Array.filter(post => !HashSet.has(settled, keyOf(post))),
				Array.dedupeWith((left, right) => Equal.equals(keyOf(left), keyOf(right)))
			),
			post =>
				Effect.result(Effect.mapError(sources.chapter(post, now, repairs.gone), error => ({error, key: keyOf(post)}))),
			{concurrency: 4}
		)
	)
	const covered = HashSet.union(settled, HashSet.fromIterable(Array.map(found, keyOf)))
	const unrepaired = Array.filter(repairs.confirmed, entry => !HashSet.has(covered, entry.chapter))
	// An index that is not due is asked only for the series of a page its reader did not replace.
	const listed = Array.contains(due, 'indexes')
		? Series.literals
		: Array.dedupe(Array.map(unrepaired, entry => entry.chapter.series))
	// What only a community lists fills a gap or stands in for a dead page.
	const spare = Array.filter(
		yield* sources.indexed(listed, saved, now),
		chapter =>
			!HashSet.has(covered, keyOf(chapter)) && !Array.some(chapter.pages, page => HashSet.has(repairs.gone, page))
	)
	const filled = HashSet.fromIterable(Array.map(spare, keyOf))
	const [fresh, revisions] = Array.partition(
		[...found, ...spare],
		Filter.fromPredicate(chapter => !HashSet.has(known, keyOf(chapter)))
	)
	return {
		fresh,
		readerOutage: Array.every(releases, Option.isNone),
		revisions,
		// One already saved keeps the pages it has.
		unreadable: Array.filter(failed, entry => !HashSet.has(filled, entry.key) && !HashSet.has(known, entry.key))
	}
})

export const makeDiscovery = Effect.gen(function* () {
	const provider = yield* makeProviderRead
	const sources = chapterSources(provider)
	const reported = yield* Ref.make(HashSet.empty<ChapterRepair>())
	// Every device that shows a page reports it, so its host is asked about one that loads once in ten minutes. One that is gone counts again at once: it is still shown only while no round replaced it.
	const probes = yield* Cache.makeWith((page: ChapterRepair) => provider.probe(page.src), {
		capacity: 1024,
		timeToLive: probe => (Exit.isSuccess(probe) && probe.value ? 0 : '10 minutes')
	})
	return {
		// The reported pages that are gone, of those a chapter still shows. A timeout is not evidence of it.
		dead: Effect.fnUntraced(function* <E>(shown: (page: ChapterRepair) => Effect.Effect<boolean, E>) {
			const reports = yield* Ref.get(reported)
			const current = yield* Effect.filter(reports, shown, {concurrency: 1})
			// Taken only now, so storage that fails leaves them for the next round.
			yield* Ref.update(reported, HashSet.difference(reports))
			return yield* Effect.filter(current, page => Cache.get(probes, page), {concurrency: 4})
		}),
		// Whether the page is news, for a round to look into.
		report: Effect.fnUntraced(function* (page: ChapterRepair) {
			if (yield* Cache.has(probes, page)) return false
			yield* Ref.update(reported, HashSet.add(page))
			return true
		}),
		// Reads the readers, and the indexes that are due or may have a dead page.
		// A source that offers any of the pages known to be `gone` is passed over.
		round: (
			saved: readonly ChapterIdentity[],
			due: readonly SourceKind[],
			dead: readonly ChapterRepair[],
			gone: HashSet.HashSet<string>
		) => discoveryRound(sources, saved, due, {confirmed: dead, gone})
	}
})
