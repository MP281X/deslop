import {NodeServices} from '@effect/platform-node'
import {assert, it} from '@effect/vitest'

import {Effect, MutableList, Tracer} from 'effect'

import {ChildProcess, ChildProcessSpawner} from 'effect/process'

import {outcomeOf} from '@deslop/runtime/shared/spans'

import {Tailnet} from './server.ts'

// Tailscale that ends as `script` does, whatever it is asked: why it names nobody, and how each step ended.
const asked = Effect.fnUntraced(function* (script: string) {
	const steps = MutableList.make<readonly [string, string]>()
	return yield* Tailnet.make.pipe(
		Effect.flatMap(tailnet => tailnet.whois('100.64.0.9')),
		Effect.provideServiceEffect(
			ChildProcessSpawner.ChildProcessSpawner,
			Effect.map(ChildProcessSpawner.ChildProcessSpawner, real =>
				ChildProcessSpawner.make(() =>
					real.spawn(ChildProcess.make('/bin/sh', ['-c', script], {forceKillAfter: '1 second'}))
				)
			)
		),
		Effect.provideService(
			Tracer.Tracer,
			Tracer.make({
				span: options => {
					const span = new Tracer.NativeSpan(options)
					const end = span.end.bind(span)
					span.end = (at, exit) => {
						end(at, exit)
						MutableList.append(steps, [span.name, outcomeOf(exit)])
					}
					return span
				}
			})
		),
		Effect.flip,
		Effect.map(error => [error.reason, ...MutableList.toArray(steps)])
	)
})

it.layer(NodeServices.layer)(test =>
	test.effect(
		'a device Tailscale does not know signs in, which is no failure, and a Tailscale that does not answer is one',
		Effect.fnUntraced(function* () {
			// Scope counts an AuthError as refused, never as failed.
			assert.deepStrictEqual(yield* asked('echo peer not found >&2; exit 1'), [
				'SignIn',
				['Process.execute', 'ok'],
				['Tailnet.whois', 'AuthError']
			])
			assert.deepStrictEqual(yield* asked('echo is tailscaled running >&2; exit 1'), [
				'Unavailable',
				['Process.execute', 'AppError'],
				['Tailnet.whois', 'AppError']
			])
			assert.deepStrictEqual(yield* asked('true'), [
				'Unavailable',
				['Process.execute', 'ok'],
				['Tailnet.whois', 'SchemaError']
			])
			assert.deepStrictEqual(yield* asked('echo {}'), [
				'Unavailable',
				['Process.execute', 'ok'],
				['Tailnet.whois', 'SchemaError']
			])
		})
	)
)
