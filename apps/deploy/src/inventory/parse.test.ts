import {assert, it} from '@effect/vitest'

import {Array, DateTime, Duration, HashSet, Option, Record, Schema, String, Struct} from 'effect'

import {APP_LIFECYCLE_MESSAGES, AppId, AppLifecycleEvent, UnitId} from './contract.ts'
import {
	appUnit,
	loopbackSockets,
	serviceOf,
	ownedUnits,
	packagedUnits,
	restartTimes,
	startsByApp,
	unitFailures,
	unitStarts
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
	read: {readonly boot?: string; readonly memory?: number; readonly result?: string; readonly status?: number} = {}
) {
	return Schema.encodeSync(AppLifecycleEvent)({
		__REALTIME_TIMESTAMP: time * 1000,
		_BOOT_ID: read.boot ?? 'a',
		EXIT_STATUS: Option.fromUndefinedOr(read.status),
		MEMORY_PEAK: Option.fromUndefinedOr(read.memory),
		MESSAGE_ID: message,
		UNIT_RESULT: Option.fromUndefinedOr(read.result),
		USER_INVOCATION_ID: Option.some(id)
	})
}

// A lifecycle entry as the batched read sees it, naming its unit.
function ofUnit(name: string, line: string) {
	return `${String.slice(line, 0, -1)},"USER_UNIT":"${name}"}`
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
	assert.deepStrictEqual(
		ownedUnits(Array.join(properties, '\n\n')).owned,
		HashSet.make(UnitId.make('deslop-scope.service'))
	)
	assert.deepStrictEqual(appUnit(AppId.make('service:system:deslop-scope.service')), Option.none())
	assert.deepStrictEqual(appUnit(AppId.make('service:user:deslop-*.service')), Option.none())
	assert.deepStrictEqual(appUnit(AppId.make('service:user:deslop-deploy-caddy.service')), Option.none())
})

