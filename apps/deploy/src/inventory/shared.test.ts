import {assert, it} from '@effect/vitest'

import {Array, DateTime, Effect, Equal, HashMap, Number, Option, Schema, Stream, Struct, pipe} from 'effect'

import {ExposureName, InventoryItem, ItemId, Process, ProcessLabel, ProcessTrack, Program, UnitId} from './contract.ts'
import type {ServiceScope} from './contract.ts'
import {inventoryFrames, listRow, packInventory, steadyRows, workloads} from './shared.ts'

import {historyFrames, processTrackUsage} from '#metrics/shared.ts'
import {processOwner, processTree} from '#processes/shared.ts'
import type {ProcessNode} from '#processes/shared.ts'

const LISTENER = InventoryItem.make({
	address: Option.some('127.0.0.1:5173'),
	detail: '',
	http: Option.some(true),
	id: ItemId.make('port:tcp:127.0.0.1:5173'),
	kind: 'port',
	name: '127.0.0.1:5173',
	port: Option.some(5173),
	process: Option.some('app'),
	protocol: Option.some('tcp'),
	state: 'LISTEN',
	url: Option.none()
})

const SERVICE = InventoryItem.make({
	active: true,
	detail: '',
	id: ItemId.make('user:app.service'),
	kind: 'service',
	name: UnitId.make('app.service'),
	scope: Option.some('user'),
	state: 'active',
	url: Option.none()
})

const EXPOSURE = InventoryItem.make({
	detail: '',
	id: ItemId.make('tailscale:exposure'),
	kind: 'exposure',
	name: ExposureName.make('app'),
	owned: Option.some(true),
	port: Option.some(5173),
	state: 'active',
	url: Option.some('https://dev.tailnet.ts.net:5173/')
})

// The exposure ids shown on the row of a service with its listener.
function joined(...exposures: InventoryItem[]) {
	return Array.map(
		workloads([
			SERVICE,
			{...LISTENER, scope: Option.some('user' as const), unit: Option.some(UnitId.make('app.service'))},
			...exposures
		]),
		row => Array.map(row.exposures, Struct.get('id'))
	)
}

// A service of one name under a manager.
function service(name: string, scope: ServiceScope) {
	return InventoryItem.make({
		active: true,
		detail: '',
		id: ItemId.make(`${scope}:${name}`),
		kind: 'service',
		name: UnitId.make(name),
		scope: Option.some(scope),
		state: 'active',
		url: Option.none()
	})
}

function label(name: string, detail = '') {
	return ProcessLabel.make({detail, name})
}

function keys(nodes: readonly ProcessNode[]): string[] {
	return Array.flatMap(nodes, node => [node.key, ...keys(node.children)])
}
function treeOf(rows: readonly Process[]) {
	return processTree(
		processTrackUsage(Array.map(rows, row => Process.make(Struct.assign(row, {instance: Option.some(`${row.pid}`)}))))
	)
}

function reads(parent: number) {
	return Schema.decodeSync(Schema.Array(Process))([
		{label: label('server'), memory: 5, name: 'server', parent: 0, pid: parent},
		{label: label('worker'), memory: 3, name: 'worker', parent, pid: Number.increment(parent)},
		{label: label('worker'), memory: 2, name: 'worker', parent, pid: parent + 2}
	])
}

it('attributes nested agent slices to their owning service', () => {
	assert.deepStrictEqual(
		processOwner(
			'0::/user.slice/user-1000.slice/user@1000.service/app.slice/app-t3code.slice/app-t3code-agents.slice/agent.scope\n'
		),
		Option.some('service:user:t3code.service')
	)
	assert.deepStrictEqual(processOwner('0::/system.slice/scope.service\n'), Option.some('service:system:scope.service'))
})

it('joins a service with its listener and exposure', () => {
	assert.deepStrictEqual(
		Array.map(
			workloads([
				SERVICE,
				{...LISTENER, scope: Option.some('user' as const), unit: Option.some(UnitId.make('app.service'))},
				EXPOSURE
			]),
			row => [row.item.id, Array.map(row.listeners, Struct.get('id')), Array.map(row.exposures, Struct.get('id'))]
		),
		[[SERVICE.id, [LISTENER.id], [EXPOSURE.id]]]
	)
})

it('shows a public mapping of an owned private address beside the owned exposure', () => {
	const owned = {...EXPOSURE, publicAccess: Option.some(false)}
	const observed = {
		...EXPOSURE,
		id: ItemId.make('tailscale:observed'),
		owned: Option.some(false),
		publicAccess: Option.some(true),
		state: 'observed'
	}
	assert.deepStrictEqual(joined(owned, observed), [[owned.id, observed.id]])
	assert.deepStrictEqual(joined(owned, {...observed, publicAccess: Option.some(false)}), [[owned.id]])
})

