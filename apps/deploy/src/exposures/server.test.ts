import {NodeServices} from '@effect/platform-node'
import {assert, it} from '@effect/vitest'

import {
	Number,
	Array,
	Context,
	Deferred,
	Effect,
	Fiber,
	FileSystem,
	Layer,
	MutableRef,
	Option,
	Predicate,
	Queue,
	Record,
	Struct,
	Tuple,
	pipe
} from 'effect'
import type {Tracer} from 'effect'

// oxlint-disable-next-line @deslop/lint/test-boundaries -- the test seeds a row saved before owners were recorded, which no service call writes.
import {SqlClient} from 'effect/sql'
import {TestClock} from 'effect/testing'

import {requireAdmin} from '@deslop/runtime/server/auth'
import {layerDataStore} from '@deslop/runtime/server/store'
import {User, UserId} from '@deslop/runtime/shared/auth'
import {AppVersion, RuntimeConfig} from '@deslop/runtime/shared/schema'

import {ExposeInput, ReachInput} from './contract.ts'
import type {Exposure} from './contract.ts'
import {Exposures} from './server.ts'

import {ExposureName, InventoryItem, ItemId, UnitId} from '#inventory/contract.ts'
import type {PortSources} from '#inventory/ownership.ts'
import {Inventory} from '#inventory/server.ts'
import {DeployError} from '#machine/contract.ts'
import {scratchControlRefusal} from '#machine/controls.ts'
import {Serve} from '#proxies/contract.ts'
import {Proxies} from '#proxies/server.ts'

const WEB = ExposeInput.make({kind: 'public', name: ExposureName.make('web'), port: 5173})

// A Deslop app with Auth on example.com, which Public serves at `<name>.example.com`.
function app(name: string, auth = Option.some('https://auth.example.com')) {
	return RuntimeConfig.make({auth, name, traces: Option.none(), version: AppVersion.make('0.1.1')})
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

// The worker's fresh bindings and listeners and the two proxies.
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
						running: true,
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
	const lastApply = MutableRef.make(Option.none<Tracer.Span>())
	const gate = MutableRef.make(Option.none<Deferred.Deferred<void>>())
	const afterCheck = MutableRef.make(Effect.void)
	const serving = MutableRef.make(Serve.make({AllowFunnel: Option.none(), TCP: Option.none(), Web: Option.none()}))
	const unserveFails = MutableRef.make(false)
	const statusReads = MutableRef.make(0)
	const statusUnreadable = MutableRef.make(false)
	const afterUnserve = MutableRef.make(Effect.void)
	const asked = yield* Queue.unbounded<readonly string[]>()
	const probed = yield* Queue.unbounded<number>()
	const unserved = yield* Queue.unbounded<number>()

	return {
		afterCheck,
		afterUnserve,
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
					const held = MutableRef.get(gate)
					if (Option.isSome(held)) yield* Deferred.await(held.value)
					if (!MutableRef.get(caddyUp)) return yield* DeployError.make({message: 'Caddy is down'})
				}),
				runtime: Effect.fnUntraced(function* (port: number) {
					yield* Queue.offer(probed, port)
					if (Option.contains(MutableRef.get(unreadableRuntime), port)) {
						return yield* DeployError.make({message: 'Runtime probe is unreadable'})
					}
					return Record.get(MutableRef.get(runtime), `${port}`)
				}),
				serve: port =>
					Effect.sync(() => {
						MutableRef.update(serving, status =>
							Serve.make({
								AllowFunnel: status.AllowFunnel,
								TCP: Option.some({...Option.getOrUndefined(status.TCP), [`${port}`]: {HTTPS: true}}),
								Web: Option.some({
									...Option.getOrUndefined(status.Web),
									[`web.ts.net:${port}`]: {Handlers: {'/': {Proxy: Option.some(`http://127.0.0.1:${port}`)}}}
								})
							})
						)
					}),
				serveStatus: Effect.suspend(() => {
					MutableRef.increment(statusReads)
					return MutableRef.get(statusUnreadable)
						? DeployError.make({message: 'Tailscale is down'})
						: Effect.succeed(MutableRef.get(serving))
				}),
				tailnetName: Effect.succeedSome('web.ts.net'),
				unserve: Effect.fnUntraced(function* (port: number) {
					yield* Queue.offer(unserved, port)
					if (MutableRef.get(unserveFails)) {
						return yield* DeployError.make({message: 'Tailscale is down'})
					}
					MutableRef.update(serving, status =>
						Serve.make({
							AllowFunnel: status.AllowFunnel,
							TCP: Option.map(status.TCP, Record.remove(`${port}`)),
							Web: Option.map(status.Web, Record.remove(`web.ts.net:${port}`))
						})
					)
					yield* MutableRef.get(afterUnserve)
				}),
				validate: () => MutableRef.get(afterCheck)
			}),
			Layer.mock(Inventory, {portOwnership: portOwnership()})
		),
		owner,
		ownershipReads,
		ownershipUnavailable,
		probed,
		runtime,
		serving,
		statusReads,
		statusUnreadable,
		unreadableRuntime,
		unserveFails,
		unserved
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

