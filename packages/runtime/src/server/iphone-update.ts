import {
	Array,
	Cache,
	DateTime,
	Effect,
	Exit,
	FileSystem,
	Function,
	Option,
	Order,
	Path,
	Predicate,
	Record,
	Schema,
	Semaphore,
	String,
	Struct,
	pipe
} from 'effect'

import {Digest} from 'effect/crypto'
import {HttpMiddleware, HttpRouter, HttpServerRequest, HttpServerResponse} from 'effect/http'

import {route} from '#server/auth.ts'
import {patchOf} from '#server/iphone-patch.ts'
import {packageRoot} from '#server/package.ts'
import {dataDirectory} from '#server/store.ts'
import {IPHONE_EXPORT, IPhoneExport} from '#shared/iphone-update.ts'
import type {IPhoneAsset} from '#shared/iphone-update.ts'
import {IPHONE_UPDATE_PATH} from '#shared/origins.ts'

const First = Schema.fromJsonString(Schema.Struct({at: Schema.String, hash: Schema.String}))

// A phone keeps the newest version it knows, so an update is dated by when this server first had it: a server's own release sends nothing again, and a change taken back is newer than the change.
// It counts as a day newer, because Xcode dates the version inside an app by its build, which may end after a later change reached this server.
// oxlint-disable-next-line @deslop/lint/service-method-span -- It runs once as the server starts, where a span would be a trace of its own.
export const firstServed = Effect.fnUntraced(function* (file: string, hash: string) {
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

// An update by its id, which names a file here: in a UUID's shape, though of none of its versions.
const UpdateId = Schema.String.pipe(Schema.check(Schema.isPattern(/^[\da-f-]{36}$/u)), Schema.brand('UpdateId'))

// Keeps the JavaScript of the last eight updates a phone may have, which its next one is a patch of.
// oxlint-disable-next-line @deslop/lint/service-method-span -- It runs once as the server starts, where a span would be a trace of its own.
export const keepServed = Effect.fnUntraced(function* (folder: string, id: string, file: string) {
	const fs = yield* FileSystem.FileSystem
	const path = yield* Path.Path
	yield* fs.makeDirectory(folder, {mode: 0o700, recursive: true})
	// Named once it is whole, and the newest of them each time.
	yield* fs.copyFile(file, path.join(folder, 'next'))
	yield* fs.rename(path.join(folder, 'next'), path.join(folder, id))
	const served = yield* Effect.forEach(
		yield* fs.readDirectory(folder),
		name => Effect.map(fs.stat(path.join(folder, name)), stat => ({at: stat.mtime, name})),
		{concurrency: 1}
	)
	yield* pipe(
		served,
		Array.sortWith(Struct.get('at'), Order.flip(Option.makeOrder(Order.Date))),
		Array.drop(8),
		Effect.forEach(old => fs.remove(path.join(folder, old.name), {force: true}), {concurrency: 1, discard: true})
	)
})

// The version a phone runs, where it can take a patch of it.
class PatchRequest extends Schema.Class<PatchRequest, {readonly brand: unique symbol}>('runtime/PatchRequest')({
	'a-im': Schema.Literal('bsdiff'),
	'expo-current-update-id': UpdateId
}) {}

// Expo's update protocol, for the person Gateway lets in: a phone on the tailnet needs no sign-in. An app without an iPhone part has no route.
export const iphoneUpdateRoutes = Effect.fnUntraced(function* (origin: string) {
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
	const createdAt = yield* firstServed(path.join(directory, 'iphone-update.json'), hash)
	// In a UUID's shape.
	const id = pipe(
		yield* sha256(`${hash} ${createdAt}`),
		String.slice(0, 32),
		String.replaceAll(/(?<=^(?:.{8}|.{12}|.{16}|.{20}))/gu, '-')
	)
	const launch = path.join(folder, built.launchAsset.path)
	const kept = path.join(directory, 'iphone-updates')
	yield* keepServed(kept, id, launch)
	// One at a time, as each holds both versions in memory.
	const patching = yield* Semaphore.make(1)
	const patches = yield* Cache.makeWith(
		(from: typeof UpdateId.Type) =>
			Effect.gen(function* () {
				const old = yield* fs.readFile(path.join(kept, from))
				return yield* patchOf(old, yield* fs.readFile(launch))
			}).pipe(
				// The phone then takes the whole file.
				Effect.tapError(cause => Effect.logDebug('No patch for a phone', cause)),
				Effect.option,
				Semaphore.withPermit(patching)
			),
		{
			capacity: 8,
			requireServicesAt: 'lookup',
			timeToLive: Exit.match({
				onFailure: Function.constant(0),
				onSuccess: patch => (Option.isSome(patch) ? 'Infinity' : 0)
			})
		}
	)
	const files = Record.fromIterableBy([built.launchAsset, ...built.assets], Struct.get('hash'))
	function described(asset: IPhoneAsset) {
		return {...Struct.omit(asset, ['path']), url: new URL(`${IPHONE_UPDATE_PATH}/${asset.hash}`, origin).href}
	}
	// One address answers with a patch or the whole, so nothing on the way may keep either; the phone's updater keeps its own.
	const fresh = {'cache-control': 'no-store', vary: 'A-IM, Expo-Current-Update-ID'}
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
				// JavaScript that needs Swift the phone lacks would stop the app from opening.
				request.headers['expo-runtime-version'] === built.runtimeVersion
					? update
					: HttpServerResponse.empty({headers, status: 204})
			)
		),
		route.member(
			'GET',
			`${IPHONE_UPDATE_PATH}/:hash`,
			Effect.gen(function* () {
				const name = (yield* HttpRouter.params)['hash'] ?? ''
				const asset = Option.getOrUndefined(Record.get(files, name))
				if (Predicate.isUndefined(asset)) return HttpServerResponse.empty({status: 404})
				const request = yield* HttpServerRequest.HttpServerRequest
				const from = Option.filter(
					Schema.decodeUnknownOption(PatchRequest)(request.headers),
					() => name === built.launchAsset.hash
				)
				// One never kept, such as the version inside a new app, waits for no patch.
				if (Option.isSome(from) && (yield* fs.exists(path.join(kept, from.value['expo-current-update-id'])))) {
					const patch = yield* Cache.get(patches, from.value['expo-current-update-id'])
					if (Option.isSome(patch)) {
						return HttpServerResponse.uint8Array(patch.value, {
							headers: {...fresh, 'expo-base-update-id': from.value['expo-current-update-id'], im: 'bsdiff'},
							status: 226
						})
					}
				}
				return yield* HttpServerResponse.file(path.join(folder, asset.path), {
					contentType: asset.contentType,
					headers: fresh
				})
				// The whole of a version is a few megabytes, worth more of the server's time than a page's script.
			}).pipe(HttpMiddleware.compression({levels: {br: 6}}))
		)
	]
})