it('matches published container routes only to host TCP bindings', () => {
	const container = InventoryItem.make({
		active: true,
		bindings: Option.some([{address: '0.0.0.0:5173', port: 5173, protocol: 'tcp'}]),
		detail: '',
		id: ItemId.make('container'),
		kind: 'container',
		name: 'web',
		state: 'running',
		url: Option.none()
	})
	assert.deepStrictEqual(
		Array.map(workloads([container, LISTENER, EXPOSURE]), row => [
			row.item.id,
			Array.map(row.exposures, Struct.get('id'))
		]),
		[[container.id, [EXPOSURE.id]]]
	)
	assert.deepStrictEqual(
		Array.map(
			workloads([
				{...container, bindings: Option.some([{address: 'container', port: 5173, protocol: 'tcp'}])},
				LISTENER,
				EXPOSURE
			]),
			row => Array.map(row.exposures, Struct.get('id'))
		),
		[[], [EXPOSURE.id]]
	)
})

it('lists an idle user job between starts and hides routine packaged timers', () => {
	const job = {...service('refresh-index.service', 'user'), active: false, scheduled: Option.some(true)}
	assert.deepStrictEqual(
		Array.map(workloads([job]), row => row.item.id),
		[job.id]
	)
	assert.deepStrictEqual(workloads([{...job, packaged: Option.some(true)}]), [])
	assert.deepStrictEqual(workloads([{...job, scheduled: Option.none()}]), [])
})

it('keeps a user and a system unit of one name apart', () => {
	const user = service('deslop-app.service', 'user')
	const system = service('deslop-app.service', 'system')
	assert.deepStrictEqual(
		Array.map(
			workloads([
				user,
				system,
				{...LISTENER, scope: Option.some('user' as const), unit: Option.some(UnitId.make('deslop-app.service'))}
			]),
			row => [row.item.id, Array.map(row.listeners, Struct.get('id'))]
		),
		[
			[user.id, [LISTENER.id]],
			[system.id, []]
		]
	)
})

it('lists an owned exposure on its own when the service it reaches is hidden', () => {
	assert.deepStrictEqual(
		Array.map(
			workloads([
				service('background.service', 'system'),
				{...LISTENER, scope: Option.some('system' as const), unit: Option.some(UnitId.make('background.service'))},
				EXPOSURE
			]),
			row => row.item.id
		),
		[EXPOSURE.id]
	)
})

it('nests children heaviest first and keeps every process exactly once', () => {
	const tree = treeOf(
		Schema.decodeSync(Schema.Array(Process))([
			{cpu: 1, label: label('node'), memory: 100, name: 'node', parent: 0, pid: 1},
			{cpu: 4, label: label('claude', 'opus'), memory: 300, name: 'claude', parent: 1, pid: 2},
			{cpu: 0, label: label('chrome'), memory: 200, name: 'chrome', parent: 1, pid: 3},
			{cpu: 0, label: label('chrome', 'gpu'), memory: 50, name: 'chrome', parent: 3, pid: 4}
		])
	)
	assert.lengthOf(tree, 1)
	assert.strictEqual(tree[0]?.memory, 650)
	assert.deepStrictEqual(tree[0]?.cpu, Option.some(5))
	assert.deepStrictEqual(
		Array.map(tree[0]?.children ?? [], node => node.label.name),
		['Claude Code', 'Chrome']
	)
	assert.lengthOf(Array.dedupe(keys(tree)), 4)
})

it('keeps a child with its parent’s label and its own descendants', () => {
	const tree = treeOf(
		Schema.decodeSync(Schema.Array(Process))([
			{cpu: 1, label: label('claude', 'opus'), memory: 10, name: 'sh', parent: 0, pid: 1},
			{cpu: 2, label: label('claude', 'opus'), memory: 20, name: 'claude', parent: 1, pid: 2},
			{cpu: 3, label: label('tool'), memory: 30, name: 'tool', parent: 2, pid: 3}
		])
	)
	assert.strictEqual(tree[0]?.key, 'executable:instance:1')
	assert.deepStrictEqual(tree[0]?.label, label('Claude Code'))
	assert.strictEqual(tree[0]?.memory, 60)
	assert.deepStrictEqual(tree[0]?.cpu, Option.some(6))
	assert.deepStrictEqual(
		Array.map(tree[0]?.children ?? [], node => node.label.name),
		['Claude Code']
	)
	assert.lengthOf(Array.dedupe(keys(tree)), 3)
})

it('lists children heaviest first and folds none away', () => {
	const tree = treeOf(
		Schema.decodeSync(Schema.Array(Process))([
			{cpu: 2, label: label('postgres'), memory: 1000, name: 'postgres', parent: 0, pid: 1},
			{cpu: 0, label: label('writer'), memory: 300, name: 'writer', parent: 1, pid: 2},
			...Array.makeBy(3, index => ({
				cpu: 0,
				label: label('worker'),
				memory: 1,
				name: 'worker',
				parent: 1,
				pid: index + 3
			}))
		])
	)
	assert.deepStrictEqual(
		Array.map(tree[0]?.children ?? [], node => node.label.name),
		['writer', 'worker 1', 'worker 2', 'worker 3']
	)
})

