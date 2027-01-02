import {
	Array,
	DateTime,
	Function,
	HashSet,
	Number,
	Option,
	Predicate,
	Record,
	Result,
	Schema,
	String,
	Struct,
	Tuple,
	pipe
} from 'effect'

import {countOf} from '@deslop/components/format'

import {ItemId, ProcessIdFromString} from './contract.ts'
import type {AppLifecycleEvent, AppStarts} from './contract.ts'
import {RESTART_SCHEDULED, STARTED, entryTime, failureReason, isRequestedStop, stopsOf, within} from './runs.ts'
import type {HourSpan} from './runs.ts'
import {CADDY_UNIT, STOPPED_CLEAN, ipv4Reachable} from './shared.ts'

import {DeployError} from '#machine/contract.ts'

// What a source answered: the rows read, and how many could not be, so one damaged row neither hides the others nor passes for gone.
export type Read<A> = {
	readonly rows: readonly A[]
	// Whether nothing in it changes without a word from its source.
	readonly settled: boolean
	readonly unreadable: number
}

// An answer with nothing readable in it is a failure, never an empty source.
export function readRows<A>(answers: readonly Result.Result<A, unknown>[]) {
	const [rows, unreadable] = Array.separate(answers)
	if (Array.isReadonlyArrayEmpty(rows) && Array.isReadonlyArrayNonEmpty(unreadable)) {
		return Result.fail(DeployError.make({message: 'None of its rows could be read'}))
	}
	return Result.succeed({rows, settled: false, unreadable: unreadable.length} satisfies Read<A>)
}

export function unreadRows(count: number) {
	return `${countOf(count, 'row', 'rows')} could not be read`
}

export function unitProperties(text: string) {
	return pipe(
		String.trim(text),
		String.split(/\n\s*\n/u),
		Array.filter(String.isNonEmpty),
		Array.map(block =>
			pipe(
				block,
				String.matchAll(/^(?<key>[^=\n]+)=(?<value>.*)$/gmu),
				Record.fromIterableWith(match => Tuple.make(match.groups?.['key'] ?? '', match.groups?.['value'] ?? ''))
			)
		)
	)
}

// What systemd says of a unit, by property.
export type Properties = Array.ReadonlyArray.Infer<ReturnType<typeof unitProperties>>

// The app a unit runs. The installer puts apps, not update jobs or helper services, in this slice.
export function appOf(unit: Properties) {
	return pipe(
		String.match(unit['Id'] ?? '', /^deslop-(?<app>[a-z0-9-]+)\.service$/u),
		Option.flatMap(match => Option.fromUndefinedOr(match.groups?.['app'])),
		Option.filter(
			app =>
				!String.endsWith(app, '-update') &&
				unit['Id'] !== CADDY_UNIT &&
				unit['LoadState'] === 'loaded' &&
				unit['Slice'] === 'deslop.slice' &&
				String.isEmpty(unit['TriggeredBy'] ?? '') &&
				!Array.contains(['', 'oneshot'], unit['Type'] ?? '')
		)
	)
}

// A time as `--timestamp=unix` writes it: `@<seconds>`, empty or `@0` for one that never came.
export function momentOf(text: string) {
	return pipe(
		Number.parse(String.replace(text, /^@/u, '')),
		Option.filter(Number.isGreaterThan(0)),
		Option.map(seconds => DateTime.makeUnsafe(seconds * 1000))
	)
}

// Why a failed unit stopped and when. One that recovered between its listing and this read, or stopped on request, is no failure.
export function failureOf(unit: Properties) {
	const result = unit['Result'] ?? ''
	return pipe(
		Number.parse(unit['ExecMainStatus'] ?? ''),
		Option.filter(
			status =>
				(unit['ActiveState'] === 'failed' || unit['SubState'] === 'auto-restart') &&
				!Array.contains(['', 'success'], result) &&
				!isRequestedStop(Option.some(result), Option.some(status), {stopped: false})
		),
		Option.map(status => ({
			at: momentOf(unit['StateChangeTimestamp'] ?? ''),
			// A main process that never ran leaves its code 0.
			reason: failureReason(result, Option.some(status), {ran: unit['ExecMainCode'] !== '0'})
		}))
	)
}

// A line of `ss`, with every process behind the socket: one may be inherited or reused, so all of them must agree before it is ownership evidence. A process may name itself like another's number, which only adds that one, or with a line break, which leaves a line unread.
export class Listener extends Schema.Class<Listener, {readonly brand: unique symbol}>('deploy/Listener')({
	address: Schema.String,
	port: Schema.FiniteFromString,
	processes: Schema.Array(ProcessIdFromString)
}) {}

