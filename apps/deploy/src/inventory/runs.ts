import {
	Array,
	DateTime,
	Filter,
	Function,
	Match,
	Option,
	Order,
	Predicate,
	Record,
	Schema,
	String,
	Struct,
	pipe
} from 'effect'

import {STATUS} from '@deslop/components/format'

import {APP_LIFECYCLE_MESSAGES, AppLifecycleEvent} from './contract.ts'
import {OUT_OF_MEMORY, STOPPED_CLEAN} from './shared.ts'

const SIGNALS: Record<number, string> = {
	1: 'SIGHUP',
	2: 'SIGINT',
	6: 'SIGABRT',
	9: 'SIGKILL',
	11: 'SIGSEGV',
	15: 'SIGTERM'
}

export const [STARTED, STOPPED, RESTART_SCHEDULED, EXITED, FAILED] = APP_LIFECYCLE_MESSAGES

// The time a journal read is about.
export type HourSpan = {readonly after: DateTime.Utc; readonly now: DateTime.Utc}

// Why a run failed, from systemd's result and its main process's exit status, a signal's number where one ended it, none where the journal holds none. A start step that failed never ran the main process.
export function failureReason(result: string, status: Option.Option<number>, options: {readonly ran: boolean}) {
	const signal = Option.match(status, {
		onNone: Function.constant('a signal'),
		onSome: code => SIGNALS[code] ?? `signal ${code}`
	})
	return pipe(
		Match.value(result),
		Match.when('exit-code', () => {
			if (!options.ran) return 'Failed before starting'
			return Option.match(status, {
				onNone: Function.constant('Exited with an error'),
				onSome: code => {
					const name = SIGNALS[code - 128]
					return Predicate.isUndefined(name) ? `Exited with code ${code}` : `Exited with code ${code} (${name})`
				}
			})
		}),
		Match.when('signal', () => `Killed by ${signal}`),
		Match.when('core-dump', () => `Crashed with ${signal}`),
		Match.when('oom-kill', Function.constant(OUT_OF_MEMORY)),
		Match.when('timeout', Function.constant('Timed out')),
		Match.when('watchdog', Function.constant('Stopped answering its watchdog')),
		Match.when('start-limit-hit', Function.constant('Restarted too often')),
		Match.orElse(() => `Failed: ${result}`)
	)
}

export function lifecycleOf(text: string) {
	return pipe(
		text,
		String.split('\n'),
		Array.filterMap(Filter.fromPredicateOption(line => Schema.decodeOption(AppLifecycleEvent)(line)))
	)
}

export function entryTime(entry: AppLifecycleEvent) {
	return DateTime.makeUnsafe(Math.floor(entry.__REALTIME_TIMESTAMP / 1000))
}

export function within(at: DateTime.Utc, span: HourSpan) {
	return DateTime.isGreaterThan(at, span.after) && DateTime.isLessThanOrEqualTo(at, span.now)
}

// Whether a systemd failure record is a requested stop (SIGINT/SIGTERM exit or stopped by signal), never a crash.
export function isRequestedStop(
	result: Option.Option<string>,
	status: Option.Option<number>,
	options: {readonly stopped: boolean}
) {
	const kind = Option.getOrElse(result, Function.constant('exit-code'))
	if (kind === 'exit-code') return Option.exists(status, code => code === 130 || code === 143)
	return options.stopped && kind === 'signal' && Option.exists(status, code => code === 2 || code === 15)
}

// How each run that ended in the span ended, the newest first. A process asked to stop, as an update or restart does, exits by SIGINT or SIGTERM, which systemd files under failures: nothing went wrong.
export function stopsOf(entries: readonly AppLifecycleEvent[], span: HourSpan) {
	return pipe(
		entries,
		Array.groupBy(entry => Option.getOrElse(entry.USER_INVOCATION_ID, Function.constant(''))),
		Record.remove(''),
		Record.values,
		Array.flatMap(run => {
			function entryOf(message: AppLifecycleEvent['MESSAGE_ID']) {
				return Array.findFirst(run, entry => entry.MESSAGE_ID === message)
			}
			const failed = entryOf(FAILED)
			const status = Option.flatMap(entryOf(EXITED), Struct.get('EXIT_STATUS'))
			const asked = isRequestedStop(Option.flatMap(failed, Struct.get('UNIT_RESULT')), status, {
				stopped: Option.isSome(entryOf(STOPPED))
			})
			return pipe(
				failed,
				Option.orElse(() => entryOf(STOPPED)),
				Option.map(entryTime),
				Option.filter(at => within(at, span)),
				Option.map(at => ({
					at,
					memory: Array.findFirst(run, Struct.get('MEMORY_PEAK')),
					ran: Option.map(entryOf(STARTED), entry => DateTime.distance(entryTime(entry), at)),
					reason: pipe(
						failed,
						Option.filter(() => !asked),
						Option.match({
							onNone: Function.constant(STOPPED_CLEAN),
							onSome: entry =>
								Option.match(entry.UNIT_RESULT, {
									onNone: Function.constant(STATUS.failed),
									onSome: result =>
										failureReason(result, status, {ran: Option.isSome(status) || Option.isSome(entryOf(STARTED))})
								})
						})
					)
				})),
				Option.toArray
			)
		}),
		Array.sortWith(Struct.get('at'), Order.flip(DateTime.Order))
	)
}
