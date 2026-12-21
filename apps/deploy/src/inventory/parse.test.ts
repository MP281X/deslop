import {assert, it} from '@effect/vitest'

import {Array, DateTime, HashSet, Option, Record, Schema, String, Struct} from 'effect'

import {APP_LIFECYCLE_MESSAGES, AppId, AppLifecycleEvent, UnitId} from './contract.ts'
import {
	appUnit,
	sampledProcess,
	ownedUnits,
	packagedUnits,
	restartTimes,
	socketLine,
	startsByApp,
	unitFailures,
	unitStarts
} from './parse.ts'
import {ipv4Reachable} from './shared.ts'

function unit(name: string, slice: string, trigger = '', type = 'simple') {
	return `Id=${name}.service\nLoadState=loaded\nSlice=${slice}.slice\nTriggeredBy=${trigger}\nType=${type}`
}

function entry(message: AppLifecycleEvent['MESSAGE_ID'], time: number, id: string, boot = 'a') {
	return Schema.encodeSync(AppLifecycleEvent)({
		__REALTIME_TIMESTAMP: time * 1000,
		_BOOT_ID: boot,
		MESSAGE_ID: message,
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

it('samples only processes in the matching user manager and slice', () => {
	const cgroup = '0::/user.slice/user-1000.slice/user@1000.service/deslop.slice/deslop-scope.service/worker\n'
	assert.deepStrictEqual(sampledProcess(1000, cgroup), Option.some(AppId.make('service:user:deslop-scope.service')))
	assert.deepStrictEqual(sampledProcess(1001, cgroup), Option.none())
})

it('samples only T3 Code and its agents in this user manager without granting control', () => {
	const base = '0::/user.slice/user-1000.slice/user@1000.service/app.slice/'
	const app = AppId.make('service:user:t3code.service')
	assert.deepStrictEqual(sampledProcess(1000, `${base}t3code.service\n`), Option.some(app))
	assert.deepStrictEqual(sampledProcess(1000, `${base}app-t3code.slice/agents.slice/job.scope\n`), Option.some(app))
	assert.deepStrictEqual(sampledProcess(1000, `${base}t3code.service-other\n`), Option.none())
	assert.deepStrictEqual(sampledProcess(1000, `${base}app-t3code-other.slice/job.scope\n`), Option.none())
	assert.deepStrictEqual(sampledProcess(1001, `${base}t3code.service\n`), Option.none())
	assert.deepStrictEqual(sampledProcess(1000, '0::/system.slice/t3code.service\n'), Option.none())
	assert.deepStrictEqual(appUnit(app), Option.none())
})

it('marks a new invocation at the journalled start, not when the restart was queued', () => {
	const [started, stopped, scheduled] = APP_LIFECYCLE_MESSAGES
	const journal = Array.join(
		[
			entry(stopped, 300, 'old'),
			entry(started, 432, 'new'),
			entry(started, 500, 'new'),
			entry(started, 700, 'first', 'b'),
			entry(scheduled, 850, '', 'b'),
			entry(started, 921, 'second', 'b'),
			entry(scheduled, 950, '', 'b')
		],
		'\n'
	)
	assert.deepStrictEqual(restartTimes(journal, DateTime.makeUnsafe(350), DateTime.makeUnsafe(1000)), [
		DateTime.makeUnsafe(432),
		DateTime.makeUnsafe(921)
	])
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
	assert.deepStrictEqual(startsByApp(journal, DateTime.makeUnsafe(350), DateTime.makeUnsafe(1000)), [
		{at: [DateTime.makeUnsafe(432)], id: AppId.make('service:user:deslop-scope.service')}
	])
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

it('reads a quoted process name and keeps a dual-stack wildcard within loopback reach', () => {
	const socket = Option.getOrThrow(socketLine('tcp LISTEN 0 5 *:31000 *:* users:(("name"quote",pid=111,fd=5))'))
	assert.deepStrictEqual(Array.map(socket.processes, Struct.get('name')), ['name"quote'])
	assert.isTrue(ipv4Reachable(socket.address))
	assert.isFalse(ipv4Reachable('[::]:31000'))
	assert.isFalse(ipv4Reachable('[::1]:31000'))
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
