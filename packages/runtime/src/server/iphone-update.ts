import {
	Array,
	DateTime,
	Effect,
	FileSystem,
	Option,
	Path,
	Predicate,
	Record,
	Schema,
	String,
	Struct,
	pipe
} from 'effect'

import {Digest} from 'effect/crypto'
import {HttpMiddleware, HttpRouter, HttpServerRequest, HttpServerResponse} from 'effect/http'

import {route} from '#server/auth.ts'
import {packageMetadata, packageRoot} from '#server/package.ts'
import {dataDirectory} from '#server/store.ts'
import {OpenTo} from '#server/strangers.ts'
import {IPHONE_EXPORT, IPhoneExport} from '#shared/iphone-update.ts'
import type {IPhoneAsset} from '#shared/iphone-update.ts'
import {IPHONE_UPDATE_PATH} from '#shared/origins.ts'
import {AppVersion} from '#shared/schema.ts'

// A server-only release must not relabel an unchanged update, even on a phone downloading it for the first time.
const First = Schema.fromJsonString(Schema.Struct({at: Schema.String, hash: Schema.String, version: AppVersion}))

// A phone keeps the newest version it knows, so an update is dated by when this server first had it: a server's own release sends nothing again, and a change taken back is newer than the change.
// It counts as a day newer, because Xcode dates the version inside an app by its build, which may end after a later change reached this server.
// oxlint-disable-next-line @deslop/lint/service-method-span -- It runs once as the server starts, where a span would be a trace of its own.
export const firstServed = Effect.fnUntraced(function* (file: string, hash: string, version: AppVersion) {
	const fs = yield* FileSystem.FileSystem
	const known = Option.filter(
		yield* Effect.option(Effect.flatMap(fs.readFileString(file), Schema.decodeEffect(First))),
		first => first.hash === hash
	)
	if (Option.isSome(known)) return known.value
	const first = {at: DateTime.formatIso(DateTime.add(yield* DateTime.now, {days: 1})), hash, version}
	yield* fs.writeFileString(file, yield* Schema.encodeEffect(First)(first), {mode: 0o600})
	return first
})

// A fetch, unlike Expo's separate check, can offer a failed launch again. The phone sends those UUIDs
// as a structured list of quoted strings. A different native build cannot run this JavaScript at all.
export function acceptsUpdate(request: HttpServerRequest.HttpServerRequest, runtime: string, id: string) {
	return (
		request.headers['expo-runtime-version'] === runtime &&
		!String.includes(request.headers['expo-recent-failed-update-ids'] ?? '', `"${id}"`)
	)
}

// Expo's update protocol, for the person Gateway lets in: a phone on the tailnet needs no sign-in. An app without an iPhone part has no route.
export const iphoneUpdateRoutes = Effect.fnUntraced(function* (origin: string) {
	const access = (yield* OpenTo) === 'admin' ? 'admin' : 'user'
	const fs = yield* FileSystem.FileSystem
	const path = yield* Path.Path
	const digest = yield* Digest.Digest
	const folder = path.join(packageRoot, IPHONE_EXPORT)
	const file = path.join(folder, 'update.json')
	if (!(yield* fs.exists(file))) return []
	const text = yield* fs.readFileString(file)
	const built = yield* Schema.decodeEffect(IPhoneExport)(text)
	function sha256(value: string) {
		return digest.digestHex(Digest.sha256, new TextEncoder().encode(value))
	}
	const hash = yield* sha256(text)
	const directory = yield* dataDirectory
	const first = yield* firstServed(path.join(directory, 'iphone-update.json'), hash, (yield* packageMetadata).version)
	// In a UUID's shape.
	const id = pipe(
		yield* sha256(`${hash} ${first.at}`),
		String.slice(0, 32),
		String.replaceAll(/(?<=^(?:.{8}|.{12}|.{16}|.{20}))/gu, '-')
	)
	const files = Record.fromIterableBy([built.launchAsset, ...built.assets], Struct.get('hash'))
	function described(asset: IPhoneAsset) {
		return {...Struct.omit(asset, ['path']), url: new URL(`${IPHONE_UPDATE_PATH}/${asset.hash}`, origin).href}
	}
	const headers = {'cache-control': 'no-store', 'expo-protocol-version': '1', 'expo-sfv-version': '0'}
	const update = HttpServerResponse.jsonUnsafe(
		{
			assets: Array.map(built.assets, described),
			createdAt: first.at,
			extra: {version: first.version},
			id,
			launchAsset: described(built.launchAsset),
			metadata: {},
			runtimeVersion: built.runtimeVersion
		},
		{contentType: 'application/expo+json', headers}
	)
	return [
		route[access](
			'GET',
			IPHONE_UPDATE_PATH,
			Effect.map(HttpServerRequest.HttpServerRequest, request =>
				acceptsUpdate(request, built.runtimeVersion, id) ? update : HttpServerResponse.empty({headers, status: 204})
			)
		),
		route[access](
			'GET',
			`${IPHONE_UPDATE_PATH}/:hash`,
			Effect.gen(function* () {
				const asset = Option.getOrUndefined(Record.get(files, (yield* HttpRouter.params)['hash'] ?? ''))
				if (Predicate.isUndefined(asset)) return HttpServerResponse.empty({status: 404})
				return yield* HttpServerResponse.file(path.join(folder, asset.path), {
					contentType: asset.contentType,
					headers: {'cache-control': 'no-store'}
				})
				// The whole of a version is a few megabytes, worth more of the server's time than a page's script.
			}).pipe(HttpMiddleware.compression({levels: {br: 6}}))
		)
	]
})
