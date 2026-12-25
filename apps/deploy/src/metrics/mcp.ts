import {
	Array,
	DateTime,
	Duration,
	Effect,
	Function,
	Number,
	Option,
	Order,
	Record,
	Schema,
	String,
	Struct,
	pipe
} from 'effect'

import {Tool} from 'effect/ai'

import {renderMcp, viewed} from '@deslop/runtime/server/mcp-app'

import {AppResourceUsage, HistoryRange, MachineNow, MetricSummary, ResourceSort, ResourceSummary} from './contract.ts'
import type {AppSample, HistoryRead, Sample} from './contract.ts'
import {Metrics} from './server.ts'
import {mean, meansOf, roundedPercent} from './shared.ts'
import type {Usage} from './shared.ts'
import {resourcesAnswer} from './web.ts'

import {MachineHealth} from '#health/server.ts'
import type {Stand} from '#health/tiles.ts'
import {MACHINE} from '#inventory/contract.ts'
import type {AppId, InventoryItem, ItemId, Snapshot} from '#inventory/contract.ts'
import {Inventory} from '#inventory/server.ts'
import {itemOwner, wordsOf, workloadName} from '#inventory/shared.ts'
import {DeployError} from '#machine/contract.ts'

export const ResourceLimit = pipe(
	Schema.Int.check(Schema.isBetween({maximum: 15, minimum: 1})),
	Schema.withDecodingDefaultTypeKey(Effect.succeed(10))
)

export class ResourceHistoryInput extends Schema.Class<ResourceHistoryInput, {readonly brand: unique symbol}>(
	'deploy/ResourceHistoryInput'
)({
	app: Schema.OptionFromOptionalKey(
		Schema.String.annotate({description: 'A substring of an app or unit name to focus the read on matching apps.'})
	),
	limit: ResourceLimit.pipe(Schema.annotateEncoded({description: 'Maximum number of apps to return (1-15).'})),
	minutes: pipe(HistoryRange, Schema.withDecodingDefaultTypeKey(Effect.succeed(Duration.minutes(60)))),
	sort: pipe(
		ResourceSort,
		Schema.withDecodingDefaultTypeKey(Effect.succeed('memory' as const)),
		Schema.annotateEncoded({description: 'Rank apps by window mean cpu or memory.'})
	)
}) {}

function summaryOf(samples: readonly Sample[], read: (sample: Sample) => Option.Option<number>) {
	const values = Array.getSomes(Array.map(samples, sample => Option.map(read(sample), roundedPercent)))
	const sorted = Array.sort(values, Order.Number)
	return MetricSummary.make({
		// The newest reading, even when the newest slot has none.
		last: Array.last(values),
		max: Array.last(sorted),
		mean: Option.map(mean(samples, read), roundedPercent),
		min: Array.head(sorted),
		samples: values.length
	})
}

function gib(bytes: number) {
	return Number.round(bytes / 1024 ** 3, 1)
}

function mib(bytes: number) {
	return Number.round(bytes / 1024 ** 2, 0)
}

type RankedApp = Usage & {readonly id: AppId; readonly name: string; readonly words: readonly string[]}

// The heaviest first, one never read last.
function byUse(measure: ResourceSort) {
	return Order.mapInput(Order.flip(Option.makeOrder(Order.Number)), (app: RankedApp) => app[measure])
}

const byName = pipe(
	Order.String,
	Order.mapInput((app: RankedApp) => String.toLowerCase(app.name)),
	Order.combine(Order.mapInput(Order.String, (app: RankedApp) => app.id))
)
const ORDERS = {
	cpu: Order.combineAll([byUse('cpu'), byUse('memory'), byName]),
	memory: Order.combineAll([byUse('memory'), byUse('cpu'), byName])
} satisfies Record<ResourceSort, Order.Order<RankedApp>>

// An app as the page names it, with the words it is found by. One no longer on the machine has the unit or container its id names.
function namesOf(id: AppId, item: Option.Option<InventoryItem>) {
	const unit = String.replace(id, /^service:[a-z]+:|^container:/u, '')
	const name = String.startsWith(id, 'container:')
		? `container ${unit}`
		: String.replaceAll(unit, /^deslop-|\.service$/gu, '')
	return Option.match(item, {
		onNone: () => ({name, words: Array.map([name, unit], String.toLowerCase)}),
		onSome: known => ({name: workloadName(known), words: wordsOf(known)})
	})
}

