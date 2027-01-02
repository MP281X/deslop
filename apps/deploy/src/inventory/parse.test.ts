import {assert, it} from '@effect/vitest'

import {Array, DateTime, Duration, Option, Schema, Struct, pipe} from 'effect'

import {APP_LIFECYCLE_MESSAGES, AppLifecycleEvent} from './contract.ts'
import {
	appOf,
	failureOf,
	keepRecent,
	loopbackSockets,
	momentOf,
	restartTimes,
	runsByApp,
	serviceOf,
	startsWithin,
	unitProperties
} from './parse.ts'
import {FAILED, STARTED, lifecycleOf, stopsOf} from './runs.ts'
import {OUT_OF_MEMORY} from './shared.ts'

const SPAN = {after: DateTime.makeUnsafe(350), now: DateTime.makeUnsafe(1000)}

function unit(name: string, slice: string, trigger = '', type = 'simple') {
	return `Id=${name}.service\nLoadState=loaded\nSlice=${slice}.slice\nTriggeredBy=${trigger}\nType=${type}`
}

function entry(
	message: AppLifecycleEvent['MESSAGE_ID'],
	time: number,
	id: string,
	read: {
		readonly boot?: string
		readonly memory?: number
		readonly result?: string
		readonly status?: number
		readonly unit?: string
	} = {}
) {
	return Schema.encodeSync(AppLifecycleEvent)({
		__REALTIME_TIMESTAMP: time * 1000,
		_BOOT_ID: read.boot ?? 'a',
		EXIT_STATUS: Option.fromUndefinedOr(read.status),
		MEMORY_PEAK: Option.fromUndefinedOr(read.memory),
		MESSAGE_ID: message,
		UNIT_RESULT: Option.fromUndefinedOr(read.result),
		USER_INVOCATION_ID: Option.some(id),
		USER_UNIT: read.unit ?? 'deslop-scope.service'
	})
}

it('accepts canonical apps in the managed user slice, but not helpers or jobs', () => {
	const properties = [
		unit('deslop-scope', 'deslop'),
		`${unit('deslop-metrics', 'deslop', '=job.timer')}\nTriggeredBy`,
		unit('deslop-setup', 'deslop', '', 'oneshot'),
		unit('deslop-scope-update', 'deslop'),
		unit('deslop-deploy-caddy', 'deslop'),
		unit('foreign', 'deslop')
	]
	assert.deepStrictEqual(Array.getSomes(Array.map(unitProperties(Array.join(properties, '\n\n')), appOf)), ['scope'])
})

it('marks a new invocation at the journalled start, not when the restart was queued', () => {
	const [started, stopped, scheduled] = APP_LIFECYCLE_MESSAGES
	const journal = Array.join(
		[
			entry(stopped, 300, 'old'),
			entry(started, 432, 'new'),
			entry(started, 500, 'new'),
			entry(started, 700, 'first', {boot: 'b'}),
			entry(scheduled, 850, '', {boot: 'b'}),
			entry(started, 921, 'second', {boot: 'b'}),
			entry(scheduled, 950, '', {boot: 'b'})
		],
		'\n'
	)
	assert.deepStrictEqual(restartTimes(lifecycleOf(journal), SPAN), [DateTime.makeUnsafe(432), DateTime.makeUnsafe(921)])
})

it('splits one journal read into each app’s starts, leaving out apps without any', () => {
	const [started, stopped] = APP_LIFECYCLE_MESSAGES
	const journal = Array.join(
		[
			entry(stopped, 300, 'old'),
			entry(stopped, 310, 'old', {unit: 'deslop-opm.service'}),
			entry(started, 432, 'new'),
			entry(started, 450, 'first', {unit: 'deslop-stash.service'})
		],
		'\n'
	)
	assert.deepStrictEqual(startsWithin(runsByApp(lifecycleOf(journal)), SPAN), [
		{app: 'scope', at: [DateTime.makeUnsafe(432)], crashes: [], stops: []}
	])
})

