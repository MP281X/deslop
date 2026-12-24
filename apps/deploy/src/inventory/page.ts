import type {Schema} from 'effect'
import {Array, DateTime, Filter, Function, Option, Order, String, Struct, pipe, Result} from 'effect'

import {AppList, EndedRun, ExposureName, HttpsExposure, Job, JobName, ManagedApp} from './contract.ts'
import type {InventoryItem, InventoryQuery, Snapshot} from './contract.ts'
import type {HeldPort} from './listeners.ts'
import {healthRank, itemOwner, rowOrder, workloadName, workloads} from './shared.ts'

import type {DeployError} from '#machine/contract.ts'
import type {AppStarts} from '#metrics/contract.ts'

function failureOf(item: InventoryItem) {
	if (item.health === 'quiet') return {failure: Option.none<string>(), since: Option.none<DateTime.Utc>()}
	return {
		failure: Option.some(Option.match(item.failure, {onNone: () => item.state, onSome: stop => stop.reason})),
		since: Option.flatMap(item.failure, Struct.get('at'))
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
		readonly starts: Result.Result<AppStarts, DeployError>
	}
) {
	const held = Result.getOrElse(read.ports, Array.empty<HeldPort>)
	const starts = Result.getOrElse(read.starts, Array.empty<AppStarts[number]>)
	const query = String.toLowerCase(Option.getOrElse(input.app, Function.constant('')))
	function named(...names: readonly string[]) {
		return Array.some(names, name => String.includes(String.toLowerCase(name), query))
	}
	const onlyFailing = Option.contains(input.failing, true)
	const rows = workloads(snapshot.items)
	const apps = pipe(
		Array.filter(
			rows,
			row =>
				!Option.contains(row.item.scheduled, true) &&
				named(workloadName(row.item), row.item.name) &&
				(!onlyFailing || row.item.health !== 'quiet')
		),
		Array.sort(rowOrder),
		Array.map(row => {
			const reachable = pipe(
				held,
				Array.filter(holder => holder.service === row.item.id),
				Array.map(Struct.get('port')),
				Array.appendAll(row.item.ports),
				// A public app keeps its port while it is down.
				Array.appendAll(Array.getSomes(Array.map(row.exposures, Struct.get('port')))),
				Array.dedupe,
				Array.sort(Order.Number)
			)
			const url = Option.flatMap(Array.head(row.exposures), Struct.get('url'))
			return ManagedApp.make({
				...failureOf(row.item),
				ended: pipe(
					starts,
					Array.findFirst(found => found.id === itemOwner(row.item)),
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
				name: workloadName(row.item),
				ports: Option.liftPredicate(reachable, Array.isReadonlyArrayNonEmpty),
				state: row.item.state,
				url
			})
		})
	)
	const jobs = pipe(
		Array.filter(
			rows,
			row =>
				Option.contains(row.item.scheduled, true) &&
				named(workloadName(row.item)) &&
				(!onlyFailing || row.item.health !== 'quiet')
		),
		Array.sort(jobOrder),
		Array.map(row =>
			Job.make({
				...failureOf(row.item),
				id: row.item.id,
				name: JobName.make(workloadName(row.item)),
				next: row.item.next,
				running: row.item.running
			})
		)
	)
	// Every exposure the machine owns, whether or not an app row shows it, so remove_exposure can find it by name.
	const exposures = pipe(
		snapshot.items,
		Array.flatMap(item => {
			if (item.kind !== 'exposure' || !named(item.name) || (onlyFailing && item.health === 'quiet')) return []
			return Option.toArray(
				Option.map(item.url, url =>
					HttpsExposure.make({
						failure: failureOf(item).failure,
						id: item.id,
						name: ExposureName.make(item.name),
						port: item.port,
						url
					})
				)
			)
		}),
		Array.sortWith(Struct.get('url'), Order.String)
	)
	return AppList.make({
		apps,
		errors: pipe(
			snapshot.sources,
			Array.filterMap(
				Filter.fromPredicateOption(source => Option.map(source.error, error => `${source.name}: ${error}`))
			),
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
