import {Equal, Array, DateTime, Duration, Effect, HashSet, Option, Ref, Result, Schema, Struct, pipe} from 'effect'

import {HttpClientError} from 'effect/http'

import {DeadLink, keyOf} from './contract.ts'
import type {ChapterIdentity, ChapterKey, ChapterState, ChaptersError} from './contract.ts'
import {makeProviderRead, ProviderReadError} from './provider-read.ts'
import {chapterSources} from './providers.ts'
import {ARCHIVE_POSTS, revisionCandidates, roundChapters} from './sources.ts'

const fetchCandidate = Effect.fnUntraced(function* (
	group: ReturnType<typeof revisionCandidates>[number],
	fetched: Effect.Success<ReturnType<typeof chapterSources>>,
	now: DateTime.Utc,
	deadLinks: Ref.Ref<DeadLink[]>,
	gone: HashSet.HashSet<string>
) {
	return yield* pipe(
		group[1],
		Array.flatMap(candidate => Array.map(candidate.links, link => ({link, post: candidate.post}))),
		Array.map(candidate => {
			const link = candidate.link
			const record = Ref.update(deadLinks, links => {
				for (const dead of links) {
					if (Equal.equals(dead.key, group[0]) && dead.link === link) return links
				}
				return [...links, DeadLink.make({at: now, key: group[0], link})]
			})
			return Effect.tapError(fetched.chapter(candidate.post, link, now, gone), error => {
				if (
					Schema.is(ProviderReadError)(error) &&
					HttpClientError.isHttpClientError(error.cause) &&
					(error.cause.response?.status === 404 || error.cause.response?.status === 410)
				) {
					return record
				}
				return Effect.void
			})
		}),
		Effect.firstSuccessOf,
		Effect.result
	)
})

const discoveryRound = Effect.fnUntraced(function* (
	read: Effect.Success<typeof makeProviderRead>,
	deadLinks: Ref.Ref<DeadLink[]>,
	reported: Ref.Ref<HashSet.HashSet<readonly [ChapterKey, string]>>,
	states: Effect.Effect<readonly ChapterState[], ChaptersError>
) {
	const fetched = yield* chapterSources(read)
	const now = yield* DateTime.now
	const current = yield* states
	const posts = [...ARCHIVE_POSTS, ...Array.flatten(Array.getSomes(fetched.readers))]
	yield* Ref.update(deadLinks, links =>
		Array.filter(links, dead => {
			if (!pipe(dead.at, DateTime.distance(now), Duration.isLessThan(Duration.days(1)))) return false
			for (const post of posts) {
				if (Equal.equals(keyOf(post), dead.key) && Array.contains(post.links, dead.link)) return true
			}
			return false
		})
	)
	const dead = yield* Ref.get(deadLinks)
	// Keep independent failures for the same chapter. A timeout is not evidence that a file is gone.
	const confirmed = yield* Effect.filter(
		yield* Ref.getAndSet(reported, HashSet.empty<readonly [ChapterKey, string]>()),
		entry => fetched.probe(entry[1]),
		{concurrency: 4}
	)
	const repairing = HashSet.fromIterable(Array.map(confirmed, entry => entry[0]))
	const gone = HashSet.fromIterable(Array.map(confirmed, entry => entry[1]))
	const groups = revisionCandidates(posts, current, dead, repairing)
	// oxlint-disable-next-line @deslop/lint/isolate-item-failure -- fetchCandidate captures each exhausted set of links as a Result, and discovery processes both outcomes below.
	const found = yield* Effect.forEach(groups, group => fetchCandidate(group, fetched, now, deadLinks, gone), {
		concurrency: 4
	})
	const readers = Array.getSuccesses(found)
	const recovered = HashSet.fromIterable(Array.map(readers, keyOf))
	const indexes = Array.getSomes(fetched.indexes)
	const backup = pipe(
		indexes,
		Array.flatMap(Struct.get('chapters')),
		Array.filter(
			chapter =>
				HashSet.has(repairing, keyOf(chapter)) &&
				!HashSet.has(recovered, keyOf(chapter)) &&
				!Array.some(chapter.pages, page => HashSet.has(gone, page))
		)
	)
	const chapters = roundChapters(current, [...readers, ...backup], indexes, now)
	const available = HashSet.fromIterable(Array.map([...chapters.revisions, ...chapters.backfilled], keyOf))

	return {
		...chapters,
		current,
		readerOutage: Array.every(fetched.readers, Option.isNone),
		unreadable: pipe(
			groups,
			Array.zip(found),
			Array.filter(pair => !HashSet.has(available, pair[0][0])),
			Array.filterMap(pair =>
				Result.match(pair[1], {
					onFailure: error => Result.succeed({error, key: pair[0][0]}),
					onSuccess: () => Result.failVoid
				})
			)
		)
	}
})

export const makeDiscovery = Effect.gen(function* () {
	const read = yield* makeProviderRead
	const deadLinks = yield* Ref.make(Array.empty<DeadLink>())
	const reported = yield* Ref.make(HashSet.empty<readonly [ChapterKey, string]>())
	return {
		report: (chapter: ChapterIdentity, src: string) =>
			Ref.update(reported, reports => HashSet.add(reports, [keyOf(chapter), src] as const)),
		round: (states: Effect.Effect<readonly ChapterState[], ChaptersError>) =>
			discoveryRound(read, deadLinks, reported, states)
	}
})
