import {Effect, Option, String, Schema} from 'effect'

import {FetchHttpClient, HttpClient, HttpClientRequest, HttpRouter, HttpServerResponse} from 'effect/http'

import {route} from '@deslop/runtime/server/auth'
import {layerHttp} from '@deslop/runtime/server/http'
import {fetchDecoded} from '@deslop/runtime/shared/fetch'

import {scanAddress} from './shared.ts'

import {isGone} from '#chapters/provider-read.ts'
import {Chapters} from '#chapters/server.ts'

const scan = Effect.fnUntraced(function* (lose: Chapters['Service']['lose']) {
	const params = yield* HttpRouter.schemaPathParams(Schema.Struct({page: Schema.String, provider: Schema.String}))
	const source = scanAddress(params.provider, params.page)
	if (Option.isNone(source)) return HttpServerResponse.empty({status: 404})
	return yield* fetchDecoded(
		HttpClientRequest.get(source.value),
		Effect.fnUntraced(function* (response) {
			if (isGone(response)) {
				yield* lose(source.value)
				return HttpServerResponse.empty({status: 404})
			}
			const type = response.headers['content-type'] ?? ''
			if (response.status !== 200 || Option.isNone(String.match(type, /^image\/(?:png|webp|jpeg)$/iu))) {
				return HttpServerResponse.empty({status: 502})
			}
			return HttpServerResponse.uint8Array(new Uint8Array(yield* response.arrayBuffer), {
				contentType: type,
				headers: {'cache-control': 'private, max-age=86400'}
			})
		}),
		'12 seconds'
	).pipe(
		Effect.provideService(FetchHttpClient.RequestInit, {redirect: 'manual'}),
		Effect.provideService(HttpClient.TracerPropagationEnabled, false)
	)
})

export const scans = layerHttp(
	Effect.map(Chapters, chapters => [route.member('GET', '/api/scans/:provider/:page', scan(chapters.lose))])
)
