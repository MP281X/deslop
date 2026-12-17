import type {DateTime} from 'effect'
import {Array, Function, MutableHashSet, Number, Option, Order, Record, String, Struct, Tuple, pipe} from 'effect'

import type {SymbolName} from '@deslop/components/model'

import {AppId, ProcessLabel} from '#inventory/contract.ts'
import type {InventoryItem, Process, ProcessTrack} from '#inventory/contract.ts'
import {itemOwner} from '#inventory/shared.ts'
import {processTrackUsage} from '#metrics/shared.ts'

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

export const PROCESS_SYMBOLS: Readonly<Record<string, SymbolName>> = {
	ag: 'magnifyingglass',
	antigravity: 'bolt',
	bun: 'bolt',
	caddy: 'globe',
	cargo: 'bolt',
	chrome: 'rectangle.on.rectangle',
	chromium: 'rectangle.on.rectangle',
	clang: 'bolt',
	claude: 'bolt',
	cloudflared: 'globe',
	codex: 'bolt',
	'codex-x86_64-unknown-linux-musl': 'bolt',
	containerd: 'cube',
	curl: 'globe',
	'dbus-daemon': 'server.rack',
	docker: 'cube',
	dockerd: 'cube',
	esbuild: 'bolt',
	fd: 'magnifyingglass',
	find: 'magnifyingglass',
	firefox: 'rectangle.on.rectangle',
	gcc: 'bolt',
	gh: 'point.topleft.down.to.point.bottomright.curvepath',
	git: 'point.topleft.down.to.point.bottomright.curvepath',
	go: 'bolt',
	grep: 'magnifyingglass',
	jj: 'point.topleft.down.to.point.bottomright.curvepath',
	journald: 'server.rack',
	make: 'bolt',
	mysqld: 'internaldrive',
	nginx: 'globe',
	opencode: 'bolt',
	podman: 'cube',
	postgres: 'internaldrive',
	postgresql: 'internaldrive',
	postmaster: 'internaldrive',
	redis: 'internaldrive',
	'redis-server': 'internaldrive',
	rg: 'magnifyingglass',
	ripgrep: 'magnifyingglass',
	runc: 'cube',
	rustc: 'bolt',
	sqlite: 'internaldrive',
	sqlite3: 'internaldrive',
	ssh: 'globe',
	sshd: 'globe',
	systemd: 'server.rack',
	tailscaled: 'globe',
	tsc: 'bolt',
	tsgo: 'bolt',
	tsserver: 'bolt',
	turbo: 'bolt',
	vite: 'bolt',
	vp: 'bolt',
	webkit: 'rectangle.on.rectangle',
	wget: 'globe'
}

export function processSymbol(name: string): SymbolName {
	const key = String.toLowerCase(name)
	if (String.startsWith(key, 'node')) return 'bolt'
	if (Option.isSome(String.match(key, /docker|container/u))) return 'cube'
	return pipe(PROCESS_SYMBOLS, Record.get(key), Option.getOrElse(Function.constant('terminal' as const)))
}

export type ProcessIdentity = {
	readonly key: string
	readonly label: ProcessLabel
	readonly parentKey: Option.Option<string>
}

function processName(label: ProcessLabel) {
	return pipe(
		NAMES,
		Record.get(label.name),
		Option.getOrElse(() => label.name)
	)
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
			Array.groupBy(row => processName(row.label)),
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
			return [{children: build(children[row.key] ?? []), row, title: titles[row.key] ?? processName(row.label)}]
		})
	}

	// Cycles in a damaged sample must not hide an unrelated subtree or recurse forever.
	return [...build(children[''] ?? []), ...build(Array.filter(rows, row => !MutableHashSet.has(seen, row.key)))]
}

export function processList<A extends ProcessIdentity>(rows: readonly A[]) {
	function flatten(nodes: readonly Branch<A>[], depth: number): readonly {depth: number; row: A; title: string}[] {
		return Array.flatMap(nodes, node => [
			{depth, row: node.row, title: node.title},
			...flatten(node.children, Number.increment(depth))
		])
	}
	return flatten(processForest(rows), 0)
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
	small: boolean
}

function usage(nodes: readonly ProcessNode[]) {
	return {
		cpu: pipe(nodes, Array.map(Struct.get('cpu')), Option.all, Option.map(Number.sumAll)),
		memory: Number.sumAll(Array.map(nodes, Struct.get('memory')))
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

// MCP reports the usage of each subtree, including same-name descendants.
export function processTree(rows: readonly ProcessTrack[]) {
	function build(branch: Branch<ProcessTrack>): ProcessNode {
		const children = Array.map(branch.children, build)
		const self: ProcessNode = {
			children: [],
			cpu: branch.row.cpu,
			key: branch.row.key,
			label: ProcessLabel.make({detail: '', name: branch.title}),
			memory: branch.row.memory,
			program: branch.row.label.name,
			small: false
		}
		return {...self, ...usage([self, ...children]), children}
	}
	const trees = Array.map(processForest(rows), build)
	const appMemory = usage(trees).memory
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

export function attachProcesses(
	items: readonly InventoryItem[],
	records: readonly {owner: AppId; process: Process}[],
	processesAt: DateTime.Utc
) {
	const owners = Array.groupBy(records, Struct.get('owner'))
	return Array.map(items, item => ({
		...item,
		processes: Option.some(
			processTrackUsage(
				Array.map(
					item.kind === 'service' || item.kind === 'container' ? (owners[itemOwner(item)] ?? []) : [],
					Struct.get('process')
				)
			)
		),
		processesAt: Option.some(processesAt)
	}))
}
