import {Array, Clock, Duration, Effect, Function, Layer, Option, Stream, String, pipe} from 'effect'

import {Reactivity} from 'effect/reactivity'
import {SqlClient} from 'effect/sql'

import {countOf} from '@deslop/components/format'
import {Notice, NoticeId, layerNotifications} from '@deslop/runtime/server/notifications'

import {readable} from './catalogue.ts'
import {Chapter, ChapterIdentity, SERIES_NAMES, chapterTitle} from './contract.ts'

// How long a release stays news: a phone or a server out of reach longer than that is not told of it any more.
const NEWS = Duration.days(3)

// A release as the app names it, `Manga · Chapter 245`, then its own name and its pages, `The Lantern Bridge · 21 pages`. A name too long for Apple's limit is left out.
export function chapterNotice(chapter: Chapter) {
	const name = pipe(
		String.trim(chapter.title),
		Option.liftPredicate(title => String.isNonEmpty(title) && title.length <= 1000),
		Option.getOrElse(Function.constant('New English chapter'))
	)
	return Notice.make({
		body: `${name} · ${countOf(chapter.pages.length, 'page', 'pages')}`,
		id: NoticeId.make(ChapterIdentity.format(chapter)),
		lasting: true,
		path: Option.some(`/?chapter=${chapter.number}&series=${chapter.series}`),
		// Told once, whatever its sources rename.
		revision: Option.some(''),
		// Chapters of one series stack together.
		thread: chapter.series,
		title: `${SERIES_NAMES[chapter.series]} · ${chapterTitle(chapter.number)}`
	})
}

const newChapters = Effect.gen(function* () {
	const sql = yield* SqlClient.SqlClient
	const since = (yield* Clock.currentTimeMillis) - Duration.toMillis(NEWS)
	const rows = yield* sql`SELECT * FROM chapters WHERE announcedAt > ${since} ORDER BY number, series`
	return Array.map(yield* readable(Chapter.select)(rows), chapterNotice)
})

// A saved chapter is told at once; the minute tries again what Apple or Gateway did not take.
export const chapterNotifications = Layer.unwrap(
	Effect.map(Reactivity.Reactivity, reactivity =>
		layerNotifications({
			app: 'opm',
			cooldown: Duration.zero,
			events: Stream.merge(Stream.tick('1 minute'), reactivity.stream(['chapters'], Effect.void)),
			read: () => newChapters
		})
	)
)
