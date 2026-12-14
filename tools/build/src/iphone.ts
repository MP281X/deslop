#!/usr/bin/env node

import {NodeRuntime, NodeServices} from '@effect/platform-node'

import {Array, Console, Effect, FileSystem, Match, Option, Order, Path, Schema, String, pipe} from 'effect'

import {Digest} from 'effect/crypto'
import {ChildProcess, ChildProcessSpawner} from 'effect/process'

import {configureIPhone} from './iphone-files.ts'

// Release reads it to decide which apps need a new TestFlight build.
const IPHONE_FINGERPRINT = '.expo/iphone-fingerprint'
const IPHONE_EMBED = '.expo/embed'
const PREBUILD = ['prebuild', '--platform', 'ios', '--no-install']

class ExpoError extends Schema.TaggedError<ExpoError, {readonly brand: unique symbol}>()('ExpoError', {
	message: Schema.String
}) {}

export type NativeFingerprint = typeof NativeFingerprint.Type
export const NativeFingerprint = Schema.fromJsonString(Schema.Struct({hash: Schema.String}))

const expo = Effect.fnUntraced(function* (args: readonly string[]) {
	const code = yield* ChildProcessSpawner.ChildProcessSpawner.use(spawner =>
		spawner.exitCode(
			ChildProcess.make('expo', args, {forceKillAfter: '5 seconds', stderr: 'inherit', stdout: 'inherit'})
		)
	)
	if (code !== 0) return yield* ExpoError.make({message: `Expo ${args[0]} exited with ${code}`})
})

const prepare = Effect.gen(function* () {
	const fs = yield* FileSystem.FileSystem
	const manifest = yield* fs.readFileString('package.json')
	// Expo adds its build dependencies to the package the server ships. Keep them as devDependencies.
	yield* Effect.onExit(expo(PREBUILD), () => fs.writeFileString('package.json', manifest))
})

// What Xcode compiles: native modules, generated targets and resolved Expo config.
const nativeFingerprint = Effect.gen(function* () {
	const output = yield* ChildProcessSpawner.ChildProcessSpawner.use(spawner =>
		spawner.string(
			ChildProcess.make('fingerprint', ['fingerprint:generate', '--platform', 'ios'], {forceKillAfter: '5 seconds'})
		)
	)
	return (yield* Schema.decodeEffect(NativeFingerprint)(output)).hash
})

// Each function's text from its opening line to its closing brace, so the key reads the same on every shell.
const recipe = Effect.fnUntraced(function* (build: string) {
	const script = (yield* Path.Path).resolve(import.meta.dirname, '../../../.github/iphone.sh')
	const text = yield* FileSystem.FileSystem.use(fs => fs.readFileString(script))
	const functions = yield* Effect.forEach(
		['prepare_iphone', build],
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
	)
	return `expo ${Array.join(PREBUILD, ' ')}\n${Array.join(functions, '')}`
})

// What Xcode would place from Metro: one line per file under the embed folder, in byte order, as `.github/simulator.sh` hashes a built app.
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

function sha256Text(text: string) {
	return Digest.Digest.use(digest => digest.digestHex(Digest.sha256, new TextEncoder().encode(text)))
}

// Local swaps and CI use the same production native inputs, even when the preview bundle points elsewhere.
const native = Effect.gen(function* () {
	const key = yield* sha256Text(`expo ${yield* nativeFingerprint}\n${yield* recipe('build_simulator_app')}`)
	yield* Console.log(key)
})

const embed = Effect.gen(function* () {
	const fs = yield* FileSystem.FileSystem
	const path = yield* Path.Path
	// A failed export leaves no receipt key or assets from an older bundle.
	yield* fs.remove(IPHONE_FINGERPRINT, {force: true})
	yield* fs.remove(IPHONE_EMBED, {force: true, recursive: true})
	yield* fs.makeDirectory(IPHONE_EMBED, {recursive: true})
	const bundle = path.join(IPHONE_EMBED, 'main.jsbundle')
	// Xcode's bundle phase passes the same options and its build folder as the assets destination.
	yield* expo([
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
	])
	yield* fs.access(bundle)
})

// TestFlight ships the archive with its JavaScript and assets. A Simulator swap needs only the export.
const build = Effect.gen(function* () {
	const fs = yield* FileSystem.FileSystem
	yield* embed
	const key = yield* sha256Text(
		`expo ${yield* nativeFingerprint}\nmetro ${yield* embedKey(IPHONE_EMBED)}\n${yield* recipe('archive_iphone')}`
	)
	yield* fs.writeFileString(IPHONE_FINGERPRINT, `${key}\n`)
})

NodeRuntime.runMain(
	configureIPhone.pipe(
		Effect.andThen(
			pipe(
				Match.value(process.argv[2]),
				Match.when('prepare', () => prepare),
				Match.when('native', () => native),
				Match.when('embed', () => embed),
				Match.when(undefined, () => build),
				Match.orElse(command => ExpoError.make({message: `Unknown iPhone build command: ${command}`}))
			)
		),
		Effect.provide([NodeServices.layer, Digest.layerWebCrypto])
	)
)
