import {Array, Effect, Function, Number, Option, Ref, Semaphore, Stream, pipe} from 'effect'

import {Image} from '#notes/contract.ts'
import {PictureSource, renumberPictures} from '#sources/document.ts'
import type {Draft} from '#sources/document.ts'
import type {Sources} from '#sources/server.ts'

// Each read can retain one full-size photo's worth of images.
const DOCUMENT_BYTES = 40 * 1024 * 1024
// The largest picture of a page Stash keeps, so the downloads that buffer at once stay under 72 MB.
const PICTURE_BYTES = 12 * 1024 * 1024
const DOWNLOADS = 6

export const pictureReader = Effect.fn('Reader.pictureReader')(function* (sources: Sources['Service']) {
	const downloads = yield* Semaphore.make(DOWNLOADS)
	const load = PictureSource.match({
		Made: made => () => Effect.succeedSome(Image.make({bytes: made.bytes, type: made.type})),
		Web: web => (left: number) =>
			sources.image(web.url, Number.min(left, PICTURE_BYTES)).pipe(
				Effect.retry({times: 1, while: error => Option.contains(error.reason, 'Unreachable')}),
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
	return Effect.fnUntraced(function* (draft: Draft) {
		const left = yield* Ref.make(DOCUMENT_BYTES)
		const found = yield* pipe(
			Stream.fromIterable(Array.take(draft.sources, 400)),
			Stream.mapEffect(source => Effect.flatMap(Ref.get(left), load(source)), {concurrency: DOWNLOADS}),
			// They arrive in the document's order, so the first ones that fit are kept.
			Stream.mapEffect(image => keepIn(left, image)),
			Stream.runCollect
		)
		return {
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
