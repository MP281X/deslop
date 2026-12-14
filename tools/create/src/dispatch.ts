import {NodeRuntime, NodeServices} from '@effect/platform-node'

import {Effect, Schema, pipe} from 'effect'

import {Command, Flag} from 'effect/cli'

import packageJson from '#package.json' with {type: 'json'}

import {createApp} from './app.ts'
import {createPackage} from './package.ts'

export type Mode = typeof Mode.Type
export const Mode = Schema.Literals(['app', 'package'])

const generators = {
	app: {create: createApp, description: 'Create a full-stack Deslop application.', name: 'Unscoped application name'},
	package: {create: createPackage, description: 'Create a standard Deslop package.', name: 'Unscoped package name'}
}

export function runCreate(mode: Mode) {
	const selected = generators[mode]
	const flag = pipe(
		Flag.String('name'),
		Flag.withSchema(
			Schema.String.check(
				Schema.isPattern(/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/u, {message: 'Use an unscoped kebab-case package name.'}),
				...(mode === 'app' ? [Schema.isMaxLength(63)] : [])
			)
		),
		Flag.withDescription(selected.name)
	)
	NodeRuntime.runMain(
		pipe(
			Command.make(`create-${mode}`, {name: flag}, selected.create),
			Command.withDescription(selected.description),
			Command.run({version: packageJson.version}),
			Effect.provide(NodeServices.layer)
		)
	)
}
