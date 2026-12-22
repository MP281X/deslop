import {Array, Function, MutableHashSet, Number, Option, Order, Record, String, Struct, Tuple, pipe} from 'effect'

import {countFormat} from '@deslop/components/format'

import {AppId, ProcessLabel, Program} from '#inventory/contract.ts'
import type {ProcessTrack} from '#inventory/contract.ts'

// The bands memory is shown in, each with the finest change its figure tells.
const SHOWN_STEPS = [
	{below: 999.5e6, step: 1e6},
	{below: 99.95e9, step: 1e8},
	{below: 999.5e9, step: 1e9}
] as const

export const NAMES: Readonly<Record<string, string>> = {
	chrome: 'Chrome',
	chromium: 'Chromium',
	claude: 'Claude Code',
	codex: 'Codex',
	'codex-x86_64-unknown-linux-musl': 'Codex',
	firefox: 'Firefox',
	git: 'Git',
	node: 'Node.js',
	python: 'Python',
	python3: 'Python',
	rg: 'ripgrep',
	't3-code': 'T3 Code',
	t3code: 'T3 Code',
	tsc: 'TypeScript',
	tsgo: 'TypeScript',
	tsserver: 'TypeScript Server'
}

export type ProcessIdentity = {
	readonly key: string
	readonly label: ProcessLabel
	readonly parentKey: Option.Option<string>
}

// The program's own name, such as `Claude Code` for `claude`.
export function processName(program: string) {
	return pipe(
		NAMES,
		Record.get(program),
		Option.getOrElse(() => program)
	)
}

// Memory as finely as it is shown, so a figure that reads the same is the same: "<1 MB", then a megabyte, from a gigabyte a tenth of one, from a hundred a whole one and from a terabyte a tenth of one.
function shownMemory(bytes: number) {
	if (bytes < 1e6) return Number.min(bytes, 1)
	const step = pipe(
		SHOWN_STEPS,
		Array.findFirst(band => bytes < band.below),
		Option.match({onNone: Function.constant(1e11), onSome: Struct.get('step')})
	)
	return Number.round(bytes / step, 0) * step
}

// Processes by program: one entry for the twelve of Claude Code, with the memory they hold together, the most first.
export function programsOf(processes: readonly ProcessTrack[]) {
	return pipe(
		processes,
		Array.groupBy(process => processName(process.label.name)),
		Record.values,
		Array.map(group =>
			Program.make({
				count: group.length,
				memory: shownMemory(Number.sumAll(Array.map(group, Struct.get('memory')))),
				name: group[0].label.name
			})
		),
		Array.sort(
			Order.combineAll<Program>([
				Order.mapInput(Order.flip(Order.Number), Struct.get('memory')),
				Order.mapInput(Order.String, Struct.get('name'))
			])
		)
	)
}

// A program as a page names it, with how many of it run: "Claude Code × 12".
export function programLabel(program: Program) {
	const name = processName(program.name)
	return program.count > 1 ? `${name} × ${countFormat.format(program.count)}` : name
}

type Branch<A> = {readonly children: readonly Branch<A>[]; readonly row: A; readonly title: string}

// Siblings with the same executable get short ordinals independent of their usage sort.
// A missing ancestor leaves a root. Never borrow another instance of that executable.
function processForest<A extends ProcessIdentity>(rows: readonly A[]) {
	const keys = MutableHashSet.fromIterable(Array.map(rows, Struct.get('key')))
	const children = Array.groupBy(rows, row =>
		pipe(
			row.parentKey,
			Option.filter(key => MutableHashSet.has(keys, key)),
			Option.getOrElse(Function.constant(''))
		)
	)
	const seen = MutableHashSet.empty<string>()
	function build(siblings: readonly A[]): readonly Branch<A>[] {
		const titles = pipe(
			siblings,
			Array.groupBy(row => processName(row.label.name)),
			Record.toEntries,
			Array.flatMap(entry =>
				pipe(
					entry[1],
					Array.sortWith(Struct.get('key'), Order.String),
					Array.map((row, i) =>
						Tuple.make(row.key, entry[1].length > 1 ? `${entry[0]} ${Number.increment(i)}` : entry[0])
					)
				)
			),
			Record.fromEntries
		)
		return Array.flatMap(siblings, row => {
			if (MutableHashSet.has(seen, row.key)) return []
			MutableHashSet.add(seen, row.key)
			return [{children: build(children[row.key] ?? []), row, title: titles[row.key] ?? processName(row.label.name)}]
		})
	}

	// Cycles in a damaged sample must not hide an unrelated subtree or recurse forever.
	return [...build(children[''] ?? []), ...build(Array.filter(rows, row => !MutableHashSet.has(seen, row.key)))]
}

// A node's figures include its subtree.
export type ProcessNode = {
	children: readonly ProcessNode[]
	cpu: Option.Option<number>
	key: string
	label: ProcessLabel
	memory: number
	// The executable it runs, such as `claude`, whose brand marks it however its title is numbered beside its siblings.
	program: string
}

// Heaviest first.
const byUsage = pipe(
	Order.flip(Order.Number),
	Order.mapInput((node: ProcessNode) => node.memory),
	Order.combine(Order.mapInput(Option.makeOrder(Order.flip(Order.Number)), (node: ProcessNode) => node.cpu))
)

// MCP reports the usage of each subtree, including same-name descendants.
export function processTree(rows: readonly ProcessTrack[]) {
	function build(branch: Branch<ProcessTrack>): ProcessNode {
		const children = pipe(branch.children, Array.map(build), Array.sort(byUsage))
		const tree = [branch.row, ...children]
		return {
			children,
			cpu: pipe(tree, Array.map(Struct.get('cpu')), Option.all, Option.map(Number.sumAll)),
			key: branch.row.key,
			label: ProcessLabel.make({detail: '', name: branch.title}),
			memory: Number.sumAll(Array.map(tree, Struct.get('memory'))),
			program: branch.row.label.name
		}
	}
	return pipe(processForest(rows), Array.map(build), Array.sort(byUsage))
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
				Array.drop(Number.increment(index)),
				Array.findFirst(segment => String.match(segment, /^app-(?<app>.+)\.slice$/u))
			)
		),
		Option.map(match => AppId.make(`service:user:${match.groups?.['app']}.service`)),
		Option.orElse(() =>
			Option.map(service, index =>
				AppId.make(
					`service:${Option.exists(userService, first => index > first) ? 'user' : 'system'}:${segments[index]}`
				)
			)
		)
	)
}
