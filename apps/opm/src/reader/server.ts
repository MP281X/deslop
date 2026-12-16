import {Effect, Option, String, Schema} from 'effect'

import {FetchHttpClient, HttpClient, HttpClientRequest, HttpRouter, HttpServerResponse} from 'effect/http'

import {route} from '@deslop/runtime/server/auth'
import {layerHttp} from '@deslop/runtime/server/http'
import {fetchDecoded} from '@deslop/runtime/shared/fetch'

import {scanAddress} from './shared.ts'

const scan = Effect.gen(function* () {
	const params = yield* HttpRouter.schemaPathParams(Schema.Struct({page: Schema.String, provider: Schema.String}))
	const source = scanAddress(params.provider, params.page)
	if (Option.isNone(source)) return HttpServerResponse.empty({status: 404})
	return yield* fetchDecoded(
		HttpClientRequest.get(source.value),
		Effect.fnUntraced(function* (response) {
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
export const scans = layerHttp([route.member('GET', '/api/scans/:provider/:page', scan)])
