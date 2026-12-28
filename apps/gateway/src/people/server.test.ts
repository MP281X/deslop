import {NodeCrypto} from '@effect/platform-node'
import {assert, it} from '@effect/vitest'

import {Array, ConfigProvider, Duration, Effect, Layer, MutableRef, Option, Struct} from 'effect'

import {TestClock} from 'effect/testing'

import {Origins, originsOn} from '@deslop/runtime/server/origins'
import {layerMemoryStore} from '@deslop/runtime/server/store'
import {Member, UserId} from '@deslop/runtime/shared/auth'

import {People, adminOf} from './server.ts'

import {Sessions} from '#sessions/server.ts'

const dropped = MutableRef.make(Array.empty<string>())

const layer = People.layer.pipe(
	Layer.provide(
		Layer.mock(Sessions, {
			drop: id => Effect.sync(() => MutableRef.update(dropped, Array.append<string>(id))),
			tell: Effect.void
		})
	),
	Layer.provide([
		ConfigProvider.layer(ConfigProvider.fromUnknown({GITHUB_ADMINS: '1'})),
		Layer.succeed(Origins, originsOn('example.test', 'gateway')),
		NodeCrypto.layer
	]),
	Layer.provideMerge(layerMemoryStore)
)

const admin = adminOf(Member.make({id: UserId.make('github:1'), kind: 'admin', name: 'owner-login'}))

function person(id: number, network = `203.0.113.${id}`) {
	return {id: UserId.make(`github:${id}`), name: `person ${id}`, networks: [network]}
}

const standings = Effect.gen(function* () {
	return Array.map(yield* (yield* People).list(yield* admin), found => [found.id, found.standing])
})

it.layer(layer)(test =>
	test.effect(
		'someone waits until the admin decides, a refusal lasts until the admin allows it, and removing lets them ask again',
		Effect.fnUntraced(function* () {
			const people = yield* People
			const decider = yield* admin
			const lena = person(7)
			yield* people.ask(lena)
			// Asking again changes nothing but the name, which only GitHub says.
			yield* people.ask({...lena, name: 'renamed'})
			assert.deepStrictEqual(Array.map(yield* people.list(decider), Struct.get('name')), ['renamed'])
			assert.deepStrictEqual(yield* people.approved([lena.id]), [])
			yield* people.decide(decider, lena.id, 'refuse')
			assert.deepStrictEqual(MutableRef.get(dropped), [lena.id])
			assert.strictEqual((yield* Effect.flip(people.ask(lena))).reason, 'Refused')
			assert.deepStrictEqual(yield* standings, [[lena.id, 'refused']])
			// Refused, they can only be allowed.
			yield* Effect.flip(people.decide(decider, lena.id, 'remove'))
			yield* people.decide(decider, lena.id, 'approve')
			assert.deepStrictEqual(yield* people.approved([lena.id, person(8).id]), [lena.id])
			yield* Effect.flip(people.decide(decider, lena.id, 'approve'))
			yield* Effect.flip(people.decide(decider, lena.id, 'refuse'))
			yield* people.decide(decider, lena.id, 'remove')
			assert.deepStrictEqual(MutableRef.get(dropped), [lena.id, lena.id])
			assert.deepStrictEqual([yield* people.approved([lena.id]), yield* standings], [[], []])
			yield* people.ask(lena)
			assert.deepStrictEqual(yield* standings, [[lena.id, 'waiting']])
			yield* Effect.flip(people.decide(decider, 'github:404', 'approve'))
		})
	)
)

it.layer(layer)(test =>
	test.effect(
		'at most twenty wait, five an hour from one network, and nobody longer than a month',
		Effect.fnUntraced(function* () {
			const people = yield* People
			yield* TestClock.setTime(-Duration.toMillis(Duration.days(31)))
			yield* people.ask(person(9))
			yield* TestClock.setTime(0)
			for (const id of Array.range(100, 104)) yield* people.ask(person(id, 'home'))
			assert.strictEqual((yield* Effect.flip(people.ask(person(105, 'home')))).reason, 'Refused')
			// A customer’s many homes count as one network too.
			for (const id of Array.range(110, 114)) {
				yield* people.ask({id: person(id).id, name: 'away', networks: [`home ${id}`, 'customer']})
			}
			const sixth = {id: person(115).id, name: 'away', networks: ['home 115', 'customer']}
			assert.strictEqual((yield* Effect.flip(people.ask(sixth))).reason, 'Refused')
			// Who waits already may come back.
			yield* people.ask(person(104, 'home'))
			yield* TestClock.adjust('1 hour')
			yield* people.ask(person(105, 'home'))
			for (const id of Array.range(1, 9)) yield* people.ask(person(id + 200))
			// The one from a month ago is gone by now.
			assert.lengthOf(yield* standings, 20)
			assert.strictEqual((yield* Effect.flip(people.ask(person(50)))).reason, 'Refused')
			yield* people.decide(yield* admin, person(201).id, 'approve')
			yield* people.ask(person(50))
		})
	)
)

it.effect(
	'only the admin gets the proof that deciding takes',
	Effect.fnUntraced(function* () {
		const user = adminOf(Member.make({id: UserId.make('github:7'), kind: 'user', name: 'lena'}))
		assert.isTrue(Option.isNone(yield* Effect.option(user)))
	})
)
