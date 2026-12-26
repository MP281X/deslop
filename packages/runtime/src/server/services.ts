import {Array, Config, Effect, FileSystem, Option, Path, String, Struct, pipe} from 'effect'

import {executeProcess} from '#server/process.ts'

// The apps' own slice, beside the app.slice where agents run: under contention the apps get ten times an agent's CPU share, and reclaim spares their first gigabyte. Both weigh only what the apps use, so idle apps take nothing from agents.
const SLICE = 'deslop.slice'

// systemd expands percent specifiers even inside a quoted argument.
function systemdArgument(value: string) {
	return `"${pipe(value, String.replaceAll('\\', '\\\\'), String.replaceAll('"', '\\"'), String.replaceAll('%', '%%'), String.replaceAll('$', '$$$$'), String.replaceAll('\n', '\\n'), String.replaceAll('\r', '\\r'))}"`
}

function systemctl(...args: string[]) {
	return executeProcess('systemctl', ['--user', ...args])
}

export function restartService(name: string) {
	return systemctl('restart', `deslop-${name}.service`)
}

const unitDirectory = Effect.gen(function* () {
	return (yield* Path.Path).join(yield* Config.String('HOME'), '.config', 'systemd', 'user')
})

// `release` is the link whose Node comes first on the PATH, for a server.js that starts by its own first line, which names its flags and `node`.
function startOf(name: string, home: string, release: string, command: string) {
	return `Environment=${systemdArgument(`PATH=${home}/.deslop/${name}/${release}/bin:${home}/.vite-plus/bin:/usr/local/bin:/usr/bin:/bin`)}\nExecStart=${command}\nUMask=0077\n`
}

// Whatever ends a server but `systemctl stop`, it comes back.
function serverUnits(name: string, home: string, command: string) {
	return [
		{file: SLICE, text: '[Unit]\nDescription=Deslop apps\n\n[Slice]\nCPUWeight=1000\nMemoryLow=1G\n'},
		{
			file: `deslop-${name}.service`,
			text: `[Unit]\nDescription=Deslop ${name}\nAfter=network-online.target\n\n[Service]\nType=simple\nSlice=${SLICE}\nEnvironment=NODE_ENV=production\nEnvironmentFile=-${String.replaceAll(`${home}/.deslop/${name}.env`, '%', '%%')}\n${startOf(name, home, 'current', command)}Restart=always\nRestartSec=3\n\n[Install]\nWantedBy=default.target\n`
		}
	]
}

function entryOf(name: string, home: string, release: string) {
	return systemdArgument(`${home}/.deslop/${name}/${release}/dist/server.js`)
}

// The updater is a separate oneshot, so updating survives the restart of the app it updates, and runs the release that last served, so one on trial cannot take it down. `options` are the app's own, as the units write them.
function appUnits(name: string, home: string, options: string) {
	return [
		...serverUnits(name, home, `${entryOf(name, home, 'current')}${options}`),
		{
			file: `deslop-${name}-update.service`,
			text: `[Unit]\nDescription=Update Deslop ${name}\n\n[Service]\nType=oneshot\n${startOf(name, home, 'proven', `${entryOf(name, home, 'proven')}${options} "service" "update"`)}`
		},
		{
			file: `deslop-${name}-update.timer`,
			text: `[Unit]\nDescription=Update Deslop ${name}\n\n[Timer]\nOnBootSec=5min\nOnUnitInactiveSec=10min\nRandomizedDelaySec=1min\n\n[Install]\nWantedBy=timers.target\n`
		}
	]
}

// Writes the units that say something new, each replaced whole, so a write cut short leaves the one that was there, with the options only it knows. systemd itself tells whether it still has to read any, from a write cut short before too.
const writeUnits = Effect.fnUntraced(function* (units: ReturnType<typeof serverUnits>) {
	const fs = yield* FileSystem.FileSystem
	const directory = yield* unitDirectory
	yield* fs.makeDirectory(directory, {recursive: true})
	yield* Effect.forEach(
		units,
		Effect.fnUntraced(function* (unit) {
			const file = `${directory}/${unit.file}`
			if (Option.contains(yield* Effect.option(fs.readFileString(file)), unit.text)) return
			yield* fs.writeFileString(`${file}.next`, unit.text, {mode: 0o600})
			yield* fs.rename(`${file}.next`, file)
		}),
		{concurrency: 1}
	)
	const stale = yield* systemctl('show', '--property=NeedDaemonReload', ...Array.map(units, Struct.get('file')))
	if (String.includes(stale, '=yes')) yield* systemctl('daemon-reload')
})

// `restart: false` leaves a running process alone, for one that reloads its own configuration.
export const installService = Effect.fn('Services.installService')(function* (
	name: string,
	command: string[],
	options: {restart?: false} = {}
) {
	const unit = `deslop-${name}.service`
	yield* writeUnits(
		serverUnits(name, yield* Config.String('HOME'), pipe(command, Array.map(systemdArgument), Array.join(' ')))
	)
	yield* systemctl('enable', unit)
	yield* systemctl(options.restart === false ? 'start' : 'restart', unit)
	return `${unit} installed\n`
})

export const installApp = Effect.fn('Services.installApp')(function* (name: string, args: string[]) {
	const options = pipe(
		args,
		Array.map(value => ` ${systemdArgument(value)}`),
		Array.join('')
	)
	yield* writeUnits(appUnits(name, yield* Config.String('HOME'), options))
	yield* systemctl('enable', `deslop-${name}.service`, `deslop-${name}-update.timer`)
	yield* systemctl('start', `deslop-${name}-update.timer`)
})

// A release may change what the units say around the options this machine installed it with, so an update writes them again. The server that already runs takes the new `Restart=`; the rest waits for its next start.
export const refreshApp = Effect.fn('Services.refreshApp')(function* (name: string) {
	const fs = yield* FileSystem.FileSystem
	const home = yield* Config.String('HOME')
	const written = yield* fs.readFileString(`${yield* unitDirectory}/deslop-${name}.service`)
	const options = yield* pipe(
		String.split(written, '\n'),
		Array.findFirst(String.startsWith('ExecStart=')),
		Option.map(String.split(entryOf(name, home, 'current'))),
		Option.flatMap(Array.get(1)),
		Effect.fromOption
	)
	yield* writeUnits(appUnits(name, home, options))
})

export const uninstallService = Effect.fn('Services.uninstallService')(function* (name: string) {
	const fs = yield* FileSystem.FileSystem
	const path = yield* Path.Path
	const directory = yield* unitDirectory
	yield* systemctl('disable', '--now', `deslop-${name}-update.timer`, `deslop-${name}.service`)
	// The timer's oneshot may already be running; stopping waits for it.
	yield* systemctl('stop', `deslop-${name}-update.service`)
	yield* Effect.forEach(
		[`deslop-${name}.service`, `deslop-${name}-update.service`, `deslop-${name}-update.timer`],
		file => fs.remove(path.join(directory, file), {force: true}),
		{concurrency: 1}
	)
	yield* systemctl('daemon-reload')
	return `deslop-${name}.service removed; application data preserved\n`
})

export function serviceStatus(name: string) {
	return systemctl('show', `deslop-${name}.service`, '--property=LoadState,ActiveState,SubState,MainPID')
}
