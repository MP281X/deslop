import {assert, it} from '@effect/vitest'

import {Cause, Effect, FileSystem, Layer, MutableRef, Option, Path, Result, Struct} from 'effect'

// oxlint-disable-next-line @deslop/lint/test-boundaries -- machine-key access is enforced on the route itself before reading health.
import {HttpRouter, HttpServerRequest} from 'effect/http'

import {Origins, originsOn} from '@deslop/runtime/server/origins'
import {AppRouter, layerAppRouter} from '@deslop/runtime/server/router'
import {CLIENT_HEADER} from '@deslop/runtime/shared/auth'
import {DEPLOY_FAULTS_PATH} from '@deslop/runtime/shared/faults'

import {faultsHttp} from './notifications.ts'

import {MachineHealth} from '#health/server.ts'
import {DeployError} from '#machine/contract.ts'

const broken = MutableRef.make(false)

const layer = faultsHttp.pipe(
	Layer.provideMerge(layerAppRouter),
	Layer.provide(HttpRouter.layer),
	Layer.provide(Layer.succeed(Origins, originsOn('example.test', 'deploy'))),
	Layer.provide([
		FileSystem.layerNoop({exists: () => Effect.succeed(true), readFileString: () => Effect.succeed('machine-secret')}),
		Path.layer
	]),
	Layer.provide(
		Layer.mock(MachineHealth, {
			current: Effect.sync(() => ({
				loops: MutableRef.get(broken)
					? Result.fail(DeployError.make({message: 'Journal unreadable'}))
					: Result.succeed([]),
				rows: [],
				snapshot: {errors: [], exposures: [], healed: false, host: 'worker', items: []},
				starts: []
			})),
			pressure: Effect.succeed({disk: Option.none(), disksRead: true, errors: [], ram: Option.none(), ramRead: true})
		})
	)
)

it.layer(layer)(test =>
	test.effect(
		'serves active faults only to apps on this machine with the machine key, and answers 503 when unreadable',
		Effect.fnUntraced(function* () {
			const serve = Effect.mapError(
				// oxlint-disable-next-line effecttsgo/any-unknown-in-error-context -- the router leaves its routes' errors untyped.
				(yield* AppRouter).router.asHttpEffect(),
				cause => new Cause.UnknownError(cause)
			)
			function ask(headers: Readonly<Record<string, string>>) {
				const request = new Request(`https://deploy.example.test${DEPLOY_FAULTS_PATH}`, {headers})
				return serve.pipe(
					Effect.provideService(HttpServerRequest.HttpServerRequest, HttpServerRequest.fromWeb(request)),
					Effect.map(Struct.get('status')),
					Effect.scoped
				)
			}
			MutableRef.set(broken, false)
			assert.strictEqual(yield* ask({}), 403)
			assert.strictEqual(yield* ask({authorization: 'Bearer wrong', [CLIENT_HEADER]: '127.0.0.1'}), 403)
			assert.strictEqual(yield* ask({authorization: 'Bearer machine-secret', [CLIENT_HEADER]: '203.0.113.5'}), 403)
			assert.strictEqual(yield* ask({authorization: 'Bearer machine-secret', [CLIENT_HEADER]: '127.0.0.1'}), 200)
			// Direct loopback call from Scope (bypasses Caddy, so CLIENT_HEADER is absent) is accepted with the machine key.
			assert.strictEqual(yield* ask({authorization: 'Bearer machine-secret'}), 200)
			MutableRef.set(broken, true)
			assert.strictEqual(yield* ask({authorization: 'Bearer machine-secret', [CLIENT_HEADER]: '127.0.0.1'}), 503)
		})
	)
)
