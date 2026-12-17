// Repo-agnostic CLI helper for visual audits, journey bundling, video cuts, and still crops.
// Usage: node references/run.js <audit|journey <artifact-or-commit> [out.js]|cut <cut.json>|crop <video> <sec> <x,y,w,h> <viewportW> <out.png>>
import {execFileSync} from 'node:child_process'
import {createHash} from 'node:crypto'
import {existsSync, chmodSync, mkdtempDisposableSync, readFileSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'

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

function hasBinary(name) {
	try {
		execFileSync('which', [name], {stdio: 'ignore'})
		return true
	} catch {
		return false
	}
}

function mediaEnv(binDir) {
	// Keep scratch binaries in OS tmpdir so an interrupted run never dirties a git worktree.
	const needsUnpack = !hasBinary('ffmpeg') || !hasBinary('ffprobe')
	if (needsUnpack && existsSync(join(media, 'ffmpeg.zst'))) {
		for (const name of ['ffmpeg', 'ffprobe']) {
			const archive = join(media, `${name}.zst`)
			if (!existsSync(archive)) continue
			const target = join(binDir, name)
			execFileSync('zstd', ['-dq', archive, '-o', target], {stdio: 'inherit'})
			chmodSync(target, 0o700)
		}
		return {...process.env, TMPDIR: binDir, PATH: `${binDir}:${process.env.PATH ?? ''}`}
	}
	return {...process.env, TMPDIR: binDir}
}

const rawArgs = process.argv.slice(2)
const [cmd, ...args] = rawArgs[0] === '--' ? rawArgs.slice(1) : rawArgs

if (cmd === 'audit') {
	emit(readFileSync(join(dir, 'page-audit.js'), 'utf8'), args[0])
} else if (cmd === 'journey') {
	const [source, out] = args
	if (!source) throw new Error('Identify the running build by its artifact file or commit before recording.')
	const build = existsSync(source)
		? createHash('sha256').update(readFileSync(source)).digest('hex')
		: execFileSync('git', ['rev-parse', '--verify', '--end-of-options', `${source}^{commit}`], {
				encoding: 'utf8'
			}).trim()
	const bundle = ['journey-target.js', 'journey-pointer.js', 'journey-step.js', 'journey.js']
		.map(file => readFileSync(join(dir, file), 'utf8'))
		.join('\n')
	emit(`const journeyBuild = ${JSON.stringify(build)}\n${bundle}\n`, out)
} else if (cmd === 'cut') {
	using scratch = mkdtempDisposableSync(join(tmpdir(), 'visuals-'))
	const env = mediaEnv(scratch.path)
	execFileSync(process.execPath, [join(dir, 'compare.js'), ...args], {env, stdio: 'inherit'})
} else if (cmd === 'crop') {
	const [video, sec, box, viewportW, out] = args
	if (!video || !sec || !box || !viewportW || !out) {
		console.error('Usage: run.js crop <video> <sec> <x,y,w,h> <viewportW> <out.png>')
		process.exit(1)
	}
	using scratch = mkdtempDisposableSync(join(tmpdir(), 'visuals-'))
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
	console.error(
		'Usage: run.js <audit|journey <artifact-or-commit> [out.js]|cut <cut.json>|crop <video> <sec> <x,y,w,h> <viewportW> <out.png>>'
	)
	process.exit(1)
}
