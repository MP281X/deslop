#!/usr/bin/env node

import {createRequire} from 'node:module'

import {NodeRuntime, NodeServices} from '@effect/platform-node'

import {Array, Config, Console, Effect, FileSystem, Function, Match, Option, Order, Path, Schema, pipe} from 'effect'

import {Digest} from 'effect/crypto'
import {Base64Url} from 'effect/encoding'
import {Mime} from 'effect/http'
import {ChildProcess, ChildProcessSpawner} from 'effect/process'

import {IPHONE_EXPORT, IPhoneAsset, IPhoneExport} from '@deslop/runtime/shared/iphone-update'

import {configureIPhone} from './iphone-files.ts'
import {ReleaseError, run} from './release-steps.ts'

const IPHONE_EMBED = '.expo/embed'
const PREBUILD = ['prebuild', '--platform', 'ios', '--no-install']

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

// One key for what a build is made of but its JavaScript: the native inputs and the scripts that build them.
// A Simulator base, a TestFlight build and the updates a phone takes all go by it.
const nativeKey = Effect.gen(function* () {
	const scripts = (yield* Path.Path).resolve(import.meta.dirname, '../../../.github/iphone')
	const texts = yield* Effect.forEach(
		['prepare_iphone', 'build_simulator_app', 'archive_iphone'],
		name => FileSystem.FileSystem.use(fs => fs.readFileString(`${scripts}/${name}.sh`)),
		{concurrency: 1}
	)
	const inputs = `expo ${yield* nativeFingerprint}\nexpo ${Array.join(PREBUILD, ' ')}\n${Array.join(texts, '')}`
	return yield* Digest.Digest.use(digest => digest.digestHex(Digest.sha256, new TextEncoder().encode(inputs)))
})

const prepare = Effect.gen(function* () {
	const fs = yield* FileSystem.FileSystem
	const manifest = yield* fs.readFileString('package.json')
	const key = yield* nativeKey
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

// What Xcode would place from Metro: one line per file under the embed folder, in byte order.
const embedKey = Effect.fnUntraced(function* (folder: string) {
	const fs = yield* FileSystem.FileSystem
	const path = yield* Path.Path
	const digest = yield* Digest.Digest
	const lines = yield* pipe(
		fs.readDirectory(folder, {recursive: true}),
		Effect.flatMap(Effect.filter(file => Effect.map(fs.stat(path.join(folder, file)), stat => stat.type === 'File'))),
		Effect.map(Array.sort(Order.String)),
		Effect.flatMap(
			Effect.forEach(
				file =>
					fs.readFile(path.join(folder, file)).pipe(
						Effect.flatMap(bytes => digest.digestHex(Digest.sha256, bytes)),
						Effect.map(hash => `${hash}  ${file}\n`)
					),
				{concurrency: 1}
			)
		)
	)
	return yield* digest.digestHex(Digest.sha256, new TextEncoder().encode(Array.join(lines, '')))
})

const embed = Effect.gen(function* () {
	const fs = yield* FileSystem.FileSystem
	const path = yield* Path.Path
	// A failed export leaves no assets from an older bundle.
	yield* fs.remove(IPHONE_EMBED, {force: true, recursive: true})
	yield* fs.makeDirectory(IPHONE_EMBED, {recursive: true})
	const bundle = path.join(IPHONE_EMBED, 'main.jsbundle')
	// Xcode's bundle phase passes the same options and its build folder as the assets destination.
	yield* run(
		'expo',
		[
			'export:embed',
			'--platform',
			'ios',
			'--dev',
			'false',
			// Xcode bundles unminified for Hermes, so a change the minifier would drop still reaches the phone.
			'--minify',
			'false',
			'--bundle-output',
			bundle,
			'--assets-dest',
			IPHONE_EMBED
		],
		{stdout: 'inherit'}
	)
	yield* fs.access(bundle)
})

// The JavaScript and pictures the app's server sends to phones, described once for all of them.
const build = Effect.gen(function* () {
	const fs = yield* FileSystem.FileSystem
	const path = yield* Path.Path
	const digest = yield* Digest.Digest
	yield* run('expo', ['export', '--platform', 'ios', '--no-bytecode', '--no-minify', '--output-dir', IPHONE_EXPORT], {
		stdout: 'inherit'
	})
	const exported = yield* Schema.decodeEffect(Metadata)(
		yield* fs.readFileString(path.join(IPHONE_EXPORT, 'metadata.json'))
	)
	const describe = Effect.fnUntraced(function* (file: string, extension: string, contentType: string) {
		const bytes = yield* fs.readFile(path.join(IPHONE_EXPORT, file))
		const hash = Base64Url.encode(yield* digest.digest(Digest.sha256, bytes))
		// Expo names a bundled asset by its MD5.
		const key = yield* digest.digestHex(Digest.md5, bytes)
		return IPhoneAsset.make({contentType, fileExtension: `.${extension}`, hash, key, path: file})
	})
	// Expo's own bytecode names a random folder, and a release goes out for every byte that differs.
	const modules = createRequire(createRequire(path.resolve('package.json')).resolve('react-native/package.json'))
	yield* run(
		path.join(
			path.dirname(modules.resolve('hermes-compiler/package.json')),
			'hermesc',
			process.platform === 'darwin' ? 'osx-bin' : 'linux64-bin',
			'hermesc'
		),
		['-emit-binary', '-O', '-w', '-out', 'main.hbc', exported.fileMetadata.ios.bundle],
		{cwd: IPHONE_EXPORT}
	)
	yield* fs.remove(path.join(IPHONE_EXPORT, exported.fileMetadata.ios.bundle))
	const launchAsset = yield* describe('main.hbc', 'bundle', 'application/javascript')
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
	const update = {assets, launchAsset, runtimeVersion: yield* nativeKey}
	yield* fs.writeFileString(path.join(IPHONE_EXPORT, 'update.json'), yield* Schema.encodeEffect(IPhoneExport)(update))
})

NodeRuntime.runMain(
	pipe(
		Match.value(process.argv[2]),
		Match.when('prepare', () => Effect.andThen(configureIPhone, prepare)),
		Match.when('native', () => Effect.andThen(configureIPhone, Effect.flatMap(nativeKey, Console.log))),
		Match.when('embed', () => Effect.andThen(configureIPhone, embed)),
		// The Mac compares what Xcode placed in the app it built with the export of the machine that planned it.
		Match.when('key', () => Effect.flatMap(embedKey(process.argv[3] ?? IPHONE_EMBED), Console.log)),
		Match.when(undefined, () => Effect.andThen(configureIPhone, build)),
		Match.orElse(command => ReleaseError.make({message: `Unknown iPhone build command: ${command}`})),
		Effect.provide([NodeServices.layer, Digest.layerWebCrypto])
	)
)
