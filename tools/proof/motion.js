// What a gesture costs an iPhone app in the Duo Simulator: `node tools/proof/motion.js <agent-device> <bundle id> --udid <simulator> [--open x,y --close x,y] [--runs 5] [--only unfold,scroll]`.
// `<agent-device>` is the command `device_open` gives, and the app any installed build: `motion/frames.m` is put into it as it starts, so a base and a change are watched the same way.
// `heavy` and `cost` count processor time, which a busy Mac leaves as it is. `late` and `longest` are what was seen, on the Mac and not on a phone.
import {execFile} from 'node:child_process'
import {readFileSync} from 'node:fs'
import {join} from 'node:path'
import {setTimeout as sleep} from 'node:timers/promises'
import {parseArgs, promisify} from 'node:util'

const run = promisify(execFile)
const {positionals, values} = parseArgs({
	allowPositionals: true,
	options: {
		close: {type: 'string'},
		only: {type: 'string'},
		open: {type: 'string'},
		runs: {default: '5', type: 'string'},
		udid: {type: 'string'}
	}
})
const [device, app] = positionals
if (!device || !app || !values.udid) throw new Error('Usage: motion.js <agent-device> <bundle id> --udid <simulator>')

const MAC = process.env.SIMULATOR_MAC ?? 'matteopaludgnach@macbook-pro'
// A frame of the phone, at 120 Hz.
const FRAME = 1000 / 120
const files = `/tmp/deslop-motion-${values.udid}`

async function mac(command, input = '') {
	const options = ['BatchMode=yes', 'ControlMaster=auto', 'ControlPath=~/.ssh/deslop-motion-%C', 'ControlPersist=60']
	const running = run('ssh', [...options.flatMap(option => ['-o', option]), MAC, command], {maxBuffer: 1 << 28})
	running.child.stdin.end(input)
	return (await running).stdout
}

function act(...args) {
	return run(device, args)
}

function hinge(...steps) {
	return act('fold', '--keyframes', JSON.stringify(steps.map(([atMs, angle]) => ({angle, atMs}))))
}

const scroll = ['--duration-ms', '120', '--no-post-gesture-stabilization']

// In the order they are made, starting and ending folded, so each one leaves the app where the next begins.
const gestures = {
	unfold: () => hinge([0, 0], [1000, 180]),
	fold: () => hinge([0, 180], [1000, 0]),
	// Turned back after the app has moved to the other screen.
	back: () => hinge([0, 0], [500, 90], [1000, 0]),
	scroll: async () => {
		await act('scroll', 'down', '0.6', ...scroll)
		await act('scroll', 'down', '0.6', ...scroll)
	},
	scrolled: async () => {
		await act('scroll', 'down', '0.6', ...scroll)
		await hinge([0, 0], [600, 180])
	},
	folded: () => hinge([0, 180], [300, 0]),
	open: () => act('press', ...values.open.split(',')),
	close: () => act('press', ...values.close.split(','))
}

function median(numbers) {
	return numbers.toSorted((one, other) => one - other)[Math.floor(numbers.length / 2)] ?? 0
}

// One gesture's frames, summed up. It is settled once no frame costs more than the phone has for one.
function read(lines) {
	const frames = lines.map(line => {
		const [at, gap, due, main, script, decodes, size] = line.split(',')
		return {
			at: Number(at),
			decodes: Number(decodes),
			due: Number(due),
			gap: Number(gap),
			main: Number(main),
			script: Number(script),
			size
		}
	})
	const steps = frames.slice(1).map((frame, before) => ({...frame, cost: frame.main - frames[before].main}))
	const heavy = steps.filter(step => step.cost > FRAME)
	const first = frames[0]
	const last = frames.at(-1)
	return {
		sizes: steps.filter((step, at) => step.size !== frames[at].size).length,
		heavy: heavy.length,
		cost: Math.max(...steps.map(step => step.cost)),
		main: last.main - first.main,
		script: last.script - first.script,
		decodes: last.decodes - first.decodes,
		late: steps.filter(step => step.gap > step.due * 1.5).length,
		longest: Math.max(...steps.map(step => step.gap)),
		settled: heavy.length === 0 ? 0 : heavy.at(-1).at - heavy[0].at + heavy[0].gap
	}
}

const source = readFileSync(join(import.meta.dirname, 'motion/frames.m'), 'utf8')
await mac(
	`cat > ${files}.m && xcrun --sdk iphonesimulator clang -dynamiclib -fobjc-arc -fmodules -arch arm64 -mios-simulator-version-min=27.1 -framework UIKit -framework ImageIO -o ${files}.dylib ${files}.m`,
	source
)
// Only simctl starts an app with a library in it; everything after goes through the device tools.
await mac(
	`xcrun simctl terminate ${values.udid} ${app} 2>/dev/null; SIMCTL_CHILD_DYLD_INSERT_LIBRARIES=${files}.dylib SIMCTL_CHILD_DESLOP_FRAMES=${files}.csv xcrun simctl launch ${values.udid} ${app}`
)
await act('open', app, '--no-snapshot')
await sleep(3000)

const count = async () => Number(await mac(`wc -l < ${files}.csv`))
const asked = Object.keys(gestures).filter(
	name => (values.only?.split(',').includes(name) ?? true) && (name in values || !['close', 'open'].includes(name))
)
await gestures.folded()
const runs = Object.fromEntries(asked.map(name => [name, []]))
for (let turn = 0; turn < Number(values.runs); turn++) {
	for (const name of asked) {
		const from = await count()
		// Under load the device tools sometimes lose a gesture: that run is left out.
		const made = await gestures[name]().then(
			() => true,
			() => false
		)
		await sleep(700)
		if (!made) continue
		runs[name].push(read((await mac(`tail -n +${from} ${files}.csv`)).trim().split('\n').slice(0, -1)))
	}
}
console.table(
	Object.fromEntries(
		Object.entries(runs)
			.filter(([, all]) => all.length > 0)
			.map(([name, all]) => [
				name,
				{
					runs: all.length,
					...Object.fromEntries(
						Object.keys(all[0]).map(key => [key, Math.round(median(all.map(one => one[key])) * 10) / 10])
					)
				}
			])
	)
)
