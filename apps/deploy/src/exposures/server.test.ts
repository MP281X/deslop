import {NodeServices} from '@effect/platform-node'
import {assert, it} from '@effect/vitest'

import {
	Array,
	Context,
	Deferred,
	Effect,
	Exit,
	Fiber,
	FileSystem,
	Layer,
	MutableRef,
	Option,
	Predicate,
	Queue,
	Record,
	Struct,
	Tracer,
	Tuple,
	pipe
} from 'effect'

import {TestClock} from 'effect/testing'

import {layerDataStore} from '@deslop/runtime/server/store'
import {AppVersion, RuntimeConfig} from '@deslop/runtime/shared/schema'

import {ExposeInput} from './contract.ts'
import type {Exposure} from './contract.ts'
import {Exposures, scratchControlRefusal} from './server.ts'

import {ExposureName, InventoryItem, ItemId, UnitId} from '#inventory/contract.ts'
import type {PortSources} from '#inventory/ownership.ts'
import {Inventory} from '#inventory/server.ts'
import {DeployError} from '#machine/contract.ts'
import {Proxies} from '#proxies/server.ts'

const WEB = ExposeInput.make({name: ExposureName.make('web'), port: 5173})

// A Deslop app on example.com, which Public serves at `<name>.example.com`.
function app(name: string, gateway = Option.some('https://gateway.example.com')) {
	return RuntimeConfig.make({gateway, name, traces: Option.none(), version: AppVersion.make('0.1.1')})
}

function listening(unit: string, port = 5173) {
	return {
		identities: [Option.some({owner: `user:${unit}`, stamp: `fixture:${port}`})],
		item: InventoryItem.make({
			address: Option.some(`127.0.0.1:${port}`),
			detail: '',
			id: ItemId.make(`test:port:tcp:127.0.0.1:${port}`),
			kind: 'port',
			name: `127.0.0.1:${port}`,
			port: Option.some(port),
			protocol: Option.some('tcp'),
			scope: Option.some('user'),
			state: 'LISTEN',
			unit: Option.some(UnitId.make(unit)),
			url: Option.none()
		})
	}
}

// The worker's fresh bindings and listeners, and Caddy.
const worker = Effect.fnUntraced(function* () {
	const owner = MutableRef.make(Option.some('web.service'))
	const container = MutableRef.make(Option.none<string>())
	const ownershipReads = MutableRef.make(0)
	const ownershipUnavailable = MutableRef.make(false)
	const runtime = MutableRef.make<Readonly<Record<string, RuntimeConfig>>>({5173: app('web'), 5174: app('second')})
	const unreadableRuntime = MutableRef.make(Option.none<number>())
	const portOwnership = Effect.fnUntraced(function* () {
		MutableRef.increment(ownershipReads)
		if (MutableRef.get(ownershipUnavailable)) {
			return yield* DeployError.make({message: 'Socket source is unreadable'})
		}
		return {
			containers: container.pipe(
				MutableRef.get,
				Option.map((name: string) =>
					InventoryItem.make({
						bindings: Option.some([{address: '127.0.0.1:5173', port: 5173, protocol: 'tcp'}]),
						detail: '',
						id: ItemId.make(`docker:${name}`),
						kind: 'container',
						name,
						state: 'running',
						url: Option.none()
					})
				),
				Option.toArray
			),
			listeners: [
				...owner.pipe(
					MutableRef.get,
					Option.map(unit => listening(unit)),
					Option.toArray
				),
				listening('second.service', 5174)
			]
		} satisfies PortSources
	})
	const caddyUp = MutableRef.make(true)
	// Caddy's file, replaced before each load, and what Caddy serves, replaced by a load that succeeds.
	const file = MutableRef.make<readonly Exposure[]>([])
	const serving = MutableRef.make<readonly Exposure[]>([])
	const adminUp = MutableRef.make(true)
	const lastApply = MutableRef.make(Option.none<Tracer.Span>())
	const gate = MutableRef.make(Option.none<Deferred.Deferred<void>>())
	const afterCheck = MutableRef.make(Effect.void)
	const asked = yield* Queue.unbounded<readonly string[]>()
	const probed = yield* Queue.unbounded<number>()

	return {
		adminUp,
		afterCheck,
		asked,
		caddyUp,
		container,
		gate,
		lastApply,
		layer: Layer.mergeAll(
			Layer.mock(Proxies, {
				apply: Effect.fnUntraced(function* (rows: readonly Exposure[]) {
					MutableRef.set(lastApply, yield* Effect.option(Effect.currentSpan))
					yield* Queue.offer(asked, Array.map(rows, Struct.get('name')))
					MutableRef.set(file, rows)
					const held = MutableRef.get(gate)
					if (Option.isSome(held)) yield* Deferred.await(held.value)
					if (!MutableRef.get(caddyUp)) return yield* DeployError.make({message: 'Caddy is down'})
					MutableRef.set(serving, rows)
				}),
				runtime: Effect.fnUntraced(function* (port: number) {
					yield* Queue.offer(probed, port)
					if (Option.contains(MutableRef.get(unreadableRuntime), port)) {
						return yield* DeployError.make({message: 'Runtime probe is unreadable'})
					}
					return Record.get(MutableRef.get(runtime), `${port}`)
				}),
				served: Effect.fnUntraced(function* (rows: readonly Exposure[]) {
					if (!MutableRef.get(adminUp)) return yield* DeployError.make({message: 'Caddy is silent'})
					const held = Array.intersectionWith<Exposure>((a, b) => a.hostname === b.hostname)
					return held(held(rows, MutableRef.get(serving)), MutableRef.get(file))
				}),
				validate: () => MutableRef.get(afterCheck)
			}),
			Layer.mock(Inventory, {portOwnership})
		),
		owner,
		ownershipReads,
		ownershipUnavailable,
		probed,
		runtime,
		serving,
		unreadableRuntime
	}
})

