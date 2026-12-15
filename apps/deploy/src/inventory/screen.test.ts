import {assert, it} from '@effect/vitest'

import {Array, DateTime, HashMap, HashSet, Option, Schema, String, Struct, pipe} from 'effect'

import {AsyncResult} from 'effect/reactivity'

import {Control} from '@deslop/components/model'

import {ExposureName, InventoryItem, InventoryWatch, ItemId, LogFrame, Process, SourceRead, UnitId} from './contract.ts'
import {absenceConfirmed, badgeOf, groupSummary, listItem, rowsOf} from './screen.ts'
import {logLines} from './shared.ts'

import {actionsOf, appDetail, exposeRequest, freePorts, rowMenu, splitAction} from '#app-detail/screen.ts'
import {exposureRows, reachKinds} from '#exposures/screen.ts'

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

function listener(port: number) {
	const address = `127.0.0.1:${port}`
	return InventoryItem.make({
		address: Option.some(address),
		detail: '',
		http: Option.some(true),
		id: ItemId.make(`port:tcp:${address}`),
		kind: 'port',
		name: address,
		port: Option.some(port),
		process: Option.some('app'),
		protocol: Option.some('tcp'),
		state: 'LISTEN',
		url: Option.none()
	})
}

const FIRST = listener(5173)
const SECOND = listener(5174)

function row(...listeners: InventoryItem[]) {
	return {exposures: [], item: SERVICE, listeners}
}

function exposeChoice() {
	const original = row(FIRST, SECOND)
	return pipe(
		rowMenu({admin: true, pending: false}, original, freePorts([original])),
		Option.getOrThrow,
		menu => Array.findFirst(menu.rest, item => item.label === 'Expose port 5173'),
		Option.getOrThrow,
		item => splitAction(item.id)
	)
}

it('keeps an Expose choice on its named listener when free ports reorder', () => {
	const choice = exposeChoice()
	const refreshed = row(SECOND, FIRST)
	const request = exposeRequest(choice.action, refreshed, freePorts([refreshed]))
	assert.strictEqual(choice.id, refreshed.item.id)
	assert.deepStrictEqual(
		Option.map(request, found => ({id: found.id, port: found.port})),
		Option.some({id: FIRST.id, port: FIRST.port})
	)
})

it('does not resolve an Expose choice after its named listener disappears', () => {
	const choice = exposeChoice()
	const refreshed = row(SECOND)
	assert.deepStrictEqual(exposeRequest(choice.action, refreshed, freePorts([refreshed])), Option.none())
})

function socket(address: string, protocol: Option.Option.Value<InventoryItem['protocol']>) {
	return InventoryItem.make({
		address: Option.some(address),
		detail: '',
		http: Option.some(protocol === 'tcp'),
		id: ItemId.make(`port:${protocol}:${address}`),
		kind: 'port',
		name: address,
		port: Option.some(5173),
		process: Option.some('app'),
		protocol: Option.some(protocol),
		state: 'LISTEN',
		url: Option.none()
	})
}

it('shows one port, which its row exposes for an admin, and reaches its proxyable HTTP socket', () => {
	const tcp = socket('127.0.0.1:5173', 'tcp')
	const container = {
		exposures: [],
		item: InventoryItem.make({
			detail: '',
			id: ItemId.make('container:app'),
			kind: 'container',
			name: 'app',
			state: 'running',
			url: Option.none()
		}),
		listeners: [socket('0.0.0.0:5173', 'udp'), socket('100.68.201.107:5173', 'tcp'), tcp]
	}
	const rows = [container]
	const free = freePorts(rows)
	function ports(options: {readonly exposable: boolean}) {
		return Array.filter(
			appDetail(
				container,
				{
					exposable: options.exposable,
					free,
					latest: Option.none(),
					now: DateTime.makeUnsafe(0),
					processesCurrent: true,
					request: Option.none()
				},
				AsyncResult.initial()
			).facts,
			fact => fact.label === 'Port'
		)
	}
	assert.deepStrictEqual(
		Array.map(ports({exposable: false}), fact => [fact.value, Option.isSome(fact.action)]),
		[['5173', false]]
	)
	const action = pipe(
		rowMenu({admin: true, pending: false}, container, free),
		Option.getOrThrow,
		menu => Array.findFirst(menu.rest, item => item.label === 'Expose'),
		Option.getOrThrow,
		item => item.id
	)
	// The row asks for the same Expose the menu does.
	assert.deepStrictEqual(
		Array.map(ports({exposable: true}), fact => [fact.value, fact.action]),
		[['5173 · Not exposed', Option.some(action)]]
	)
	assert.deepStrictEqual(
		Option.map(exposeRequest(splitAction(action).action, container, free), Struct.get('id')),
		Option.some(tcp.id)
	)
})

