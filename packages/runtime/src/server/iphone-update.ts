import {Array, Effect, FileSystem, HashMap, Option, Path, Schema, String, Struct, pipe} from 'effect'

import {HttpRouter, HttpServerRequest, HttpServerResponse} from 'effect/http'

import {route} from '#server/auth.ts'
import {packageRoot} from '#server/package.ts'
import {IPHONE_EXPORT_DIRECTORY, IPhoneExport} from '#shared/iphone-export.ts'
import {IPHONE_UPDATE_PATH} from '#shared/iphone-update-path.ts'

// The downloader is a native caller like any other: Auth can identify its tailnet device without a sign-in.
export const iphoneUpdateRoutes = Effect.fn('IphoneUpdate.iphoneUpdateRoutes')(function* (origin: string) {
	const fs = yield* FileSystem.FileSystem
	const path = yield* Path.Path
	const directory = path.join(packageRoot, IPHONE_EXPORT_DIRECTORY)
	const manifestFile = path.join(directory, 'update.json')
	if (!(yield* fs.exists(manifestFile))) return []
	const manifest = yield* Schema.decodeEffect(IPhoneExport)(yield* fs.readFileString(manifestFile))
	const assets = Array.reduce(
		manifest.assets,
		HashMap.make([manifest.launchAsset.hash, manifest.launchAsset]),
		(index, asset) =>
			HashMap.modifyAt(
				index,
				asset.hash,
				Option.orElseSome(() => asset)
			)
	)
	const assetsPath = `${IPHONE_UPDATE_PATH}/assets`
	const headers = {'cache-control': 'no-store', 'expo-protocol-version': '1', 'expo-sfv-version': '0'}

	function manifestAsset(asset: IPhoneExport['launchAsset']) {
		return {
			contentType: asset.contentType,
			fileExtension: asset.fileExtension,
			hash: asset.hash,
			key: asset.key,
			url: new URL(`${assetsPath}/${asset.hash}`, origin).href
		}
	}
	const response = HttpServerResponse.jsonUnsafe(
		{
			...Struct.omit(manifest, ['assets', 'launchAsset']),
			assets: Array.map(manifest.assets, manifestAsset),
			launchAsset: manifestAsset(manifest.launchAsset),
			metadata: {}
		},
		{contentType: 'application/expo+json', headers}
	)
	return [
		route.member(
			'GET',
			IPHONE_UPDATE_PATH,
			Effect.map(HttpServerRequest.HttpServerRequest, request => {
				if (request.headers['expo-protocol-version'] !== '1' || request.headers['expo-platform'] !== 'ios') {
					return HttpServerResponse.empty({headers, status: 400})
				}
				if (
					request.headers['expo-runtime-version'] !== manifest.runtimeVersion ||
					String.toLowerCase(request.headers['expo-current-update-id'] ?? '') === manifest.id
				) {
					return HttpServerResponse.empty({headers, status: 204})
				}
				return response
			})
		),
		route.member(
			'GET',
			`${assetsPath}/:hash`,
			Effect.gen(function* () {
				return yield* pipe(
					Option.fromUndefinedOr((yield* HttpRouter.params)['hash']),
					Option.flatMap(hash => HashMap.get(assets, hash)),
					Option.match({
						onNone: () => Effect.succeed(HttpServerResponse.empty({status: 404})),
						onSome: asset =>
							HttpServerResponse.file(path.join(directory, asset.path), {
								contentType: asset.contentType,
								headers: {'cache-control': 'private, max-age=31536000, immutable'}
							})
					})
				)
			})
		)
	]
})
