import {assert, it} from '@effect/vitest'

import {Context, Data, Effect, Layer, Predicate, Schema} from 'effect'

// oxlint-disable-next-line @deslop/coding-standards/test-boundaries -- These services are in-memory stand-ins; the test opens no HTTP or socket connection.
import {HttpClient} from 'effect/http'
// oxlint-disable-next-line @deslop/coding-standards/test-boundaries -- The registry only supplies the shell's account generation.
import {Atom, AtomRegistry} from 'effect/reactivity'
// oxlint-disable-next-line @deslop/coding-standards/test-boundaries -- The protocol and serialization are Layer stand-ins.
import {RpcClient, RpcClientError, RpcSerialization} from 'effect/rpc'
import type {RpcMessage} from 'effect/rpc'

import {Shell, layerShell, signOutMessage} from '#client/shell.ts'
import {DEVELOPER} from '#shared/auth.ts'
import {layerRpcStreamClient} from '#shared/rpc.ts'

function isSignOut(payload: unknown) {
	return Predicate.hasProperty(payload, 'id') && payload.id === 'sign-out'
}

it('routes only the matching toolbar payload to sign-out', () => {
	assert.strictEqual(signOutMessage({id: 'sign-out'}, isSignOut)?._tag, 'SignOut')
	assert.isUndefined(signOutMessage({id: 'retry'}, isSignOut))
	assert.isUndefined(signOutMessage(undefined, isSignOut))
	assert.isDefined(signOutMessage(undefined))
})

const Frames = Data.taggedEnum<RpcMessage.FromClientEncoded>()

it.effect(
	'the shell keeps transport services and fences the protocol from the previous account generation',
	Effect.fnUntraced(function* () {
		const transport = Layer.mergeAll(
			Layer.mock(RpcClient.Protocol, {
				codecFor: () => assert.fail('Only the protocol fence is exercised'),
				send: () => Effect.void,
				supportsAck: false,
				supportsTransferables: false
			}),
			RpcSerialization.layerSchemaBinary(),
			layerRpcStreamClient
		)
		const host = yield* Layer.build(
			Layer.provide(
				layerShell(
					transport,
					{
						acceptSignIn: Effect.succeedNone,
						endSession: Effect.succeed({local: 'ended', remote: 'confirmed'} as const),
						read: Effect.succeed({...DEVELOPER, signOut: false})
					},
					false
				),
				Layer.succeed(
					HttpClient.HttpClient,
					HttpClient.make(() => Effect.die('No HTTP expected'))
				)
			)
		)
		const shell = Context.get(host, Shell)
		const connection = yield* Layer.build(
			Context.get(host, AtomRegistry.AtomRegistry).get(Atom.readable(shell.protocol))
		)
		assert.isDefined(Context.get(connection, RpcSerialization.RpcSerialization))
		const protocol = Context.get(connection, RpcClient.Protocol)
		yield* protocol.send(0, Frames.Ping())

		yield* shell.signOut
		assert.isTrue(Schema.is(RpcClientError.RpcClientError)(yield* Effect.flip(protocol.send(0, Frames.Ping()))))
	})
)
