#!/usr/bin/env node

import {NodeRuntime, NodeServices} from '@effect/platform-node'

import {Array, Console, Effect, FileSystem, Match, Option, Order, Path, Schema, String, pipe} from 'effect'

import {Digest} from 'effect/crypto'
import {ChildProcess, ChildProcessSpawner} from 'effect/process'

import {configureIPhone} from './iphone-files.ts'
import {configureWeb} from './web-files.ts'

// Release reads it to decide which apps need a new TestFlight build.
const IPHONE_FINGERPRINT = '.expo/iphone-fingerprint'
// Simulator builds read these: what Xcode compiles, and Metro's bundle and assets with their key.
const IPHONE_NATIVE = '.expo/iphone-native'
const IPHONE_JAVASCRIPT = '.expo/iphone-javascript'
const IPHONE_EMBED = '.expo/embed'
// The Mac's full Simulator build: the shell functions that prepare and compile it, and the one architecture it targets.
const SIMULATOR_RECIPE = 'Release iphonesimulator arm64'
const SIMULATOR_FUNCTIONS = ['prepare_iphone', 'build_simulator_app'] as const

class ExpoError extends Schema.TaggedError<ExpoError>()('ExpoError', {message: Schema.String}) {}

type NativeFingerprint = typeof NativeFingerprint.Type
const NativeFingerprint = Schema.fromJsonString(Schema.Struct({hash: Schema.String}))

const expo = Effect.fnUntraced(function* (args: readonly string[]) {
	const code = yield* (yield* ChildProcessSpawner.ChildProcessSpawner).exitCode(
		ChildProcess.make('expo', args, {forceKillAfter: '5 seconds', stderr: 'inherit', stdout: 'inherit'})
	)
	if (code !== 0) return yield* ExpoError.make({message: `Expo ${args[0]} exited with ${code}`})
})

const prepare = Effect.gen(function* () {
	const fs = yield* FileSystem.FileSystem
	const manifest = yield* fs.readFileString('package.json')
	// Expo adds its build dependencies to the package the server ships. Keep them as devDependencies.
	yield* Effect.onExit(expo(['prebuild', '--platform', 'ios', '--no-install']), () =>
		fs.writeFileString('package.json', manifest)
	)
})

// What Xcode compiles: native modules, targets, the generated config and the generator itself.
const nativeFingerprint = Effect.gen(function* () {
	const output = yield* (yield* ChildProcessSpawner.ChildProcessSpawner).string(
		ChildProcess.make('fingerprint', ['fingerprint:generate', '--platform', 'ios'], {forceKillAfter: '5 seconds'})
	)
	return (yield* Schema.decodeEffect(NativeFingerprint)(output)).hash
})

// Each function's text from its opening line to its closing brace, so the key reads the same on every shell.
const simulatorScript = Effect.gen(function* () {
	const script = (yield* Path.Path).resolve(import.meta.dirname, '../../../.github/iphone.sh')
	const text = yield* (yield* FileSystem.FileSystem).readFileString(script)
	return Array.join(
		yield* Effect.forEach(
			SIMULATOR_FUNCTIONS,
			name =>
				pipe(
					text,
					String.match(new RegExp(`^${name}\\(\\) \\{\\n[\\s\\S]*?^\\}$`, 'mu')),
					Option.match({
						onNone: () => ExpoError.make({message: `${script} defines no ${name}`}),
						onSome: definition => Effect.succeed(`${definition[0]}\n`)
					})
				),
			{concurrency: 1}
		),
		''
	)
})

