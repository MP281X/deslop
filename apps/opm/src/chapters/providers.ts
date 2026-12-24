import {Array, Cache, DateTime, Duration, Effect, HashSet, Option, Predicate, Record, Schema, pipe} from 'effect'

import {HttpClientResponse} from 'effect/http'

import type {Post} from './contract.ts'
import {Chapter, CubariSeries, Series} from './contract.ts'
import type {makeProviderRead} from './provider-read.ts'
import {
	READERS,
	INDEXES,
	chaptersFromIndex,
	postsFromReader,
	CUBARI,
	pagesFromReader,
	pagesOf,
	nameOf
} from './sources.ts'

const READER_PROVIDER = {manga: 'mangaberri', webcomic: 'opmwc'} as const

class EmptyListingError extends Schema.TaggedError<EmptyListingError, {readonly brand: unique symbol}>()(
	'EmptyListingError',
	{url: Schema.String}
) {}

class MissingPagesError extends Schema.TaggedError<MissingPagesError, {readonly brand: unique symbol}>()(
	'MissingPagesError',
	{url: Schema.String}
) {}

export const chapterSources = Effect.fn('Providers.chapterSources')(function* (
	provider: Effect.Success<typeof makeProviderRead>
) {
	const readerPages = yield* Cache.make({
		capacity: 512,
		lookup: (source: {readonly kind: Series; readonly url: string}) =>
			provider.read(
				source.url,
				READER_PROVIDER[source.kind],
				'pages',
				response => Effect.map(response.text, pagesFromReader(source.kind)),
				Option.isNone
			)
	})
	const cubari = yield* Cache.make({
		capacity: 512,
		lookup: (url: string) =>
			provider.read(url, 'cubari', 'series', HttpClientResponse.schemaBodyJson(CubariSeries), answer =>
				Record.isEmptyRecord(answer.chapters)
			)
	})

	return {
		...(yield* Effect.all(
			{
				indexes: Effect.forEach(
					Series.literals,
					kind =>
						Cache.get(cubari, `https://cubari.moe/read/api/gist/series/${INDEXES[kind]}/`).pipe(
							Effect.map(answer => ({chapters: chaptersFromIndex(answer, kind), kind})),
							Effect.tapError(error => Effect.logWarning(`The ${kind} community index was not read`, error)),
							Effect.option
						),
					{concurrency: 'unbounded'}
				),
				readers: Effect.forEach(
					Series.literals,
					kind => {
						const url = READERS[kind]
						return provider
							.read(
								url,
								READER_PROVIDER[kind],
								'releases',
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
			},
			{concurrency: 'unbounded'}
		)),
		chapter: Effect.fnUntraced(function* (post: Post, now: DateTime.Utc, gone: HashSet.HashSet<string>) {
			const link = post.link
			const source = CUBARI.exec(link)?.groups
			const details = yield* Predicate.isUndefined(source)
				? pipe(
						readerPages,
						Cache.get({kind: post.series, url: link}),
						Effect.map(found => ({pages: found, title: ''}))
					)
				: Effect.gen(function* () {
						const api = `https://cubari.moe/read/api/${source['source']}/series/${source['slug']}/`
						const number = source['chapter'] ?? '1'
						const answer = yield* Cache.get(cubari, api)
						return {
							pages: pagesOf(answer, number),
							title: nameOf(
								Option.getOrUndefined(Option.flatten(answer.chapters[number]?.title ?? Option.none())) ?? ''
							)
						}
					})
			const pages = yield* Effect.fromOption(details.pages, () => MissingPagesError.make({url: link}))
			if (Array.some(pages, page => HashSet.has(gone, page))) return yield* MissingPagesError.make({url: link})
			return Chapter.make({
				// MangaBerri gives a date without a time: the next day stays eligible, so rounding down to midnight cannot swallow an alert.
				announcedAt: Option.liftPredicate(now, at =>
					pipe(
						post.postedAt,
						DateTime.distance(at),
						Duration.isLessThanOrEqualTo(
							post.series === 'manga' && !CUBARI.test(link) ? Duration.days(2) : Duration.days(1)
						)
					)
				),
				number: post.number,
				pages,
				postedAt: Option.some(post.postedAt),
				revisedAt: Option.none(),
				series: post.series,
				source: link,
				title: details.title
			})
		}),
		probe: provider.probe
	}
})
