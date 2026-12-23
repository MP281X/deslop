import {NodeRuntime, NodeServices} from '@effect/platform-node'

import {Effect, Schema, pipe} from 'effect'

import {Command, Flag} from 'effect/cli'

import packageJson from '#package.json' with {type: 'json'}

import {Part} from './app-parts.ts'
import {createApp} from './app.ts'
import {createPackage} from './package.ts'

export type Mode = typeof Mode.Type
export const Mode = Schema.Literals(['app', 'package'])

export type NAME = typeof NAME.Type
export const NAME = Schema.String.check(
	Schema.isPattern(/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/u, {message: 'Use an unscoped kebab-case package name.'})
)

const generators = {
	app: pipe(
		Command.make(
			'create-app',
			{
				name: pipe(
					Flag.String('name'),
					Flag.withSchema(NAME.check(Schema.isMaxLength(63))),
					Flag.withDescription('Unscoped application name')
				),
				part: pipe(
					Flag.Literals('part', Part.literals),
					Flag.atLeast(0),
					Flag.withDescription('A part beside the server; repeat it for more, or leave it out for all of them')
				)
			},
			createApp
		),
		Command.withDescription('Create a Deslop application.'),
		Command.run({version: packageJson.version})
	),
	package: pipe(
		Command.make(
			'create-package',
			{name: pipe(Flag.String('name'), Flag.withSchema(NAME), Flag.withDescription('Unscoped package name'))},
			createPackage
		),
		Command.withDescription('Create a standard Deslop package.'),
		Command.run({version: packageJson.version})
	)
}

export function runCreate(mode: Mode) {
	NodeRuntime.runMain(Effect.provide(generators[mode], NodeServices.layer))
}
