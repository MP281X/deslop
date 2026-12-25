import {Array, DateTime, Effect, Equal, Filter, HashSet, Option, Ref, pipe} from 'effect'

import {keyOf} from './contract.ts'
import type {ChapterIdentity, ChapterKey} from './contract.ts'
import {makeProviderRead} from './provider-read.ts'
import {chapterSources} from './providers.ts'

const discoveryRound = Effect.fnUntraced(function* (
	provider: Effect.Success<typeof makeProviderRead>,
	reported: Ref.Ref<HashSet.HashSet<readonly [ChapterKey, string]>>,
	saved: readonly ChapterIdentity[]
) {
	const sources = chapterSources(provider)
	const now = yield* DateTime.now
	const known = HashSet.fromIterable(saved)
	// Keep independent failures for the same chapter. A timeout is not evidence that a file is gone.
	const confirmed = yield* Effect.filter(
		yield* Ref.getAndSet(reported, HashSet.empty()),
		entry => provider.probe(entry[1]),
		{concurrency: 4}
	)
	const gone = HashSet.fromIterable(Array.map(confirmed, entry => entry[1]))
	// A saved chapter is read again only for a repair.
	const settled = HashSet.difference(known, HashSet.fromIterable(Array.map(confirmed, entry => entry[0])))
	const [releases, indexed] = yield* Effect.all([sources.releases, sources.indexed(saved, now)], {
		concurrency: 'unbounded'
	})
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
		indexed,
		chapter => !HashSet.has(covered, keyOf(chapter)) && !Array.some(chapter.pages, page => HashSet.has(gone, page))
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
		unreadable: Array.filter(failed, entry => !HashSet.has(filled, entry.key))
	}
})

export const makeDiscovery = Effect.gen(function* () {
	const provider = yield* makeProviderRead
	const reported = yield* Ref.make(HashSet.empty<readonly [ChapterKey, string]>())
	return {
		report: (chapter: ChapterIdentity, src: string) =>
			Ref.update(reported, reports => HashSet.add(reports, [keyOf(chapter), src] as const)),
		round: (saved: readonly ChapterIdentity[]) => discoveryRound(provider, reported, saved)
	}
})