// What Xcode would place from Metro: one line per file under the embed folder, in byte order, as `.github/simulator.sh` hashes a built app.
const embedKey = Effect.fnUntraced(function* (folder: string) {
	const fs = yield* FileSystem.FileSystem
	const path = yield* Path.Path
	const digest = yield* Digest.Digest
	const lines = yield* pipe(
		yield* Effect.filter(yield* fs.readDirectory(folder, {recursive: true}), file =>
			Effect.map(fs.stat(path.join(folder, file)), stat => stat.type === 'File')
		),
		Array.sort(Order.String),
		Effect.forEach(
			file =>
				fs.readFile(path.join(folder, file)).pipe(
					Effect.flatMap(bytes => digest.digestHex(Digest.sha256, bytes)),
					Effect.map(hash => `${hash}  ${file}\n`)
				),
			{concurrency: 1}
		)
	)
	return yield* digest.digestHex(Digest.sha256, new TextEncoder().encode(Array.join(lines, '')))
})

const sha256Text = Effect.fnUntraced(function* (text: string) {
	return yield* (yield* Digest.Digest).digestHex(Digest.sha256, new TextEncoder().encode(text))
})

// The Simulator's native key: the Expo fingerprint with the full build's recipe, script and generator.
const simulatorKey = Effect.fnUntraced(function* (native: string) {
	const fs = yield* FileSystem.FileSystem
	const generator = yield* (yield* Digest.Digest).digestHex(Digest.sha256, yield* fs.readFile(import.meta.filename))
	return yield* sha256Text(
		`expo ${native}\nrecipe ${SIMULATOR_RECIPE}\ngenerator ${generator}\nscript ${yield* sha256Text(yield* simulatorScript)}\n`
	)
})

// TestFlight keys the native fingerprint with the bundle; the Simulator keys them apart, so an unchanged native key reuses a full build's app.
const build = Effect.gen(function* () {
	const fs = yield* FileSystem.FileSystem
	const path = yield* Path.Path
	const digest = yield* Digest.Digest
	// A failed export leaves no keys behind for an older bundle.
	for (const stale of [IPHONE_FINGERPRINT, IPHONE_NATIVE, IPHONE_JAVASCRIPT, IPHONE_EMBED]) {
		yield* fs.remove(stale, {force: true, recursive: true})
	}
	yield* fs.makeDirectory(IPHONE_EMBED, {recursive: true})
	const bundle = path.join(IPHONE_EMBED, 'main.jsbundle')
	// Xcode's bundle phase passes the same options and its build folder as the assets destination.
	yield* expo([
		'export:embed',
		'--platform',
		'ios',
		'--entry-file',
		path.resolve('.expo/entry.ts'),
		'--dev',
		'false',
		// Xcode bundles unminified for Hermes, so a change the minifier would drop still reaches the phone.
		'--minify',
		'false',
		'--bundle-output',
		bundle,
		'--assets-dest',
		IPHONE_EMBED
	])
	const native = yield* nativeFingerprint
	const javascript = yield* digest.digestHex(Digest.sha256, yield* fs.readFile(bundle))
	yield* fs.writeFileString(IPHONE_FINGERPRINT, `${yield* sha256Text(`${native}\n${javascript}\n`)}\n`)
	yield* fs.writeFileString(IPHONE_NATIVE, `${yield* simulatorKey(native)}\n`)
	yield* fs.writeFileString(IPHONE_JAVASCRIPT, `${yield* embedKey(IPHONE_EMBED)}\n`)
})

// Only the Simulator's native key, for the local loop's production configuration before it bundles for another origin.
const native = Effect.gen(function* () {
	yield* Console.log(yield* simulatorKey(yield* nativeFingerprint))
})

NodeRuntime.runMain(
	configureWeb.pipe(
		Effect.andThen(configureIPhone),
		Effect.andThen(
			pipe(
				Match.value(process.argv[2]),
				Match.when('prepare', () => prepare),
				Match.when('native', () => native),
				Match.when(undefined, () => build),
				Match.when('configure', () => Effect.void),
				Match.orElse(command => ExpoError.make({message: `Unknown iPhone build command: ${command}`}))
			)
		),
		Effect.provide([NodeServices.layer, Digest.layerWebCrypto])
	)
)
