// A picture and its smaller levels, decoded only for as long as it takes to hand them to the graphics chip.
import {Array, Effect} from 'effect'

export const withMips = Effect.fn('Render.withMips')(function* <T>(
	blob: Blob,
	upload: (chain: Array.NonEmptyReadonlyArray<ImageBitmap>) => T,
	decode: (source: Blob | ImageBitmap, options: ImageBitmapOptions) => Effect.Effect<ImageBitmap> = (source, options) =>
		Effect.promise(() => createImageBitmap(source, options))
) {
	function bitmap(source: Blob | ImageBitmap, options: ImageBitmapOptions) {
		return Effect.acquireRelease(decode(source, options), image => Effect.sync(() => image.close()))
	}
	const first = yield* bitmap(blob, {})
	return upload([
		first,
		...(yield* Effect.all(
			Array.map([2, 4, 8, 16, 32, 64], scale =>
				bitmap(first, {resizeQuality: 'high', resizeWidth: first.width / scale})
			),
			{concurrency: 'unbounded'}
		))
	])
}, Effect.scoped)
