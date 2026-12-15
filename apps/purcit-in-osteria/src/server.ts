import {Effect, FileSystem, Layer, Path, Random} from 'effect'

import {HttpServerResponse} from 'effect/http'

import {route} from '@deslop/runtime/server/auth'
import {runApp} from '@deslop/runtime/server/cli'
import {layerHttp} from '@deslop/runtime/server/http'

import icon from './web/icon.svg'

import {festivalMcp} from '#festival/mcp.ts'
import {PAINTING} from '#festival/shared.ts'

// The page and fonts can be cached. Only the painting changes with each visit.
const paintings = layerHttp(
	Effect.gen(function* () {
		const fs = yield* FileSystem.FileSystem
		const path = yield* Path.Path
		const painting = Effect.gen(function* () {
			const file = yield* Random.choice(['botte.webp', 'brindisi.webp', 'fontana.webp', 'piazza.webp'] as const)
			return HttpServerResponse.uint8Array(
				yield* fs.readFile(path.join(import.meta.dirname, 'client', 'quadri', file)),
				{contentType: 'image/webp', headers: {'cache-control': 'no-store'}}
			)
		})

		return [route.public('GET', PAINTING, painting)]
	})
)
runApp({icon, routes: Layer.merge(paintings, festivalMcp), store: false})
