import {execFileSync} from 'node:child_process'
import {writeFileSync} from 'node:fs'
import {join} from 'node:path'

import {HOLD} from './compare-align.js'
/** @typedef {import('./compare-align.js').Column} Column */
/** @typedef {import('./compare-align.js').Side} Side */
import {ADD, BACKGROUND, GAP, dashed, dir, even, channel} from './compare-draw.js'

const FPS = 30

// A side's own step in each column, none where it waits.
/** @param {Column[]} timeline @param {Side} side */
function own(timeline, side) {
	if (side.name === 'before') return timeline.map(col => col.b)
	return timeline.map(col => col.a)
}
// Keep every source pixel in view. Refuse mismatched layouts instead of comparing different gestures.
/** @param {Side[]} sides */
function layoutOf(sides) {
	const [width, height] = sides[0].viewport
	if (sides.some(side => side.viewport[0] !== width || side.viewport[1] !== height))
		throw new Error('Match recording viewports')
	const scale = Math.min(...sides.map(side => side.scale))
	return {sides, height: even(height * scale), pane: even(width * scale)}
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

/** @typedef {{sides: Side[], height: number, pane: number, timeline: Column[], total: number}} Plan */
// The filter graph's lines: each side's steps cut to its column, its marks and frame.
/** @param {Plan} plan @returns {string[]} */
function filterLines(plan) {
	return plan.sides.flatMap((side, s) => {
		const steps = own(plan.timeline, side)
		const last = side.steps.at(-1).end - 1 / FPS
		// A recording has frames only while the page changes, so it is made constant-rate and its last frame held.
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
							mark.kind === 'tap' ? '0x80baff' : '0xffc669',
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
					...outlined(`c${s}_${n}_${m}`, box, '0xffc669', 178, thickness, 0),
					when: `between(t,${settled},${off})`
				})),
				...mark.del.map((box, m) => ({
					...outlined(`d${s}_${n}_${m}`, box, '0xff747a', 153, thickness, 0),
					when: `between(t,${col.from},${settled})`
				}))
			]
		})
		const ringed = marked.map(
			(ring, n) =>
				`movie=${ring.file}[k${s}_${n}];[c${s}_${n}][k${s}_${n}]overlay=x=${ring.x}:y=${ring.y}:enable='${ring.when}'[c${s}_${n + 1}]`
		)
		const names = [...segments.map((_, n) => `[s${s}p${n}]`), `[s${s}end]`].join('')
		return [
			...segments,
			hold(last, HOLD, `s${s}end`, false),
			`${names}concat=n=${segments.length + 1}:v=1:a=0[c${s}_0]`,
			...ringed,
			`[c${s}_${marked.length}]scale=${plan.pane}:${plan.height}:flags=lanczos,setsar=1[v${s}]`
		]
	})
}

/** @param {Side[]} sides @returns {string} */
function joined(sides) {
	if (sides.length === 1) return '[v0]format=yuv420p[out]'
	const labels = ['After', 'Before']
		.map(
			(label, index) =>
				`[v${index}]pad=iw:ih+40:0:40:${BACKGROUND},drawtext=font=sans:fontsize=22:fontcolor=white:x=8:y=6:text=${label}[label${index}]`
		)
		.join(';')
	return `${labels};[label0]pad=iw+${GAP}:ih:0:0:${BACKGROUND}[l];[l][label1]hstack=inputs=2,format=yuv420p[out]`
}

// Cuts the kept steps of every side into one video at `out`.
/** @param {string} out @param {Side[]} sides @param {{clock: number, timeline: Column[], total: number}} schedule */
export function cutVideo(out, sides, schedule) {
	const plan = {...layoutOf(sides), ...schedule}
	const script = join(dir, 'filter.txt')
	writeFileSync(script, [...filterLines(plan), joined(sides)].join(';\n'))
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