// The TCP listeners 127.0.0.1 reaches and the processes behind each, from `ss -H -tnp state listening`; none when a line cannot be read, which may be any port's.
export function loopbackSockets(text: string) {
	return pipe(
		String.split(text, '\n'),
		Array.filter(String.isNonEmpty),
		Array.map(line =>
			pipe(
				line,
				String.match(/^\d+\s+\d+\s+(?<address>\S+:(?<port>\d+))\s+\S+\s*(?:users:\(\(.+,fd=\d+\)\)\s*)?$/u),
				Option.flatMap(match =>
					Schema.decodeUnknownOption(Listener)({
						...match.groups,
						processes: Array.map(
							Array.fromIterable(String.matchAll(line, /pid=(?<pid>\d+)/gu)),
							found => found.groups?.['pid']
						)
					})
				)
			)
		),
		Option.all,
		Option.map(Array.filter(socket => ipv4Reachable(socket.address)))
	)
}

// The service of a cgroup path, named as its inventory item.
export function serviceOf(cgroup: string) {
	return pipe(
		cgroup,
		String.match(/^(?<user>.*\/user@\d+\.service)?.*\/(?<unit>[^/\n]+\.service)(?:\/|\n|$)/u),
		Option.map(match =>
			ItemId.make(`${Predicate.isUndefined(match.groups?.['user']) ? 'system' : 'user'}:${match.groups?.['unit']}`)
		)
	)
}

// A completed start needs evidence of an earlier run in this boot. A stop or scheduled restart can supply it after the earlier start has rotated away.
export function restartTimes(entries: readonly AppLifecycleEvent[], span: HourSpan) {
	return pipe(
		entries,
		Array.mapAccum({boots: HashSet.empty<string>(), invocations: HashSet.empty<string>()}, (state, entry) => {
			const boots = HashSet.add(state.boots, entry._BOOT_ID)
			if (entry.MESSAGE_ID === RESTART_SCHEDULED) return Tuple.make({...state, boots}, Option.none<DateTime.Utc>())
			const id = Option.getOrElse(entry.USER_INVOCATION_ID, Function.constant(''))
			if (String.isEmpty(id) || HashSet.has(state.invocations, id)) {
				return Tuple.make(state, Option.none<DateTime.Utc>())
			}
			return Tuple.make(
				{boots, invocations: HashSet.add(state.invocations, id)},
				Option.liftPredicate(
					entryTime(entry),
					at => entry.MESSAGE_ID === STARTED && HashSet.has(state.boots, entry._BOOT_ID) && within(at, span)
				)
			)
		}),
		result => Array.getSomes(result[1])
	)
}

// What the hours to come still need of the journal: the entries since then, and the few before them that tell a restart from a first start and when a run that ended began.
export function keepRecent(entries: readonly AppLifecycleEvent[], after: DateTime.Utc) {
	return pipe(
		entries,
		Array.groupBy(Struct.get('USER_UNIT')),
		Record.values,
		Array.flatMap(unit => {
			const [before, since] = Array.span(unit, entry => DateTime.isLessThanOrEqualTo(entryTime(entry), after))
			return [...Array.takeRight(before, 12), ...since]
		})
	)
}

// Longer than any journal.
const EVER: HourSpan = {after: DateTime.makeUnsafe(0), now: DateTime.makeUnsafe(8.64e15)}

// Every app's starts and ends since the machine itself last started, as `restartTimes` counts starts for one, and all its crashes.
export function runsByApp(journal: readonly AppLifecycleEvent[]) {
	const boot = Option.map(Array.last(Array.sortWith(journal, entryTime, DateTime.Order)), Struct.get('_BOOT_ID'))
	return pipe(
		journal,
		Array.groupBy(Struct.get('USER_UNIT')),
		Record.toEntries,
		Array.map(unit => {
			const booted = Array.filter(unit[1], entry => Option.contains(boot, entry._BOOT_ID))
			return {
				app: String.replaceAll(unit[0], /^deslop-|\.service$/gu, ''),
				at: restartTimes(booted, EVER),
				crashes: Array.filter(stopsOf(unit[1], EVER), stop => stop.reason !== STOPPED_CLEAN),
				stops: stopsOf(booted, EVER)
			}
		})
	) satisfies AppStarts
}

// Of those runs, the starts and ends in the span and the crashes in the week before its end; an app with none is absent.
export function startsWithin(runs: AppStarts, span: HourSpan) {
	const week = {...span, after: DateTime.subtract(span.now, {weeks: 1})}
	return pipe(
		runs,
		Array.map(run => ({
			...run,
			at: Array.filter(run.at, at => within(at, span)),
			crashes: Array.filter(run.crashes, stop => within(stop.at, week)),
			stops: Array.filter(run.stops, stop => within(stop.at, span))
		})),
		Array.filter(run => Array.isReadonlyArrayNonEmpty([...run.at, ...run.crashes, ...run.stops]))
	) satisfies AppStarts
}
