import {Array, Boolean, Cache, DateTime, Duration, Effect, Option, Record, Schema, pipe} from 'effect'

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

class EmptyListingError extends Schema.TaggedError<EmptyListingError>()('EmptyListingError', {url: Schema.String}) {}

class MissingPagesError extends Schema.TaggedError<MissingPagesError>()('MissingPagesError', {url: Schema.String}) {}

export const chapterSources = Effect.fnUntraced(function* (provider: Effect.Success<typeof makeProviderRead>) {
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
						pipe(
							Cache.get(cubari, `https://cubari.moe/read/api/gist/series/${INDEXES[kind]}/`),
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
						return pipe(
							provider.read(
								url,
								READER_PROVIDER[kind],
								'releases',
								response => Effect.map(response.text, postsFromReader(kind)),
								Array.isReadonlyArrayEmpty
							),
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
		chapter: Effect.fnUntraced(function* (post: Post, link: string, now: DateTime.Utc) {
			const source = CUBARI.exec(link)?.groups
			const details = yield* Boolean.match(source === undefined, {
				onFalse: () =>
					Effect.gen(function* () {
						const api = `https://cubari.moe/read/api/${source?.['source']}/series/${source?.['slug']}/`
						const number = source?.['chapter'] ?? '1'
						const answer = yield* Cache.get(cubari, api)
						return {
							pages: pagesOf(answer, number),
							title: nameOf(
								Option.getOrUndefined(Option.flatten(answer.chapters[number]?.title ?? Option.none())) ?? ''
							)
						}
					}),
				onTrue: () =>
					pipe(
						readerPages,
						Cache.get({kind: post.series, url: link}),
						Effect.map(found => ({pages: found, title: ''}))
					)
			})
			return Chapter.make({
				notified: pipe(
					post.postedAt,
					DateTime.distance(now),
					Duration.isGreaterThan(
						Boolean.match(post.series === 'manga' && !CUBARI.test(link), {
							onFalse: () => Duration.days(1),
							onTrue: () => Duration.days(2)
						})
					)
				),
				number: post.number,
				pages: yield* Effect.fromOption(details.pages, () => MissingPagesError.make({url: link})),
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