// Focused window summary for agents: window-weighted app CPU/RAM means and peaks, optional app filter and explicit ranking and limit.
export function focusedResourceHistory(
	value: {readonly history: HistoryRead; readonly snapshot: Snapshot},
	input: ResourceHistoryInput
) {
	const known = Record.fromIterableBy(value.snapshot.items, itemOwner)
	const samples = Array.getSomes(value.history.slots)
	const latest = Array.last(samples)
	const storageTotal = Option.liftPredicate(
		Number.sumAll(Array.map(value.history.disks, Struct.get('total'))),
		Number.isGreaterThan(0)
	)
	const query = String.toLowerCase(Option.getOrElse(input.app, Function.constant('')))
	const readings = pipe(
		samples,
		Array.flatMap(sample => Option.getOrElse(sample.apps, Array.empty<AppSample>)),
		Array.groupBy(Struct.get('id'))
	)
	const apps = pipe(
		Record.collect(meansOf(samples).apps, (id, usage) => ({...usage, ...namesOf(id, Record.get(known, id)), id})),
		Array.filter(app => Array.some(app.words, String.includes(query))),
		Array.sort(ORDERS[input.sort]),
		Array.take(input.limit),
		Array.map(app => {
			const read = readings[app.id] ?? []
			return AppResourceUsage.make({
				cpu: Option.map(app.cpu, roundedPercent),
				cpuMax: pipe(
					Array.getSomes(Array.map(read, Struct.get('cpu'))),
					Array.sort(Order.Number),
					Array.last,
					Option.map(roundedPercent)
				),
				mib: mib(Option.getOrElse(app.memory, Function.constant(0))),
				mibMax: pipe(read, Array.map(Struct.get('memory')), Array.reduce(0, Number.max), mib),
				name: app.name
			})
		})
	)

	return ResourceSummary.make({
		app: Option.filter(input.app, String.isNonEmpty),
		apps,
		cpuPct: summaryOf(samples, Struct.get('cpu')),
		diskPct: summaryOf(samples, point =>
			Option.zipWith(point.storageUsed, storageTotal, (used, total) => (used / total) * 100)
		),
		error: value.history.error,
		from: DateTime.subtractDuration(value.history.time, input.minutes),
		host: value.snapshot.host,
		memoryPct: summaryOf(samples, point => Option.some((point.memoryUsed / point.memoryTotal) * 100)),
		minutes: input.minutes,
		now: Option.map(latest, point =>
			MachineNow.make({
				cpuPct: pipe(
					value.history.latestCpu,
					Option.orElse(() => point.cpu),
					Option.map(roundedPercent)
				),
				diskGiB: Option.map(point.storageUsed, gib),
				diskTotalGiB: Option.map(storageTotal, gib),
				load: Option.liftPredicate(value.history.load, Array.isReadonlyArrayNonEmpty),
				memoryGiB: gib(point.memoryUsed),
				memoryTotalGiB: gib(point.memoryTotal)
			})
		),
		sort: input.sort,
		stale: Option.liftPredicate(true as const, () => value.history.stale)
	})
}

// A helper's own tile stands after the one that holds it.
function tileOf(stands: readonly Stand[], id: ItemId) {
	return pipe(
		stands,
		Array.findLast(stand => Array.contains(stand.items, id)),
		Option.map(Struct.get('tile'))
	)
}

const readResourceHistory = Tool.make('read_resource_history', {
	description:
		'The machine’s capacity and min/mean/max/last CPU, RAM and disk percentages over minutes (default 60), and the mean and peak CPU and RAM of the apps that used the most; disk is the machine’s alone.',
	failure: DeployError,
	parameters: ResourceHistoryInput,
	success: ResourceSummary
})
	.annotate(Tool.Readonly, true)
	.annotate(Tool.Strict, true)

export const metricsTools = viewed(readResourceHistory, {title: 'Deploy resources'})

export const metricsToolHandlers = metricsTools.toLayer(
	Effect.gen(function* () {
		const health = yield* MachineHealth
		const inventory = yield* Inventory
		const metrics = yield* Metrics
		return metricsTools.of({
			read_resource_history: input =>
				Effect.zipWith(
					metrics.read(input.minutes),
					inventory.snapshot,
					(history, snapshot) => focusedResourceHistory({history, snapshot}, input),
					{concurrent: true}
				),
			// The page's own tiles of what the model was given, over the window it read.
			read_resource_history_view: Effect.fnUntraced(function* (input) {
				const [snapshot, stands] = yield* Effect.all([inventory.snapshot, health.newestOver(input.result.minutes)], {
					concurrency: 'unbounded'
				})
				const apps = Array.map(snapshot.items, item => ({
					name: workloadName(item),
					tile: tileOf(stands, item.id),
					words: wordsOf(item)
				}))
				return yield* renderMcp(h => resourcesAnswer(h, input.result, {apps, machine: tileOf(stands, MACHINE)}))
			})
		})
	})
)
