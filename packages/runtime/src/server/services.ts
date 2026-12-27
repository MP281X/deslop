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

// Whatever ends a server but `systemctl stop`, it comes back.
function serverUnits(name: string, home: string, command: string) {
	return [
		{file: SLICE, text: '[Unit]\nDescription=Deslop apps\n\n[Slice]\nCPUWeight=1000\nMemoryLow=1G\n'},
		{
			file: `deslop-${name}.service`,
			text: `[Unit]\nDescription=Deslop ${name}\nAfter=network-online.target\n\n[Service]\nType=simple\nSlice=${SLICE}\nEnvironment=NODE_ENV=production\nEnvironmentFile=-${String.replaceAll(`${home}/.deslop/${name}.env`, '%', '%%')}\nEnvironment=${systemdArgument(`PATH=${home}/.deslop/${name}/current/bin:${home}/.vite-plus/bin:/usr/local/bin:/usr/bin:/bin`)}\nExecStart=${command}\nUMask=0077\nRestart=always\nRestartSec=3\n\n[Install]\nWantedBy=default.target\n`
		}
	]
}

// Remove the previous installation's timer only under the app lifecycle lock, never while it is switching releases.
export const retireTimer = Effect.fn('Services.retireTimer')(function* (name: string) {
	const fs = yield* FileSystem.FileSystem
	const directory = yield* unitDirectory
	const timer = `deslop-${name}-update.timer`
	if (!(yield* fs.exists(`${directory}/${timer}`))) return
	yield* systemctl('disable', '--now', timer)
	yield* fs.remove(`${directory}/deslop-${name}-update.service`, {force: true})
	yield* fs.remove(`${directory}/${timer}`)
	yield* systemctl('daemon-reload')
})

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
	const home = yield* Config.String('HOME')
	yield* writeUnits(
		serverUnits(name, home, `${systemdArgument(`${home}/.deslop/${name}/current/dist/server.js`)}${options}`)
	)
	yield* systemctl('enable', `deslop-${name}.service`)
	yield* retireTimer(name)
})

export const uninstallService = Effect.fn('Services.uninstallService')(function* (name: string) {
	const fs = yield* FileSystem.FileSystem
	const path = yield* Path.Path
	const directory = yield* unitDirectory
	yield* retireTimer(name)
	yield* systemctl('disable', '--now', `deslop-${name}.service`)
	yield* fs.remove(path.join(directory, `deslop-${name}.service`), {force: true})
	yield* systemctl('daemon-reload')
	return `deslop-${name}.service removed; application data preserved\n`
})

export function serviceStatus(name: string) {
	return systemctl('show', `deslop-${name}.service`, '--property=LoadState,ActiveState,SubState,MainPID')
}
