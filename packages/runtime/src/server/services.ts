import {Array, Config, Effect, FileSystem, Path, String, pipe} from 'effect'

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

const unitDirectory = Effect.gen(function* () {
	return (yield* Path.Path).join(yield* Config.String('HOME'), '.config', 'systemd', 'user')
})

// Whatever ends a server but `systemctl stop`, it comes back.
function unitText(name: string, home: string, execStart: string) {
	return `[Unit]\nDescription=Deslop ${name}\nAfter=network-online.target\n\n[Service]\nType=simple\nSlice=${SLICE}\nEnvironment=NODE_ENV=production\nEnvironment=${systemdArgument(`PATH=${home}/.vite-plus/bin:/usr/local/bin:/usr/bin:/bin`)}\nEnvironmentFile=-${String.replaceAll(`${home}/.deslop/${name}.env`, '%', '%%')}\n${execStart}\nRestart=always\nRestartSec=3\nUMask=0077\n\n[Install]\nWantedBy=default.target\n`
}

// Replaced whole, so a write cut short leaves the unit that was there, with the command only it knows.
const writeUnit = Effect.fnUntraced(function* (file: string, text: string) {
	const fs = yield* FileSystem.FileSystem
	yield* fs.writeFileString(`${file}.next`, text, {mode: 0o600})
	yield* fs.rename(`${file}.next`, file)
})

// `restart: false` leaves a running process alone, for one that reloads its own configuration.
export const installService = Effect.fn('Services.installService')(function* (
	name: string,
	command: string[],
	options: {restart?: false} = {}
) {
	const fs = yield* FileSystem.FileSystem
	const path = yield* Path.Path
	const home = yield* Config.String('HOME')
	const directory = yield* unitDirectory
	const unit = `deslop-${name}.service`
	yield* fs.makeDirectory(directory, {recursive: true})
	yield* fs.writeFileString(
		path.join(directory, SLICE),
		'[Unit]\nDescription=Deslop apps\n\n[Slice]\nCPUWeight=1000\nMemoryLow=1G\n',
		{mode: 0o600}
	)
	yield* writeUnit(
		path.join(directory, unit),
		unitText(name, home, `ExecStart=${pipe(command, Array.map(systemdArgument), Array.join(' '))}`)
	)
	yield* systemctl('daemon-reload')
	yield* systemctl('enable', unit)
	yield* systemctl(options.restart === false ? 'start' : 'restart', unit)
	return `${unit} installed\n`
})

// A release may change what the unit says around the command this machine installed it with, so an update writes it again. The server that already runs takes the new `Restart=`; the rest waits for its next start.
export const refreshService = Effect.fn('Services.refreshService')(function* (name: string) {
	const fs = yield* FileSystem.FileSystem
	const file = (yield* Path.Path).join(yield* unitDirectory, `deslop-${name}.service`)
	const written = yield* fs.readFileString(file)
	const execStart = yield* pipe(
		String.split(written, '\n'),
		Array.findFirst(String.startsWith('ExecStart=')),
		Effect.fromOption
	)
	const unit = unitText(name, yield* Config.String('HOME'), execStart)
	if (unit === written) return
	yield* writeUnit(file, unit)
	yield* systemctl('daemon-reload')
})

// A separate oneshot, so updating survives the restart of the app it updates.
export const installUpdateService = Effect.fn('Services.installUpdateService')(function* (
	name: string,
	command: string[]
) {
	const fs = yield* FileSystem.FileSystem
	const path = yield* Path.Path
	const directory = yield* unitDirectory
	const unit = `deslop-${name}-update`
	yield* fs.writeFileString(
		path.join(directory, `${unit}.service`),
		`[Unit]\nDescription=Update Deslop ${name}\n\n[Service]\nType=oneshot\nExecStart=${pipe(command, Array.map(systemdArgument), Array.join(' '))}\nUMask=0077\n`,
		{mode: 0o600}
	)
	yield* fs.writeFileString(
		path.join(directory, `${unit}.timer`),
		`[Unit]\nDescription=Update Deslop ${name}\n\n[Timer]\nOnBootSec=5min\nOnUnitInactiveSec=10min\nRandomizedDelaySec=1min\n\n[Install]\nWantedBy=timers.target\n`,
		{mode: 0o600}
	)
	yield* systemctl('daemon-reload')
	yield* systemctl('enable', '--now', `${unit}.timer`)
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

export function restartService(name: string) {
	return systemctl('restart', `deslop-${name}.service`)
}
