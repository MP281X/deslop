import {Array, DateTime, Effect, FileSystem, Option, Path, Record, Schema, String, Struct, pipe} from 'effect'

import {Digest} from 'effect/crypto'
import type {Headers} from 'effect/http'
import {HttpMiddleware, HttpRouter, HttpServerRequest, HttpServerResponse} from 'effect/http'

import {route} from '#server/auth.ts'
import {packageRoot} from '#server/package.ts'
import {dataDirectory} from '#server/store.ts'
import {IPHONE_EXPORT, IPhoneExport} from '#shared/iphone-update.ts'
import type {IPhoneAsset} from '#shared/iphone-update.ts'
import {IPHONE_UPDATE_PATH} from '#shared/origins.ts'

const First = Schema.fromJsonString(Schema.Struct({at: Schema.String, hash: Schema.String}))

// A phone keeps the newest version it knows, so an update is dated by when this server first had it: a server's own release sends nothing again, and a change taken back is newer than the change.
// It counts as a day newer, because Xcode dates the version inside an app by its build, which may end after a later change reached this server.
export const firstServed = Effect.fn('IphoneUpdate.firstServed')(function* (file: string, hash: string) {
	const fs = yield* FileSystem.FileSystem
	const known = Option.filter(
		yield* Effect.option(Effect.flatMap(fs.readFileString(file), Schema.decodeEffect(First))),
		first => first.hash === hash
	)
	if (Option.isSome(known)) return known.value.at
	const at = DateTime.formatIso(DateTime.add(yield* DateTime.now, {days: 1}))
	yield* fs.writeFileString(file, yield* Schema.encodeEffect(First)({at, hash}), {mode: 0o600})
	return at
})

// A phone takes only its own native version's update, and never the one it runs.
export function offered(headers: Headers.Headers, update: {readonly id: string; readonly runtimeVersion: string}) {
	return (
		headers['expo-runtime-version'] === update.runtimeVersion &&
		String.toLowerCase(headers['expo-current-update-id'] ?? '') !== update.id
	)
}

// Expo's update protocol, for the person Gateway lets in: a phone on the tailnet needs no sign-in. An app without an iPhone part has no route.
export const iphoneUpdateRoutes = Effect.fn('IphoneUpdate.iphoneUpdateRoutes')(function* (origin: string) {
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
	const createdAt = yield* firstServed(path.join(yield* dataDirectory, 'iphone-update.json'), hash)
	// In a UUID's shape.
	const id = pipe(
		yield* sha256(`${hash} ${createdAt}`),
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
			createdAt,
			extra: {},
			id,
			launchAsset: described(built.launchAsset),
			metadata: {},
			runtimeVersion: built.runtimeVersion
		},
		{contentType: 'application/expo+json', headers}
	)
	return [
		route.member(
			'GET',
			IPHONE_UPDATE_PATH,
			Effect.map(HttpServerRequest.HttpServerRequest, request =>
				offered(request.headers, {id, runtimeVersion: built.runtimeVersion})
					? update
					: HttpServerResponse.empty({headers, status: 204})
			)
		),
		route.member(
			'GET',
			`${IPHONE_UPDATE_PATH}/:hash`,
			Effect.flatMap(HttpRouter.params, params =>
				pipe(
					Option.fromUndefinedOr(params['hash']),
					Option.flatMap(name => Record.get(files, name)),
					Option.match({
						onNone: () => Effect.succeed(HttpServerResponse.empty({status: 404})),
						onSome: asset => HttpServerResponse.file(path.join(folder, asset.path), {contentType: asset.contentType})
					})
				)
			).pipe(HttpMiddleware.compression())
		)
	]
})
