import type {Schema} from 'effect'
import {Array, DateTime, Filter, Function, HashMap, Option, Order, Record, String, Struct, pipe, Result} from 'effect'

import {appTitle} from '@deslop/components/components'

import {AppList, EndedRun, Job, ManagedApp} from './contract.ts'
import type {AppStarts, InventoryItem, InventoryQuery, ItemId, Snapshot} from './contract.ts'
import type {HeldPort} from './listeners.ts'
import {healthRank, rowOrder, wordsOf, workloadName, workloads} from './shared.ts'

import type {Reads} from '#health/tiles.ts'
import type {Trouble} from '#health/trouble.ts'
import type {DeployError} from '#machine/contract.ts'

function failureOf(item: InventoryItem, troubles: HashMap.HashMap<ItemId, Trouble>) {
	const trouble = HashMap.get(troubles, item.id)
	return {
		failure: pipe(
			item.failure,
			Option.map(Struct.get('reason')),
			Option.orElse(() => Option.map(trouble, Struct.get('reason'))),
			Option.orElse(() => Option.liftPredicate(item.state, () => item.failed))
		),
		since: pipe(
			item.failure,
			Option.flatMap(Struct.get('at')),
			Option.orElse(() => Option.map(trouble, Struct.get('since')))
		)
	}
}

// The newest ends of an app's runs an answer holds; a loop can add hundreds an hour.
const ENDS_SHOWN = 20

const jobOrder = pipe(
	Order.Number,
	Order.mapInput(healthRank),
	Order.combine(Order.mapInput(Option.makeOrder(DateTime.Order), row => row.item.next))
)

// The page's list its apps and scheduled jobs, the URLs it owns, and only the failures it would mark.
export function inventoryPage(
	snapshot: Snapshot,
	input: Schema.Struct.Type<typeof InventoryQuery.fields>,
	read: {
		readonly ports: Result.Result<readonly HeldPort[], DeployError>
		readonly releases: Reads['releases']
		readonly starts: Result.Result<AppStarts, DeployError>
		readonly troubles: HashMap.HashMap<ItemId, Trouble>
	}
) {
	const held = Result.getOrElse(read.ports, Array.empty<HeldPort>)
	const starts = Result.getOrElse(read.starts, Array.empty<AppStarts[number]>)
	const query = String.toLowerCase(Option.getOrElse(input.app, Function.constant('')))
	const onlyFailing = Option.contains(input.failing, true)
	const [scheduled, running] = pipe(
		workloads(snapshot),
		Array.filter(
			row =>
				Array.some(wordsOf(row.item), String.includes(query)) &&
				(!onlyFailing || row.item.failed || HashMap.has(read.troubles, row.item.id))
		),
		Array.partition(Filter.fromPredicate(row => row.item.scheduled))
	)
	const apps = pipe(
		running,
		Array.sort(rowOrder),
		Array.map(row => {
			const release = Option.flatMap(row.item.app, app => Record.get(read.releases, app))
			const reachable = pipe(
				held,
				Array.filter(holder => holder.service === row.item.id),
				Array.map(Struct.get('port')),
				Array.appendAll(row.item.ports),
				// A public app keeps its port while it is down.
				Array.appendAll(Option.toArray(Option.map(row.site, Struct.get('port')))),
				Array.dedupe,
				Array.sort(Order.Number)
			)
			return ManagedApp.make({
				...failureOf(row.item, read.troubles),
				ended: pipe(
					starts,
					Array.findFirst(found => Option.contains(row.item.app, found.app)),
					Option.filter(found => Array.isReadonlyArrayNonEmpty(found.stops)),
					Option.map(found =>
						pipe(
							found.stops,
							Array.take(ENDS_SHOWN),
							Array.map(stop => EndedRun.of(stop))
						)
					)
				),
				id: row.item.id,
				installed: Option.map(release, Struct.get('at')),
				name: workloadName(row.item),
				ports: Option.liftPredicate(reachable, Array.isReadonlyArrayNonEmpty),
				started: row.item.started,
				state: row.item.state,
				url: Option.map(row.site, Struct.get('url')),
				version: Option.map(release, Struct.get('version'))
			})
		})
	)
	const jobs = pipe(
		scheduled,
		Array.sort(jobOrder),
		Array.map(row =>
			Job.make({
				...failureOf(row.item, read.troubles),
				id: row.item.id,
				name: workloadName(row.item),
				next: row.item.next,
				running: row.item.running
			})
		)
	)
	// Every exposure the machine owns, whether or not an app row shows it, so remove_exposure can find it by name.
	const exposures = pipe(
		snapshot.exposures,
		Array.filter(
			site =>
				Array.some([site.name, appTitle(site.name)], name => String.includes(String.toLowerCase(name), query)) &&
				(!onlyFailing || Option.isSome(site.failure))
		),
		Array.sortWith(Struct.get('url'), Order.String)
	)
	return AppList.make({
		apps,
		errors: pipe(
			snapshot.errors,
			Array.appendAll(
				Array.getSomes([
					Option.map(Result.getFailure(read.ports), error => `Listening ports: ${error.message}`),
					Option.map(Result.getFailure(read.starts), error => `Ended runs: ${error.message}`)
				])
			),
			Option.liftPredicate(Array.isReadonlyArrayNonEmpty)
		),
		exposures: Option.liftPredicate(exposures, Array.isReadonlyArrayNonEmpty),
		jobs: Option.liftPredicate(jobs, Array.isReadonlyArrayNonEmpty)
	})
}
