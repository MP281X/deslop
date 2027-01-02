import {
	Array,
	DateTime,
	Effect,
	FileSystem,
	Function,
	Option,
	Order,
	Path,
	Predicate,
	Record,
	Schema,
	String,
	Struct,
	pipe
} from 'effect'

import {Digest} from 'effect/crypto'
import {HttpClientRequest, HttpMiddleware, HttpRouter, HttpServerRequest, HttpServerResponse} from 'effect/http'

import {route} from '#server/auth.ts'
import {packageMetadata, packageRoot} from '#server/package.ts'
import {dataDirectory} from '#server/store.ts'
import {OpenTo} from '#server/strangers.ts'
import {releaseOrder} from '#server/update.ts'
import {fetchDecoded, okJson} from '#shared/fetch.ts'
import {IPHONE_EXPORT, IPhoneExport, IPhoneRunning, IPhoneStanding} from '#shared/iphone-update.ts'
import type {IPhoneAsset} from '#shared/iphone-update.ts'
import {IPHONE_STANDING_PATH, IPHONE_UPDATE_PATH} from '#shared/origins.ts'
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

// How a phone stands to this release. The newest of its JavaScript may have come inside the native build, which has no update id.
export function standingOf(
	phone: IPhoneRunning,
	server: {readonly id: string; readonly runtime: string; readonly update: AppVersion; readonly version: AppVersion}
) {
	if (phone.runtime === server.runtime) {
		if (Option.contains(phone.update, server.id)) return 'Same'
		const isNewer = Order.isGreaterThan(releaseOrder)
		if (Option.exists(phone.bundle, bundle => isNewer(bundle, server.version))) return 'Coming'
		// A native build can be made some releases after its JavaScript was first served.
		return Option.exists(phone.bundle, bundle => !isNewer(server.update, bundle)) ? 'Same' : 'Ready'
	}
	// A phone ahead of its server waits for the server, which updates itself.
	return Order.isGreaterThan(releaseOrder)(phone.native, server.version) ? 'Coming' : 'TestFlight'
}

// Every release records here what Apple took for TestFlight.
const UPLOADS = 'https://api.github.com/repos/MP281X/deslop/deployments'
const Uploads = Schema.Array(
	Schema.Struct({created_at: Schema.DateTimeUtcFromString, payload: Schema.Struct({fingerprint: Schema.String})})
)

// Whether TestFlight's newest build of an app is the one that runs this server's JavaScript, which Apple offers some minutes after the upload.
export function isOffered(uploads: typeof Uploads.Type, runtime: string, now: DateTime.Utc) {
	return Option.exists(
		Array.head(uploads),
		upload =>
			upload.payload.fingerprint === runtime &&
			DateTime.isLessThanOrEqualTo(upload.created_at, DateTime.subtractDuration(now, '15 minutes'))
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
	const metadata = yield* packageMetadata
	const first = yield* firstServed(path.join(directory, 'iphone-update.json'), hash, metadata.version)
	// GitHub answers a caller without a key 60 times an hour, and the whole machine is one caller.
	const uploads = yield* Effect.cachedWithTTL(
		fetchDecoded(
			HttpClientRequest.get(UPLOADS, {
				urlParams: {environment: `testflight-${String.replace(metadata.name, '@deslop/', '')}`, per_page: 1}
			}),
			okJson(Uploads),
			'5 seconds'
		),
		'2 minutes'
	)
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
			IPHONE_STANDING_PATH,
			Effect.gen(function* () {
				const standing = standingOf(yield* HttpServerRequest.schemaSearchParams(IPhoneRunning), {
					id,
					runtime: built.runtimeVersion,
					update: first.version,
					version: metadata.version
				})
				const offered =
					standing === 'TestFlight' &&
					Option.isSome(metadata.config.testFlight) &&
					(yield* uploads.pipe(
						Effect.zipWith(DateTime.now, (found, now) => isOffered(found, built.runtimeVersion, now)),
						Effect.tapError(error => Effect.logWarning('TestFlight uploads unknown', error)),
						// More likely there than not, and a way on beats none.
						Effect.orElseSucceed(Function.constTrue)
					))
				return yield* HttpServerResponse.schemaJson(IPhoneStanding)(
					IPhoneStanding.make({
						standing: standing === 'TestFlight' && !offered ? 'Coming' : standing,
						testFlight: metadata.config.testFlight,
						update: id
					}),
					{headers: {'cache-control': 'no-store'}}
				)
			})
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
