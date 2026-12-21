import {
	Array,
	DateTime,
	Filter,
	Function,
	HashSet,
	Iterable,
	Match,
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

import {APP_LIFECYCLE_MESSAGES, AppId, AppLifecycleEvent, ProcessIdFromString, UnitId} from './contract.ts'
import {CADDY_UNIT, T3_CODE, ipv4Reachable} from './shared.ts'

import {DeployError} from '#machine/contract.ts'

const APP_UNIT = /^deslop-[a-z0-9-]+\.service$/u

const SIGNALS: Record<number, string> = {
	1: 'SIGHUP',
	2: 'SIGINT',
	6: 'SIGABRT',
	9: 'SIGKILL',
	11: 'SIGSEGV',
	15: 'SIGTERM'
}

const [STARTED, , RESTART_SCHEDULED] = APP_LIFECYCLE_MESSAGES

// What a source answered: the rows read, and how many could not be, so one damaged row neither hides the others nor passes for gone.
export type Read<A> = {readonly rows: readonly A[]; readonly unreadable: number}

// An answer with nothing readable in it is a failure, never an empty source.
export function readRows<A>(answers: readonly Result.Result<A, unknown>[]) {
	const [rows, unreadable] = Array.separate(answers)
	if (Array.isReadonlyArrayEmpty(rows) && Array.isReadonlyArrayNonEmpty(unreadable)) {
		return Result.fail(DeployError.make({message: 'None of its rows could be read'}))
	}
	return Result.succeed({rows, unreadable: unreadable.length} satisfies Read<A>)
}

export function unreadRows(count: number) {
	return `${countOf(count, 'row', 'rows')} could not be read`
}

// Every row or none, where a missing one could pass for a free port.
export function wholeRead<A>(read: Read<A>) {
	if (read.unreadable === 0) return Result.succeed(read.rows)
	return Result.fail(DeployError.make({message: unreadRows(read.unreadable)}))
}

export function appUnitName(name: string) {
	return !String.endsWith(name, '-update.service') && Option.isSome(String.match(name, APP_UNIT))
}

// Exact service names only. A timer listing is not authority to expand a glob, template or option.
export function jobUnit(name: string) {
	return (
		!String.endsWith(name, '@.service') && Option.isSome(String.match(name, /^(?:[\w:.@-]|\\x[0-9a-f]{2})+\.service$/u))
	)
}

function unitProperties(text: string) {
	return pipe(
		String.trim(text),
		String.split(/\n\s*\n/u),
		Array.filter(String.isNonEmpty),
		Array.map(block =>
			pipe(
				block,
				String.split('\n'),
				Array.filterMap(
					Filter.fromPredicateOption(line =>
						pipe(
							line,
							String.indexOf('='),
							Option.map(at => Tuple.make(String.slice(line, 0, at), String.slice(line, Number.increment(at))))
						)
					)
				),
				Record.fromEntries
			)
		)
	)
}

// The installer puts apps, not update jobs or helper services, in this slice.
export function ownedUnits(text: string) {
	const rows = Array.filter(
		unitProperties(text),
		fields =>
			String.isNonEmpty(fields['Id'] ?? '') &&
			String.isNonEmpty(fields['LoadState'] ?? '') &&
			(fields['LoadState'] !== 'loaded' ||
				(Predicate.isNotUndefined(fields['Slice']) &&
					Predicate.isNotUndefined(fields['TriggeredBy']) &&
					Predicate.isNotUndefined(fields['Type'])))
	)
	return {
		checked: HashSet.fromIterable(Array.map(rows, fields => UnitId.make(fields['Id'] ?? ''))),
		owned: pipe(
			rows,
			Array.filter(
				fields =>
					appUnitName(fields['Id'] ?? '') &&
					fields['Id'] !== CADDY_UNIT &&
					fields['LoadState'] === 'loaded' &&
					fields['Slice'] === 'deslop.slice' &&
					pipe(fields, Record.get('TriggeredBy'), Option.contains('')) &&
					String.isNonEmpty(fields['Type'] ?? '') &&
					fields['Type'] !== 'oneshot'
			),
			Array.map(fields => UnitId.make(fields['Id'] ?? '')),
			HashSet.fromIterable
		)
	}
}

// The units whose unit file a system package installed under /usr, from `systemctl show -p Id,FragmentPath,ActiveEnterTimestamp`.
export function packagedUnits(text: string) {
	return pipe(
		unitProperties(text),
		Array.filter(fields => String.startsWith(fields['FragmentPath'] ?? '', '/usr/')),
		Array.map(fields => UnitId.make(fields['Id'] ?? '')),
		HashSet.fromIterable
	)
}

// When each unit's current run began, by unit, from `systemctl show -p Id,ActiveEnterTimestamp --timestamp=unix`: `@<seconds>`, empty or `@0` for a unit that never entered its active state.
export function unitStarts(text: string) {
	return pipe(
		unitProperties(text),
		Array.flatMap(fields =>
			pipe(
				Number.parse(String.replace(fields['ActiveEnterTimestamp'] ?? '', /^@/u, '')),
				Option.filter(seconds => seconds > 0),
				Option.filter(() => String.isNonEmpty(fields['Id'] ?? '')),
				Option.map(seconds => Tuple.make(UnitId.make(fields['Id'] ?? ''), DateTime.makeUnsafe(seconds * 1000))),
				Option.toArray
			)
		),
		Record.fromEntries
	)
}

// Why each failed unit stopped and when, by unit, from `systemctl show -p Id,ActiveState,Result,ExecMainCode,ExecMainStatus,StateChangeTimestamp --timestamp=unix`. A unit that recovered between its listing and this read is no longer failed, so it has no reason.
export function unitFailures(text: string) {
	return pipe(
		unitProperties(text),
		Array.flatMap(fields => {
			const id = fields['Id'] ?? ''
			const result = fields['Result'] ?? ''
			const status = Number.parse(fields['ExecMainStatus'] ?? '')
			if (
				!String.isNonEmpty(id) ||
				!String.isNonEmpty(fields['ExecMainCode'] ?? '') ||
				(fields['ActiveState'] !== 'failed' && fields['SubState'] !== 'auto-restart') ||
				!String.isNonEmpty(result) ||
				result === 'success'
			) {
				return []
			}
			const exitStatus = Option.getOrUndefined(status)
			if (Predicate.isUndefined(exitStatus)) return []
			const signal = SIGNALS[exitStatus] ?? `signal ${exitStatus}`
			return [
				[
					UnitId.make(id),
					{
						at: Option.map(Number.parse(String.replace(fields['StateChangeTimestamp'] ?? '', /^@/u, '')), seconds =>
							DateTime.mapEpochMillis(DateTime.makeUnsafe(0), () => seconds * 1000)
						),
						// A unit whose start step failed never ran its main process, which leaves its code 0.
						reason: pipe(
							Match.value(result),
							Match.when('exit-code', () => {
								if (fields['ExecMainCode'] === '0') return 'Failed before starting'
								const name = SIGNALS[exitStatus - 128]
								if (Predicate.isUndefined(name)) return `Exited with code ${exitStatus}`
								return `Exited with code ${exitStatus} (${name})`
							}),
							Match.when('signal', () => `Killed by ${signal}`),
							Match.when('core-dump', () => `Crashed with ${signal}`),
							Match.when('oom-kill', Function.constant('Killed for running out of memory')),
							Match.when('timeout', Function.constant('Timed out')),
							Match.when('watchdog', Function.constant('Stopped answering its watchdog')),
							Match.when('start-limit-hit', Function.constant('Restarted too often')),
							Match.orElse(() => `Failed: ${result}`)
						)
					}
				] as const
			]
		}),
		Record.fromEntries
	)
}

export function socketLine(line: string) {
	const fields = String.split(String.trim(line), /\s+/u)
	const address = fields[4] ?? ''
	const state = fields[1] ?? ''
	if (!String.isNonEmpty(state) || !String.isNonEmpty(address)) {
		return Option.none()
	}
	return Option.map(Number.parse(Array.lastNonEmpty(String.split(address, ':'))), port => ({
		address,
		port,
		// A socket may be inherited or reused; every reported process must agree before it is ownership evidence.
		processes: pipe(
			Array.fromIterable(String.matchAll(line, /\("(?<name>.+?)",pid=(?<pid>[0-9]+)/gu)),
			Array.map(match =>
				Option.map(Schema.decodeOption(ProcessIdFromString)(match.groups?.['pid'] ?? ''), pid => ({
					name: match.groups?.['name'] ?? '',
					pid
				}))
			),
			Array.getSomes
		),
		protocol: fields[0] === 'tcp' ? ('tcp' as const) : ('udp' as const),
		state
	}))
}

export function probeSocket(listener: Option.Option.Value<ReturnType<typeof socketLine>>, process: string) {
	return (
		listener.protocol === 'tcp' &&
		listener.port >= 1024 &&
		ipv4Reachable(listener.address) &&
		Option.isNone(String.match(process, /^(?:postgres|redis|ssh|cloudflared|tailscaled|caddy)$/u))
	)
}

// The service a cgroup path names, and whether a user manager runs it, so a user and a system unit of one name stay apart.
export function socketUnit(cgroup: string) {
	return Option.map(
		Iterable.findLast(String.matchAll(cgroup, /\/(?<unit>[^/]+\.service)(?=\/|\n|$)/gu), Function.constTrue),
		match => ({
			scope: Option.isSome(String.match(cgroup, /\/user@[0-9]+\.service\/.*\.service(?:\/|\n|$)/u))
				? ('user' as const)
				: ('system' as const),
			unit: UnitId.make(match.groups?.['unit'] ?? '')
		})
	)
}

export function appUnit(id: AppId) {
	return pipe(
		id,
		String.match(/^service:user:(?<unit>.+)$/u),
		Option.flatMap(match => Option.fromUndefinedOr(match.groups?.['unit'])),
		Option.filter(name => appUnitName(name) && name !== CADDY_UNIT),
		Option.map(name => UnitId.make(name))
	)
}

// History alone follows T3 Code's service and the sibling slice holding its agents.
export function sampledProcess(uid: number, cgroup: string) {
	const prefix = `0::/user.slice/user-${uid}.slice/user@${uid}.service/`
	if (!String.startsWith(cgroup, prefix)) return Option.none<AppId>()
	const [slice, unit] = pipe(cgroup, String.slice(prefix.length), String.split(/[/\n]/u))
	if (slice === 'app.slice' && (unit === 't3code.service' || unit === 'app-t3code.slice')) return Option.some(T3_CODE)
	if (slice !== 'deslop.slice' || Predicate.isUndefined(unit) || !appUnitName(unit)) return Option.none<AppId>()
	return Option.some(AppId.make(`service:user:${unit}`))
}

// A completed start needs evidence of an earlier run in this boot. A stop or scheduled restart can supply it after the earlier start has rotated away.
export function restartTimes(text: string, after: DateTime.Utc, now: DateTime.Utc) {
	return pipe(
		text,
		String.split('\n'),
		Array.filterMap(Filter.fromPredicateOption(line => Schema.decodeOption(AppLifecycleEvent)(line))),
		Array.mapAccum({boots: HashSet.empty<string>(), invocations: HashSet.empty<string>()}, (state, entry) => {
			const boots = HashSet.add(state.boots, entry._BOOT_ID)
			if (entry.MESSAGE_ID === RESTART_SCHEDULED) return Tuple.make({...state, boots}, Option.none<DateTime.Utc>())
			const id = Option.getOrElse(entry.USER_INVOCATION_ID, Function.constant(''))
			if (String.isEmpty(id) || HashSet.has(state.invocations, id)) {
				return Tuple.make(state, Option.none<DateTime.Utc>())
			}
			const time = DateTime.makeUnsafe(Math.floor(entry.__REALTIME_TIMESTAMP / 1000))
			return Tuple.make(
				{boots, invocations: HashSet.add(state.invocations, id)},
				Option.liftPredicate(
					time,
					at =>
						entry.MESSAGE_ID === STARTED &&
						HashSet.has(state.boots, entry._BOOT_ID) &&
						DateTime.isGreaterThan(at, after) &&
						DateTime.isLessThanOrEqualTo(at, now)
				)
			)
		}),
		result => Array.getSomes(result[1])
	)
}

export type LifecycleUnit = typeof LifecycleUnit.Type
// Which user unit a lifecycle entry is about, so one read of every app's entries splits into each app's.
export const LifecycleUnit = Schema.fromJsonString(Schema.Struct({USER_UNIT: Schema.NonEmptyString}))

// The starts of every owned app in one journal read, as `restartTimes` counts them for one; an app with none is absent.
export function startsByApp(text: string, after: DateTime.Utc, now: DateTime.Utc) {
	return pipe(
		String.split(text, '\n'),
		Array.filterMap(
			Filter.fromPredicateOption(line =>
				pipe(
					Schema.decodeOption(LifecycleUnit)(line),
					Option.flatMap(entry => appUnit(AppId.make(`service:user:${entry.USER_UNIT}`))),
					Option.map(unit => ({line, unit}))
				)
			)
		),
		Array.groupBy(Struct.get('unit')),
		Record.toEntries,
		Array.flatMap(group =>
			Array.match(restartTimes(pipe(group[1], Array.map(Struct.get('line')), Array.join('\n')), after, now), {
				onEmpty: () => [],
				onNonEmpty: at => [{at, id: AppId.make(`service:user:${group[0]}`)}]
			})
		)
	)
}
