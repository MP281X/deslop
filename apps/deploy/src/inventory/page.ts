import type {Schema} from 'effect'
import {
	Array,
	DateTime,
	Filter,
	HashSet,
	Number,
	Option,
	Order,
	Predicate,
	Record,
	String,
	Struct,
	pipe,
	Result
} from 'effect'

import {EndedRun, ExposureName, HttpsExposure, Job, JobName, ManagedApp, ProcessSummary} from './contract.ts'
import type {AppId, InventoryItem, Snapshot, InventoryCursor, InventoryQuery} from './contract.ts'
import {healthRank, itemOwner, rowOrder, workloadName, workloads} from './shared.ts'
import type {Row} from './shared.ts'

import type {DeployError} from '#machine/contract.ts'
import type {AppStarts} from '#metrics/contract.ts'
import {processTree} from '#processes/shared.ts'
import type {ProcessNode} from '#processes/shared.ts'

function failureOf(item: InventoryItem) {
	if (item.health === 'quiet') return {failure: Option.none<string>(), since: Option.none<DateTime.Utc>()}
	return {
		failure: Option.some(
			Option.match(item.failure, {
				onNone: () => {
					if (item.kind === 'port') return 'listening'
					return item.state
				},
				onSome: stop => stop.reason
			})
		),
		since: Option.flatMap(item.failure, Struct.get('at'))
	}
}

function summaryOf(node: ProcessNode): ProcessSummary {
	return ProcessSummary.make({
		children: pipe(
			node.children,
			Option.liftPredicate(Array.isReadonlyArrayNonEmpty),
			Option.map(children => Array.map(children, summaryOf))
		),
		cpu: Option.map(node.cpu, cpu => Number.round(cpu, 1)),
		mib: Number.round(node.memory / 1024 ** 2, 0),
		name: node.name,
		program: node.program
	})
}

// The newest ends of an app's runs an answer holds; a loop can add hundreds an hour.
const ENDS_SHOWN = 20

const jobOrder = pipe(
	Order.Number,
	Order.mapInput(healthRank),
	Order.combine(Order.mapInput(Option.makeOrder(DateTime.Order), (row: Row) => row.item.next))
)

function processPaths(tree: readonly ProcessSummary[], prefix: string): readonly string[] {
	return Array.flatMap(tree, (node, index) => [
		`${prefix}${index}`,
		...processPaths(Option.getOrElse(node.children, Array.empty), `${prefix}${index}.`)
	])
}

const cursorOrder: Order.Order<InventoryCursor> = Order.Tuple([Order.String, Order.String])

