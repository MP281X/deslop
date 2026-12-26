import {Array, Effect, Function, Number, Option, Queue, Ref, Semaphore, Stream, Tuple} from 'effect'
import type {Cause} from 'effect'

import {Image} from '#notes/contract.ts'
import {PictureSource, renumberPictures} from '#sources/document.ts'
import type {Draft} from '#sources/document.ts'
import type {Sources} from '#sources/server.ts'

// Each read can retain one full-size photo's worth of images.
const DOCUMENT_BYTES = 40 * 1024 * 1024
// The largest picture of a page Stash keeps, so the downloads that buffer at once stay under 72 MB.
const PICTURE_BYTES = 12 * 1024 * 1024
const DOWNLOADS = 6

export const pictureReader = Effect.fnUntraced(function* (sources: Sources['Service']) {
	const downloads = yield* Semaphore.make(DOWNLOADS)
	const load = PictureSource.match({
		Made: made => () => Effect.succeedSome(Image.make({bytes: made.bytes, type: made.type})),
		Web: web => (left: number) =>
			sources.image(web.url, Number.min(left, PICTURE_BYTES)).pipe(
				Effect.tapError(error => Effect.logWarning('A picture was not kept', error)),
				Effect.option,
				Semaphore.withPermit(downloads)
			)
	})
	// The picture if it fits in the bytes left, taken from them.
	const keepIn = Effect.fnUntraced(function* (left: Ref.Ref<number>, image: Option.Option<Image>) {
		const size = Option.match(image, {onNone: Function.constant(0), onSome: found => found.bytes.byteLength})
		if (size === 0 || size > (yield* Ref.get(left))) return Option.none<Image>()
		yield* Ref.update(left, Number.subtract(size))
		return image
	})
	// The pictures of a document, loading from when its reader first shows them, while it reads on; what it shows only grows. A tile draws one of the first two, which are told as each lands.
	return Effect.fnUntraced(function* <D extends Draft, E>(
		read: (show: (draft: Draft) => Effect.Effect<void>) => Effect.Effect<D, E>,
		landed: (firsts: readonly Image[]) => Effect.Effect<void>
	) {
		const left = yield* Ref.make(DOCUMENT_BYTES)
		const shown = yield* Ref.make(0)
		const wanted = yield* Queue.unbounded<PictureSource, Cause.Done>()
		const show = Effect.fnUntraced(function* (draft: Draft) {
			yield* Queue.offerAll(wanted, Array.drop(draft.sources, yield* Ref.getAndSet(shown, draft.sources.length)))
		})
		const [draft, found] = yield* Effect.all(
			[
				read(show).pipe(Effect.tap(show), Effect.ensuring(Queue.end(wanted))),
				Stream.fromQueue(wanted).pipe(
					Stream.take(400),
					Stream.mapEffect(source => Effect.flatMap(Ref.get(left), load(source)), {concurrency: DOWNLOADS}),
					// They arrive in the document's order, so the first ones that fit are kept.
					Stream.mapAccumEffect(
						Array.empty<Image>,
						Effect.fnUntraced(function* (firsts, loaded) {
							const image = yield* keepIn(left, loaded)
							if (firsts.length === 2 || Option.isNone(image)) return Tuple.make(firsts, [image])
							const now = [...firsts, image.value]
							yield* landed(now)
							return Tuple.make(now, [image])
						})
					),
					Stream.runCollect
				)
			],
			{concurrency: 2}
		)
		return {
			...draft,
			markdown: renumberPictures(
				draft.markdown,
				Array.mapAccum(found, 0, (count, image) => [
					Option.isSome(image) ? Number.increment(count) : count,
					Option.as(image, count)
				])[1]
			),
			pictures: Array.getSomes(found)
		}
	})
})
