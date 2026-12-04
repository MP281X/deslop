import {Array, Boolean, DateTime, Duration, Effect, HashMap, HashSet, Option, Ref, Result, Schema, pipe} from 'effect'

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
	deadLinks: Ref.Ref<DeadLink[]>
) {
	return yield* pipe(
		group[1],
		Array.flatMap(candidate => Array.map(candidate.links, link => ({link, post: candidate.post}))),
		Array.map(candidate => {
			const link = candidate.link
			const record = Ref.update(deadLinks, links => {
				for (const dead of links) {
					if (dead.key === group[0] && dead.link === link) return links
				}
				return [...links, DeadLink.make({at: now, key: group[0], link})]
			})
			return Effect.tapError(fetched.chapter(candidate.post, link, now), error => {
				if (
					Schema.is(ProviderReadError)(error) &&
					HttpClientError.isHttpClientError(error.cause) &&
					error.cause.response?.status === 404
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
	reported: Ref.Ref<HashMap.HashMap<ChapterKey, string>>,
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
				if (keyOf(post) === dead.key && Array.contains(post.links, dead.link)) return true
			}
			return false
		})
	)
	const dead = yield* Ref.get(deadLinks)
	// A reported first page that still loads keeps its chapter; only a page its host says is gone is read again.
	const gone = HashSet.fromIterable(
		Array.filterMap(
			yield* Effect.forEach(
				HashMap.toEntries(yield* Ref.getAndSet(reported, HashMap.empty<ChapterKey, string>())),
				entry => Effect.map(fetched.probe(entry[1]), isDead => ({dead: isDead, key: entry[0]})),
				{concurrency: 4}
			),
			item => Boolean.match(item.dead, {onFalse: () => Result.failVoid, onTrue: () => Result.succeed(item.key)})
		)
	)
	const groups = revisionCandidates(posts, current, dead, gone)
	const found = yield* Effect.forEach(groups, group => fetchCandidate(group, fetched, now, deadLinks), {concurrency: 4})

	return {
		...roundChapters(current, Array.getSuccesses(found), Array.getSomes(fetched.indexes)),
		current,
		readerOutage: Array.every(fetched.readers, Option.isNone),
		unreadable: pipe(
			groups,
			Array.zip(found),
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
	const reported = yield* Ref.make(HashMap.empty<ChapterKey, string>())
	return {
		report: (chapter: ChapterIdentity, src: string) =>
			Ref.update(reported, reports => HashMap.set(reports, keyOf(chapter), src)),
		round: (states: Effect.Effect<readonly ChapterState[], ChaptersError>) =>
			discoveryRound(read, deadLinks, reported, states)
	}
})