it('offers Restart in the detail’s More menu, named', () => {
	const owned = {exposures: [], item: {...SERVICE, owned: Option.some(true)}, listeners: []}
	const menu = rowMenu({admin: true, pending: false}, owned, HashMap.empty())
	assert.isTrue(
		Array.some(
			actionsOf(menu),
			action =>
				Control.isAnyOf(['Menu'])(action) && Array.some(action.items, item => splitAction(item.id).action === 'restart')
		)
	)
})

it('offers Public only for a listener whose app has Auth', () => {
	assert.deepStrictEqual(reachKinds(FIRST), ['tailnet'])
	assert.deepStrictEqual(reachKinds({...FIRST, publicHost: Option.some('app.example.com')}), ['tailnet', 'public'])
})

function unit(name: string, health: InventoryItem['health'], memory: number) {
	return InventoryItem.make({
		active: true,
		detail: '',
		health,
		id: ItemId.make(`user:${name}.service`),
		kind: 'service',
		name: UnitId.make(`${name}.service`),
		processes: Option.some([
			Schema.decodeSync(Process)({label: {detail: '', name: 'node'}, memory, name: 'node', parent: 0, pid: 1})
		]),
		scope: Option.some('user'),
		state: 'active',
		url: Option.none()
	})
}

function named(memory: {readonly alpha: number; readonly beta: number}) {
	return Array.map(
		rowsOf(
			AsyncResult.success(
				InventoryWatch.make({
					items: [unit('beta', 'quiet', memory.beta), unit('gamma', 'error', 5), unit('alpha', 'quiet', memory.alpha)],
					scopeOrigin: Option.none<string>(),
					sources: [],
					time: DateTime.makeUnsafe(0)
				})
			)
		),
		found => found.item.name
	)
}

it('lists problems first, then by name, whatever memory each holds', () => {
	const order = ['gamma.service', 'alpha.service', 'beta.service']
	assert.deepStrictEqual(named({alpha: 1, beta: 900}), order)
	assert.deepStrictEqual(named({alpha: 900, beta: 1}), order)
})

it('keeps a log line’s id as newer lines arrive and older ones leave', () => {
	const before = logLines([], LogFrame.make({lines: ['boot', 'ready', 'ready'], revision: 0}))
	const after = Array.drop(logLines(before, LogFrame.make({lines: ['served'], revision: 1})), 1)
	const kept = HashSet.fromIterable(Array.map(before, Struct.get('key')))
	assert.strictEqual(HashSet.size(kept), 3)
	assert.deepStrictEqual(
		Array.map(after, line => HashSet.has(kept, line.key)),
		[true, true, false]
	)
	assert.isEmpty(logLines(after, LogFrame.make({lines: [], revision: 0})))
})

it('only confirms a missing or filtered row after its collector succeeds', () => {
	const filtered = {...SERVICE, active: false, state: 'inactive'}
	const snapshot = InventoryWatch.make({
		items: [filtered],
		scopeOrigin: Option.none<string>(),
		sources: [SourceRead.make({error: Option.none<string>(), name: 'User services'})],
		time: DateTime.makeUnsafe(0)
	})
	assert.isTrue(absenceConfirmed(AsyncResult.success(snapshot), filtered.id))
	assert.isTrue(absenceConfirmed(AsyncResult.success(snapshot), ItemId.make('not-a-route')))
	assert.isFalse(
		absenceConfirmed(
			AsyncResult.success(
				InventoryWatch.make(
					Struct.assign(snapshot, {
						sources: [SourceRead.make({error: Option.some('unreachable'), name: 'User services'})]
					})
				)
			),
			filtered.id
		)
	)
})

