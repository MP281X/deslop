// The files a world is made of. What fails twice fails the opening of the world.
import {Cause, Effect, Schema} from 'effect'

import {HttpClientError, HttpClientRequest, HttpClientResponse} from 'effect/http'

import {fetchDecoded, retryRead} from '@deslop/runtime/shared/fetch'

export class WorldFileError extends Schema.TaggedError<WorldFileError, {readonly brand: unique symbol}>()(
	'WorldFileError',
	{
		cause: Schema.Union([Schema.declare(HttpClientError.isHttpClientError), Schema.declare(Cause.isTimeoutError)]),
		url: Schema.String
	}
) {}

export function fetchFile(url: string) {
	return fetchDecoded(
		HttpClientRequest.get(url),
		response => Effect.flatMap(HttpClientResponse.filterStatusOk(response), ok => ok.arrayBuffer),
		'60 seconds'
	).pipe(
		retryRead('500 millis'),
		Effect.mapError(cause => WorldFileError.make({cause, url}))
	)
}

// A file kept gzipped, as its plain bytes.
export function fetchUnpacked(url: string) {
	return Effect.flatMap(fetchFile(url), packed =>
		Effect.promise(() =>
			new Response(new Blob([packed]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer()
		)
	)
}

// A painted file with its numbers as they are: no colour of the screen, nothing multiplied.
export function fetchPicture(url: string, orientation: ImageOrientation = 'from-image') {
	return Effect.flatMap(fetchFile(url), file =>
		Effect.promise(() =>
			createImageBitmap(new Blob([file]), {
				colorSpaceConversion: 'none',
				imageOrientation: orientation,
				premultiplyAlpha: 'none'
			})
		)
	)
}
