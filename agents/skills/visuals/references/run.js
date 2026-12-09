// Repo-agnostic CLI helper for visual audits, journey bundling, video cuts, and still crops.
// Usage: node ~/.claude/skills/visuals/references/run.js <audit|journey|cut <cut.json>|crop <video> <sec> <x,y,w,h> <viewportW> <out.png>>
import {execFileSync} from 'node:child_process'
import {chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync} from 'node:fs'
import {homedir} from 'node:os'
import {join} from 'node:path'

const dir = import.meta.dirname
const mediaDirs = [join(dir, '../../../../apps/stash/src/media'), join(homedir(), 'deslop/apps/stash/src/media')]

function emit(content, outPath) {
	if (outPath) {
		writeFileSync(outPath, content, 'utf8')
		console.log(outPath)
	} else {
		process.stdout.write(content)
	}
}

function ensureFfmpeg() {
	const binDir = '/tmp/deslop-ffmpeg'
	mkdirSync(binDir, {recursive: true})
	for (const name of ['ffmpeg', 'ffprobe']) {
		const target = join(binDir, name)
		if (!existsSync(target)) {
			const src = mediaDirs.map(d => join(d, `${name}.zst`)).find(existsSync)
			if (!src) throw new Error(`Missing ${name}.zst in ${mediaDirs.join(' or ')}`)
			execFileSync('zstd', ['-d', '-f', '-q', src, '-o', target], {stdio: 'inherit'})
			chmodSync(target, 0o755)
		}
	}
	return {...process.env, PATH: `${binDir}:${process.env.PATH ?? ''}`}
}

const rawArgs = process.argv.slice(2)
const [cmd, ...args] = rawArgs[0] === '--' ? rawArgs.slice(1) : rawArgs

if (cmd === 'audit') {
	emit(readFileSync(join(dir, 'page-audit.js'), 'utf8'), args[0])
} else if (cmd === 'journey') {
	const bundle = ['journey-target.js', 'journey-pointer.js', 'journey-step.js', 'journey.js']
		.map(file => readFileSync(join(dir, file), 'utf8'))
		.join('\n')
	emit(`${bundle}\n`, args[0])
} else if (cmd === 'cut') {
	const env = ensureFfmpeg()
	execFileSync(process.execPath, [join(dir, 'compare.js'), ...args], {env, stdio: 'inherit'})
} else if (cmd === 'crop') {
	const [video, sec, box, viewportW, out] = args
	if (!video || !sec || !box || !viewportW || !out) {
		console.error('Usage: run.js crop <video> <sec> <x,y,w,h> <viewportW> <out.png>')
		process.exit(1)
	}
	const env = ensureFfmpeg()
	const probe = execFileSync(
		'ffprobe',
		['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width', '-of', 'csv=p=0', video],
		{encoding: 'utf8', env}
	).trim()
	const k = Number(probe) / Number(viewportW)
	const [x, y, w, h] = box.split(',').map(v => Math.round(Number(v) * k))
	execFileSync('ffmpeg', ['-y', '-ss', sec, '-i', video, '-vf', `crop=${w}:${h}:${x}:${y}`, '-frames:v', '1', out], {
		env,
		stdio: 'inherit'
	})
} else {
	console.error('Usage: run.js <audit|journey|cut <cut.json>|crop <video> <sec> <x,y,w,h> <viewportW> <out.png>>')
	process.exit(1)
}
