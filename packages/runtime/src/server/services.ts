import {Array, Config, Effect, FileSystem, Option, Path, String, pipe} from 'effect'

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

// systemd may not have read the units yet, when an update was cut right after writing them.
export function restartService(name: string) {
	return Effect.andThen(systemctl('daemon-reload'), systemctl('restart', `deslop-${name}.service`))
}

const unitDirectory = Effect.gen(function* () {
	return (yield* Path.Path).join(yield* Config.String('HOME'), '.config', 'systemd', 'user')
})

// A release starts by its own first line, which names its flags and `node`: the one kept beside it, before any other here.
function startOf(name: string, home: string, command: string[]) {
	return `Environment=${systemdArgument(`PATH=${home}/.deslop/${name}/current/bin:${home}/.vite-plus/bin:/usr/local/bin:/usr/bin:/bin`)}\nExecStart=${pipe(command, Array.map(systemdArgument), Array.join(' '))}\nUMask=0077\n`
}

// Whatever ends a server but `systemctl stop`, it comes back.
function serverUnits(name: string, home: string, command: string[]) {
	return [
		{file: SLICE, text: '[Unit]\nDescription=Deslop apps\n\n[Slice]\nCPUWeight=1000\nMemoryLow=1G\n'},
		{
			file: `deslop-${name}.service`,
			text: `[Unit]\nDescription=Deslop ${name}\nAfter=network-online.target\n\n[Service]\nType=simple\nSlice=${SLICE}\nEnvironment=NODE_ENV=production\nEnvironmentFile=-${String.replaceAll(`${home}/.deslop/${name}.env`, '%', '%%')}\n${startOf(name, home, command)}Restart=always\nRestartSec=3\n\n[Install]\nWantedBy=default.target\n`
		}
	]
}

// A separate oneshot, so updating survives the restart of the app it updates.
function updateUnits(name: string, home: string, command: string[]) {
	return [
		{
			file: `deslop-${name}-update.service`,
			text: `[Unit]\nDescription=Update Deslop ${name}\n\n[Service]\nType=oneshot\n${startOf(name, home, [...command, 'service', 'update'])}`
		},
		{
			file: `deslop-${name}-update.timer`,
			text: `[Unit]\nDescription=Update Deslop ${name}\n\n[Timer]\nOnBootSec=5min\nOnUnitInactiveSec=10min\nRandomizedDelaySec=1min\n\n[Install]\nWantedBy=timers.target\n`
		}
	]
}

// Writes the units that say something new. Each is replaced whole, so a write cut short leaves the one that was there.
const writeUnits = Effect.fnUntraced(function* (units: ReturnType<typeof serverUnits>) {
	const fs = yield* FileSystem.FileSystem
	const directory = yield* unitDirectory
	yield* fs.makeDirectory(directory, {recursive: true})
	const changed = yield* Effect.filter(units, unit =>
		Effect.map(Effect.option(fs.readFileString(`${directory}/${unit.file}`)), text => !Option.contains(text, unit.text))
	)
	if (Array.isArrayEmpty(changed)) return
	yield* Effect.forEach(
		changed,
		Effect.fnUntraced(function* (unit) {
			const file = `${directory}/${unit.file}`
			yield* fs.writeFileString(`${file}.next`, unit.text, {mode: 0o600})
			yield* fs.rename(`${file}.next`, file)
		}),
		{concurrency: 1}
	)
	yield* systemctl('daemon-reload')
})

// `restart: false` leaves a running process alone, for one that reloads its own configuration.
export const installService = Effect.fn('Services.installService')(function* (
	name: string,
	command: string[],
	options: {restart?: false} = {}
) {
	const unit = `deslop-${name}.service`
	yield* writeUnits(serverUnits(name, yield* Config.String('HOME'), command))
	yield* systemctl('enable', unit)
	yield* options.restart === false ? systemctl('start', unit) : restartService(name)
	return `${unit} installed\n`
})

export const installUpdateService = Effect.fn('Services.installUpdateService')(function* (
	name: string,
	command: string[]
) {
	yield* writeUnits(updateUnits(name, yield* Config.String('HOME'), command))
	yield* systemctl('enable', '--now', `deslop-${name}-update.timer`)
})

// A release may change what its units say, so an update writes them as an install does. The server that already runs takes the new `Restart=`; the rest waits for its next start.
export const refreshServices = Effect.fn('Services.refreshServices')(function* (name: string, command: string[]) {
	const home = yield* Config.String('HOME')
	yield* writeUnits([...serverUnits(name, home, command), ...updateUnits(name, home, command)])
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
