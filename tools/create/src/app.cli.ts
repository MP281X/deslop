import {NodeRuntime, NodeServices} from '@effect/platform-node'

import {Effect, Schema, pipe} from 'effect'

import {Command, Flag} from 'effect/cli'

import packageJson from '#package.json' with {type: 'json'}

import {createApp} from './app.ts'

const NAME = Schema.String.check(
	Schema.isPattern(/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/u, {message: 'Use an unscoped kebab-case application name.'}),
	Schema.isMaxLength(63)
)

const create = pipe(
	Command.make(
		'create-app',
		{name: pipe(Flag.String('name'), Flag.withSchema(NAME), Flag.withDescription('Unscoped application name'))},
		createApp
	),
	Command.withDescription('Create a Deslop application.'),
	Command.run({version: packageJson.version})
)

NodeRuntime.runMain(Effect.provide(create, NodeServices.layer))
