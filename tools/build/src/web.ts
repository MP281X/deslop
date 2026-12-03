#!/usr/bin/env node

import {NodeRuntime, NodeServices} from '@effect/platform-node'

import {Effect, Match, pipe} from 'effect'

import {configureWeb, publishTools} from './web-files.ts'

NodeRuntime.runMain(
	pipe(
		Match.value(process.argv[2]),
		Match.when(undefined, () => configureWeb),
		Match.when('tools', () => publishTools),
		Match.orElse(command => Effect.fail(`Unknown web build command: ${command}`)),
		Effect.provide(NodeServices.layer)
	)
)