// One Deploy start over the database in `folder`, for this scope; a second start on the same folder is a restart.
function start(folder: string, standIns: Layer.Layer<Proxies | Inventory>) {
	return Exposures.make.pipe(
		Layer.effect(Exposures),
		Layer.provide(Exposures.migrations),
		Layer.provide(standIns),
		Layer.provide(layerDataStore(folder)),
		Layer.build,
		Effect.map(Context.get(Exposures))
	)
}

// The passes of an unfinished exposure up to the first one a minute after it began.
const lastingMinute = Effect.forEach(
	['5 seconds', '10 seconds', '20 seconds', '30 seconds'] as const,
	TestClock.adjust,
	{concurrency: 1, discard: true}
)

const SECOND = ExposeInput.make({name: ExposureName.make('second'), port: 5174})

function states(items: Effect.Success<typeof Exposures.Service.items>) {
	return Array.map(items, item => Tuple.make(item.name, item.state, item.health))
}

it.layer(NodeServices.layer)(test => {
	test.effect(
		'publishes an app only under its own name, and only where it runs with a domain',
		Effect.fnUntraced(function* () {
			const host = yield* worker()
			const exposures = yield* start(yield* (yield* FileSystem.FileSystem).makeTempDirectoryScoped(), host.layer)
			MutableRef.update(host.runtime, Record.set('5173', app('web', Option.none())))
			assert.isTrue(yield* Effect.isFailure(exposures.expose(WEB)))
			MutableRef.update(host.runtime, Record.remove('5173'))
			assert.isTrue(yield* Effect.isFailure(exposures.expose(WEB)))
			assert.strictEqual(yield* Queue.size(host.asked), 0)
			MutableRef.update(host.runtime, Record.set('5173', app('web')))
			assert.strictEqual(yield* exposures.expose(WEB), 'https://web.example.com')
			assert.deepStrictEqual(yield* Queue.take(host.asked), ['web'])
			assert.deepStrictEqual(states(yield* exposures.items), [['web', 'configured; check backend', 'quiet']])
		}, Effect.scoped)
	)

	test.effect(
		'after a restart, sites whose owners cannot be read stay as Caddy has them',
		Effect.fnUntraced(function* () {
			const folder = yield* (yield* FileSystem.FileSystem).makeTempDirectoryScoped()
			const host = yield* worker()
			yield* Effect.scoped(
				Effect.gen(function* () {
					const exposures = yield* start(folder, host.layer)
					yield* exposures.expose(WEB)
					yield* exposures.expose(SECOND)
				})
			)
			yield* Queue.takeAll(host.probed)
			MutableRef.set(host.ownershipUnavailable, true)
			const exposures = yield* start(folder, host.layer)
			assert.strictEqual(yield* Queue.size(host.probed), 0)
			assert.isTrue(yield* Effect.isFailure(exposures.expose(WEB)))
			assert.deepStrictEqual(yield* Queue.takeAll(host.asked), [['web'], ['second', 'web'], ['second', 'web']])
			yield* lastingMinute
			assert.deepStrictEqual(
				Array.map(Array.getSomes(Array.map(yield* exposures.items, Struct.get('failure'))), Struct.get('reason')),
				['Socket source is unreadable', 'Socket source is unreadable']
			)
			MutableRef.set(host.ownershipUnavailable, false)
			yield* TestClock.adjust('30 seconds')
			assert.deepStrictEqual(states(yield* exposures.items), [
				['second', 'configured; check backend', 'quiet'],
				['web', 'configured; check backend', 'quiet']
			])
			assert.strictEqual(yield* Queue.size(host.asked), 0)
		}, Effect.scoped)
	)

	test.effect(
		'after a restart, an app that does not answer yet keeps the site Caddy has, gains none and holds back no other',
		Effect.fnUntraced(function* () {
			const folder = yield* (yield* FileSystem.FileSystem).makeTempDirectoryScoped()
			const host = yield* worker()
			yield* Effect.scoped(
				Effect.gen(function* () {
					const exposures = yield* start(folder, host.layer)
					yield* exposures.expose(WEB)
					yield* exposures.expose(SECOND)
				})
			)
			yield* Queue.takeAll(host.asked)
			MutableRef.set(host.unreadableRuntime, Option.some(5173))
			MutableRef.update(host.runtime, Record.set('5174', app('stranger')))
			const restart = Effect.scoped(Effect.flatMap(start(folder, host.layer), exposures => exposures.items))
			assert.deepStrictEqual(states(yield* restart), [
				['second', 'configured; check backend', 'warning'],
				['web', 'configured; check backend', 'quiet']
			])
			assert.deepStrictEqual(yield* Queue.takeAll(host.asked), [['web']])
			MutableRef.set(host.serving, [])
			yield* restart
			assert.deepStrictEqual(yield* Queue.takeAll(host.asked), [[]])
		}, Effect.scoped)
	)

	test.effect(
		'a site Caddy never loaded is not published once its port cannot be read',
		Effect.fnUntraced(function* () {
			const host = yield* worker()
			const exposures = yield* start(yield* (yield* FileSystem.FileSystem).makeTempDirectoryScoped(), host.layer)
			MutableRef.set(host.caddyUp, false)
			assert.instanceOf(yield* Effect.flip(exposures.expose(WEB)), DeployError)
			MutableRef.set(host.caddyUp, true)
			MutableRef.set(host.ownershipUnavailable, true)
			yield* TestClock.adjust('5 seconds')
			assert.deepStrictEqual(yield* Queue.takeAll(host.asked), [['web'], []])
		}, Effect.scoped)
	)

	test.effect(
		'a withdrawal Caddy failed to load stands while its port cannot be read',
		Effect.fnUntraced(function* () {
			const host = yield* worker()
			yield* (yield* start(yield* (yield* FileSystem.FileSystem).makeTempDirectoryScoped(), host.layer)).expose(WEB)
			MutableRef.set(host.owner, Option.some('other.service'))
			MutableRef.set(host.caddyUp, false)
			yield* TestClock.adjust('30 seconds')
			MutableRef.set(host.ownershipUnavailable, true)
			yield* TestClock.adjust('5 seconds')
			MutableRef.set(host.caddyUp, true)
			yield* TestClock.adjust('10 seconds')
			assert.deepStrictEqual(yield* Queue.takeAll(host.asked), [['web'], [], [], []])
		}, Effect.scoped)
	)

	test.effect(
		'an owner that changed is told even while Caddy does not say what it serves',
		Effect.fnUntraced(function* () {
			const folder = yield* (yield* FileSystem.FileSystem).makeTempDirectoryScoped()
			const host = yield* worker()
			yield* Effect.scoped(
				Effect.gen(function* () {
					const exposures = yield* start(folder, host.layer)
					yield* exposures.expose(WEB)
					yield* exposures.expose(SECOND)
				})
			)
			yield* Queue.takeAll(host.asked)
			MutableRef.set(host.owner, Option.some('other.service'))
			MutableRef.set(host.unreadableRuntime, Option.some(5174))
			MutableRef.set(host.adminUp, false)
			const exposures = yield* start(folder, host.layer)
			assert.strictEqual(yield* Queue.size(host.asked), 0)
			const reason = pipe(
				yield* exposures.items,
				Array.findFirst(item => item.name === WEB.name),
				Option.flatMap(Struct.get('failure')),
				Option.getOrThrow
			).reason
			assert.include(reason, 'user:other.service')
			assert.include(reason, 'Caddy is silent')
			MutableRef.set(host.adminUp, true)
			yield* TestClock.adjust('5 seconds')
			assert.deepStrictEqual(yield* Queue.takeAll(host.asked), [['second']])
		}, Effect.scoped)
	)

	test.effect(
		'a warm Caddy batch keeps the previously loaded mapping during a probe outage and withdraws it on a fresh rebind',
		Effect.fnUntraced(function* () {
			const host = yield* worker()
			const exposures = yield* start(yield* (yield* FileSystem.FileSystem).makeTempDirectoryScoped(), host.layer)
			MutableRef.update(host.runtime, Record.set('5174', app('other')))
			yield* exposures.expose(WEB)
			MutableRef.set(host.unreadableRuntime, Option.some(5173))
			yield* exposures.expose(ExposeInput.make({name: ExposureName.make('other'), port: 5174}))
			assert.deepStrictEqual(yield* Queue.takeAll(host.asked), [['web'], ['other', 'web']])
			assert.deepStrictEqual(states(yield* exposures.items), [
				['other', 'configured; check backend', 'quiet'],
				['web', 'configured; check backend', 'quiet']
			])
			MutableRef.set(host.owner, Option.some('another.service'))
			yield* TestClock.adjust('5 seconds')
			assert.deepStrictEqual(yield* Queue.take(host.asked), ['other'])
		}, Effect.scoped)
	)

	test.effect(
		'scratch exposes saved rows for reads without starting reconciliation or changing ownership',
		Effect.fnUntraced(function* () {
			const folder = yield* (yield* FileSystem.FileSystem).makeTempDirectoryScoped()
			const host = yield* worker()
			yield* Effect.scoped(
				Effect.gen(function* () {
					yield* (yield* start(folder, host.layer)).expose(WEB)
				})
			)
			const exposures = Context.get(
				yield* Layer.build(Layer.provide(Exposures.scratch, layerDataStore(folder))),
				Exposures
			)
			const denied = yield* Effect.result(scratchControlRefusal)
			assert.deepStrictEqual(yield* Effect.result(exposures.expose(SECOND)), denied)
			assert.deepStrictEqual(yield* Effect.result(exposures.hide(WEB.name)), denied)
			assert.deepStrictEqual(states(yield* exposures.items), [['web', 'configured; check backend', 'quiet']])
		})
	)

	test.effect(
		'a removal saved before a restart finishes after it and is never published again',
		Effect.fnUntraced(function* () {
			const folder = yield* (yield* FileSystem.FileSystem).makeTempDirectoryScoped()
			const host = yield* worker()
			yield* Effect.scoped(
				Effect.gen(function* () {
					const exposures = yield* start(folder, host.layer)
					assert.strictEqual(MutableRef.get(host.ownershipReads), 0)
					assert.strictEqual(yield* exposures.expose(WEB), 'https://web.example.com')
					MutableRef.set(host.caddyUp, false)
					assert.instanceOf(yield* Effect.flip(exposures.hide(WEB.name)), DeployError)
					assert.deepStrictEqual(states(yield* exposures.items), [['web', 'removing', 'warning']])
				})
			)
			MutableRef.set(host.caddyUp, true)
			const before = MutableRef.get(host.ownershipReads)
			yield* Effect.scoped(
				Effect.gen(function* () {
					assert.deepStrictEqual(yield* (yield* start(folder, host.layer)).items, [])
				})
			)
			assert.strictEqual(MutableRef.get(host.ownershipReads), before)
			assert.deepStrictEqual(yield* Queue.takeAll(host.asked), [['web'], [], []])
		}, Effect.scoped)
	)

	test.effect(
		'a Caddy change that failed is applied again by the reconciler, without another request',
		Effect.fnUntraced(function* () {
			const host = yield* worker()
			MutableRef.set(host.caddyUp, false)
			const exposures = yield* start(yield* (yield* FileSystem.FileSystem).makeTempDirectoryScoped(), host.layer)
			assert.instanceOf(yield* Effect.flip(exposures.expose(WEB)), DeployError)
			assert.deepStrictEqual(states(yield* exposures.items), [['web', 'configured; check backend', 'warning']])
			assert.deepStrictEqual(yield* Queue.take(host.asked), ['web'])
			MutableRef.set(host.caddyUp, true)
			yield* TestClock.adjust('5 seconds')
			assert.deepStrictEqual(yield* Queue.take(host.asked), ['web'])
		}, Effect.scoped)
	)

	test.effect(
		'a removal after a failed Caddy load loads Caddy again before its row is deleted',
		Effect.fnUntraced(function* () {
			const host = yield* worker()
			const exposures = yield* start(yield* (yield* FileSystem.FileSystem).makeTempDirectoryScoped(), host.layer)
			yield* exposures.expose(WEB)
			MutableRef.set(host.caddyUp, false)
			assert.instanceOf(yield* Effect.flip(exposures.expose(SECOND)), DeployError)
			MutableRef.set(host.caddyUp, true)
			yield* exposures.hide(SECOND.name)
			assert.deepStrictEqual(yield* Queue.takeAll(host.asked), [['web'], ['second', 'web'], ['web']])
			assert.deepStrictEqual(states(yield* exposures.items), [['web', 'configured; check backend', 'quiet']])
		}, Effect.scoped)
	)

	test.effect(
		'Caddy’s admin port is refused before anything connects to it',
		Effect.fnUntraced(function* () {
			const host = yield* worker()
			const exposures = yield* start(yield* (yield* FileSystem.FileSystem).makeTempDirectoryScoped(), host.layer)
			assert.instanceOf(
				yield* Effect.flip(exposures.expose(ExposeInput.make(Struct.assign(WEB, {port: 20_219})))),
				DeployError
			)
			assert.strictEqual(yield* Queue.size(host.probed), 0)
		}, Effect.scoped)
	)

	test.effect(
		'a saved container owner takes precedence over listeners, but a foreign or missing owner holds the exposure',
		Effect.fnUntraced(function* () {
			const folder = yield* (yield* FileSystem.FileSystem).makeTempDirectoryScoped()
			const host = yield* worker()
			MutableRef.set(host.container, Option.some('web'))
			yield* Effect.scoped(
				Effect.gen(function* () {
					yield* (yield* start(folder, host.layer)).expose(WEB)
				})
			)
			MutableRef.set(host.owner, Option.some('other.service'))
			const restart = Effect.scoped(Effect.flatMap(start(folder, host.layer), exposures => exposures.items))
			assert.deepStrictEqual(states(yield* restart), [['web', 'configured; check backend', 'quiet']])

			MutableRef.set(host.container, Option.none())
			const changed = Option.getOrThrow(Option.flatMap(Array.head(yield* restart), Struct.get('failure')))
			assert.include(changed.reason, 'user:other.service')
			assert.include(changed.reason, 'container:web')

			MutableRef.set(host.owner, Option.none())
			yield* restart
			const apply = Option.getOrThrow(MutableRef.get(host.lastApply))
			assert.strictEqual(apply.name, 'Publication.reconcileCaddy')
			const pass = Option.getOrThrow(
				Option.filter(apply.parent, (parent): parent is Tracer.Span => Predicate.isTagged(parent, 'Span'))
			)
			assert.strictEqual(pass.name, 'Exposures.reconcile')
			assert.deepStrictEqual(
				Array.map(['applied', 'held', 'refused'], name => pass.attributes.get(name)),
				[0, 1, 0]
			)
			assert.deepStrictEqual(yield* Queue.takeAll(host.asked), [['web'], ['web'], [], []])
		}, Effect.scoped)
	)

	test.effect(
		'an exposure whose port changed owner while Deploy was down is not published again, and says why',
		Effect.fnUntraced(function* () {
			const folder = yield* (yield* FileSystem.FileSystem).makeTempDirectoryScoped()
			const host = yield* worker()
			yield* Effect.scoped(
				Effect.gen(function* () {
					yield* (yield* start(folder, host.layer)).expose(WEB)
				})
			)
			MutableRef.set(host.owner, Option.some('other.service'))
			const items = yield* (yield* start(folder, host.layer)).items
			assert.deepStrictEqual(states(items), [['web', 'configured; check backend', 'warning']])
			assert.include(
				Option.getOrThrow(Option.flatMap(Array.head(items), Struct.get('failure'))).reason,
				'user:other.service'
			)
			assert.deepStrictEqual(yield* Queue.takeAll(host.asked), [['web'], []])
		}, Effect.scoped)
	)

	test.effect(
		'an exposure whose port changed owner while Caddy refuses loads says its withdrawal has not reached Caddy',
		Effect.fnUntraced(function* () {
			const host = yield* worker()
			const exposures = yield* start(yield* (yield* FileSystem.FileSystem).makeTempDirectoryScoped(), host.layer)
			yield* exposures.expose(WEB)
			MutableRef.set(host.owner, Option.some('other.service'))
			MutableRef.set(host.caddyUp, false)
			assert.instanceOf(yield* Effect.flip(exposures.expose(SECOND)), DeployError)
			const reason = pipe(
				yield* exposures.items,
				Array.findFirst(item => item.name === WEB.name),
				Option.flatMap(Struct.get('failure')),
				Option.getOrThrow
			).reason
			assert.include(reason, 'user:other.service')
			assert.include(reason, 'Caddy is down')
		}, Effect.scoped)
	)

	test.effect(
		'an exposure whose port nobody listens on is withdrawn at once, fails every pass once that lasts a minute, and returns with its owner',
		Effect.fnUntraced(function* () {
			const failed = MutableRef.make<readonly string[]>([])
			const tracer = Tracer.make({
				span: options => {
					const span = new Tracer.NativeSpan(options)
					const end = span.end.bind(span)
					span.end = (time, exit) => {
						if (Exit.isFailure(exit)) MutableRef.update(failed, Array.append(options.name))
						end(time, exit)
					}
					return span
				}
			})
			const folder = yield* (yield* FileSystem.FileSystem).makeTempDirectoryScoped()
			const host = yield* worker()
			yield* Effect.scoped(
				Effect.gen(function* () {
					yield* (yield* start(folder, host.layer)).expose(WEB)
				})
			)
			MutableRef.set(host.owner, Option.none())
			const exposures = yield* Effect.withTracer(start(folder, host.layer), tracer)
			assert.deepStrictEqual(yield* Queue.takeAll(host.asked), [['web'], []])
			assert.deepStrictEqual(states(yield* exposures.items), [['web', 'configured; check backend', 'quiet']])
			assert.deepStrictEqual(MutableRef.get(failed), [])
			yield* lastingMinute
			assert.deepStrictEqual(MutableRef.get(failed), ['Exposures.lasting'])
			yield* TestClock.adjust('30 seconds')
			yield* TestClock.adjust('30 seconds')
			assert.deepStrictEqual(MutableRef.get(failed), ['Exposures.lasting', 'Exposures.lasting', 'Exposures.lasting'])
			const items = yield* exposures.items
			assert.deepStrictEqual(states(items), [['web', 'configured; check backend', 'warning']])
			assert.include(
				Option.getOrThrow(Option.flatMap(Array.head(items), Struct.get('failure'))).reason,
				`127.0.0.1:${WEB.port}`
			)
			MutableRef.set(host.owner, Option.some('web.service'))
			yield* TestClock.adjust('30 seconds')
			assert.deepStrictEqual(yield* Queue.takeAll(host.asked), [['web']])
			assert.deepStrictEqual(states(yield* exposures.items), [['web', 'configured; check backend', 'quiet']])
		}, Effect.scoped)
	)

	test.effect(
		'a listener swapped after expose checked the port is held by the pass that follows the save',
		Effect.fnUntraced(function* () {
			const host = yield* worker()
			MutableRef.set(
				host.afterCheck,
				Effect.sync(() => MutableRef.set(host.owner, Option.some('other.service')))
			)
			const exposures = yield* start(yield* (yield* FileSystem.FileSystem).makeTempDirectoryScoped(), host.layer)
			assert.instanceOf(yield* Effect.flip(exposures.expose(WEB)), DeployError)
			assert.include(
				Option.getOrThrow(Option.flatMap(Array.head(yield* exposures.items), Struct.get('failure'))).reason,
				'user:other.service'
			)
			assert.deepStrictEqual(yield* Queue.takeAll(host.asked), [[]])
		}, Effect.scoped)
	)

	test.effect(
		'a removal waits for a pass already applying rows, and the next pass never publishes the row again',
		Effect.fnUntraced(function* () {
			const host = yield* worker()
			MutableRef.set(host.caddyUp, false)
			const exposures = yield* start(yield* (yield* FileSystem.FileSystem).makeTempDirectoryScoped(), host.layer)
			yield* Effect.flip(exposures.expose(WEB))
			const release = yield* Deferred.make<void>()
			MutableRef.set(host.gate, Option.some(release))
			yield* Queue.takeAll(host.asked)
			yield* TestClock.adjust('5 seconds')
			assert.deepStrictEqual(yield* Queue.take(host.asked), ['web'])
			const removal = yield* Effect.forkChild(exposures.hide(WEB.name), {startImmediately: true})
			yield* Effect.forEach(Array.range(1, 50), () => Effect.yieldNow, {concurrency: 1, discard: true})
			assert.deepStrictEqual(states(yield* exposures.items), [['web', 'configured; check backend', 'warning']])
			MutableRef.set(host.gate, Option.none())
			MutableRef.set(host.caddyUp, true)
			yield* Deferred.succeed(release, undefined)
			yield* Fiber.join(removal)
			assert.deepStrictEqual(yield* exposures.items, [])
			assert.deepStrictEqual(yield* Queue.takeAll(host.asked), [[]])
		}, Effect.scoped)
	)

	test.effect(
		'a stuck proxy releases the pass and the saved intent is retried after the caller disconnects',
		Effect.fnUntraced(function* () {
			const host = yield* worker()
			const exposures = yield* start(yield* (yield* FileSystem.FileSystem).makeTempDirectoryScoped(), host.layer)
			MutableRef.set(host.gate, Option.some(yield* Deferred.make<void>()))
			const publish = yield* Effect.forkChild(exposures.expose(WEB))
			assert.deepStrictEqual(yield* Queue.take(host.asked), ['web'])
			yield* Fiber.interrupt(publish)
			yield* TestClock.adjust('45 seconds')
			assert.deepStrictEqual(states(yield* exposures.items), [['web', 'configured; check backend', 'warning']])
			MutableRef.set(host.gate, Option.none())
			yield* TestClock.adjust('5 seconds')
			assert.deepStrictEqual(yield* Queue.takeAll(host.asked), [['web']])
			yield* exposures.hide(WEB.name)
			assert.isEmpty(yield* exposures.items)
		}, Effect.scoped)
	)
})
