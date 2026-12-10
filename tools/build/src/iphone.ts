#!/usr/bin/env node

import {NodeRuntime, NodeServices} from '@effect/platform-node'

import {Console, Effect, FileSystem, Match, Schema, pipe} from 'effect'

import {Digest, SecureRandom} from 'effect/crypto'
import {ChildProcess, ChildProcessSpawner} from 'effect/process'

import {IPHONE_EXPORT_DIRECTORY} from '@deslop/runtime/shared/iphone-export'

import {writeIPhoneExport} from './iphone-export.ts'
import {configureIPhone} from './iphone-files.ts'
import {configureWeb} from './web-files.ts'

class ExpoError extends Schema.TaggedError<ExpoError>()('ExpoError', {message: Schema.String}) {}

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

const resolveRuntime = Effect.gen(function* () {
	return yield* (yield* ChildProcessSpawner.ChildProcessSpawner).string(
		ChildProcess.make('expo-updates', ['runtimeversion:resolve', '--platform', 'ios'], {forceKillAfter: '5 seconds'})
	)
})

const build = Effect.gen(function* () {
	const spawner = yield* ChildProcessSpawner.ChildProcessSpawner
	yield* expo(['export', '--platform', 'ios', '--output-dir', IPHONE_EXPORT_DIRECTORY])
	yield* writeIPhoneExport(
		yield* resolveRuntime,
		yield* spawner.string(
			ChildProcess.make('expo', ['config', '--type', 'public', '--json'], {forceKillAfter: '5 seconds'})
		)
	)
})

NodeRuntime.runMain(
	configureWeb.pipe(
		Effect.andThen(configureIPhone),
		Effect.andThen(
			pipe(
				Match.value(process.argv[2]),
				Match.when('prepare', () => prepare),
				Match.when('fingerprint', () => Effect.flatMap(resolveRuntime, Console.log)),
				Match.when(undefined, () => build),
				Match.when('configure', () => Effect.void),
				Match.orElse(command => ExpoError.make({message: `Unknown iPhone build command: ${command}`}))
			)
		),
		Effect.provide([NodeServices.layer, Digest.layerWebCrypto, SecureRandom.layerWebCrypto])
	)
)
