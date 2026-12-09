import {execFileSync} from 'node:child_process'
import {readFileSync, writeFileSync} from 'node:fs'
import {join} from 'node:path'

import {
	ADD,
	BACKGROUND,
	FONT,
	FOREGROUND,
	GAP,
	K,
	KINDS,
	MUTED,
	ROW,
	channel,
	dir,
	drawn,
	enabled,
	even,
	text
} from './compare-draw.js'

/** @typedef {import('./compare-align.js').Side} Side */
/** @typedef {{diff: number, n: number, scene: boolean, score: number, t: number}} Change */

// Beside the cut, `out` with its extension swapped: how After's screen changed frame by frame, and what each After step touched.
/** @param {string} out @param {Side} after */
export function writeReport(out, after) {
	const base = out.replace(/\.[^./]+$/u, '')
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
		const [left, right, top, bottom] = [
			clamp(x0, wide),
			clamp(x1, wide),
			clamp(y0, traceHeight),
			clamp(y1, traceHeight)
		]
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

	return {coverage, strip}
}
