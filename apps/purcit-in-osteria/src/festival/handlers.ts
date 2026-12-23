import {Effect, FileSystem, Path, Random} from 'effect'

import {HttpServerResponse} from 'effect/http'

import {route} from '@deslop/runtime/server/auth'
import {layerHttp} from '@deslop/runtime/server/http'

import {PAINTING} from './shared.ts'

// Each load of the page shows one of the paintings in `quadri` at random, never cached and never remembered.
export const paintings = layerHttp(
	Effect.gen(function* () {
		const fs = yield* FileSystem.FileSystem
		const path = yield* Path.Path
		const folder = path.join(import.meta.dirname, 'client', 'quadri')
		const files = yield* fs.readDirectory(folder)
		return [
			route.public(
				'GET',
				PAINTING,
				Effect.gen(function* () {
					const file = path.join(folder, yield* Random.choice(files))
					return HttpServerResponse.uint8Array(yield* fs.readFile(file), {
						contentType: 'image/webp',
						headers: {'cache-control': 'no-store'}
					})
				})
			)
		]
	})
)
