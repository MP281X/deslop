#!/usr/bin/env node

import {NodeRuntime, NodeServices} from '@effect/platform-node'

import {Console, Effect, Match, pipe} from 'effect'

import {
	ReleaseError,
	appendTo,
	inTestFlight,
	missingBuilds,
	packApp,
	plannedBuild,
	publish,
	recordUpload
} from './release-steps.ts'

NodeRuntime.runMain(
	pipe(
		Match.value(process.argv[2]),
		Match.when('publish', () => publish),
		Match.when('pack', () => packApp(process.argv[3] ?? '')),
		Match.when('testflight-missing', () => missingBuilds),
		Match.when(
			'testflight-check',
			Effect.fnUntraced(function* () {
				yield* appendTo('GITHUB_OUTPUT', `held=${yield* inTestFlight(yield* plannedBuild)}`)
			})
		),
		Match.when('testflight-record', () => Effect.flatMap(plannedBuild, recordUpload)),
		Match.orElse(command => Effect.fail(ReleaseError.make({message: `Unknown release command: ${command}`}))),
		// GitHub shows the annotation on the run's summary.
		Effect.tapError(error => Console.log(`::error::${error.message}`)),
		Effect.provide(NodeServices.layer)
	)
)
