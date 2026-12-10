import {Effect, Number, Option, Predicate} from 'effect'

export const encodeJpeg = Effect.fn('Image.encodeJpeg')(function* <E>(
	image: Blob,
	options: {
		readonly canvasError: () => E
		readonly maxEdge?: number
		readonly quality: number
		readonly readError: (cause: Option.Option<unknown>) => E
	}
) {
	const bitmap = yield* Effect.acquireRelease(
		Effect.tryPromise({catch: cause => options.readError(Option.some(cause)), try: () => createImageBitmap(image)}),
		value => Effect.sync(() => value.close())
	)
	const size = Number.min(1, (options.maxEdge ?? Infinity) / Number.max(bitmap.width, bitmap.height))
	const canvas = document.createElement('canvas')
	canvas.width = Number.max(1, Number.round(size * bitmap.width, 0))
	canvas.height = Number.max(1, Number.round(size * bitmap.height, 0))
	const context = canvas.getContext('2d', {alpha: false})
	if (Predicate.isNull(context)) return yield* Effect.fail(options.canvasError())
	// JPEG has no transparency: what a PNG leaves clear turns white, not black.
	context.fillStyle = '#fff'
	context.fillRect(0, 0, canvas.width, canvas.height)
	context.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
	return yield* Effect.callback<Blob, E>(resume => {
		canvas.toBlob(
			blob => {
				if (Predicate.isNull(blob)) resume(Effect.fail(options.readError(Option.none())))
				else resume(Effect.succeed(blob))
			},
			'image/jpeg',
			options.quality
		)
	})
}, Effect.scoped)