it('tells a unit a system package installed from his own and transient ones by its unit file', () => {
	const properties = [
		'Id=at-spi-dbus-bus.service\nFragmentPath=/usr/lib/systemd/user/at-spi-dbus-bus.service',
		'Id=minecraft.service\nFragmentPath=/home/me/.config/systemd/user/minecraft.service',
		'Id=preview-one.service\nFragmentPath=/run/user/1000/systemd/transient/preview-one.service'
	]
	assert.deepStrictEqual(
		packagedUnits(Array.join(properties, '\n\n')),
		HashSet.make(UnitId.make('at-spi-dbus-bus.service'))
	)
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

it('splits one journal read into each owned app’s starts, leaving out others and apps without any', () => {
	const [started, stopped] = APP_LIFECYCLE_MESSAGES
	const journal = Array.join(
		[
			ofUnit('deslop-scope.service', entry(stopped, 300, 'old')),
			ofUnit('deslop-opm.service', entry(stopped, 310, 'old')),
			ofUnit('minecraft.service', entry(stopped, 320, 'old')),
			ofUnit('deslop-scope.service', entry(started, 432, 'new')),
			ofUnit('minecraft.service', entry(started, 440, 'new')),
			ofUnit('deslop-stash.service', entry(started, 450, 'first'))
		],
		'\n'
	)
	assert.deepStrictEqual(startsByApp(journal, SPAN), [
		{at: [DateTime.makeUnsafe(432)], id: AppId.make('service:user:deslop-scope.service'), stops: []}
	])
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

it('distinguishes a failed start from a process exit and retains when it failed', () => {
	const failures = unitFailures(
		'Id=app.service\nActiveState=failed\nResult=exit-code\nExecMainCode=0\nExecMainStatus=203\nStateChangeTimestamp=@123\n\nId=worker.service\nActiveState=failed\nResult=exit-code\nExecMainCode=1\nExecMainStatus=137\nStateChangeTimestamp=@124\n'
	)
	assert.deepStrictEqual(
		Record.get(failures, UnitId.make('app.service')),
		Option.some({at: Option.some(DateTime.makeUnsafe(123_000)), reason: 'Failed before starting'})
	)
	assert.strictEqual(
		Option.getOrThrow(Record.get(failures, UnitId.make('worker.service'))).reason,
		'Exited with code 137 (SIGKILL)'
	)
})

it('reads why a unit waiting out its restart stopped, but not a running one', () => {
	const failures = unitFailures(
		'Id=sync.service\nActiveState=activating\nSubState=auto-restart\nResult=exit-code\nExecMainCode=1\nExecMainStatus=1\n\nId=web.service\nActiveState=activating\nSubState=start\nResult=exit-code\nExecMainCode=1\nExecMainStatus=1\n'
	)
	assert.strictEqual(Option.getOrThrow(Record.get(failures, UnitId.make('sync.service'))).reason, 'Exited with code 1')
	assert.isTrue(Option.isNone(Record.get(failures, UnitId.make('web.service'))))
})

it('keeps embedded equals in failure results and skips empty required values', () => {
	const failures = unitFailures(
		Array.join(
			[
				'Id=app.service\nActiveState=failed\nResult=timeout\nExecMainCode=1\nExecMainStatus=1',
				'Id=app.service\nActiveState=failed\nResult=custom=a=b\nResult\nExecMainCode=1\nExecMainStatus=1',
				'Id=worker.service\nActiveState=failed\nResult=\nExecMainCode=1\nExecMainStatus=1'
			],
			'\n \n'
		)
	)
	assert.deepStrictEqual(
		Record.get(failures, UnitId.make('app.service')),
		Option.some({at: Option.none(), reason: 'Failed: custom=a=b'})
	)
	assert.deepStrictEqual(Record.get(failures, UnitId.make('worker.service')), Option.none())
})

it('gives no reason for a unit that recovered after it was listed', () => {
	assert.isTrue(
		Record.isEmptyRecord(
			unitFailures(
				'Id=systemd-journald.service\nActiveState=active\nResult=success\nExecMainCode=0\nExecMainStatus=0\nStateChangeTimestamp=@125\n'
			)
		)
	)
})

it('reads what 127.0.0.1 reaches and the processes behind it, a forged name hiding none, or nothing when a line is no socket', () => {
	const lines = Array.map(
		['*:1', '[::ffff:127.0.0.1]:2', '127.0.0.1%lo:3', '[::]:4', '[::1]:5'],
		address => `tcp LISTEN 0 5 ${address} *:* users:(("x",pid=9",pid=111,fd=5),("",pid=112,fd=5))`
	)
	const read = loopbackSockets(Array.join([...lines, 'udp UNCONN 0 0 0.0.0.0:6 0.0.0.0:*', ''], '\n'))
	assert.deepStrictEqual(
		Array.map(Option.getOrThrow(read), socket => [socket.port, ...socket.processes]),
		[
			[1, 9, 111, 112],
			[2, 9, 111, 112],
			[3, 9, 111, 112]
		]
	)
	assert.isTrue(Option.isNone(loopbackSockets(`${lines[0]}\ntcp LISTEN`)))
	// A process named with a line break, which would leave the first line with one holder.
	assert.isTrue(
		Option.isNone(
			loopbackSockets('tcp LISTEN 0 5 *:1 *:* users:(("x",pid=111,fd=5),("\ntcp L 0 0 *:2 ",pid=112,fd=5))')
		)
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

it('reads when each unit’s current run began, skipping units that never entered their active state', () => {
	const starts = unitStarts(
		Array.join(
			[
				'Id=scope.service\nFragmentPath=/home/me/scope.service\nActiveEnterTimestamp=@1765900800',
				'Id=idle.service\nFragmentPath=/home/me/idle.service\nActiveEnterTimestamp=',
				'Id=never.service\nActiveEnterTimestamp=@0'
			],
			'\n\n'
		)
	)
	assert.deepStrictEqual(Record.keys(starts), ['scope.service'])
	assert.strictEqual(
		DateTime.toEpochMillis(starts[UnitId.make('scope.service')] ?? DateTime.makeUnsafe(0)),
		1_765_900_800_000
	)
})