it('tells the crashes of the week from the stops of the hour', () => {
	const hours = 3_600_000
	const span = {after: DateTime.makeUnsafe(200 * hours), now: DateTime.makeUnsafe(201 * hours)}
	const journal = pipe(
		[20, 100, 200.5],
		Array.flatMap((at, index) => [
			entry(STARTED, at * hours - 1000, `${index}`),
			entry(FAILED, at * hours, `${index}`)
		]),
		Array.join('\n')
	)
	assert.deepStrictEqual(
		Array.map(startsWithin(runsByApp(lifecycleOf(journal)), span), app => [
			Array.map(app.crashes, crash => DateTime.toEpochMillis(crash.at) / hours),
			Array.map(app.stops, stop => DateTime.toEpochMillis(stop.at) / hours)
		]),
		[[[200.5, 100], [200.5]]]
	)
})

it('counts only what happened since the machine last started, but every crash of the week', () => {
	const span = {after: DateTime.makeUnsafe(0), now: DateTime.makeUnsafe(1000)}
	const journal = Array.join(
		[
			entry(STARTED, 100, 'a', {boot: 'before'}),
			entry(FAILED, 200, 'a', {boot: 'before'}),
			entry(STARTED, 300, 'b', {boot: 'before'}),
			entry(STARTED, 500, 'c'),
			entry(FAILED, 600, 'c'),
			entry(STARTED, 700, 'd')
		],
		'\n'
	)
	assert.deepStrictEqual(
		Array.map(startsWithin(runsByApp(lifecycleOf(journal)), span), app => [
			app.at.length,
			app.stops.length,
			app.crashes.length
		]),
		[[1, 1, 2]]
	)
})

it('keeps the entries of the hour and the twelve of each app before it', () => {
	const quiet = {unit: 'deslop-opm.service'}
	const journal = [
		entry(STARTED, 100, 'quiet', quiet),
		...Array.makeBy(20, index => entry(STARTED, 200 + index, `${index}`)),
		entry(FAILED, 400, '19')
	]
	assert.deepStrictEqual(
		Array.map(keepRecent(lifecycleOf(Array.join(journal, '\n')), SPAN.after), kept => kept.__REALTIME_TIMESTAMP / 1000),
		[100, ...Array.makeBy(12, index => 208 + index), 400]
	)
})

it('says how each run of the hour ended, the newest first, and calls one that was asked to stop no failure', () => {
	const [started, stopped, , exited, failed, consumed] = APP_LIFECYCLE_MESSAGES
	const journal = Array.join(
		[
			entry(started, 100, 'loop'),
			entry(exited, 400, 'loop', {status: 9}),
			entry(failed, 400, 'loop', {result: 'oom-kill'}),
			entry(consumed, 401, 'loop', {memory: 390e6}),
			entry(started, 410, 'update'),
			entry(exited, 600, 'update', {status: 130}),
			entry(failed, 600, 'update', {result: 'exit-code'}),
			entry(stopped, 601, 'update'),
			// A self-update or requested restart can exit 130/143 without a STOPPED record before Restart=always fires.
			entry(started, 602, 'self-restart'),
			entry(exited, 605, 'self-restart', {status: 130}),
			entry(failed, 605, 'self-restart', {result: 'exit-code'}),
			entry(started, 606, 'sigterm-stop'),
			entry(exited, 609, 'sigterm-stop', {status: 15}),
			entry(failed, 609, 'sigterm-stop', {result: 'signal'}),
			entry(stopped, 609, 'sigterm-stop'),
			entry(started, 610, 'crash'),
			entry(exited, 700, 'crash', {status: 1}),
			entry(failed, 700, 'crash', {result: 'exit-code'}),
			entry(started, 710, 'running')
		],
		'\n'
	)
	assert.deepStrictEqual(
		Array.map(stopsOf(lifecycleOf(journal), SPAN), stop => [
			DateTime.toEpochMillis(stop.at),
			stop.reason,
			Option.getOrUndefined(stop.memory),
			Option.getOrUndefined(Option.map(stop.ran, Duration.toMillis))
		]),
		[
			[700, 'Exited with code 1', undefined, 90],
			[609, 'Stopped', undefined, 3],
			[605, 'Stopped', undefined, 3],
			[600, 'Stopped', undefined, 190],
			[400, OUT_OF_MEMORY, 390e6, 300]
		]
	)
})

it('says no more of an ended run than the journal holds', () => {
	assert.deepStrictEqual(
		Array.map([{result: 'signal'}, {result: 'exit-code'}, {}], read => {
			const journal = `${entry(STARTED, 400, 'a')}\n${entry(FAILED, 500, 'a', read)}`
			return Array.map(stopsOf(lifecycleOf(journal), SPAN), Struct.get('reason'))
		}),
		[['Killed by a signal'], ['Exited with an error'], ['Failed']]
	)
})

