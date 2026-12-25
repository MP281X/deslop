// What a gesture costs an iPhone app in the Duo Simulator: `node tools/proof/motion.js <agent-device> <bundle id ...> --udid <simulator> [--open x,y --close x,y,x,y] [--runs 5] [--only unfold,scroll]`.
// `<agent-device>` is the command `device_open` gives, and the app any installed build: `motion/frames.m` is put into it as it starts, so a base and a change, installed beside each other, are watched the same way, in turns.
// `worst` and `work` are the main thread's instructions in millions, in one frame and in all: a busy Mac leaves them as they are. `heavy`, `cost` and `script` are processor milliseconds. `late`, `longest` and `settled` are what was seen, on the Mac and not on a phone.
import {execFile} from 'node:child_process'
import {readFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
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
const [device, ...apps] = positionals
if (apps.length === 0 || !values.udid)
	throw new Error('Usage: motion.js <agent-device> <bundle id ...> --udid <simulator>')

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

// A tap at `x,y`, or a swipe along `x,y,x,y`.
function touch(at) {
	const points = at.split(',')
	return act(points.length === 4 ? 'swipe' : 'press', ...points)
}

const scroll = ['--duration-ms', '120', '--no-post-gesture-stabilization']

// In the order they are made. Only those in `fromOpen` begin open.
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
	open: () => touch(values.open),
	close: () => touch(values.close)
}

const fromOpen = ['fold', 'folded']

function median(numbers) {
	return numbers.toSorted((one, other) => one - other)[Math.floor(numbers.length / 2)] ?? 0
}

// One gesture's frames, summed up. It is settled once no frame costs more than the phone has for one.
function read(lines) {
	const frames = lines.map(line => {
		const [at, gap, due, main, script, decodes, size, work] = line.split(',')
		return {
			at: Number(at),
			decodes: Number(decodes),
			due: Number(due),
			gap: Number(gap),
			main: Number(main),
			script: Number(script),
			size,
			work: Number(work)
		}
	})
	const steps = frames
		.slice(1)
		.map((frame, before) => ({
			...frame,
			cost: frame.main - frames[before].main,
			worked: frame.work - frames[before].work
		}))
	const heavy = steps.filter(step => step.cost > FRAME)
	const first = frames[0]
	const last = frames.at(-1)
	return {
		sizes: steps.filter((step, at) => step.size !== frames[at].size).length,
		heavy: heavy.length,
		cost: Math.max(...steps.map(step => step.cost)),
		worst: Math.max(...steps.map(step => step.worked)),
		work: last.work - first.work,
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
	apps
		.map(
			app =>
				`xcrun simctl terminate ${values.udid} ${app} 2>/dev/null; SIMCTL_CHILD_DYLD_INSERT_LIBRARIES=${files}.dylib SIMCTL_CHILD_DESLOP_FRAMES=${files}-${app}.csv xcrun simctl launch ${values.udid} ${app}`
		)
		.join('; ')
)

const asked = Object.keys(gestures).filter(
	name => (values.only?.split(',').includes(name) ?? true) && (name in values || !['close', 'open'].includes(name))
)
const runs = []
for (let turn = 0; turn < Number(values.runs); turn++) {
	for (const app of apps) {
		await act('open', app, '--no-snapshot')
		await sleep(turn === 0 ? 3000 : 700)
		// Look at it: an app that shows an error is quick too.
		// Where the last turn's scrolling left it, there may be nothing more to scroll. The command fails on a page that is at its top already.
		await act('scroll', 'top').catch(() => {})
		if (turn === 0) console.log((await act('screenshot', join(tmpdir(), `motion-${app}.png`))).stdout.trim())
		for (const gesture of asked) {
			await act('fold', fromOpen.includes(gesture) ? 'open' : 'closed')
			await sleep(500)
			const from = Number(await mac(`wc -l < ${files}-${app}.csv`))
			// Under load the device tools sometimes lose a gesture: that run is left out. Without its item opened or closed, all that follow would measure another page.
			const made = await gestures[gesture]().then(
				() => true,
				problem => {
					if (gesture in values) throw problem
					return false
				}
			)
			await sleep(700)
			const lines = (await mac(`tail -n +${from} ${files}-${app}.csv`)).trim().split('\n').slice(0, -1)
			if (made && lines.length > 1) runs.push({app, gesture, ...read(lines)})
		}
	}
}
console.log(`load ${(await mac('sysctl -n vm.loadavg')).trim()}`)
console.table(
	asked.flatMap(gesture =>
		apps.map(app => {
			const made = runs.filter(one => one.app === app && one.gesture === gesture)
			const figures = Object.keys(made[0] ?? {}).slice(2)
			return {
				gesture,
				app,
				runs: made.length,
				...Object.fromEntries(figures.map(key => [key, Math.round(median(made.map(one => one[key])) * 10) / 10]))
			}
		})
	)
)
