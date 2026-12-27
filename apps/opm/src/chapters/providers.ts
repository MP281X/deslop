import {Array, DateTime, Duration, Effect, HashSet, Option, Record, Schema, pipe} from 'effect'

import {HttpClientResponse} from 'effect/http'

import type {ChapterIdentity, Post} from './contract.ts'
import {Chapter, CubariSeries, Series} from './contract.ts'
import type {makeProviderRead} from './provider-read.ts'
import {READERS, INDEXES, chaptersFromIndex, postsFromReader, pagesFromReader} from './sources.ts'

const READER_PROVIDER = {manga: 'mangaberri', webcomic: 'opmwc'} as const

class EmptyListingError extends Schema.TaggedError<EmptyListingError, {readonly brand: unique symbol}>()(
	'EmptyListingError',
	{url: Schema.String}
) {}

class MissingPagesError extends Schema.TaggedError<MissingPagesError, {readonly brand: unique symbol}>()(
	'MissingPagesError',
	{url: Schema.String}
) {}

export function chapterSources(provider: Effect.Success<typeof makeProviderRead>) {
	return {
		chapter: Effect.fnUntraced(function* (post: Post, now: DateTime.Utc, gone: HashSet.HashSet<string>) {
			const found = yield* provider.read(
				post.link,
				{provider: READER_PROVIDER[post.series], stage: 'pages'},
				response => Effect.map(response.text, pagesFromReader(post.series)),
				Option.isNone
			)
			const pages = yield* Effect.fromOption(found, () => MissingPagesError.make({url: post.link}))
			if (Array.some(pages, page => HashSet.has(gone, page))) return yield* MissingPagesError.make({url: post.link})
			return Chapter.make({
				// MangaBerri gives a date without a time: the next day stays eligible, so rounding down to midnight cannot swallow an alert.
				announcedAt: Option.liftPredicate(now, at =>
					pipe(
						post.postedAt,
						DateTime.distance(at),
						Duration.isLessThanOrEqualTo(Duration.days(post.series === 'manga' ? 2 : 1))
					)
				),
				number: post.number,
				pages,
				postedAt: Option.some(post.postedAt),
				series: post.series,
				source: post.link,
				title: ''
			})
		}),
		indexed: Effect.fnUntraced(function* (
			series: readonly Series[],
			saved: readonly ChapterIdentity[],
			now: DateTime.Utc,
			gone: HashSet.HashSet<string>
		) {
			return Array.flatten(
				yield* Effect.forEach(
					series,
					kind =>
						provider
							.read(
								`https://cubari.moe/read/api/gist/series/${INDEXES[kind]}/`,
								{provider: 'cubari', stage: 'series'},
								HttpClientResponse.schemaBodyJson(CubariSeries),
								answer => Record.isEmptyRecord(answer.chapters)
							)
							.pipe(
								Effect.map(chaptersFromIndex(kind, saved, now, gone)),
								Effect.tapError(error => Effect.logWarning(`The ${kind} community index was not read`, error)),
								Effect.orElseSucceed(Array.empty)
							),
					{concurrency: 'unbounded'}
				)
			)
		}),
		releases: Effect.forEach(
			Series.literals,
			kind => {
				const url = READERS[kind]
				return provider
					.read(
						url,
						{provider: READER_PROVIDER[kind], stage: 'releases'},
						response => Effect.map(response.text, postsFromReader(kind)),
						Array.isReadonlyArrayEmpty
					)
					.pipe(
						Effect.filterOrFail(Array.isReadonlyArrayNonEmpty, () => EmptyListingError.make({url})),
						Effect.tapError(error => Effect.logWarning(`The ${kind} reader was not read`, error)),
						Effect.option
					)
			},
			{concurrency: 'unbounded'}
		)
	}
}
