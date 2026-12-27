import {Array, DateTime, Filter, Option, Order, String, Struct, pipe, Result} from 'effect'

import {appTitle} from '@deslop/components/components'

import {AppList, EndedRun, Job, ManagedApp} from './contract.ts'
import type {AppStarts, Snapshot} from './contract.ts'
import type {HeldPort} from './listeners.ts'
import {healthRank, rowOrder, workloadName, wordsOf} from './shared.ts'

import type {Verdict} from '#health/trouble.ts'
import type {DeployError} from '#machine/contract.ts'

function status(row: Verdict) {
	return {
		failure: row.stale && Option.isNone(row.trouble) ? Option.none<string>() : row.failure,
		running: row.running,
		since: pipe(
			row.trouble,
			Option.map(Struct.get('since')),
			Option.orElse(() => Option.map(row.crashes, found => found.newest.at))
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
	read: {
		readonly onlyFailing: boolean
		readonly ports: Result.Result<readonly HeldPort[], DeployError>
		readonly query: string
		readonly rows: readonly Verdict[]
		readonly starts: AppStarts
	}
) {
	const held = Result.getOrElse(read.ports, Array.empty<HeldPort>)
	const [scheduled, running] = pipe(
		read.rows,
		Array.filter(
			row =>
				Array.some(wordsOf(row.item), String.includes(read.query)) &&
				(!read.onlyFailing || Option.isSome(row.failure) || row.stale)
		),
		Array.partition(Filter.fromPredicate(row => row.item.scheduled))
	)
	const apps = pipe(
		running,
		Array.sort(rowOrder),
		Array.map(row => {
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
				...status(row),
				ended: pipe(
					read.starts,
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
				installed: Option.map(row.release, Struct.get('at')),
				name: workloadName(row.item),
				ports: Option.liftPredicate(reachable, Array.isReadonlyArrayNonEmpty),
				started: row.item.started,
				state: row.item.stale ? 'unknown' : row.item.state,
				url: Option.map(row.site, Struct.get('url')),
				version: Option.map(row.release, Struct.get('version'))
			})
		})
	)
	const jobs = pipe(
		scheduled,
		Array.sort(jobOrder),
		Array.map(row => Job.make({...status(row), id: row.item.id, name: workloadName(row.item), next: row.item.next}))
	)
	// Every exposure the machine owns, whether or not an app row shows it, so remove_exposure can find it by name.
	const exposures = pipe(
		snapshot.exposures,
		Array.filter(
			site =>
				Array.some([site.name, appTitle(site.name)], name => String.includes(String.toLowerCase(name), read.query)) &&
				(!read.onlyFailing || Option.isSome(site.failure))
		),
		Array.sortWith(Struct.get('url'), Order.String)
	)
	return AppList.make({
		apps,
		errors: pipe(
			snapshot.errors,
			Array.appendAll(
				pipe(
					read.ports,
					Result.getFailure,
					Option.map(error => `Listening ports: ${error.message}`),
					Option.toArray
				)
			),
			Option.liftPredicate(Array.isReadonlyArrayNonEmpty)
		),
		exposures: Option.liftPredicate(exposures, Array.isReadonlyArrayNonEmpty),
		jobs: Option.liftPredicate(jobs, Array.isReadonlyArrayNonEmpty)
	})
}