// The page's list its apps and scheduled jobs, the URLs it owns, and only the failures it would mark.
export function inventoryPage(
	snapshot: Snapshot,
	input: Schema.Struct.Type<typeof InventoryQuery.fields> & {
		cursor: Option.Option<InventoryCursor>
		limit: number
		processLimit: number
		processOffset: number
	},
	read: {readonly starts: Result.Result<AppStarts, DeployError>; readonly storage: Readonly<Record<AppId, number>>}
) {
	const starts = Result.getOrElse(read.starts, Array.empty<AppStarts[number]>)
	const app = Option.filter(input.app, String.isNonEmpty)
	const query = Option.getOrUndefined(Option.map(app, String.toLowerCase))
	const onlyFailing = Option.contains(input.failing, true)
	const rows = workloads(snapshot.items)
	const apps = pipe(
		Array.filter(
			rows,
			row =>
				(row.item.kind === 'service' || row.item.kind === 'container') &&
				!Option.contains(row.item.scheduled, true) &&
				(Predicate.isUndefined(query) ||
					Array.some([workloadName(row.item), row.item.name, ...Option.toArray(row.item.unit)], name =>
						String.includes(String.toLowerCase(name), query)
					)) &&
				(!onlyFailing || row.item.health !== 'quiet')
		),
		Array.sort(rowOrder),
		Array.map(row => {
			const reachable = pipe(
				[...row.listeners, ...row.exposures],
				Array.filter(item => !Option.contains(item.address, 'container')),
				Array.map(Struct.get('port')),
				Array.getSomes,
				Array.dedupe,
				Array.sort(Order.Number)
			)
			const url = Option.flatMap(Array.head(row.exposures), Struct.get('url'))
			return ManagedApp.make({
				...failureOf(row.item),
				diskMib: pipe(
					read.storage,
					Record.get(itemOwner(row.item)),
					Option.map(bytes => Number.round(bytes / 1024 ** 2, 0))
				),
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
				processes: pipe(
					row.item.processes,
					Option.filter(processes => Option.isSome(app) && Array.isReadonlyArrayNonEmpty(processes)),
					Option.map(processes => Array.map(processTree(processes), summaryOf))
				),
				state: row.item.state,
				url
			})
		})
	)
	const jobs = pipe(
		Array.filter(
			rows,
			row => Option.contains(row.item.scheduled, true) && (!onlyFailing || row.item.health !== 'quiet')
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
			if (item.kind !== 'exposure' || (onlyFailing && item.health === 'quiet')) return []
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
	const complete = {
		apps,
		errors: pipe(
			snapshot.sources,
			Array.filterMap(
				Filter.fromPredicateOption(source => Option.map(source.error, error => `${source.name}: ${error}`))
			),
			Array.appendAll(
				pipe(
					Result.getFailure(read.starts),
					Option.map(error => `Ended runs: ${error.message}`),
					Option.toArray
				)
			),
			Option.liftPredicate(Array.isReadonlyArrayNonEmpty)
		),
		exposures: Option.liftPredicate(exposures, Array.isReadonlyArrayNonEmpty),
		jobs: Option.liftPredicate(jobs, Array.isReadonlyArrayNonEmpty)
	}
	const list = Option.match(input.app, {
		onNone: () => complete,
		onSome: queryText => {
			const nameFilter = String.toLowerCase(queryText)
			function matchingName(row: {readonly name: string}) {
				return pipe(row.name, String.toLowerCase, String.includes(nameFilter))
			}
			return {
				...complete,
				exposures: pipe(
					complete.exposures,
					Option.map(Array.filter(matchingName)),
					Option.orElseSome(() => [])
				),
				jobs: pipe(
					complete.jobs,
					Option.map(Array.filter(matchingName)),
					Option.orElseSome(() => [])
				)
			}
		}
	})
	const remaining = pipe(
		[
			...Array.map(list.apps, row => ['apps', row.id] satisfies InventoryCursor),
			...pipe(
				list.jobs,
				Option.getOrElse(Array.empty),
				Array.map(row => ['jobs', row.id] satisfies InventoryCursor)
			),
			...pipe(
				list.exposures,
				Option.getOrElse(Array.empty),
				Array.map(row => ['exposures', row.id] satisfies InventoryCursor)
			)
		],
		Array.sort(cursorOrder),
		Array.filter(key => !Option.exists(input.cursor, cursor => Order.isLessThanOrEqualTo(cursorOrder)(key, cursor)))
	)
	const page = Array.take(remaining, input.limit)
	const selected = HashSet.fromIterable(page)
	return {
		apps: pipe(
			list.apps,
			Array.filter(row => HashSet.has(selected, ['apps', row.id])),
			Array.map(row =>
				Option.match(row.processes, {
					onNone: () =>
						Struct.assign(row, {nextProcessOffset: Option.none<number>(), processesOmitted: Option.none<number>()}),
					onSome: processes => {
						const all = processPaths(processes, '')
						const processSelection = pipe(
							all,
							Array.drop(input.processOffset),
							Array.take(input.processLimit),
							Array.flatMap(path =>
								pipe(
									path,
									String.split('.'),
									Array.scan('', (prefix, part) => `${prefix}${part}.`),
									Array.drop(1)
								)
							),
							HashSet.fromIterable
						)
						function visit(tree: readonly ProcessSummary[], prefix: string): readonly ProcessSummary[] {
							return Array.flatMap(tree, (node, index) => {
								const path = `${prefix}${index}`
								if (!HashSet.has(processSelection, `${path}.`)) return []
								const children = visit(Option.getOrElse(node.children, Array.empty), `${path}.`)
								return [
									ProcessSummary.make(
										Struct.assign(node, {children: Option.liftPredicate(children, Array.isReadonlyArrayNonEmpty)})
									)
								]
							})
						}

						return Struct.assign(row, {
							nextProcessOffset: Option.liftPredicate(
								input.processOffset + input.processLimit,
								next => all.length > next
							),
							processes: Option.some(visit(processes, '')),
							processesOmitted: Option.liftPredicate(all.length - HashSet.size(processSelection), count => count > 0)
						})
					}
				})
			)
		),
		errors: list.errors,
		exposures: Option.map(list.exposures, entries =>
			Array.filter(entries, row => HashSet.has(selected, ['exposures', row.id]))
		),
		jobs: Option.map(list.jobs, entries => Array.filter(entries, row => HashSet.has(selected, ['jobs', row.id]))),
		nextCursor: pipe(
			page,
			Array.last,
			Option.filter(() => remaining.length > input.limit)
		)
	}
}
