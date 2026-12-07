// node compare.js <cut.json>: cuts a Before and an After recording into one video, Before above After when the part of the page the steps use is wider than a phone's, else side by side; the tap and each step's `add`, `chg` and `del` boxes are dashed as in the prototype's cards; beside `out` it writes `-strip.png`, how After's screen changed frame by frame, and `-coverage.png`, what each After step touched; see SKILL.md.
import {execFileSync} from 'node:child_process'
import {mkdtempSync, readFileSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'

/** @typedef {{add: number[][], chg: number[][], del: number[][], end: number, key: string, kind?: string, label: string, parts: number[][], press?: number, rect?: number[], start: number}} Mark */
/** @typedef {{result: {marks: Mark[], outcomes: string[], viewport: number[]}, startedAt: string, video: string}} Recording */
/** @typedef {{after: Recording, before?: Recording, out: string}} Cut */
/** @typedef {{name: string, scale: number, steps: Mark[], video: string, viewport: number[]}} Side */
/** @typedef {[number | undefined, number | undefined, number, number]} Pair */
/** @typedef {{a?: number, aAt: number, b?: number, bAt: number, duration: number, from: number}} Column */
/** @typedef {{diff: number, n: number, scene: boolean, score: number, t: number}} Change */

const FPS = 30
const PAD = 16
const MIN = [340, 200]
const HOLD = 1.5
// The prototype's look, at three device pixels per CSS pixel, in its dark theme's colours; its change colours, amber and red, are written where used.
const K = 3
const BACKGROUND = '0x0a0a0a'
const FOREGROUND = '0xf5f5f5'
const MUTED = '0x818181'
const ADD = '0x10b981'
// What a step touched is outlined in its kind's colour, the tap in the cut's blue.
/** @type {Record<string, string>} */
const KINDS = {drag: '0x06b6d4', hold: '0xf59e0b', swipe: '0xec4899', tap: '0x346bf1', type: '0xa855f7'}
const GAP = 8 * K
const FONT = 13 * K
const ROW = 22 * K
const BAR = ROW + 4 * K
const CHIP = {border: K, height: 20 * K, pad: 5 * K, radius: 5 * K}
const FRAME = {border: K, radius: 10 * K}

/** @type {Cut} */
const cut = JSON.parse(readFileSync(process.argv[2], 'utf8'))
const dir = mkdtempSync(join(tmpdir(), 'compare-'))

/** @param {string} name @param {Recording} recording @returns {Side} */
function load(name, recording) {
	const failed = recording.result.outcomes.find(outcome => outcome.includes(': failed,'))
	if (failed) throw new Error(`${name}: ${failed}`)
	const width = Number(
		execFileSync(
			'ffprobe',
			['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width', '-of', 'csv=p=0', recording.video],
			{encoding: 'utf8'}
		).trim()
	)
	const zero = Date.parse(recording.startedAt)
	/** @param {number} epoch */
	function at(epoch) {
		return (epoch - zero) / 1000
	}
	const steps = recording.result.marks.map(mark => ({
		...mark,
		end: at(mark.end),
		press: mark.press && at(mark.press),
		start: at(mark.start)
	}))
	return {
		name,
		scale: width / recording.result.viewport[0],
		steps,
		video: recording.video,
		viewport: recording.result.viewport
	}
}

// Steps of b lined up against a's, each column with how far each side has got: equal steps are cut.
/** @param {number | undefined} b @param {number | undefined} a @param {number} bAt @param {number} aAt @returns {Pair} */
function slot(b, a, bAt, aAt) {
	return [b, a, bAt, aAt]
}
/** @param {string[]} a @param {string[]} b @returns {Pair[]} */
function columns(a, b) {
	const table = Array.from({length: a.length + 1}, () => new Array(b.length + 1).fill(0))
	/** @param {number} i @param {number} j @returns {number} */
	function common(i, j) {
		return table[i][j]
	}
	/** @param {number} i @param {number} j @returns {number} */
	function score(i, j) {
		if (a[i] === b[j]) return common(i + 1, j + 1) + 1
		return Math.max(common(i + 1, j), common(i, j + 1))
	}
	a.map((_, n) => a.length - 1 - n).forEach(i => {
		b.map((_, n) => b.length - 1 - n).forEach(j => {
			table[i][j] = score(i, j)
		})
	})
	/** @param {number} i @param {number} j @param {number[]} dels @returns {[number, number[]]} */
	function dropped(i, j, dels) {
		if (i >= a.length || (j < b.length && (a[i] === b[j] || common(i + 1, j) < common(i, j + 1)))) return [i, dels]
		return dropped(i + 1, j, [...dels, i])
	}
	/** @param {number} i @param {number} j @param {number[]} adds @returns {[number, number[]]} */
	function added(i, j, adds) {
		if (j >= b.length || (i < a.length && (a[i] === b[j] || common(i, j + 1) < common(i + 1, j)))) return [j, adds]
		return added(i, j + 1, [...adds, j])
	}
	/** @param {number} i @param {number} j @returns {Pair[]} */
	function walk(i, j) {
		if (i >= a.length && j >= b.length) return []
		if (i < a.length && j < b.length && a[i] === b[j]) return walk(i + 1, j + 1)
		const [nextI, dels] = dropped(i, j, [])
		const [nextJ, adds] = added(nextI, j, [])
		// A step that ties both ways is taken from a, so the walk always moves.
		if (dels.length + adds.length === 0) return [slot(i, undefined, i, j), ...walk(i + 1, j)]
		return [
			...Array.from({length: Math.max(dels.length, adds.length)}, (_, n) =>
				slot(dels[n], adds[n], dels[n] ?? nextI, adds[n] ?? nextJ)
			),
			...walk(nextI, nextJ)
		]
	}
	return walk(0, 0)
}

/** @param {Side | undefined} side @param {number | undefined} step */
function labelOf(side, step) {
	if (!side || step === undefined) return ''
	return side.steps[step].label
}

/** @param {Side | undefined} side @param {number | undefined} step */
function length(side, step) {
	if (!side || step === undefined) return 0
	const mark = side.steps[step]
	return mark.end - mark.start + HOLD * Number([...mark.add, ...mark.chg, ...mark.del].length > 0)
}

const after = load('after', cut.after)
const before = cut.before && load('before', cut.before)
const sides = [before, after].filter(side => side !== undefined)
/** @returns {Pair[]} */
function align() {
	if (!before) return after.steps.map((_, j) => slot(undefined, j, 0, j))
	return columns(
		before.steps.map(step => step.key),
		after.steps.map(step => step.key)
	)
}
const pairs = align()
if (pairs.length === 0) throw new Error('Before and After take the same steps: nothing to compare')
/** @param {Column[]} cols @param {Pair} pair @returns {Column[]} */
function append(cols, pair) {
	return [
		...cols,
		{
			a: pair[1],
			aAt: pair[3],
			b: pair[0],
			bAt: pair[2],
			duration: Math.max(length(before, pair[0]), length(after, pair[1])),
			from: cols.reduce((sum, col) => sum + col.duration, 0)
		}
	]
}
const timeline = pairs.reduce(append, [])
const clock = timeline.reduce((sum, col) => sum + col.duration, 0)
const total = clock + HOLD

/** @param {Side} side */
function own(side) {
	if (side === before) return timeline.map(col => col.b)
	return timeline.map(col => col.a)
}
// The part of the page a side's kept steps use or mark, in CSS pixels, padded.
/** @param {Side} side */
function region(side) {
	const parts = own(side)
		.filter(step => step !== undefined)
		.flatMap(step => [
			...side.steps[step].parts,
			...side.steps[step].add,
			...side.steps[step].chg,
			...side.steps[step].del
		])
	if (parts.length === 0) return {b: side.viewport[1], r: side.viewport[0], x: 0, y: 0}
	return {
		b: Math.max(...parts.map(part => part[3])) + PAD,
		r: Math.max(...parts.map(part => part[2])) + PAD,
		x: Math.min(...parts.map(part => part[0])) - PAD,
		y: Math.min(...parts.map(part => part[1])) - PAD
	}
}
// A span grown to `want` around its centre, kept within the page.
/** @param {number} lo @param {number} hi @param {number} want @param {number} max */
function grow(lo, hi, want, max) {
	const size = Math.min(max, Math.max(hi - lo, want))
	return [Math.max(0, Math.min(max - size, (lo + hi) / 2 - size / 2)), size]
}
/** @param {number} n */
function even(n) {
	return Math.round(n / 2) * 2
}

// Panes of one size, as wide as the widest region at the recordings' own scale, never shrunk; Before sits above After once that region is wider than a phone's.
const frames = sides.map(side => {
	const r = region(side)
	return {
		h: Math.min(side.viewport[1], Math.max(MIN[1], r.b - r.y)),
		r,
		side,
		w: grow(r.x, r.r, MIN[0], side.viewport[0])[1]
	}
})
const widest = Math.max(...frames.map(frame => frame.w))
const stacked = sides.length === 2 && widest > MIN[0]
const z = Math.min(...sides.map(side => side.scale))
const pane = even(widest * z)
const height = even(Math.max(...frames.map(frame => frame.h)) * z)

/** @param {string} name @param {string} value */
function text(name, value) {
	const file = join(dir, `${name}.txt`)
	writeFileSync(file, value)
	return file
}
/** @param {string} [when] */
function enabled(when) {
	if (when) return `:enable='${when}'`
	return ''
}
// A line of text centred in the row from `y` down.
/** @param {string} file @param {string} colour @param {number} x @param {number} y */
function drawn(file, colour, x, y) {
	return `drawtext=font=sans:fontsize=${FONT}:fontcolor=${colour}:x=${Math.round(x)}:y=${Math.round(y + ROW / 2 + FONT * 0.35)}:y_align=baseline:textfile=${file}`
}
/** @param {string} file @param {string} colour @param {number} x @param {string} [when] */
function words(file, colour, x, when) {
	return drawn(file, colour, x, 0) + enabled(when)
}
/** @param {string} hex @param {number} shift */
function channel(hex, shift) {
	return Math.floor(Number(hex) / 2 ** shift) & 255
}
// A rounded outline as an image to lay over the video, since ffmpeg draws only square boxes; `fill` paints outside it.
/** @param {string} name @param {number} w @param {number} h @param {number} radius @param {number} thickness @param {string} line @param {string} [fill] */
function outline(name, w, h, radius, thickness, line, fill) {
	const file = join(dir, `${name}.png`)
	const shape = `st(0,max(max(${radius}-X,X-(W-1-${radius})),0));st(1,max(max(${radius}-Y,Y-(H-1-${radius})),0));st(2,hypot(ld(0),ld(1)));st(3,clip(${radius}+0.5-ld(2),0,1)*clip(ld(2)-${radius - thickness}+0.5,0,1));st(4,${Number(Boolean(fill))}*clip(ld(2)-${radius}+0.5,0,1))`
	/** @param {number} shift */
	function colour(shift) {
		return `'${shape};if(gte(ld(3),ld(4)),${channel(line, shift)},${channel(fill ?? line, shift)})'`
	}
	execFileSync('ffmpeg', [
		'-v',
		'error',
		'-y',
		'-f',
		'lavfi',
		'-i',
		`color=c=black:s=${w}x${h}`,
		'-vf',
		`format=rgba,geq=r=${colour(16)}:g=${colour(8)}:b=${colour(0)}:a='${shape};255*max(ld(3),ld(4))'`,
		'-frames:v',
		'1',
		file
	])
	return file
}
// A dashed outline as an image to lay over the video, as the prototype marks a part, `alpha` of 255 opaque.
/** @param {string} name @param {number} w @param {number} h @param {number} thickness @param {number} dash @param {string} line @param {number} alpha */
function dashed(name, w, h, thickness, dash, line, alpha) {
	const file = join(dir, `${name}.png`)
	const top = `lt(Y,${thickness})+gte(Y,H-${thickness})`
	const edge = `${top}+lt(X,${thickness})+gte(X,W-${thickness})`
	execFileSync('ffmpeg', [
		'-v',
		'error',
		'-y',
		'-f',
		'lavfi',
		'-i',
		`color=c=black:s=${w}x${h}`,
		'-vf',
		`format=rgba,geq=r=${channel(line, 16)}:g=${channel(line, 8)}:b=${channel(line, 0)}:a='${alpha}*gt(${edge},0)*lt(mod(if(${top},X,Y),${2 * dash}),${dash})'`,
		'-frames:v',
		'1',
		file
	])
	return file
}
/** @template T @param {Side} side @param {T} onAfter @param {T} onBefore @returns {T} */
function pick(side, onAfter, onBefore) {
	if (side === after) return onAfter
	return onBefore
}
/** @param {boolean} dim */
function shade(dim) {
	if (dim) {
		return `,format=rgb24,lutrgb=r=val/2+${channel(BACKGROUND, 16) / 2}:g=val/2+${channel(BACKGROUND, 8) / 2}:b=val/2+${channel(BACKGROUND, 0) / 2}`
	}
	return ''
}

const lines = frames.flatMap((frame, s) => {
	const side = frame.side
	const steps = own(side)
	const last = side.steps.at(-1).end - 1 / FPS
	// A recording has frames only while the page changes, so it is made constant-rate and its last frame held.
	const source = `[${s}:v]fps=${FPS},tpad=stop_mode=clone:stop_duration=${total},`
	/** @param {number} time @param {number} duration @param {string} name @param {boolean} dim */
	function hold(time, duration, name, dim) {
		return `${source}trim=start=${time},setpts=PTS-STARTPTS,trim=end_frame=1,loop=loop=${Math.round(duration * FPS) - 1}:size=1:start=0,setpts=N/(${FPS}*TB)${shade(dim)}[${name}]`
	}
	// A side that waits shows, dimmed, its state before the step it has got to, or its end.
	/** @param {Column} col */
	function still(col) {
		const at = pick(side, col.aAt, col.bAt)
		if (at >= side.steps.length) return last
		return side.steps[at].start
	}
	const segments = timeline.map((col, n) => {
		const step = steps[n]
		if (step === undefined) return hold(still(col), col.duration, `s${s}p${n}`, true)
		const mark = side.steps[step]
		return `${source}trim=start=${mark.start}:end=${mark.end},setpts=PTS-STARTPTS,tpad=stop_mode=clone:stop_duration=${col.duration},trim=duration=${col.duration}[s${s}p${n}]`
	})
	const thickness = Math.max(1, Math.round(side.scale))
	/** @param {string} name @param {number[]} box @param {string} line @param {number} alpha @param {number} width @param {number} apart */
	function outlined(name, box, line, alpha, width, apart) {
		const gap = (2 + apart) * side.scale
		const [x, y, right, bottom] = box.map(v => Math.round(v * side.scale))
		return {
			file: dashed(name, right - x + 2 * gap, bottom - y + 2 * gap, width, 4 * thickness, line, alpha),
			x: Math.round(x - gap),
			y: Math.round(y - gap)
		}
	}
	// The tap, dashed blue for a moment from the press, then what the step adds and changes from when its boxes were measured, once the page settled, to the end of the step's held last frame, and what it removes from the start until the page settles without it.
	const marked = timeline.flatMap((col, n) => {
		const step = steps[n]
		if (step === undefined) return []
		const mark = side.steps[step]
		const on = col.from + Math.max(0, (mark.press ?? mark.start) - mark.start)
		const settled = col.from + mark.end - mark.start
		const off = col.from + col.duration
		const boxes = [...mark.add, ...mark.chg, ...mark.del]
		return [
			...[mark.rect]
				.filter(rect => rect !== undefined && mark.press !== undefined)
				.map(rect => ({
					// A tap on a box another mark shares is dashed a few pixels outside it, so the two colours don't blend.
					...outlined(
						`r${s}_${n}`,
						rect,
						'0x346bf1',
						255,
						Math.round(1.5 * thickness),
						3 * Number(boxes.some(box => box.every((v, i) => Math.abs(v - rect[i]) <= 2)))
					),
					when: `between(t,${on},${Math.min(off, on + 0.7)})`
				})),
			...mark.add.map((box, m) => ({
				...outlined(`a${s}_${n}_${m}`, box, ADD, 153, thickness, 0),
				when: `between(t,${settled},${off})`
			})),
			...mark.chg.map((box, m) => ({
				...outlined(`c${s}_${n}_${m}`, box, '0xf59e0b', 178, thickness, 0),
				when: `between(t,${settled},${off})`
			})),
			...mark.del.map((box, m) => ({
				...outlined(`d${s}_${n}_${m}`, box, '0xfb414a', 153, thickness, 0),
				when: `between(t,${col.from},${settled})`
			}))
		]
	})
	const ringed = marked.map(
		(ring, n) =>
			`movie=${ring.file}[k${s}_${n}];[c${s}_${n}][k${s}_${n}]overlay=x=${ring.x}:y=${ring.y}:enable='${ring.when}'[c${s}_${n + 1}]`
	)
	const [x, w] = grow(frame.r.x, frame.r.r, pane / z, side.viewport[0])
	const [y, h] = grow(frame.r.y, frame.r.b, height / z, side.viewport[1])
	const name = pick(side, 'After', 'Before')
	// The prototype's tile: its name in a bordered chip, the step beside it, the screen in a rounded frame below.
	const chip = Math.round(name.length * FONT * 0.6 + 2 * (CHIP.pad + CHIP.border))
	const captions = timeline.map((col, n) => {
		const step = steps[n]
		const when = `between(t,${col.from},${col.from + col.duration})`
		if (step === undefined) return words(text(`c${s}_${n}`, 'waits'), MUTED, chip + 6 * K, when)
		return words(text(`c${s}_${n}`, side.steps[step].label), pick(side, ADD, FOREGROUND), chip + 6 * K, when)
	})
	const border = outline(`f${s}`, pane, height, FRAME.radius, FRAME.border, '0x191919', BACKGROUND)
	const badge = outline(`b${s}`, chip, CHIP.height, CHIP.radius, CHIP.border, '0x1e1e1e')
	const names = [...segments.map((_, n) => `[s${s}p${n}]`), `[s${s}end]`].join('')
	return [
		...segments,
		hold(last, HOLD, `s${s}end`, false),
		`${names}concat=n=${segments.length + 1}:v=1:a=0[c${s}_0]`,
		...ringed,
		`movie=${border}[f${s}]`,
		`movie=${badge}[b${s}]`,
		`[c${s}_${marked.length}]crop=${even(w * side.scale)}:${even(h * side.scale)}:${even(x * side.scale)}:${even(y * side.scale)},scale=${even(w * z)}:${even(h * z)}:flags=lanczos,pad=${pane}:${height}:(ow-iw)/2:0:${BACKGROUND}[p${s}]`,
		`[p${s}][f${s}]overlay[q${s}]`,
		`[q${s}]pad=iw:ih+${BAR}:0:${BAR}:${BACKGROUND}[h${s}]`,
		[
			`[h${s}][b${s}]overlay=x=0:y=${(ROW - CHIP.height) / 2}`,
			`drawtext=font=monospace:fontsize=${FONT}:fontcolor=${FOREGROUND}:x=${CHIP.pad + CHIP.border}:y=${Math.round(ROW / 2 + FONT * 0.35)}:y_align=baseline:textfile=${text(`t${s}`, name)}`,
			...captions,
			`${words(text(`c${s}_end`, 'Done'), MUTED, chip + 6 * K, `gte(t,${clock})`)}[v${s}]`
		].join(',')
	]
})
/** @returns {string} */
function joined() {
	if (sides.length === 1) return '[v0]format=yuv420p[out]'
	if (stacked) return `[v0]pad=iw:ih+${GAP}:0:0:${BACKGROUND}[l];[l][v1]vstack=inputs=2,format=yuv420p[out]`
	return `[v0]pad=iw+${GAP}:ih:0:0:${BACKGROUND}[l];[l][v1]hstack=inputs=2,format=yuv420p[out]`
}
const script = join(dir, 'filter.txt')
writeFileSync(script, [...lines, joined()].join(';\n'))
execFileSync(
	'ffmpeg',
	[
		'-v',
		'error',
		'-y',
		...sides.flatMap(side => ['-i', side.video]),
		'-/filter_complex',
		script,
		'-map',
		'[out]',
		'-t',
		String(total),
		'-c:v',
		'libx264',
		'-pix_fmt',
		'yuv420p',
		'-color_range',
		'tv',
		'-movflags',
		'+faststart',
		'-an',
		cut.out
	],
	{stdio: 'inherit'}
)
const base = cut.out.replace(/\.[^./]+$/u, '')
/** @param {number} value @param {number} max */
function clamp(value, max) {
	return Math.max(0, Math.min(max, Math.round(value)))
}

// Each After frame's mean difference from the one before, 0 to 100, and where ffmpeg's scene detection finds the screen changed; the cursor moving alone stays under the threshold.
const metadata = join(dir, 'scenes.txt')
execFileSync('ffmpeg', [
	'-v',
	'error',
	'-i',
	after.video,
	'-vf',
	`scdet=threshold=0.03,metadata=print:file=${metadata}`,
	'-fps_mode',
	'vfr',
	'-f',
	'null',
	'-'
])
const changes = readFileSync(metadata, 'utf8')
	.split('frame:')
	.slice(1)
	.map(block => ({
		diff: Number(/mafd=(?<value>\S+)/u.exec(block)?.groups?.value),
		n: Number.parseInt(block, 10),
		scene: block.includes('lavfi.scd.time'),
		score: Number(/score=(?<value>\S+)/u.exec(block)?.groups?.value),
		t: Number(/pts_time:(?<value>\S+)/u.exec(block)?.groups?.value)
	}))
// The strip shows the twelve strongest changes at least 0.3 s apart, in order.
/** @param {Change[]} ranked @param {Change[]} kept @returns {Change[]} */
function spaced(ranked, kept) {
	if (ranked.length === 0 || kept.length === 12) return kept.toSorted((x, y) => x.t - y.t)
	const [next, ...rest] = ranked
	if (kept.some(other => Math.abs(other.t - next.t) <= 0.3)) return spaced(rest, kept)
	return spaced(rest, [...kept, next])
}
const shots = spaced(
	changes.filter(change => change.scene).toSorted((x, y) => y.score - x.score),
	[]
)

/** @param {number} t */
function stepAt(t) {
	const started = after.steps.filter(step => step.start <= t).length
	if (started === 0) return 'Start'
	return `${started} ${after.steps[started - 1].label}`
}
const THUMB = 160 * K
const tall = even((THUMB * after.viewport[1]) / after.viewport[0])
/** @param {string} label */
function fit(label) {
	const room = Math.floor(THUMB / (FONT * 0.6))
	if (label.length <= room) return label
	return `${label.slice(0, room - 1)}…`
}
const wide = Math.max(shots.length * THUMB + Math.max(0, shots.length - 1) * GAP, 960 * K)
const PLOT = 96 * K
const traceHeight = PLOT + 2 * ROW
const duration = Math.max(changes.at(-1)?.t ?? 0, after.steps.at(-1).end)
/** @param {number} t */
function xOf(t) {
	return (t / duration) * (wide - 1)
}

// The trace is drawn pixel by pixel, a frame's difference held until the next frame, at most a fifteenth of a second, on a square-root scale so small changes still show.
const pixels = Buffer.alloc(wide * traceHeight * 3)
/** @param {number} x0 @param {number} y0 @param {number} x1 @param {number} y1 @param {string} hex */
function paint(x0, y0, x1, y1, hex) {
	const colour = Buffer.from([channel(hex, 16), channel(hex, 8), channel(hex, 0)])
	const [left, right, top, bottom] = [clamp(x0, wide), clamp(x1, wide), clamp(y0, traceHeight), clamp(y1, traceHeight)]
	if (right <= left) return
	Array.from({length: Math.max(0, bottom - top)}, (_, n) => (top + n) * wide).forEach(row => {
		pixels.fill(colour, (row + left) * 3, (row + right) * 3)
	})
}
paint(0, 0, wide, traceHeight, BACKGROUND)
const peak = Math.max(0.05, ...changes.map(change => change.diff))
const heights = Array.from({length: wide}, (_, x) => {
	const t = (x / (wide - 1)) * duration
	return (
		ROW +
		PLOT -
		K -
		Math.sqrt(Math.min(changes.find(change => change.t >= t && change.t - t <= 1 / 15)?.diff ?? 0, peak) / peak) *
			(PLOT - 2 * K)
	)
})
const every = [1, 2, 5, 10, 30, 60].find(span => xOf(span) >= 48 * K) ?? 120
const seconds = Array.from({length: Math.floor(duration / every) + 1}, (_, n) => n * every)
seconds.forEach(second => {
	paint(xOf(second), ROW + PLOT, xOf(second) + K, ROW + PLOT + 2 * K, MUTED)
})
after.steps.forEach(step => {
	const x = xOf(step.press ?? step.start)
	Array.from({length: Math.ceil(PLOT / (8 * K))}, (_, n) => ROW + n * 8 * K).forEach(y => {
		paint(x, y, x + K, Math.min(y + 4 * K, ROW + PLOT), KINDS.tap)
	})
})
shots.forEach(shot => {
	paint(xOf(shot.t) - K, ROW, xOf(shot.t) + K, ROW + 4 * K, ADD)
})
heights.forEach((y, x) => {
	const previous = heights[x - 1] ?? y
	paint(x, Math.min(y, previous), x + 1, Math.max(y, previous) + K, FOREGROUND)
})
const raw = join(dir, 'trace.rgb')
writeFileSync(raw, pixels)

const strip = `${base}-strip.png`
const legends = [
	...after.steps.map((step, n) =>
		drawn(text(`m${n}`, String(n + 1)), FOREGROUND, xOf(step.press ?? step.start) + 2 * K, 0)
	),
	...seconds.map(second => drawn(text(`s${second}`, `${second} s`), MUTED, xOf(second) + 2 * K, ROW + PLOT))
]
const row = shots.flatMap((shot, i) => [
	drawn(text(`p${i}`, fit(stepAt(shot.t))), FOREGROUND, 0, tall) + enabled(`eq(n,${i})`),
	drawn(text(`q${i}`, `${shot.t.toFixed(2)} s`), MUTED, 0, tall + ROW) + enabled(`eq(n,${i})`)
])
/** @returns {string} */
function stripped() {
	const trace = `[1:v]${legends.join(',')}`
	if (shots.length === 0) return `${trace},format=rgb24[out]`
	return [
		`[0:v]select='${shots.map(shot => `eq(n,${shot.n})`).join('+')}',scale=${THUMB}:${tall}:flags=lanczos,pad=${THUMB}:${tall + 2 * ROW}:0:0:${BACKGROUND},${row.join(',')},tile=${shots.length}x1:padding=${GAP}:color=${BACKGROUND},pad=${wide}:ih+${GAP}:0:0:${BACKGROUND}[row]`,
		`${trace}[trace]`,
		'[row][trace]vstack,format=rgb24[out]'
	].join(';\n')
}
const stripScript = join(dir, 'strip.txt')
writeFileSync(stripScript, stripped())
execFileSync('ffmpeg', [
	'-v',
	'error',
	'-y',
	'-i',
	after.video,
	'-f',
	'rawvideo',
	'-pix_fmt',
	'rgb24',
	'-s',
	`${wide}x${traceHeight}`,
	'-i',
	raw,
	'-/filter_complex',
	stripScript,
	'-map',
	'[out]',
	'-frames:v',
	'1',
	strip
])

// After's first frame, every element a step touched outlined in its kind's colour and labelled with its step, the kinds named below.
const coverage = `${base}-coverage.png`
const f = after.scale
const touched = after.steps
	.map((step, index) => ({
		index,
		kind: step.kind ?? '',
		label: step.label,
		rect: (step.rect ?? []).map(v => Math.round(v * f))
	}))
	.filter(touch => touch.rect.length === 4 && touch.kind in KINDS)
const kinds = [...new Set(touched.map(touch => touch.kind))]
const size = Math.round(13 * f)
const band = Math.round(32 * f)
const marked = [
	...touched.flatMap(touch => [
		`drawbox=x=${touch.rect[0]}:y=${touch.rect[1]}:w=${touch.rect[2] - touch.rect[0]}:h=${touch.rect[3] - touch.rect[1]}:color=${KINDS[touch.kind]}:t=${Math.round(2 * f)}`,
		`drawtext=font=sans:fontsize=${size}:fontcolor=${FOREGROUND}:box=1:boxcolor=${KINDS[touch.kind]}:boxborderw=${Math.round(3 * f)}:x=${touch.rect[0] + Math.round(5 * f)}:y=${touch.rect[1] + Math.round(5 * f)}:textfile=${text(`n${touch.index}`, `${touch.index + 1} ${touch.kind}: ${touch.label}`)}`
	]),
	`pad=iw:ih+${band}:0:0:${BACKGROUND}`,
	...kinds.flatMap((kind, n) => {
		const x = Math.round((16 + n * 88) * f)
		return [
			`drawbox=x=${x}:y=ih-${(band + size) / 2}:w=${size}:h=${size}:color=${KINDS[kind]}:t=fill`,
			`drawtext=font=sans:fontsize=${size}:fontcolor=${FOREGROUND}:x=${x + size + Math.round(6 * f)}:y=h-${Math.round(band / 2)}:y_align=baseline:textfile=${text(`k${kind}`, kind)}`
		]
	})
]
execFileSync('ffmpeg', ['-v', 'error', '-y', '-i', after.video, '-vf', marked.join(','), '-frames:v', '1', coverage])

console.log(
	JSON.stringify({
		columns: timeline.map(col => [labelOf(before, col.b), labelOf(after, col.a)]),
		coverage,
		out: cut.out,
		seconds: total,
		strip
	})
)