it('puts a Restart he sent before recorded starts, and recorded starts before why a service failed', () => {
	const now = DateTime.makeUnsafe('2026-12-13T14:00:00Z')
	const failed = InventoryItem.make({
		...SERVICE,
		failure: Option.some({at: Option.some(DateTime.subtract(now, {minutes: 5})), reason: 'exit 137'}),
		health: 'error'
	})
	const starts = [
		DateTime.subtract(now, {hours: 2}),
		DateTime.subtract(now, {minutes: 40}),
		DateTime.subtract(now, {minutes: 5})
	]
	const sent = badgeOf(failed, now, {request: Option.some('Restarting…'), restarts: starts})
	assert.deepStrictEqual(
		Option.map(sent, found => [found.text, found.tone]),
		Option.some(['Restarting', 'error'])
	)
	const recorded = Option.getOrThrow(badgeOf(failed, now, {request: Option.none(), restarts: starts}))
	assert.strictEqual(recorded.symbol, 'arrow.clockwise')
	assert.isTrue(String.startsWith(recorded.text, '2 · '))
	assert.isTrue(String.endsWith(recorded.label, 'exit 137'))
	const reason = Option.getOrThrow(badgeOf(failed, now, {request: Option.none(), restarts: []}))
	assert.strictEqual(reason.symbol, 'xmark.octagon')
	assert.isTrue(Option.isNone(badgeOf(SERVICE, now, {request: Option.none(), restarts: []})))
	assert.strictEqual(
		Option.getOrThrow(badgeOf(SERVICE, now, {request: Option.none(), restarts: Array.take(starts, 2)})).tone,
		'quiet'
	)
})

// An HTTPS address on port 5173, served unless broken.
function site(name: string, options: {readonly broken?: boolean; readonly public?: boolean}) {
	return InventoryItem.make({
		detail: options.broken === true ? 'Port changed owner' : '',
		health: options.broken === true ? 'error' : 'quiet',
		id: ItemId.make(`exposure:${name}`),
		kind: 'exposure',
		name: ExposureName.make(name),
		port: Option.some(5173),
		publicAccess: Option.some(options.public === true),
		state: 'active',
		url: Option.some(`https://${name}.example.com/`)
	})
}

it('lists every exposure under the service it reaches, who reaches it, or why it is not served, and an unowned one alone', () => {
	const served = site('app', {public: true})
	const broken = site('old', {broken: true})
	const loose = site('docs', {})
	const rows = exposureRows([
		{exposures: [served, broken], item: SERVICE, listeners: []},
		{exposures: [loose], item: loose, listeners: []}
	])
	assert.deepStrictEqual(
		Array.map(rows, found => [found.host, found.line, found.opens, found.state]),
		[
			['app.example.com', Option.some('app'), SERVICE.id, {state: 'healthy', text: 'Public'}],
			['old.example.com', Option.some('app · Port changed owner'), SERVICE.id, {state: 'error', text: 'Tailnet'}],
			['docs.example.com', Option.none(), loose.id, {state: 'healthy', text: 'Tailnet'}]
		]
	)
})

it('keeps a failed job and its reason visible alongside its next run', () => {
	const now = DateTime.makeUnsafe('2026-12-13T14:00:00Z')
	const job = listItem(
		{
			item: InventoryItem.make({
				...SERVICE,
				failure: Option.some({at: Option.none(), reason: 'exit 137'}),
				health: 'error',
				next: Option.some(now),
				scheduled: Option.some(true)
			})
		},
		now,
		[],
		{request: Option.none(), restarts: []}
	)
	assert.deepStrictEqual(
		[job.section, job.status, job.reason, job.title],
		['Jobs', {text: 'Failed', tone: 'error'}, 'exit 137', 'app']
	)
	const summary = groupSummary('Jobs', [job])
	assert.isTrue(summary.attention)
	assert.deepStrictEqual(summary.status, {text: '1 failed', tone: 'error'})
	assert.deepStrictEqual(summary.after, Option.some(job.next.text))
	assert.isTrue(String.startsWith(job.next.text, 'Next '))
})
