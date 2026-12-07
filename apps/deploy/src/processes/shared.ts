import {Array, Boolean, Filter, Function, MutableHashSet, Number, Option, Order, Record, String, pipe} from 'effect'

import {AppId} from '#inventory/contract.ts'
import type {InventoryItem, Process, ProcessId, ProcessLabel} from '#inventory/contract.ts'
import {itemOwner} from '#inventory/shared.ts'

// The live tree's figures are per process; the summary's figures include the subtree.
export type ProcessNode = {
	children: readonly ProcessNode[]
	cpu: Option.Option<number>
	label: ProcessLabel
	memory: number
	pid: ProcessId
	small: boolean
}

function usage(nodes: readonly ProcessNode[]) {
	return {
		cpu: pipe(
			nodes,
			Array.map(node => node.cpu),
			Array.getSomes,
			Array.match({onEmpty: () => Option.none(), onNonEmpty: values => Option.some(Number.sumAll(values))})
		),
		memory: Number.sumAll(Array.map(nodes, node => node.memory))
	}
}

const byUsage = pipe(
	Order.flip(Order.Number),
	Order.mapInput((node: ProcessNode) => node.memory),
	Order.combine(Order.mapInput(Option.makeOrder(Order.flip(Order.Number)), (node: ProcessNode) => node.cpu))
)

// Children heaviest first; below 2% of the app's memory and half a percent of the machine's CPU a process barely moves the usage, so it reads muted.
function settle(children: readonly ProcessNode[], appMemory: number) {
	return pipe(
		children,
		Array.sort(byUsage),
		Array.map(node => ({...node, small: node.memory < appMemory * 0.02 && !Option.exists(node.cpu, cpu => cpu >= 0.5)}))
	)
}

// A child that says the same thing as its parent is the same row: hide it, keep its descendants, and leave its usage in the parent's total.
function absorb(label: ProcessLabel, children: readonly ProcessNode[]): readonly ProcessNode[] {
	const [matching, other] = Array.partition(
		children,
		Filter.fromPredicate(child => child.label.name === label.name && child.label.detail === label.detail)
	)
	if (Array.isArrayEmpty(matching)) return children
	return [
		...other,
		...absorb(
			label,
			Array.flatMap(matching, child => child.children)
		)
	]
}

function fold(node: ProcessNode): ProcessNode {
	return {...node, children: absorb(node.label, Array.map(node.children, fold))}
}

// The summary folds a child with its parent's label; the live tree keeps their actual parentage.
export function processTree(rows: readonly Process[], options?: {readonly live: boolean}) {
	const pids = MutableHashSet.fromIterable(Array.map(rows, row => row.pid))
	const children = Array.groupBy(rows, row => String.String(row.parent))
	const visited = MutableHashSet.empty<ProcessId>()
	function build(row: Process): ProcessNode {
		MutableHashSet.add(visited, row.pid)
		const below = pipe(
			Record.get(children, `${row.pid}`),
			Option.getOrElse(Array.empty<Process>),
			Array.filter(child => !MutableHashSet.has(visited, child.pid)),
			Array.map(build)
		)
		const self: ProcessNode = {
			children: [],
			cpu: row.cpu,
			label: row.label,
			memory: row.memory,
			pid: row.pid,
			small: false
		}
		if (options?.live === true) return {...self, children: below}
		return {...self, ...usage([self, ...below]), children: below}
	}
	const roots = pipe(
		Array.filter(rows, row => !MutableHashSet.has(pids, row.parent)),
		// A malformed source whose parents form a cycle has no root, so its first process starts the tree.
		Array.match({onEmpty: () => Array.take(rows, 1), onNonEmpty: Function.identity}),
		Array.map(build)
	)
	const trees = Boolean.match(options?.live === true, {
		onFalse: () => Array.map(roots, fold),
		onTrue: () => [
			...roots,
			...Array.flatMap(rows, row => {
				if (MutableHashSet.has(visited, row.pid)) return []
				return [build(row)]
			})
		]
	})
	const appMemory = Boolean.match(options?.live === true, {
		onFalse: () => usage(trees).memory,
		onTrue: () => Number.sumAll(Array.map(rows, row => row.memory))
	})
	function place(node: ProcessNode): ProcessNode {
		return {...node, children: settle(Array.map(node.children, place), appMemory)}
	}
	return settle(Array.map(trees, place), appMemory)
}

// The service or container a process or cgroup belongs to: `service:<scope>:<unit>` or `container:<short id>`. Under a user manager, `app-<name>.slice` holds what `<name>.service` started outside its own cgroup, like T3 Code's agents.
export function processOwner(cgroup: string) {
	const container = pipe(
		cgroup,
		String.match(/\/(?:docker-|docker\/)(?<container>[a-f0-9]{12,64})(?:\.scope)?(?:\/|\n|$)/u),
		Option.flatMap(match => Option.fromUndefinedOr(match.groups?.['container']))
	)
	if (Option.isSome(container)) return Option.map(container, id => AppId.make(`container:${String.slice(id, 0, 12)}`))
	const segments = String.split(cgroup, /[/\n]/u)
	const service = Array.findLastIndex(segments, String.endsWith('.service'))
	const userService = Array.findFirstIndex(segments, segment =>
		Option.isSome(String.match(segment, /^user@[0-9]+\.service$/u))
	)
	return pipe(
		userService,
		Option.filter(index => !Option.exists(service, last => last > index)),
		Option.flatMap(index =>
			pipe(
				segments,
				Array.drop(index + 1),
				Array.findFirst(segment => String.match(segment, /^app-(?<app>.+)\.slice$/u))
			)
		),
		Option.map(match => AppId.make(`service:user:${match.groups?.['app']}.service`)),
		Option.orElse(() =>
			Option.map(service, index =>
				AppId.make(
					`service:${pipe(
						userService,
						Option.exists(first => index > first),
						Boolean.match({onFalse: Function.constant('system'), onTrue: Function.constant('user')})
					)}:${segments[index]}`
				)
			)
		)
	)
}

export function attachProcesses(
	items: readonly InventoryItem[],
	records: readonly {owner: Option.Option<AppId>; process: Process}[]
) {
	const owners = Array.groupBy(
		Array.getSomes(Array.map(records, record => Option.map(record.owner, owner => ({owner, process: record.process})))),
		record => record.owner
	)
	return Array.map(items, item => ({
		...item,
		processes: Option.some(
			pipe(
				item.kind === 'service' || item.kind === 'container',
				Boolean.match({onFalse: () => [], onTrue: () => owners[itemOwner(item)] ?? []}),
				Array.map(record => record.process)
			)
		)
	}))
}
