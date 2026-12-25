import {Array, Context, Effect, FileSystem, HashSet, Layer, Option, Path, Schema, Stream, Struct, pipe} from 'effect'

import {Digest} from 'effect/crypto'
import {
	FetchHttpClient,
	HttpClient,
	HttpClientRequest,
	HttpClientResponse,
	HttpRouter,
	HttpServerRequest,
	HttpServerResponse
} from 'effect/http'
import {ChildProcess} from 'effect/process'
import {SqlClient, SqlSchema} from 'effect/sql'

import {route} from '@deslop/runtime/server/auth'
import {layerHttp} from '@deslop/runtime/server/http'
import {AppError} from '@deslop/runtime/server/process'
import {everySoOften} from '@deslop/runtime/server/rounds'
import {dataDirectory} from '@deslop/runtime/server/store'
import {fetchDecoded} from '@deslop/runtime/shared/fetch'

import {COVER_WIDTHS} from './screen.ts'

import {Chapters} from '#chapters/server.ts'

// One picture, small in every width a panel may need. A wide one is as much wider as fills a panel of a page's shape, and none is drawn larger than it is.
const drawing = [
	'-v',
	'error',
	'-protocol_whitelist',
	'pipe',
	'-max_pixels',
	`${8192 * 8192}`,
	'-i',
	'pipe:0',
	...Array.flatMap(COVER_WIDTHS, width => [
		'-vf',
		`scale='min(iw,max(${width},iw*${width}*7/5/ih))':-1:flags=lanczos`,
		'-frames:v',
		'1',
		'-c:v',
		'libwebp',
		'-quality',
		'88',
		`${width}.webp`
	])
]

// The covers in the sizes the web draws them, as their sites send only whole pages.
class Covers extends Context.Service<Covers>()('@deslop/opm/library/server/Covers', {
	make: Effect.gen(function* () {
		const chapters = yield* Chapters
		const digest = yield* Digest.Digest
		const fs = yield* FileSystem.FileSystem
		const path = yield* Path.Path
		const sql = yield* SqlClient.SqlClient
		const directory = path.join(yield* dataDirectory, 'covers')
		yield* fs.makeDirectory(directory, {recursive: true})

		const nameOf = Effect.fnUntraced(function* (source: string) {
			return yield* digest.digestHex(Digest.sha256, new TextEncoder().encode(source))
		})
		const listed = Effect.map(
			SqlSchema.findAll({
				Request: Schema.Void,
				Result: Schema.Struct({cover: Schema.String}),
				execute: () => sql`
					SELECT json_extract(pages, '$[0]') AS cover FROM chapters
					WHERE json_valid(pages) AND json_type(pages, '$[0]') = 'text' ORDER BY number DESC
				`
			})(),
			Array.map(Struct.get('cover'))
		)

		const fetched = Effect.fnUntraced(function* (response: HttpClientResponse.HttpClientResponse) {
			return new Uint8Array(yield* (yield* HttpClientResponse.filterStatusOk(response)).arrayBuffer)
		})
		const draw = Effect.fnUntraced(
			function* (source: string, name: string) {
				const page = yield* fetchDecoded(HttpClientRequest.get(source), fetched, '40 seconds').pipe(
					Effect.provideService(FetchHttpClient.RequestInit, {redirect: 'manual'}),
					Effect.provideService(HttpClient.TracerPropagationEnabled, false)
				)
				const folder = yield* fs.makeTempDirectoryScoped({directory})
				const child = yield* ChildProcess.make('ffmpeg', drawing, {
					cwd: folder,
					forceKillAfter: '5 seconds',
					stderr: 'pipe',
					stdin: Stream.make(page)
				})
				const said = yield* Stream.mkString(Stream.decodeText(child.stderr))
				if ((yield* child.exitCode) !== 0) return yield* AppError.make({message: `A cover could not be drawn: ${said}`})
				yield* fs.rename(folder, path.join(directory, name))
			},
			Effect.scoped,
			Effect.timeout('1 minute'),
			// Not a fault: a site may answer browsers alone.
			Effect.option,
			Effect.withSpan('Covers.draw')
		)

		// Newest first, one at a time, so a first run is gentle on the sites. One that fails is shown whole and tried again with the next round.
		yield* everySoOften(
			'Covers.round',
			{
				every: '6 hours',
				failed: 'The covers could not be drawn',
				when: Stream.orDie(chapters.events({held: Option.none()}))
			},
			Effect.gen(function* () {
				const sources = yield* listed
				const names = yield* Effect.forEach(sources, nameOf, {concurrency: 1})
				const kept = yield* fs.readDirectory(directory)
				for (const name of Array.difference(kept, names)) {
					yield* fs.remove(path.join(directory, name), {recursive: true})
				}
				const known = HashSet.fromIterable(kept)
				const drawn = yield* pipe(
					Array.zip(names, sources),
					Array.filter(cover => !HashSet.has(known, cover[0])),
					Effect.forEach(cover => draw(cover[1], cover[0]), {concurrency: 1})
				)
				const count = Array.getSomes(drawn).length
				yield* Effect.annotateCurrentSpan({drawn: count, missing: drawn.length})
				return count > 0
			})
		)
		return {
			// The picture, or where it is whole while there is none; nothing for one that no chapter has.
			find: Effect.fn('Covers.find')(function* (source: string, width: number) {
				if (!Array.contains(yield* listed, source)) return HttpServerResponse.empty({status: 404})
				const file = path.join(directory, yield* nameOf(source), `${width}.webp`)
				if (!(yield* fs.exists(file))) {
					return HttpServerResponse.redirect(source, {headers: {'cache-control': 'no-store'}})
				}
				return HttpServerResponse.uint8Array(yield* fs.readFile(file), {
					contentType: 'image/webp',
					headers: {'cache-control': 'private, max-age=31536000, immutable'}
				})
			})
		}
	})
}) {
	static readonly layer = Layer.provide(Layer.effect(this, this.make), Digest.layerWebCrypto)
}

export const covers = Layer.provide(
	layerHttp(
		Effect.map(Covers, sized => [
			route.member(
				'GET',
				'/api/covers/:width',
				Effect.gen(function* () {
					const params = yield* HttpRouter.schemaPathParams(
						Schema.Struct({
							width: Schema.FiniteFromString.check(Schema.makeFilter(width => Array.contains(COVER_WIDTHS, width)))
						})
					)
					const query = yield* HttpServerRequest.schemaSearchParams(Schema.Struct({of: Schema.String}))
					return yield* sized.find(query.of, params.width)
				})
			)
		])
	),
	Covers.layer
)