const admin = requireAdmin(User.make({admin: true, id: UserId.make('github:1'), name: 'admin'}), 'Admin required')

function tailnet(name: string, port: number) {
	return ExposeInput.make({kind: 'tailnet', name: ExposureName.make(name), port})
}

function states(items: Effect.Success<typeof Exposures.Service.items>) {
	return Array.map(items, item => Tuple.make(item.name, item.state, item.health))
}

it.layer(NodeServices.layer)(test => {
	test.effect(
		'Reach saves a fixture app under its own name at its Auth-domain address, and makes public only an app with Auth',
		Effect.fnUntraced(function* () {
			const host = yield* worker()
			const exposures = yield* start(yield* (yield* FileSystem.FileSystem).makeTempDirectoryScoped(), host.layer)
			const capability = yield* admin
			MutableRef.set(host.owner, Option.some('deslop-fixture.service'))
			MutableRef.update(host.runtime, Record.set('5173', app('fixture', Option.none())))
			assert.isTrue(yield* Effect.isFailure(exposures.reach(ReachInput.make({kind: 'public', port: 5173}), capability)))
			assert.strictEqual(yield* Queue.size(host.asked), 0)
			MutableRef.update(host.runtime, Record.set('5173', app('fixture')))
			assert.strictEqual(
				yield* exposures.reach(ReachInput.make({kind: 'public', port: 5173}), capability),
				'https://fixture.example.com'
			)
			assert.deepStrictEqual(yield* Queue.take(host.asked), ['fixture'])
			yield* exposures.hide(ExposureName.make('fixture'), capability)
			assert.strictEqual(
				yield* exposures.reach(ReachInput.make({kind: 'tailnet', port: 5173}), capability),
				'https://web.ts.net:5173'
			)
			assert.deepStrictEqual(states(yield* exposures.items), [['fixture', 'configured; check backend', 'quiet']])
			yield* exposures.hide(ExposureName.make('fixture'), capability)
			MutableRef.set(host.owner, Option.some('web.service'))
			MutableRef.update(host.runtime, Record.remove('5173'))
			assert.isTrue(yield* Effect.isFailure(exposures.reach(ReachInput.make({kind: 'public', port: 5173}), capability)))
			yield* exposures.reach(ReachInput.make({kind: 'tailnet', port: 5173}), capability)
			assert.deepStrictEqual(states(yield* exposures.items), [['tailnet:5173', 'configured; check backend', 'quiet']])
		}, Effect.scoped)
	)

	test.effect(
		'an unreadable ownership source after restart leaves both proxies alone until fresh',
		Effect.fnUntraced(function* () {
			const folder = yield* (yield* FileSystem.FileSystem).makeTempDirectoryScoped()
			const host = yield* worker()
			const capability = yield* admin
			yield* Effect.scoped(
				Effect.gen(function* () {
					const exposures = yield* start(folder, host.layer)
					yield* exposures.expose(WEB, capability)
					yield* exposures.expose(tailnet('second', 5174), capability)
				})
			)
			yield* Queue.takeAll(host.probed)
			MutableRef.set(host.ownershipUnavailable, true)
			const exposures = yield* start(folder, host.layer)
			const held = yield* exposures.items
			assert.deepStrictEqual(states(held), [
				['second', 'configured; check backend', 'warning'],
				['web', 'configured; check backend', 'warning']
			])
			assert.strictEqual(
				Option.getOrThrow(Option.flatMap(Array.head(held), Struct.get('failure'))).reason,
				'Socket source is unreadable'
			)
			assert.strictEqual(yield* Queue.size(host.probed), 0)
			assert.isTrue(
				yield* Effect.isFailure(exposures.reach(ReachInput.make(Struct.pick(WEB, ['kind', 'port'])), capability))
			)
			assert.deepStrictEqual(yield* Queue.takeAll(host.asked), [['web']])
			assert.strictEqual(yield* Queue.size(host.unserved), 0)
			assert.isTrue(Option.exists(MutableRef.get(host.serving).TCP, ports => Record.has(ports, '5174')))
			MutableRef.set(host.ownershipUnavailable, false)
			yield* TestClock.adjust('5 seconds')
			assert.deepStrictEqual(yield* Queue.take(host.asked), ['web'])
			assert.deepStrictEqual(states(yield* exposures.items), [
				['second', 'configured; check backend', 'quiet'],
				['web', 'configured; check backend', 'quiet']
			])
		}, Effect.scoped)
	)

	test.effect(
		'a warm Caddy batch keeps the previously loaded mapping during a probe outage and withdraws it on a fresh rebind',
		Effect.fnUntraced(function* () {
			const host = yield* worker()
			const exposures = yield* start(yield* (yield* FileSystem.FileSystem).makeTempDirectoryScoped(), host.layer)
			const capability = yield* admin
			MutableRef.update(host.runtime, Record.set('5174', app('other')))
			yield* exposures.expose(WEB, capability)
			MutableRef.set(host.unreadableRuntime, Option.some(5173))
			yield* exposures.expose(
				ExposeInput.make({kind: WEB.kind, name: ExposureName.make('other'), port: 5174}),
				capability
			)
			assert.deepStrictEqual(yield* Queue.takeAll(host.asked), [['web'], ['other', 'web']])
			assert.deepStrictEqual(states(yield* exposures.items), [
				['other', 'configured; check backend', 'quiet'],
				['web', 'configured; check backend', 'warning']
			])
			MutableRef.set(host.owner, Option.some('another.service'))
			yield* TestClock.adjust('5 seconds')
			assert.deepStrictEqual(yield* Queue.take(host.asked), ['other'])
		}, Effect.scoped)
	)

	test.effect(
		'a saved ownerless row records its first owner even when that owner cannot be published',
		Effect.fnUntraced(function* () {
			const folder = yield* (yield* FileSystem.FileSystem).makeTempDirectoryScoped()
			const database = yield* Layer.build(Layer.provideMerge(Exposures.migrations, layerDataStore(folder)))
			yield* SqlClient.SqlClient.pipe(
				Effect.flatMap(
					sql => sql`INSERT INTO exposures (hostname, kind, name, port, state)
					VALUES ('web.example.com', ${WEB.kind}, ${WEB.name}, ${WEB.port}, 'active')`
				),
				Effect.provideContext(database)
			)
			const host = yield* worker()
			MutableRef.set(host.owner, Option.some('deslop-first.service'))
			const exposures = yield* start(folder, host.layer)
			assert.deepStrictEqual(states(yield* exposures.items), [['web', 'configured; check backend', 'warning']])
			MutableRef.set(host.owner, Option.some('replacement.service'))
			yield* TestClock.adjust('5 seconds')
			assert.include(
				Option.getOrThrow(Option.flatMap(Array.head(yield* exposures.items), Struct.get('failure'))).reason,
				'user:deslop-first.service'
			)
			assert.deepStrictEqual(yield* Queue.takeAll(host.asked), [[]])
		}, Effect.scoped)
	)

	test.effect(
		'scratch exposes saved rows for reads without starting reconciliation or changing ownership',
		Effect.fnUntraced(function* () {
			const folder = yield* (yield* FileSystem.FileSystem).makeTempDirectoryScoped()
			const host = yield* worker()
			const capability = yield* admin
			yield* Effect.scoped(
				Effect.gen(function* () {
					yield* (yield* start(folder, host.layer)).expose(WEB, capability)
				})
			)
			const exposures = Context.get(
				yield* Layer.build(Layer.provide(Exposures.scratch, layerDataStore(folder))),
				Exposures
			)
			const denied = yield* Effect.result(scratchControlRefusal)
			assert.deepStrictEqual(yield* Effect.result(exposures.expose(tailnet('another', 5174), capability)), denied)
			assert.deepStrictEqual(yield* Effect.result(exposures.hide(WEB.name, capability)), denied)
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
					assert.strictEqual(yield* exposures.expose(WEB, yield* admin), 'https://web.example.com')
					MutableRef.set(host.caddyUp, false)
					assert.instanceOf(yield* Effect.flip(exposures.hide(WEB.name, yield* admin)), DeployError)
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
			assert.instanceOf(yield* Effect.flip(exposures.expose(WEB, yield* admin)), DeployError)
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
			yield* exposures.expose(WEB, yield* admin)
			MutableRef.set(host.caddyUp, false)
			const second = ExposeInput.make({kind: WEB.kind, name: ExposureName.make('second'), port: 5174})
			assert.instanceOf(yield* Effect.flip(exposures.expose(second, yield* admin)), DeployError)
			MutableRef.set(host.caddyUp, true)
			yield* exposures.hide(second.name, yield* admin)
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
				yield* Effect.flip(exposures.expose(ExposeInput.make(Struct.assign(WEB, {port: 20_219})), yield* admin)),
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
					yield* (yield* start(folder, host.layer)).expose(WEB, yield* admin)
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
			assert.include(
				Option.getOrThrow(Option.flatMap(Array.head(yield* restart), Struct.get('failure'))).reason,
				`127.0.0.1:${WEB.port}`
			)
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
					yield* (yield* start(folder, host.layer)).expose(WEB, yield* admin)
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
			yield* exposures.expose(WEB, yield* admin)
			MutableRef.set(host.owner, Option.some('other.service'))
			MutableRef.set(host.caddyUp, false)
			assert.instanceOf(
				yield* Effect.flip(
					exposures.expose(
						ExposeInput.make({kind: WEB.kind, name: ExposureName.make('second'), port: 5174}),
						yield* admin
					)
				),
				DeployError
			)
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
		'an exposure whose port nobody listens on is not published, and is published again once its owner listens',
		Effect.fnUntraced(function* () {
			const folder = yield* (yield* FileSystem.FileSystem).makeTempDirectoryScoped()
			const host = yield* worker()
			yield* Effect.scoped(
				Effect.gen(function* () {
					yield* (yield* start(folder, host.layer)).expose(WEB, yield* admin)
				})
			)
			MutableRef.set(host.owner, Option.none())
			const exposures = yield* start(folder, host.layer)
			const items = yield* exposures.items
			assert.deepStrictEqual(states(items), [['web', 'configured; check backend', 'warning']])
			assert.include(
				Option.getOrThrow(Option.flatMap(Array.head(items), Struct.get('failure'))).reason,
				`127.0.0.1:${WEB.port}`
			)
			MutableRef.set(host.owner, Option.some('web.service'))
			yield* TestClock.adjust('5 seconds')
			assert.deepStrictEqual(yield* Queue.takeAll(host.asked), [['web'], [], ['web']])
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
			assert.instanceOf(yield* Effect.flip(exposures.expose(WEB, yield* admin)), DeployError)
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
			yield* Effect.flip(exposures.expose(WEB, yield* admin))
			const release = yield* Deferred.make<void>()
			MutableRef.set(host.gate, Option.some(release))
			yield* Queue.takeAll(host.asked)
			yield* TestClock.adjust('5 seconds')
			assert.deepStrictEqual(yield* Queue.take(host.asked), ['web'])
			const removal = yield* Effect.forkChild(exposures.hide(WEB.name, yield* admin), {startImmediately: true})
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
		'a tailnet mapping changed after the pass began is left alone when a later row’s removal would drop it',
		Effect.fnUntraced(function* () {
			const host = yield* worker()
			MutableRef.update(host.runtime, Record.set('5173', app('first')))
			const exposures = yield* start(yield* (yield* FileSystem.FileSystem).makeTempDirectoryScoped(), host.layer)
			yield* exposures.expose(tailnet('first', 5173), yield* admin)
			yield* exposures.expose(tailnet('second', 5174), yield* admin)
			MutableRef.set(host.unserveFails, true)
			yield* Effect.flip(exposures.hide(ExposureName.make('first'), yield* admin))
			MutableRef.set(host.unserveFails, false)
			MutableRef.set(
				host.afterUnserve,
				Effect.sync(() => {
					const status = MutableRef.get(host.serving)
					MutableRef.set(
						host.serving,
						Serve.make({
							AllowFunnel: status.AllowFunnel,
							TCP: status.TCP,
							Web: Option.map(
								status.Web,
								Record.set('web.ts.net:5174', {Handlers: {'/': {Proxy: Option.some('http://127.0.0.1:9')}}})
							)
						})
					)
				})
			)
			yield* exposures.hide(ExposureName.make('second'), yield* admin)
			assert.deepStrictEqual(yield* Queue.takeAll(host.unserved), [5173, 5173])
			assert.deepStrictEqual(yield* exposures.items, [])
		}, Effect.scoped)
	)

	test.effect(
		'a tailnet removal is saved while Tailscale Serve cannot be read, and finishes once it can',
		Effect.fnUntraced(function* () {
			const host = yield* worker()
			MutableRef.update(host.runtime, Record.set('5173', app('first')))
			const exposures = yield* start(yield* (yield* FileSystem.FileSystem).makeTempDirectoryScoped(), host.layer)
			yield* exposures.expose(tailnet('first', 5173), yield* admin)
			MutableRef.set(host.statusUnreadable, true)
			assert.instanceOf(yield* Effect.flip(exposures.hide(ExposureName.make('first'), yield* admin)), DeployError)
			assert.deepStrictEqual(states(yield* exposures.items), [['first', 'removing', 'warning']])
			MutableRef.set(host.statusUnreadable, false)
			yield* TestClock.adjust('5 seconds')
			assert.deepStrictEqual(yield* Queue.takeAll(host.unserved), [5173])
			assert.deepStrictEqual(yield* exposures.items, [])
		}, Effect.scoped)
	)

	test.effect(
		'checks settled mappings once per pass and withdraws a rebound port only on fresh evidence',
		Effect.fnUntraced(function* () {
			const host = yield* worker()
			const exposures = yield* start(yield* (yield* FileSystem.FileSystem).makeTempDirectoryScoped(), host.layer)
			yield* exposures.expose(tailnet('web', 5173), yield* admin)
			yield* exposures.expose(tailnet('second', 5174), yield* admin)
			const before = MutableRef.get(host.statusReads)
			yield* TestClock.adjust('30 seconds')
			assert.strictEqual(MutableRef.get(host.statusReads), Number.increment(before))
			MutableRef.set(host.owner, Option.some('different.service'))
			MutableRef.set(host.ownershipUnavailable, true)
			yield* TestClock.adjust('30 seconds')
			assert.strictEqual(yield* Queue.size(host.unserved), 0)
			MutableRef.set(host.ownershipUnavailable, false)
			yield* TestClock.adjust('5 seconds')
			assert.deepStrictEqual(yield* Queue.takeAll(host.unserved), [5173])
			MutableRef.set(host.owner, Option.some('web.service'))
			yield* TestClock.adjust('5 seconds')
			assert.isTrue(Option.exists(MutableRef.get(host.serving).TCP, ports => Record.has(ports, '5173')))
		}, Effect.scoped)
	)

	test.effect(
		'a stuck proxy releases the pass and the saved intent is retried after the caller disconnects',
		Effect.fnUntraced(function* () {
			const host = yield* worker()
			const exposures = yield* start(yield* (yield* FileSystem.FileSystem).makeTempDirectoryScoped(), host.layer)
			MutableRef.set(host.gate, Option.some(yield* Deferred.make<void>()))
			const publish = yield* Effect.forkChild(exposures.expose(WEB, yield* admin))
			assert.deepStrictEqual(yield* Queue.take(host.asked), ['web'])
			yield* Fiber.interrupt(publish)
			yield* TestClock.adjust('45 seconds')
			assert.deepStrictEqual(states(yield* exposures.items), [['web', 'configured; check backend', 'warning']])
			MutableRef.set(host.gate, Option.none())
			yield* TestClock.adjust('5 seconds')
			assert.deepStrictEqual(yield* Queue.takeAll(host.asked), [['web']])
			yield* exposures.hide(WEB.name, yield* admin)
			assert.isEmpty(yield* exposures.items)
		}, Effect.scoped)
	)
})
