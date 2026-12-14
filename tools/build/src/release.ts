#!/usr/bin/env node

import {NodeRuntime, NodeServices} from '@effect/platform-node'

import {Console, Effect, Match, pipe} from 'effect'

import {Digest} from 'effect/crypto'

import {simulator, testflight} from './mac-batch.ts'
import {ReleaseError, missingBuilds, publish, pruneRuns} from './release-steps.ts'

NodeRuntime.runMain(
	pipe(
		Match.value(process.argv[2]),
		Match.when('publish', () => publish),
		Match.when('testflight-missing', () => missingBuilds),
		Match.when('testflight', () => testflight),
		Match.when('simulator', () => simulator),
		Match.when('prune-runs', () => pruneRuns),
		Match.orElse(command => Effect.fail(ReleaseError.make({message: `Unknown release command: ${command}`}))),
		// GitHub shows the annotation on the run's summary.
		Effect.tapError(error => Console.log(`::error::${error.message}`)),
		Effect.provide([NodeServices.layer, Digest.layerWebCrypto])
	)
)
