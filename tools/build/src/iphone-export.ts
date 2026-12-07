import {DateTime, Effect, FileSystem, Function, Option, Path, Schema} from 'effect'

import {Digest, SecureRandom} from 'effect/crypto'
import {Base64Url} from 'effect/encoding'
import {Mime} from 'effect/http'

import {IPHONE_EXPORT_DIRECTORY, IPhoneExport} from '@deslop/runtime/shared/iphone-export'

type ExpoExport = typeof ExpoExport.Type
const ExpoExport = Schema.fromJsonString(
	Schema.Struct({
		fileMetadata: Schema.Struct({
			ios: Schema.Struct({
				assets: Schema.Array(Schema.Struct({ext: Schema.String, path: Schema.String})),
				bundle: Schema.String
			})
		})
	})
)

type RuntimeVersion = typeof RuntimeVersion.Type
const RuntimeVersion = Schema.fromJsonString(
	Schema.Struct({runtimeVersion: Schema.String.check(Schema.isPattern(/^[a-f0-9]{40}$/u))})
)

// Turn Expo's export and CLI output into a manifest once at build time, not once per phone.
export const writeIPhoneExport = Effect.fn('IphoneExport.writeIPhoneExport')(function* (
	resolvedRuntime: string,
	publicConfig: string
) {
	const fs = yield* FileSystem.FileSystem
	const path = yield* Path.Path
	const digest = yield* Digest.Digest
	const runtime = yield* Schema.decodeEffect(RuntimeVersion)(resolvedRuntime)
	const expoClient = yield* Schema.decodeEffect(Schema.fromJsonString(Schema.Record(Schema.String, Schema.Unknown)))(
		publicConfig
	)
	const exported = yield* Schema.decodeEffect(ExpoExport)(
		yield* fs.readFileString(path.join(IPHONE_EXPORT_DIRECTORY, 'metadata.json'))
	)

	const asset = Effect.fnUntraced(function* (relative: string, extension: string, contentType: string) {
		const bytes = yield* fs.readFile(path.join(IPHONE_EXPORT_DIRECTORY, relative))
		return {
			contentType,
			fileExtension: `.${extension}`,
			hash: Base64Url.encode(yield* digest.digest(Digest.sha256, bytes)),
			// Expo identifies bundled assets by MD5.
			key: yield* digest.digestHex(Digest.md5, bytes),
			path: relative
		}
	})

	const manifest = {
		assets: yield* Effect.forEach(
			exported.fileMetadata.ios.assets,
			entry =>
				asset(
					entry.path,
					entry.ext,
					Option.getOrElse(Mime.getType(entry.ext), Function.constant('application/octet-stream'))
				),
			{concurrency: 1}
		),
		createdAt: DateTime.formatIso(yield* DateTime.now),
		extra: {expoClient},
		id: yield* (yield* SecureRandom.SecureRandom).uuidV4(),
		launchAsset: yield* asset(exported.fileMetadata.ios.bundle, 'bundle', 'application/javascript'),
		runtimeVersion: runtime.runtimeVersion
	}
	yield* fs.writeFileString(
		path.join(IPHONE_EXPORT_DIRECTORY, 'update.json'),
		yield* Schema.encodeEffect(IPhoneExport)(manifest)
	)
})
