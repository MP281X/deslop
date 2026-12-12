// Repo-agnostic CLI helper for visual audits, journey bundling, video cuts, and still crops.
// Usage: node references/run.js <audit|journey|cut <cut.json>|crop <video> <sec> <x,y,w,h> <viewportW> <out.png>>
import {execFileSync} from 'node:child_process'
import {chmodSync, mkdtempDisposableSync, readFileSync, writeFileSync} from 'node:fs'
import {join, resolve} from 'node:path'

const dir = import.meta.dirname
const media = join(dir, '../../../../apps/stash/src/media')

function emit(content, outPath) {
	if (outPath) {
		writeFileSync(outPath, content, 'utf8')
		console.log(outPath)
	} else {
		process.stdout.write(content)
	}
}

function mediaEnv(binDir) {
	// A killed process may leave scratch binaries and frames behind in the worktree.
	writeFileSync(join(binDir, '.gitignore'), '*\n')
	for (const name of ['ffmpeg', 'ffprobe']) {
		const target = join(binDir, name)
		execFileSync('zstd', ['-dq', join(media, `${name}.zst`), '-o', target], {stdio: 'inherit'})
		chmodSync(target, 0o700)
	}
	return {...process.env, TMPDIR: binDir, PATH: `${binDir}:${process.env.PATH ?? ''}`}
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
	using scratch = mkdtempDisposableSync(resolve('.visuals-'))
	const env = mediaEnv(scratch.path)
	execFileSync(process.execPath, [join(dir, 'compare.js'), ...args], {env, stdio: 'inherit'})
} else if (cmd === 'crop') {
	const [video, sec, box, viewportW, out] = args
	if (!video || !sec || !box || !viewportW || !out) {
		console.error('Usage: run.js crop <video> <sec> <x,y,w,h> <viewportW> <out.png>')
		process.exit(1)
	}
	using scratch = mkdtempDisposableSync(resolve('.visuals-'))
	const env = mediaEnv(scratch.path)
	const probe = execFileSync(
		'ffprobe',
		['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width', '-of', 'csv=p=0', video],
		{encoding: 'utf8', env}
	).trim()
	const k = Number(probe) / Number(viewportW)
	const [x, y, w, h] = box.split(',').map(v => Math.round(Number(v) * k))
	execFileSync(
		'ffmpeg',
		[
			'-v',
			'error',
			'-y',
			'-ss',
			sec,
			'-i',
			video,
			'-vf',
			`crop=${w}:${h}:${x}:${y}`,
			'-frames:v',
			'1',
			'-update',
			'1',
			out
		],
		{env, stdio: 'inherit'}
	)
} else {
	console.error('Usage: run.js <audit|journey|cut <cut.json>|crop <video> <sec> <x,y,w,h> <viewportW> <out.png>>')
	process.exit(1)
}
