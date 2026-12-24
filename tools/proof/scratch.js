// What a proof starts and writes is gone however it ends: done, failed or interrupted.
import {spawn} from 'node:child_process'
import {mkdtempSync, rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'

const folders = []
const running = new Set()

export function scratchFolder(name) {
	const folder = mkdtempSync(join(tmpdir(), `proof-${name}-`))
	folders.push(folder)
	return folder
}

// Starts a command in a process group of its own, so its helpers end with it.
export function start(command, args, options) {
	const child = spawn(command, args, {...options, detached: true})
	if (child.pid) running.add(child.pid)
	child.once('exit', () => running.delete(child.pid))
	return child
}

process.once('exit', () => {
	for (const group of running) {
		try {
			process.kill(-group, 'SIGKILL')
		} catch {
			// It ended by itself just now.
		}
	}
	for (const folder of folders) rmSync(folder, {force: true, maxRetries: 10, recursive: true, retryDelay: 100})
})
for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => process.exit(130))
