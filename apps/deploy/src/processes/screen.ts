import type {DateTime} from 'effect'
import {Array, Function, HashSet, Number, Option, Order, Record, String, Struct, Tuple, pipe} from 'effect'

import {axisPosition} from '@deslop/components/chart'

import type {InventoryItem, Process, ProcessLabel} from '#inventory/contract.ts'
import type {AppHour} from '#metrics/contract.ts'
import {processKey} from '#metrics/shared.ts'

// One line of a service's processes: every instance of one executable under the same parent line, with what they hold themselves, or one that stopped within the hour.
export type ProcessRow = {
	readonly count: number
	readonly cpu: Option.Option<number>
	readonly depth: number
	readonly key: string
	readonly label: string
	// In bytes.
	readonly memory: Option.Option<number>
	readonly stopped: boolean
}

type Group = {readonly key: string; readonly label: ProcessLabel; readonly members: readonly Process[]}

const heaviest = pipe(
	Order.flip(Order.Number),
	Order.mapInput((row: ProcessRow) => Option.getOrElse(row.cpu, Function.constant(0))),
	Order.combine(
		Order.mapInput(Order.flip(Order.Number), (row: ProcessRow) => Option.getOrElse(row.memory, Function.constant(0)))
	)
)

function labelText(label: ProcessLabel) {
	return pipe([label.name, label.detail], Array.filter(String.isNonEmpty), Array.join(' '))
}

// A service's live processes as a tree of executables, heaviest first at each level, then each that stopped in the last hour. A child of the same executable as its parent line is part of that line.
export function processRows(item: InventoryItem, now: DateTime.Utc, history: Option.Option<AppHour>) {
	const rows = Option.getOrElse(item.processes, Array.empty<Process>)
	const children = Array.groupBy(rows, row => String.String(row.parent))
	function under(parents: readonly Process[]) {
		return Array.flatMap(parents, parent => children[String.String(parent.pid)] ?? [])
	}
	// A line takes in its own executable's descendants, however deep, so `node` under `node` stays one line.
	function absorb(group: Group): Group {
		const members = HashSet.fromIterable(Array.map(group.members, Struct.get('pid')))
		const fresh = Array.filter(
			under(group.members),
			child => processKey(child.label) === group.key && !HashSet.has(members, child.pid)
		)
		return Array.isReadonlyArrayEmpty(fresh) ? group : absorb({...group, members: [...group.members, ...fresh]})
	}
	function lines(members: readonly Process[], depth: number, parent: string): readonly ProcessRow[] {
		return pipe(
			Array.groupBy(members, member => processKey(member.label)),
			Record.toEntries,
			Array.map(entry => absorb({key: entry[0], label: entry[1][0].label, members: entry[1]})),
			// One line's figures: how many instances, and what they hold themselves; CPU only when every one was read.
			Array.map(group => {
				const measured = Array.flatMap(group.members, member => Option.toArray(member.cpu))
				return Tuple.make(group, {
					count: group.members.length,
					cpu: Option.liftPredicate(Number.sumAll(measured), () => measured.length === group.members.length),
					depth,
					// The path from the root, since one executable can run under several parents.
					key: `${parent}/${group.key}`,
					label: labelText(group.label),
					memory: Option.some(Number.sumAll(Array.map(group.members, Struct.get('memory')))),
					stopped: false
				} satisfies ProcessRow)
			}),
			Array.sortWith(Tuple.get(1), heaviest),
			Array.flatMap(entry => [
				entry[1],
				...lines(
					Array.filter(under(entry[0].members), child => processKey(child.label) !== entry[0].key),
					Number.increment(depth),
					entry[1].key
				)
			])
		)
	}
	const pids = HashSet.fromIterable(Array.map(rows, Struct.get('pid')))
	const live = lines(
		Array.filter(rows, row => !HashSet.has(pids, row.parent)),
		0,
		''
	)
	const running = HashSet.fromIterable(Array.map(rows, row => processKey(row.label)))
	const stopped = pipe(
		Option.match(history, {onNone: Array.empty<AppHour['processes'][number]>, onSome: found => found.processes}),
		Array.filter(track => Option.isSome(item.processes) && !HashSet.has(running, track.key)),
		Array.filter(track =>
			Array.some(track.samples, sample => Number.between(axisPosition(sample.time, now), {maximum: 100, minimum: 0}))
		),
		Array.map(
			track =>
				({
					count: 1,
					cpu: Option.none(),
					depth: 0,
					key: `stopped:${track.key}`,
					label: labelText(track.label),
					memory: Option.none(),
					stopped: true
				}) satisfies ProcessRow
		)
	)
	return [...live, ...stopped]
}
