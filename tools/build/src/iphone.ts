#!/usr/bin/env node

import {NodeRuntime, NodeServices} from '@effect/platform-node'

import {Console, Effect, FileSystem, Match, Path, Schema, pipe} from 'effect'

import {Digest} from 'effect/crypto'
import {ChildProcess, ChildProcessSpawner} from 'effect/process'

import {configureIPhone} from './iphone-files.ts'
import {configureWeb} from './web-files.ts'

// Release reads it to decide which apps need a new TestFlight build.
const IPHONE_FINGERPRINT = '.expo/iphone-fingerprint'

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

// A phone changes only by a new TestFlight build, so its key covers the native fingerprint and the JavaScript bundle the build embeds; a change to either uploads one.
const build = Effect.scoped(
	Effect.gen(function* () {
		const fs = yield* FileSystem.FileSystem
		const path = yield* Path.Path
		const digest = yield* Digest.Digest
		const bundle = path.join(yield* fs.makeTempDirectoryScoped(), 'main.jsbundle')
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
			bundle
		])
		const javascript = yield* digest.digestHex(Digest.sha256, yield* fs.readFile(bundle))
		const key = yield* digest.digestHex(
			Digest.sha256,
			new TextEncoder().encode(`${yield* nativeFingerprint}\n${javascript}\n`)
		)
		yield* fs.writeFileString(IPHONE_FINGERPRINT, `${key}\n`)
	})
)

NodeRuntime.runMain(
	configureWeb.pipe(
		Effect.andThen(configureIPhone),
		Effect.andThen(
			pipe(
				Match.value(process.argv[2]),
				Match.when('prepare', () => prepare),
				Match.when('fingerprint', () => Effect.flatMap(nativeFingerprint, Console.log)),
				Match.when(undefined, () => build),
				Match.when('configure', () => Effect.void),
				Match.orElse(command => ExpoError.make({message: `Unknown iPhone build command: ${command}`}))
			)
		),
		Effect.provide([NodeServices.layer, Digest.layerWebCrypto])
	)
)
