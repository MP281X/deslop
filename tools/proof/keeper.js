// Outlives what started it: told line by line what a proof runs and writes, and cleans up once the proof is gone, also when it was killed.
import {rmSync} from 'node:fs'
import {createInterface} from 'node:readline'

const kept = {folder: new Set(), group: new Set()}
// What ends a proof may reach this too, before there is anything to clean up.
for (const signal of ['SIGHUP', 'SIGINT', 'SIGTERM']) process.on(signal, () => {})
for await (const line of createInterface({input: process.stdin})) {
	const {add, folder, group} = JSON.parse(line)
	const [set, value] = group ? [kept.group, group] : [kept.folder, folder]
	if (add) set.add(value)
	else set.delete(value)
}
for (const group of kept.group) {
	try {
		process.kill(-group, 'SIGKILL')
	} catch {
		// It ended by itself just now.
	}
}
for (const folder of kept.folder) rmSync(folder, {force: true, maxRetries: 10, recursive: true, retryDelay: 100})