// Why each unit of an answer failed.
function failuresOf(...answers: readonly string[]) {
	return Array.map(unitProperties(Array.join(answers, '\n \n')), failureOf)
}

it('distinguishes a failed start from a process exit and retains when it failed', () => {
	assert.deepStrictEqual(
		failuresOf(
			'Id=app.service\nActiveState=failed\nResult=exit-code\nExecMainCode=0\nExecMainStatus=203\nStateChangeTimestamp=@123',
			'Id=worker.service\nActiveState=failed\nResult=exit-code\nExecMainCode=1\nExecMainStatus=137\nStateChangeTimestamp='
		),
		[
			Option.some({at: Option.some(DateTime.makeUnsafe(123_000)), reason: 'Failed before starting'}),
			Option.some({at: Option.none(), reason: 'Exited with code 137 (SIGKILL)'})
		]
	)
})

it('reads why a unit waiting out its restart stopped, but not a running one or one that recovered', () => {
	const failures = failuresOf(
		'ActiveState=activating\nSubState=auto-restart\nResult=exit-code\nExecMainCode=1\nExecMainStatus=1',
		'ActiveState=activating\nSubState=auto-restart\nResult=exit-code\nExecMainCode=1\nExecMainStatus=130',
		'ActiveState=activating\nSubState=start\nResult=exit-code\nExecMainCode=1\nExecMainStatus=1',
		'ActiveState=active\nResult=success\nExecMainCode=0\nExecMainStatus=0'
	)
	assert.deepStrictEqual(Array.map(failures, Option.map(Struct.get('reason'))), [
		Option.some('Exited with code 1'),
		Option.none(),
		Option.none(),
		Option.none()
	])
})

it('keeps embedded equals in failure results and skips empty required values', () => {
	const failures = failuresOf(
		'ActiveState=failed\nResult=custom=a=b\nResult\nExecMainCode=1\nExecMainStatus=1',
		'ActiveState=failed\nResult=\nExecMainCode=1\nExecMainStatus=1'
	)
	assert.deepStrictEqual(Array.map(failures, Option.map(Struct.get('reason'))), [
		Option.some('Failed: custom=a=b'),
		Option.none()
	])
})

it('reads what 127.0.0.1 reaches and the processes behind it, a forged name hiding none, or nothing when a line is no socket', () => {
	const lines = Array.map(
		['*:1', '[::ffff:127.0.0.1]:2', '127.0.0.1%lo:3', '[::]:4', '[::1]:5'],
		address => `0 5 ${address} *:* users:(("x",pid=9",pid=111,fd=5),("",pid=112,fd=5))`
	)
	const read = loopbackSockets(Array.join([...lines, ''], '\n'))
	assert.deepStrictEqual(
		Array.map(Option.getOrThrow(read), socket => [socket.port, ...socket.processes]),
		[
			[1, 9, 111, 112],
			[2, 9, 111, 112],
			[3, 9, 111, 112]
		]
	)
	assert.isTrue(Option.isNone(loopbackSockets(`${lines[0]}\n0 5`)))
	// A process named with a line break, which would leave the first line with one holder.
	assert.isTrue(
		Option.isNone(loopbackSockets('0 5 *:1 *:* users:(("x",pid=111,fd=5),("\n0 0 *:2 *:* ",pid=112,fd=5))'))
	)
})

it('names the service a process runs in, the user’s apart from the machine’s of one name', () => {
	assert.deepStrictEqual(
		Array.map(
			[
				'0::/user.slice/user-1000.slice/user@1000.service/app.slice/stash.service\n',
				'0::/system.slice/stash.service/worker\n',
				'0::/user.slice/user-1000.slice/session-2.scope\n'
			],
			serviceOf
		),
		[Option.some('user:stash.service'), Option.some('system:stash.service'), Option.none()]
	)
})

it('reads a time systemd writes, and none for one that never came', () => {
	assert.deepStrictEqual(Array.map(['@1765900800', '@0', ''], momentOf), [
		Option.some(DateTime.makeUnsafe('2025-12-16T16:00:00Z')),
		Option.none(),
		Option.none()
	])
})
