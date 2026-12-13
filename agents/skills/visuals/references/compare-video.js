import {execFileSync} from 'node:child_process'
import {writeFileSync} from 'node:fs'
import {join} from 'node:path'

import {HOLD} from './compare-align.js'
/** @typedef {import('./compare-align.js').Column} Column */
/** @typedef {import('./compare-align.js').Side} Side */
import {
	ADD,
	BACKGROUND,
	BAR,
	CHIP,
	FONT,
	FOREGROUND,
	FRAME,
	GAP,
	K,
	MUTED,
	ROW,
	dashed,
	dir,
	even,
	outline,
	text,
	words,
	channel
} from './compare-draw.js'

const FPS = 30
const PAD = 16
const MIN = [340, 200]

// A side's own step in each column, none where it waits.
/** @param {Column[]} timeline @param {Side} side */
function own(timeline, side) {
	if (side.name === 'before') return timeline.map(col => col.b)
	return timeline.map(col => col.a)
}
// The part of the page a side's kept steps use or mark, in CSS pixels, padded.
/** @param {Column[]} timeline @param {Side} side */
function region(timeline, side) {
	const parts = own(timeline, side)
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

// Panes of one size, as wide as the widest region at the recordings' own scale, never shrunk; Before sits above After once that region is wider than a phone's.
/** @param {Side[]} sides @param {Column[]} timeline */
function layoutOf(sides, timeline) {
	const frames = sides.map(side => {
		const r = region(timeline, side)
		return {
			h: Math.min(side.viewport[1], Math.max(MIN[1], r.b - r.y)),
			r,
			side,
			w: grow(r.x, r.r, MIN[0], side.viewport[0])[1]
		}
	})
	const widest = Math.max(...frames.map(frame => frame.w))
	const z = Math.min(...sides.map(side => side.scale))
	return {
		frames,
		height: even(Math.max(...frames.map(frame => frame.h)) * z),
		pane: even(widest * z),
		stacked: sides.length === 2 && widest > MIN[0],
		z
	}
}

/** @template T @param {Side} side @param {T} onAfter @param {T} onBefore @returns {T} */
function pick(side, onAfter, onBefore) {
	if (side.name === 'after') return onAfter
	return onBefore
}
function shade(dim) {
	if (dim) {
		return `,format=rgb24,lutrgb=r=val/2+${channel(BACKGROUND, 16) / 2}:g=val/2+${channel(BACKGROUND, 8) / 2}:b=val/2+${channel(BACKGROUND, 0) / 2}`
	}
	return ''
}

/** @typedef {{clock: number, frames: {h: number, r: {b: number, r: number, x: number, y: number}, side: Side, w: number}[], height: number, pane: number, stacked: boolean, timeline: Column[], total: number, z: number}} Plan */
// The filter graph's lines: each side's steps cut to its column, its marks, caption and frame.
/** @param {Plan} plan @returns {string[]} */
function filterLines(plan) {
	return plan.frames.flatMap((frame, s) => {
		const side = frame.side
		const steps = own(plan.timeline, side)
		const last = side.steps.at(-1).end - 1 / FPS
		// A recording has plan.frames only while the page changes, so it is made constant-rate and its last frame held.
		const source = `[${s}:v]fps=${FPS},tpad=stop_mode=clone:stop_duration=${plan.total},`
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
		const segments = plan.timeline.map((col, n) => {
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
		const marked = plan.timeline.flatMap((col, n) => {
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
		const [x, w] = grow(frame.r.x, frame.r.r, plan.pane / plan.z, side.viewport[0])
		const [y, h] = grow(frame.r.y, frame.r.b, plan.height / plan.z, side.viewport[1])
		const name = `${pick(side, 'After', 'Before')} ${side.build.slice(0, 8)}`
		// The prototype's tile: its name in a bordered chip, the step beside it, the screen in a rounded frame below.
		const chip = Math.round(name.length * FONT * 0.6 + 2 * (CHIP.pad + CHIP.border))
		const captions = plan.timeline.map((col, n) => {
			const step = steps[n]
			const when = `between(t,${col.from},${col.from + col.duration})`
			if (step === undefined) return words(text(`c${s}_${n}`, 'waits'), MUTED, chip + 6 * K, when)
			return words(text(`c${s}_${n}`, side.steps[step].label), pick(side, ADD, FOREGROUND), chip + 6 * K, when)
		})
		const border = outline(`f${s}`, plan.pane, plan.height, FRAME.radius, FRAME.border, '0x191919', BACKGROUND)
		const badge = outline(`b${s}`, chip, CHIP.height, CHIP.radius, CHIP.border, '0x1e1e1e')
		const names = [...segments.map((_, n) => `[s${s}p${n}]`), `[s${s}end]`].join('')
		return [
			...segments,
			hold(last, HOLD, `s${s}end`, false),
			`${names}concat=n=${segments.length + 1}:v=1:a=0[c${s}_0]`,
			...ringed,
			`movie=${border}[f${s}]`,
			`movie=${badge}[b${s}]`,
			`[c${s}_${marked.length}]crop=${even(w * side.scale)}:${even(h * side.scale)}:${even(x * side.scale)}:${even(y * side.scale)},scale=${even(w * plan.z)}:${even(h * plan.z)}:flags=lanczos,pad=${plan.pane}:${plan.height}:(ow-iw)/2:0:${BACKGROUND}[p${s}]`,
			`[p${s}][f${s}]overlay[q${s}]`,
			`[q${s}]pad=iw:ih+${BAR}:0:${BAR}:${BACKGROUND}[h${s}]`,
			[
				`[h${s}][b${s}]overlay=x=0:y=${(ROW - CHIP.height) / 2}`,
				`drawtext=font=monospace:fontsize=${FONT}:fontcolor=${FOREGROUND}:x=${CHIP.pad + CHIP.border}:y=${Math.round(ROW / 2 + FONT * 0.35)}:y_align=baseline:textfile=${text(`t${s}`, name)}`,
				...captions,
				`${words(text(`c${s}_end`, 'Done'), MUTED, chip + 6 * K, `gte(t,${plan.clock})`)}[v${s}]`
			].join(',')
		]
	})
}

/** @param {Plan} plan @param {Side[]} sides @returns {string} */
function joined(plan, sides) {
	if (sides.length === 1) return '[v0]format=yuv420p[out]'
	if (plan.stacked) return `[v0]pad=iw:ih+${GAP}:0:0:${BACKGROUND}[l];[l][v1]vstack=inputs=2,format=yuv420p[out]`
	return `[v0]pad=iw+${GAP}:ih:0:0:${BACKGROUND}[l];[l][v1]hstack=inputs=2,format=yuv420p[out]`
}

// Cuts the kept steps of every side into one video at `out`.
/** @param {string} out @param {Side[]} sides @param {{clock: number, timeline: Column[], total: number}} schedule */
export function cutVideo(out, sides, schedule) {
	const plan = {...layoutOf(sides, schedule.timeline), ...schedule}
	const script = join(dir, 'filter.txt')
	writeFileSync(script, [...filterLines(plan), joined(plan, sides)].join(';\n'))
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
			String(plan.total),
			'-c:v',
			'libx264',
			'-pix_fmt',
			'yuv420p',
			'-color_range',
			'tv',
			'-movflags',
			'+faststart',
			'-an',
			out
		],
		{stdio: 'inherit'}
	)
}
