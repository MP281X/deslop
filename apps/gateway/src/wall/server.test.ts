import {NodeCrypto} from '@effect/platform-node'
import {assert, it} from '@effect/vitest'

import {Array, Effect, Layer, MutableRef, Option, Predicate, Redacted, String} from 'effect'

import {FetchHttpClient} from 'effect/http'

import {TileActionId} from '@deslop/components/wall'
import {layerMemoryStore} from '@deslop/runtime/server/store'
import {UserId} from '@deslop/runtime/shared/auth'
import {WallError} from '@deslop/runtime/shared/wall'

import {PASTE} from './keys.ts'
import {GatewayWall} from './server.ts'

import {keyTile} from '#ai-proxy/contract.ts'
import {AiProxy} from '#ai-proxy/server.ts'
import {Sessions} from '#sessions/server.ts'
import {Tailnet} from '#tailnet/server.ts'

const OWNER = UserId.make('github:1')

const ended = MutableRef.make(Array.empty<string>())

it.layer(
	GatewayWall.layer.pipe(
		Layer.provideMerge(AiProxy.layer),
		Layer.provideMerge(layerMemoryStore),
		Layer.provide(
			Layer.mergeAll(
				NodeCrypto.layer,
				FetchHttpClient.layer,
				Layer.mock(Sessions, {
					remove: id =>
						Effect.as(
							Effect.sync(() => MutableRef.update(ended, Array.append(id))),
							undefined
						)
				}),
				Layer.mock(Tailnet, {})
			)
		)
	)
)(test =>
	test.effect(
		'a paste saves only a key of that provider and never says what was pasted',
		Effect.fnUntraced(function* () {
			const wall = yield* GatewayWall
			const ai = yield* AiProxy
			function paste(text: string) {
				return wall.act(OWNER, {action: PASTE, pasted: Option.some(Redacted.make(text)), tile: keyTile('anthropic')})
			}
			for (const wrong of ['my private note', 'sk-openai-0000000000', '']) {
				const error = yield* Effect.flip(paste(wrong))
				assert.instanceOf(error, WallError)
				assert.isTrue(String.isEmpty(wrong) || !String.includes(error.message, wrong))
			}
			assert.deepStrictEqual(yield* ai.keys(OWNER), [])

			yield* paste('  sk-ant-first-000000001111\n')
			const [saved] = yield* ai.keys(OWNER)
			if (Predicate.isUndefined(saved)) return assert.fail('Expected the pasted key')
			assert.strictEqual(saved.last4, '1111')
			const again = yield* Effect.flip(paste('sk-ant-first-000000001111'))
			assert.isFalse(String.includes(again.message, '1111'))

			// A delete names the key, so one saved since stays.
			yield* paste('sk-ant-second-00000002222')
			yield* Effect.flip(
				wall.act(OWNER, {action: TileActionId.make(saved.id), pasted: Option.none(), tile: keyTile('anthropic')})
			)
			assert.strictEqual((yield* ai.keys(OWNER)).length, 1)

			yield* wall.act(OWNER, {action: TileActionId.make('sign-out'), pasted: Option.none(), tile: 'a-session'})
			assert.deepStrictEqual(MutableRef.get(ended), ['a-session'])
		})
	)
)
