import {Array, Effect, Function, Option, Semaphore, pipe} from 'effect'

import type {Image} from '#notes/contract.ts'
import {PictureSource, renumberPictures} from '#sources/document.ts'
import type {Draft} from '#sources/document.ts'
import type {Sources} from '#sources/server.ts'

// Each read can retain one full-size photo's worth of images. Only two downloads can buffer a response at once.
const DOCUMENT_BYTES = 40 * 1024 * 1024
const PICTURES = 400

type Collected = {
	readonly bytes: number
	readonly images: readonly Image[]
	readonly numbers: readonly Option.Option<number>[]
}

export const pictureReader = Effect.fn('Reader.pictureReader')(function* (sources: Sources['Service']) {
	const downloads = yield* Semaphore.make(2)
	const collect = Effect.fnUntraced(function* (state: Collected, source: PictureSource) {
		if (state.bytes === 0) return state
		const kept = yield* Effect.map(
			PictureSource.isAnyOf(['Made'])(source)
				? Effect.succeedSome<Image>({bytes: source.bytes, type: source.type})
				: sources.image(source.url, state.bytes).pipe(
						Effect.retry({times: 1, while: error => Option.contains(error.reason, 'Unreachable')}),
						Effect.tapError(error => Effect.logWarning('A picture was not kept', error)),
						Effect.option,
						Semaphore.withPermit(downloads)
					),
			Option.filter(found => found.bytes.byteLength > 0 && found.bytes.byteLength <= state.bytes)
		)
		return {
			bytes: state.bytes - Option.match(kept, {onNone: Function.constant(0), onSome: found => found.bytes.byteLength}),
			images: Array.appendAll(state.images, Option.toArray(kept)),
			numbers: Array.append(state.numbers, Option.as(kept, state.images.length))
		}
	})
	return Effect.fnUntraced(function* (draft: Draft) {
		const fetched = yield* pipe(
			draft.sources,
			Array.take(PICTURES),
			Effect.reduce(
				() => ({bytes: DOCUMENT_BYTES, images: Array.empty<Image>(), numbers: Array.empty<Option.Option<number>>()}),
				collect
			)
		)
		return {markdown: renumberPictures(draft.markdown, fetched.numbers), pictures: fetched.images}
	})
})