it('keeps unknown CPU unknown and terminates cyclic source relationships', () => {
	const tree = treeOf(
		Schema.decodeSync(Schema.Array(Process))([
			{label: label('node'), memory: 1, name: 'node', parent: 2, pid: 1},
			{label: label('node', 'worker'), memory: 2, name: 'node', parent: 1, pid: 2}
		])
	)
	assert.lengthOf(tree, 1)
	assert.deepStrictEqual(tree[0]?.cpu, Option.none())
	assert.strictEqual(tree[0]?.memory, 3)
})

it('keeps executable totals for snapshots without instance identities', () => {
	const before = processTrackUsage(reads(1))
	assert.deepStrictEqual(processTrackUsage(reads(44)), before)
	assert.lengthOf(before, 2)
	assert.deepStrictEqual(
		pipe(
			before,
			Array.findFirst(track => track.label.name === 'worker'),
			Option.map(Struct.get('memory'))
		),
		Option.some(5)
	)
})

it('leaves a subtree CPU total unknown until every child has a delta', () => {
	const roots = treeOf(
		Array.map(reads(12), row =>
			Process.make(Struct.assign(row, {cpu: row.pid === 12 ? Option.some(2) : Option.none()}))
		)
	)
	assert.deepStrictEqual(roots[0]?.cpu, Option.none())
	assert.strictEqual(roots[0]?.memory, 10)
})

// The app `web` running `names`, each holding `memory` bytes.
function running(memory: number, ...names: readonly string[]) {
	return InventoryItem.make({
		...service('deslop-web.service', 'user'),
		owned: Option.some(true),
		processes: Option.some(
			Array.map(names, name =>
				ProcessTrack.make({cpu: Option.some(memory), key: `executable:instance:${name}`, label: label(name), memory})
			)
		)
	})
}

it('says what an app runs as finely as it is shown, and keeps the very row while that reads the same', () => {
	const first = steadyRows(workloads([running(300.2e6, 'node'), SERVICE]), HashMap.empty())
	const id = running(1).id
	assert.deepStrictEqual(HashMap.getUnsafe(first, id).programs, [Program.make({count: 1, memory: 300e6, name: 'node'})])
	// The processes stay the same: a change too small to show sends nothing, a larger one does.
	const steady = steadyRows(workloads([running(300.4e6, 'node'), SERVICE]), first)
	assert.isTrue(Array.every(HashMap.toEntries(first), entry => HashMap.getUnsafe(steady, entry[0]) === entry[1]))
	const grown = steadyRows(workloads([running(512e6, 'node'), SERVICE]), steady)
	assert.deepStrictEqual(Array.map(HashMap.getUnsafe(grown, id).programs, Struct.get('memory')), [512e6])
	const forked = HashMap.getUnsafe(steadyRows(workloads([running(1.26e9, 'node', 'git')]), grown), id)
	assert.deepStrictEqual(Array.map(forked.programs, Struct.get('memory')), [1.3e9, 1.3e9])
	// Below a megabyte and from a hundred gigabytes the figure is coarser, and so is what counts as a change.
	for (const pair of [[409_600, 413_696] as const, [101.1e9, 101.2e9] as const]) {
		const held = steadyRows(workloads([running(pair[0], 'node')]), HashMap.empty())
		assert.strictEqual(
			HashMap.getUnsafe(steadyRows(workloads([running(pair[1], 'node')]), held), id),
			HashMap.getUnsafe(held, id)
		)
	}
	// What stands under a row, such as a container's ports, holds no processes either.
	const copied = running(1e6, 'node')
	const row = listRow({exposures: [copied], item: copied, listeners: [copied]})
	assert.isTrue(Array.every([row.item, ...row.exposures, ...row.listeners], found => Option.isNone(found.processes)))
	const failed = steadyRows(workloads([{...running(1.26e9, 'node'), health: 'error'}]), grown)
	assert.strictEqual(HashMap.getUnsafe(failed, id).item.health, 'error')
})

it.effect(
	'sends a changed or gone row alone, and the reader holds the list in order',
	Effect.fnUntraced(function* () {
		const status = {
			host: Option.none<string>(),
			scopeOrigin: Option.none<string>(),
			sources: [],
			time: DateTime.makeUnsafe(0)
		}
		const first = steadyRows(workloads([SERVICE, running(1, 'node'), service('zeta.service', 'user')]), HashMap.empty())
		const second = steadyRows(workloads([SERVICE, {...service('zeta.service', 'user'), health: 'error'}]), first)
		const frames = yield* historyFrames(Stream.make({rows: first, status}, {rows: second, status}), {
			sameStatus: Equal.equals
		}).pipe(Stream.map(packInventory), Stream.runCollect)
		assert.deepStrictEqual(
			Array.map(frames, frame => [Array.map(frame.upsert, row => row.item.name).length, frame.remove]),
			[
				[3, []],
				[1, [running(1).id]]
			]
		)
		assert.deepStrictEqual(
			Array.map(yield* Stream.runCollect(inventoryFrames(Stream.fromIterable(frames))), list =>
				Array.map(list.rows, row => row.item.name)
			),
			[
				['app.service', 'deslop-web.service', 'zeta.service'],
				['zeta.service', 'app.service']
			]
		)
	})
)
