import {Array, Boolean, DateTime, Filter, Function, HashSet, Number, Option, Order, String, Struct, pipe} from 'effect'

import {ExposureName, JobName} from './contract.ts'
import type {
	HttpsExposure,
	InventoryItem,
	Job,
	ProcessSummary,
	Snapshot,
	AppList,
	InventoryCursor,
	InventoryQuery,
	ManagedApp
} from './contract.ts'
import {healthRank, important, rowUsageOrder, workloadName, workloads} from './shared.ts'
import type {Row} from './shared.ts'

import {processTree} from '#processes/shared.ts'
import type {ProcessNode} from '#processes/shared.ts'

function failureOf(item: InventoryItem) {
	if (item.health === 'quiet') return {failure: Option.none<string>(), since: Option.none<DateTime.Utc>()}
	return {
		failure: Option.some(
			Option.match(item.failure, {
				onNone: () => {
					if (item.kind === 'port') return 'listening'
					if (item.kind === 'exposure' && Option.contains(item.owned, true)) return 'configured'
					if (item.kind === 'exposure' && Option.contains(item.publicAccess, true)) return 'public permission'
					return item.state
				},
				onSome: stop => stop.reason
			})
		),
		since: Option.flatMap(item.failure, failure => failure.at)
	}
}

function summaryOf(node: ProcessNode): ProcessSummary {
	return {
		children: pipe(
			node.children,
			Option.liftPredicate(Array.isReadonlyArrayNonEmpty),
			Option.map(children => Array.map(children, summaryOf))
		),
		cpu: Option.map(node.cpu, cpu => Number.round(cpu, 1)),
		detail: Option.liftPredicate(node.label.detail, String.isNonEmpty),
		mib: Number.round(node.memory / 1024 ** 2, 0),
		name: node.label.name
	}
}

const appOrder = pipe(Order.Number, Order.mapInput(healthRank), Order.combine(rowUsageOrder))

const jobOrder = pipe(
	Order.Number,
	Order.mapInput(healthRank),
	Order.combine(Order.mapInput(Option.makeOrder(DateTime.Order), (row: Row) => row.item.next))
)

// The page's list as compact JSON: its apps and scheduled jobs, the URLs it owns or can reach, and only the failures it would mark.
function processPaths(tree: readonly ProcessSummary[], prefix: string): readonly string[] {
	return Array.flatMap(tree, (node, index) => [
		`${prefix}${index}`,
		...processPaths(Option.getOrElse(node.children, Array.empty), `${prefix}${index}.`)
	])
}

const cursorOrder: Order.Order<InventoryCursor> = Order.Tuple([Order.String, Order.String])

export function inventoryPage(
	snapshot: Snapshot,
	input: InventoryQuery & {
		cursor: Option.Option<InventoryCursor>
		limit: number
		processLimit: number
		processOffset: number
	}
) {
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
				(query === undefined ||
					Array.some([workloadName(row.item), row.item.name, ...Option.toArray(row.item.unit)], name =>
						String.includes(String.toLowerCase(name), query)
					)) &&
				(!onlyFailing || row.item.health !== 'quiet')
		),
		Array.sort(appOrder),
		Array.map(row => {
			const reachable = pipe(
				[...row.listeners, ...row.exposures],
				Array.filter(item => !Option.contains(item.address, 'container')),
				Array.map(item => item.port),
				Array.getSomes,
				Array.dedupe,
				Array.sort(Order.Number)
			)
			const url = Option.flatMap(Array.head(row.exposures), exposure => exposure.url)
			return {
				...failureOf(row.item),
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
			} satisfies ManagedApp
		})
	)
	const jobs = pipe(
		Array.filter(
			rows,
			row => Option.contains(row.item.scheduled, true) && (!onlyFailing || row.item.health !== 'quiet')
		),
		Array.sort(jobOrder),
		Array.map(
			row =>
				({
					...failureOf(row.item),
					id: row.item.id,
					name: JobName.make(workloadName(row.item)),
					next: row.item.next,
					running: row.item.running
				}) satisfies Job
		)
	)
	// Every exposure the machine owns or opens to the public, whether or not an app row shows it, so remove_exposure can find it by name.
	const exposures = pipe(
		snapshot.items,
		Array.flatMap(item => {
			if (item.kind !== 'exposure' || (onlyFailing && item.health === 'quiet') || !important(item)) return []
			return Option.toArray(
				Option.map(
					item.url,
					url =>
						({
							access: pipe(
								item.publicAccess,
								Option.contains(true),
								Boolean.match({
									onFalse: Function.constant('tailnet' as const),
									onTrue: Function.constant('public' as const)
								})
							),
							failure: failureOf(item).failure,
							id: item.id,
							name: ExposureName.make(item.name),
							port: item.port,
							url
						}) satisfies HttpsExposure
				)
			)
		}),
		Array.sort(Order.mapInput(Order.String, (exposure: HttpsExposure) => exposure.url))
	)
	const complete = {
		apps,
		errors: pipe(
			snapshot.sources,
			Array.filterMap(
				Filter.fromPredicateOption(source => Option.map(source.error, error => `${source.name}: ${error}`))
			),
			Option.liftPredicate(Array.isReadonlyArrayNonEmpty)
		),
		exposures: Option.liftPredicate(exposures, Array.isReadonlyArrayNonEmpty),
		jobs: Option.liftPredicate(jobs, Array.isReadonlyArrayNonEmpty)
	} satisfies AppList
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
					onNone: () => ({...row, nextProcessOffset: Option.none<number>(), processesOmitted: Option.none<number>()}),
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
									{
										...Struct.omit(node, ['children']),
										children: Option.liftPredicate(children, Array.isReadonlyArrayNonEmpty)
									}
								]
							})
						}

						const result = {
							nextProcessOffset: Option.liftPredicate(
								input.processOffset + input.processLimit,
								next => all.length > next
							),
							processes: visit(processes, ''),
							processesOmitted: Option.liftPredicate(all.length - HashSet.size(processSelection), count => count > 0)
						}
						return {...row, ...result, processes: Option.some(result.processes)}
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
