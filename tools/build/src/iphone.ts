#!/usr/bin/env node

import {NodeRuntime, NodeServices} from '@effect/platform-node'

import {Array, Config, Console, Effect, FileSystem, Function, Match, Option, Path, Schema, pipe} from 'effect'

import {Digest} from 'effect/crypto'
import {Base64Url} from 'effect/encoding'
import {Mime} from 'effect/http'
import {ChildProcess, ChildProcessSpawner} from 'effect/process'

import {IPHONE_EXPORT, IPhoneAsset, IPhoneExport} from '@deslop/runtime/shared/iphone-update'
import {Hostname} from '@deslop/runtime/shared/schema'

import {configureIPhone} from './iphone-files.ts'
import {ReleaseError, run} from './release-steps.ts'

const PREBUILD = ['prebuild', '--platform', 'ios', '--no-install']

const IPhoneManifest = Schema.fromJsonString(
	Schema.Struct({config: Schema.Struct({hostname: Schema.OptionFromOptionalKey(Hostname)})})
)

export const NativeFingerprint = Schema.fromJsonString(
	Schema.Struct({
		hash: Schema.String,
		sources: Schema.Array(Schema.Struct({reasons: Schema.Array(Schema.String), type: Schema.String}))
	})
)

const Metadata = Schema.fromJsonString(
	Schema.Struct({
		fileMetadata: Schema.Struct({
			ios: Schema.Struct({
				assets: Schema.Array(Schema.Struct({ext: Schema.String, path: Schema.String})),
				bundle: Schema.String
			})
		})
	})
)

// What Xcode compiles: native modules, generated targets and resolved Expo config.
const nativeFingerprint = Effect.gen(function* () {
	const output = yield* ChildProcessSpawner.ChildProcessSpawner.use(spawner =>
		spawner.string(
			ChildProcess.make('fingerprint', ['fingerprint:generate', '--platform', 'ios'], {forceKillAfter: '5 seconds'})
		)
	)
	const fingerprint = yield* Schema.decodeEffect(NativeFingerprint)(output)
	// Blind to native code, it would send JavaScript to phones that cannot run it.
	if (
		!Array.every(['expoAutolinkingIos', 'rncoreAutolinkingIos'], reason =>
			Array.some(fingerprint.sources, source => source.type === 'package' && Array.contains(source.reasons, reason))
		)
	) {
		return yield* ReleaseError.make({message: 'The native fingerprint misses the native modules'})
	}
	return fingerprint.hash
})

const prepare = Effect.gen(function* () {
	const fs = yield* FileSystem.FileSystem
	const manifest = yield* fs.readFileString('package.json')
	const key = yield* nativeFingerprint
	const planned = yield* Config.option(Config.String('DESLOP_RUNTIME_VERSION'))
	if (Option.isSome(planned) && planned.value !== key) {
		return yield* ReleaseError.make({message: `This machine makes ${key} of what was planned as ${planned.value}`})
	}
	// Expo adds its build dependencies to the package the server ships. Keep them as devDependencies.
	yield* Effect.onExit(
		run('expo', PREBUILD, {env: {DESLOP_RUNTIME_VERSION: key}, extendEnv: true, stdout: 'inherit'}),
		() => fs.writeFileString('package.json', manifest)
	)
})

// The JavaScript and pictures the app's server sends to phones, described once for all of them.
const build = Effect.gen(function* () {
	const fs = yield* FileSystem.FileSystem
	const path = yield* Path.Path
	const digest = yield* Digest.Digest
	const manifest = yield* Schema.decodeEffect(IPhoneManifest)(yield* fs.readFileString('package.json'))
	const appUrl = Option.orElse(yield* Config.option(Config.String('EXPO_PUBLIC_APP_URL')), () =>
		Option.map(manifest.config.hostname, host => `https://${host}`)
	)
	// Asked for a source map, Hermes leaves the random folder it compiles in out of the bytecode.
	// With Expo's own cache cleared, every source is read, and Vite+ sees each one.
	const options = ['--platform', 'ios', '--output-dir', IPHONE_EXPORT, '--clear', '--source-maps', 'external']
	yield* run('expo', ['export', ...options], {
		...Option.match(appUrl, {onNone: () => ({}), onSome: url => ({env: {EXPO_PUBLIC_APP_URL: url}, extendEnv: true})}),
		stdout: 'inherit'
	})
	const exported = yield* Schema.decodeEffect(Metadata)(
		yield* fs.readFileString(path.join(IPHONE_EXPORT, 'metadata.json'))
	)
	yield* fs.remove(path.join(IPHONE_EXPORT, `${exported.fileMetadata.ios.bundle}.map`))
	const describe = Effect.fnUntraced(function* (file: string, extension: string, contentType: string) {
		const bytes = yield* fs.readFile(path.join(IPHONE_EXPORT, file))
		const hash = Base64Url.encode(yield* digest.digest(Digest.sha256, bytes))
		// Expo names a bundled asset by its MD5.
		const key = yield* digest.digestHex(Digest.md5, bytes)
		return IPhoneAsset.make({contentType, fileExtension: `.${extension}`, hash, key, path: file})
	})
	const launchAsset = yield* describe(exported.fileMetadata.ios.bundle, 'bundle', 'application/javascript')
	const assets = yield* Effect.forEach(
		exported.fileMetadata.ios.assets,
		asset =>
			describe(
				asset.path,
				asset.ext,
				Option.getOrElse(Mime.getType(asset.ext), Function.constant('application/octet-stream'))
			),
		{concurrency: 1}
	)
	const update = {assets, launchAsset, runtimeVersion: yield* nativeFingerprint}
	yield* fs.writeFileString(path.join(IPHONE_EXPORT, 'update.json'), yield* Schema.encodeEffect(IPhoneExport)(update))
})

NodeRuntime.runMain(
	pipe(
		Match.value(process.argv[2]),
		Match.when('prepare', () => Effect.andThen(configureIPhone, prepare)),
		Match.when('native', () => Effect.andThen(configureIPhone, Effect.flatMap(nativeFingerprint, Console.log))),
		Match.when(undefined, () => Effect.andThen(configureIPhone, build)),
		Match.orElse(command => ReleaseError.make({message: `Unknown iPhone build command: ${command}`})),
		Effect.provide([NodeServices.layer, Digest.layerWebCrypto])
	)
)
