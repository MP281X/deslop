import {NodeServices} from '@effect/platform-node'
import {assert, it} from '@effect/vitest'

import {Effect, FileSystem, Layer} from 'effect'

import {layerDataStore} from '@deslop/runtime/server/store'

import {TravelFact} from './contract.ts'
import {Facts} from './server.ts'

const layer = Facts.layer.pipe(
	Layer.provide(
		Layer.unwrap(
			Effect.gen(function* () {
				return layerDataStore(yield* (yield* FileSystem.FileSystem).makeTempDirectoryScoped())
			})
		)
	),
	Layer.provide(NodeServices.layer)
)

it.layer(layer)(test => {
	test.effect(
		'keeps one fact per topic, whatever its case, until the topic is removed',
		Effect.fnUntraced(function* () {
			const facts = yield* Facts
			yield* facts.save(TravelFact.make({fact: 'One small bag.', topic: 'Luggage'}))
			yield* facts.save(TravelFact.make({fact: 'Compare Oslo and Bergen.', topic: 'Airports'}))
			yield* facts.save(TravelFact.make({fact: 'One large suitcase.', topic: 'luggage'}))
			assert.deepStrictEqual(yield* facts.list, [
				TravelFact.make({fact: 'Compare Oslo and Bergen.', topic: 'Airports'}),
				TravelFact.make({fact: 'One large suitcase.', topic: 'Luggage'})
			])
			yield* facts.forget('LUGGAGE')
			assert.deepStrictEqual(yield* facts.list, [
				TravelFact.make({fact: 'Compare Oslo and Bergen.', topic: 'Airports'})
			])
		})
	)
})
