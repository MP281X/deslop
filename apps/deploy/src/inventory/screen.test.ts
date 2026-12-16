import {assert, it} from '@effect/vitest'

import {Array, DateTime, Option, Schema, String, Struct, pipe} from 'effect'

import {AsyncResult} from 'effect/reactivity'

import {
	ExposureName,
	InventoryItem,
	InventoryWatch,
	ItemId,
	PortItem,
	ProcessTrack,
	ProcessLabel,
	SourceRead,
	UnitId
} from './contract.ts'
import {absenceConfirmed, badgeOf, listItem, rowsOf} from './screen.ts'

import {LIVE, ProcessPick, appDetail, processSection} from '#app-detail/screen.ts'
import {exposureRows} from '#exposures/screen.ts'
import {AppHour, ProcessDays, ProcessHistory, ProcessUsage} from '#metrics/contract.ts'
import {processKey} from '#metrics/shared.ts'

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

function socket(address: string, protocol: Option.Option.Value<InventoryItem['protocol']>) {
	return PortItem.make({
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

// The Port facts of a container listening on 5173 over UDP, its tailnet address and loopback, with the exposures given.
function portFacts(exposures: readonly InventoryItem[]) {
	const container = {
		exposures: [...exposures],
		item: InventoryItem.make({
			detail: '',
			id: ItemId.make('container:app'),
			kind: 'container',
			name: 'app',
			state: 'running',
			url: Option.none()
		}),
		listeners: [socket('0.0.0.0:5173', 'udp'), socket('100.68.201.107:5173', 'tcp'), socket('127.0.0.1:5173', 'tcp')]
	}
	return pipe(
		appDetail(
			container,
			{latest: Option.none(), now: DateTime.makeUnsafe(0), processesCurrent: true},
			AsyncResult.initial(),
			AsyncResult.initial()
		).facts,
		Array.filter(fact => fact.label === 'Port'),
		Array.map(Struct.get('value'))
	)
}

it('shows one port per number, and who reaches it once exposed', () => {
	assert.deepStrictEqual(portFacts([]), ['5173'])
	assert.deepStrictEqual(portFacts([site('app', {public: true})]), ['5173 · Public'])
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
			Schema.decodeSync(ProcessTrack)({key: 'executable:node', label: {detail: '', name: 'node'}, memory})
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

it('puts recorded starts before why a service failed', () => {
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
	const recorded = Option.getOrThrow(badgeOf(failed, now, starts))
	assert.strictEqual(recorded.symbol, 'arrow.clockwise')
	assert.isTrue(String.startsWith(recorded.text, '2 · '))
	assert.isTrue(String.endsWith(recorded.label, 'exit 137'))
	const reason = Option.getOrThrow(badgeOf(failed, now, []))
	assert.strictEqual(reason.symbol, 'xmark.octagon')
	assert.isTrue(Option.isNone(badgeOf(SERVICE, now, [])))
	assert.strictEqual(Option.getOrThrow(badgeOf(SERVICE, now, Array.take(starts, 2))).tone, 'quiet')
})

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

it('uses only an available web address for a preview, preserving its port and path', () => {
	const now = DateTime.makeUnsafe(0)
	const item = InventoryItem.make({...SERVICE, kind: 'service', name: UnitId.make('preview-one.service')})
	const url = 'https://worker.example.com:23456/review/'
	const linked = site('preview', {})
	const exposures = [
		InventoryItem.make({...linked, url: Option.none()}),
		InventoryItem.make({...linked, url: Option.some('file:///tmp/')}),
		InventoryItem.make({...linked, url: Option.some(url)})
	]
	const preview = listItem({exposures, item}, now, [])
	assert.strictEqual(preview.page, 'previews')
	assert.strictEqual(preview.previewUrl, url)
	assert.isUndefined(listItem({exposures: [], item}, now, []).previewUrl)
	assert.isUndefined(listItem({exposures, item: SERVICE}, now, []).previewUrl)
})

it('uses only reported job times and preserves failures when the timer has no next start', () => {
	const now = DateTime.makeUnsafe(0)
	const item = InventoryItem.make({...SERVICE, active: false, scheduled: Option.some(true), state: 'inactive'})
	assert.strictEqual(listItem({exposures: [], item}, now, []).trailing, '—')
	const scheduled = InventoryItem.make({...item, next: Option.some(DateTime.add(now, {hours: 1})), running: false})
	const running = InventoryItem.make({...scheduled, active: true, running: true, state: 'running'})
	assert.isTrue(String.startsWith(listItem({exposures: [], item: scheduled}, now, []).trailing, 'Next '))
	assert.strictEqual(listItem({exposures: [], item: running}, now, []).trailing, 'Running')
	const failed = InventoryItem.make({...item, health: 'error'})
	assert.strictEqual(listItem({exposures: [], item: failed}, now, []).trailing, 'Failed')
})

it('keeps a failed job and its reason visible alongside its next run', () => {
	const now = DateTime.makeUnsafe('2026-12-13T14:00:00Z')
	const job = listItem(
		{
			exposures: [],
			item: InventoryItem.make({
				...SERVICE,
				failure: Option.some({at: Option.none(), reason: 'exit 137'}),
				health: 'error',
				next: Option.some(now),
				scheduled: Option.some(true)
			})
		},
		now,
		[]
	)
	assert.deepStrictEqual(
		[job.page, job.status, job.reason, job.title],
		['jobs', {text: 'Failed', tone: 'error'}, 'exit 137', 'app']
	)
	assert.isTrue(String.startsWith(job.next.text, 'Next '))
})

// A processes section as it reads: its title, each row's figures, and its note.
function sectionText(section: ReturnType<typeof processSection>) {
	return [section.title, Array.map(section.rows, Struct.get('value')), Option.getOrUndefined(section.note)]
}

it('keeps live, minute and four-hour process readings distinct, including pending and empty selections', () => {
	const at = DateTime.makeUnsafe(3_600_000)
	const label = ProcessLabel.make({detail: '', name: 'node'})
	const hour = AppHour.make({
		processError: Option.none(),
		processes: [
			ProcessHistory.make({
				key: processKey(label),
				label,
				samples: [ProcessUsage.make({cpu: Option.some(3), memory: 7e6, time: DateTime.subtract(at, {seconds: 90})})]
			})
		],
		restartError: Option.none(),
		restartPending: false,
		restarts: [],
		time: at
	})
	const row = {exposures: [], item: {...unit('app', 'quiet', 50e6), owned: Option.some(true)}, listeners: []}
	const context = {latest: Option.none(), now: at, processesCurrent: true}
	const days = ProcessDays.make({
		slots: [[7, [ProcessTrack.make({cpu: Option.some(9), key: processKey(label), label, memory: 21e6})]]]
	})
	const loaded = appDetail(row, context, AsyncResult.success(hour), AsyncResult.success(days))
	const slot = ProcessPick.cases.Slot.make({
		end: DateTime.subtract(at, {seconds: 60}),
		label: '00:59',
		start: DateTime.subtract(at, {seconds: 120})
	})
	assert.deepStrictEqual(sectionText(processSection(loaded, LIVE)), [
		'1 active · CPU / RAM',
		['— · 50\u00a0MB'],
		undefined
	])
	assert.deepStrictEqual(sectionText(processSection(loaded, slot)), [
		'00:59 · Avg CPU / RAM',
		['3\u00a0% · 7\u00a0MB'],
		undefined
	])
	assert.deepStrictEqual(
		sectionText(processSection(loaded, ProcessPick.cases.Slot.make({...slot, end: at, start: slot.end}))),
		['Processes · 00:59', [], 'No process readings']
	)
	assert.deepStrictEqual(
		sectionText(processSection(appDetail(row, context, AsyncResult.initial(), AsyncResult.initial()), slot)),
		['Processes · 00:59', [], 'Reading…']
	)
	const day = ProcessPick.cases.Day.make({label: '11 Dec 08:00–12:00', slot: 7})
	assert.deepStrictEqual(sectionText(processSection(loaded, day)), [
		'11 Dec 08:00–12:00 · Avg CPU / RAM',
		['9\u00a0% · 21\u00a0MB'],
		undefined
	])
	assert.deepStrictEqual(sectionText(processSection(loaded, {...day, slot: 8})), [
		'Processes · 11 Dec 08:00–12:00',
		[],
		'No process readings'
	])
	assert.deepStrictEqual(sectionText(processSection({...loaded, processDays: AsyncResult.initial()}, day)), [
		'Processes · 11 Dec 08:00–12:00',
		[],
		'Reading…'
	])
})
