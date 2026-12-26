import {
	Array,
	ByteSize,
	Context,
	DateTime,
	Duration,
	Effect,
	FileSystem,
	HashSet,
	Layer,
	Option,
	Path,
	Random,
	Ref,
	Schema,
	Stream,
	String,
	Struct,
	pipe
} from 'effect'

import {Digest} from 'effect/crypto'
import type {HttpClientError} from 'effect/http'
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

import {COVER_WIDTHS} from './shared.ts'

import {isGone} from '#chapters/provider-read.ts'
import {Chapters} from '#chapters/server.ts'
import {scanPath} from '#reader/shared.ts'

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
					WHERE json_valid(pages) AND json_type(pages, '$[0]') = 'text'
					AND json_extract(pages, '$[0]') NOT IN (SELECT src FROM gone_pages) ORDER BY number DESC
				`
			})(),
			Array.map(Struct.get('cover'))
		)

		const fetched = Effect.fnUntraced(function* (response: HttpClientResponse.HttpClientResponse) {
			if (isGone(response)) return Option.none()
			// The largest today is 40 MB.
			return yield* pipe(
				(yield* HttpClientResponse.filterStatusOk(response)).stream,
				Stream.limitBytes<HttpClientError.HttpClientError | AppError, never>(ByteSize.mebibytes(80), () =>
					Stream.fail(AppError.make({message: 'A cover was larger than any page'}))
				),
				Stream.mkUint8Array,
				Effect.asSome
			)
		})
		const draw = Effect.fnUntraced(
			function* (source: string, page: Uint8Array) {
				const folder = yield* fs.makeTempDirectoryScoped({directory})
				const child = yield* ChildProcess.make('ffmpeg', drawing, {
					cwd: folder,
					forceKillAfter: '5 seconds',
					// It can miss a gentler stop as it starts.
					killSignal: 'SIGKILL',
					stderr: 'pipe',
					stdin: Stream.make(page),
					stdout: 'ignore'
				})
				const said = yield* Stream.mkString(Stream.decodeText(child.stderr))
				if ((yield* child.exitCode) !== 0) return yield* AppError.make({message: `A cover could not be drawn: ${said}`})
				yield* fs.rename(folder, path.join(directory, yield* nameOf(source)))
			},
			Effect.scoped,
			Effect.timeout('20 seconds'),
			Effect.withSpan('Covers.draw')
		)

		const ask = Effect.fnUntraced(function* (source: string, refusing: Ref.Ref<HashSet.HashSet<string>>) {
			const host = new URL(source).host
			if (HashSet.has(yield* Ref.get(refusing), host)) return yield* AppError.make({message: `${host} is left alone`})
			yield* Effect.tapError(
				Effect.gen(function* () {
					const page = yield* pipe(
						fetchDecoded(HttpClientRequest.get(source), fetched, '40 seconds'),
						Effect.provideService(FetchHttpClient.RequestInit, {redirect: 'manual'}),
						Effect.provideService(HttpClient.TracerPropagationEnabled, false),
						Effect.delay('10 seconds')
					)
					yield* Option.match(page, {onNone: () => chapters.lose(source), onSome: found => draw(source, found)})
				}),
				// Also for a page sent in the picture's place.
				() => Ref.update(refusing, HashSet.add(host))
			)
		})

		// A site asked for hundreds at once shuts this machine out, and the reader's pages with it. So a few are asked for every six hours, however often the server starts, ten seconds apart, and a site that refuses is left alone until the next time. In any order, so one it always refuses does not hold up the rest. One that is gone is never asked for again. Whatever is missing is shown whole.
		yield* everySoOften(
			'Covers.round',
			{every: '1 hour', failed: 'The covers could not be drawn'},
			Effect.gen(function* () {
				const now = yield* DateTime.now
				if (
					Option.exists((yield* fs.stat(directory)).mtime, at =>
						Duration.isLessThan(Duration.millis(DateTime.toEpochMillis(now) - at.getTime()), Duration.hours(6))
					)
				) {
					return false
				}
				yield* fs.utimes(directory, DateTime.toDateUtc(now), DateTime.toDateUtc(now))
				const sources = yield* listed
				const names = yield* Effect.forEach(sources, nameOf, {concurrency: 1})
				const kept = yield* fs.readDirectory(directory)
				for (const name of Array.difference(kept, names)) {
					yield* fs.remove(path.join(directory, name), {recursive: true})
				}
				const known = HashSet.fromIterable(kept)
				const refusing = yield* Ref.make(HashSet.empty<string>())
				const missing = yield* pipe(
					Array.zip(names, sources),
					// Only the sites the reader's pages come from, never an address as a reader's index gives it.
					Array.filter(cover => !HashSet.has(known, cover[0]) && String.startsWith(scanPath(cover[1]), '/')),
					Random.shuffle,
					Effect.map(Array.take(20))
				)
				const drawn = yield* Effect.filter(missing, cover => Effect.isSuccess(ask(cover[1], refusing)), {
					concurrency: 1
				})
				yield* Effect.annotateCurrentSpan({drawn: drawn.length, missing: missing.length})
				return Array.isReadonlyArrayNonEmpty(drawn)
			})
		)
		return {
			// The picture, or where it is whole while there is none; nothing for one that no chapter has.
			find: Effect.fn('Covers.find')(function* (source: string, width: number) {
				const found = yield* Effect.option(fs.readFile(path.join(directory, yield* nameOf(source), `${width}.webp`)))
				if (Option.isSome(found)) {
					return HttpServerResponse.uint8Array(found.value, {
						contentType: 'image/webp',
						headers: {'cache-control': 'private, max-age=31536000, immutable'}
					})
				}
				return Array.contains(yield* listed, source)
					? HttpServerResponse.redirect(source, {headers: {'cache-control': 'no-store'}})
					: HttpServerResponse.empty({status: 404})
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
