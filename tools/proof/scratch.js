// What a proof starts and writes is gone however it ends: done, failed, interrupted or killed.
import {spawn} from 'node:child_process'
import {mkdtempSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'

// Its input closes when this process ends, whatever ended it.
const keeper = spawn(process.execPath, [join(import.meta.dirname, 'keeper.js')], {
	detached: true,
	stdio: ['pipe', 'ignore', 'ignore']
})
keeper.unref()
keeper.stdin.unref()

function tell(news) {
	keeper.stdin.write(`${JSON.stringify(news)}\n`)
}

export function scratchFolder(name) {
	const folder = mkdtempSync(join(tmpdir(), `proof-${name}-`))
	tell({add: true, folder})
	return folder
}

// Starts a command in a process group of its own, so its helpers end with it.
export function start(command, args, options) {
	const child = spawn(command, args, {...options, detached: true})
	if (child.pid) tell({add: true, group: child.pid})
	child.once('exit', () => {
		try {
			// What it left running in its group.
			process.kill(-child.pid, 'SIGKILL')
		} catch {
			// Nothing.
		}
		tell({add: false, group: child.pid})
	})
	return child
}
