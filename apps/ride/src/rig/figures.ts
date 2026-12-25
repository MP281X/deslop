// The figures the forge made, fetched before the first picture.
import {Cause, Effect, Schema} from 'effect'

import {HttpClientError, HttpClientRequest, HttpClientResponse} from 'effect/http'

import {fetchDecoded} from '@deslop/runtime/shared/fetch'

import blotUrl from '#figures/blot.bin?url'
import doormanUrl from '#figures/doorman.bin?url'

export class FigureLoadError extends Schema.TaggedError<FigureLoadError, {readonly brand: unique symbol}>()(
	'FigureLoadError',
	{
		cause: Schema.Union([Schema.declare(HttpClientError.isHttpClientError), Schema.declare(Cause.isTimeoutError)]),
		url: Schema.String
	}
) {}

export type FigureAssets = {readonly blot: ArrayBuffer; readonly doorman: ArrayBuffer}

function fetchBytes(url: string) {
	return Effect.mapError(
		fetchDecoded(
			HttpClientRequest.get(url),
			response => Effect.flatMap(HttpClientResponse.filterStatusOk(response), ok => ok.arrayBuffer),
			'15 seconds'
		),
		cause => FigureLoadError.make({cause, url})
	)
}

export const loadFigures = Effect.all(
	{blot: fetchBytes(blotUrl), doorman: fetchBytes(doormanUrl)},
	{concurrency: 'unbounded'}
)
