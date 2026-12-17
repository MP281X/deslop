import {execFileSync} from 'node:child_process'
import {existsSync, readdirSync, readFileSync, writeFileSync} from 'node:fs'
import {homedir} from 'node:os'
import {join} from 'node:path'

import {HOLD} from './compare-align.js'
/** @typedef {import('./compare-align.js').Column} Column */
/** @typedef {import('./compare-align.js').Side} Side */
import {ADD, BACKGROUND, KINDS, dashed, dir, even, channel, text} from './compare-draw.js'

const FPS = 30
const CANVAS_BG = '0x0b0b0e'
const BAR_TRACK = '0x22222a'
const BAR_FILL = '0x34d399'

// A side's own step in each column, none where it waits.
/** @param {Column[]} timeline @param {Side} side */
function own(timeline, side) {
	if (side.name === 'before') return timeline.map(col => col.b)
	return timeline.map(col => col.a)
}

// Keep every source pixel in view at >=2x Retina crispness; refuse mismatched viewports.
/** @param {Side[]} sides */
function layoutOf(sides) {
	const [width, height] = sides[0].viewport
	if (sides.some(side => side.viewport[0] !== width || side.viewport[1] !== height))
		throw new Error('Match recording viewports')
	const scale = Math.max(2, Math.min(...sides.map(side => side.scale)))
	return {sides, scale, height: even(height * scale), pane: even(width * scale)}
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

function findChrome() {
	if (process.env.CHROME && existsSync(process.env.CHROME)) return process.env.CHROME
	const t3Root = join(homedir(), '.t3/tools/chrome-headless-shell/linux64')
	if (existsSync(t3Root)) {
		const ver = readdirSync(t3Root).sort().at(-1)
		if (ver) {
			const bin = join(t3Root, ver, 'chrome-headless-shell')
			if (existsSync(bin)) return bin
		}
	}
	const pwRoot = join(homedir(), '.cache/ms-playwright')
	if (existsSync(pwRoot)) {
		const shell = readdirSync(pwRoot).find(name => name.startsWith('chromium_headless_shell-'))
		if (shell) {
			const bin = join(pwRoot, shell, 'chrome-headless-shell-linux64/chrome-headless-shell')
			if (existsSync(bin)) return bin
		}
	}
	for (const candidate of ['chromium', 'google-chrome', 'chromium-browser']) {
		try {
			return execFileSync('which', [candidate], {encoding: 'utf8'}).trim()
		} catch {}
	}
	return undefined
}

function geistFontUri() {
	const fontPath = join(
		import.meta.dirname,
		'../../../../packages/components/src/web/fonts/geist-latin-wght-normal.woff2'
	)
	if (!existsSync(fontPath)) return undefined
	return `data:font/woff2;base64,${readFileSync(fontPath).toString('base64')}`
}

/**
 * Renders one crisp 2x Retina RGBA chrome overlay PNG (dark canvas, subtle rounded cards,
 * Geist font, ✓ After / ↺ Before icons, and transparent rounded cutouts for the video panes).
 * Returns undefined if headless Chrome is unavailable so caller can fall back cleanly.
 */
function renderChromeOverlay(geo, sides) {
	const chrome = findChrome()
	if (!chrome) return undefined
	const fontUri = geistFontUri()
	const fontFace = fontUri
		? `@font-face{font-family:'Geist';src:url('${fontUri}') format('woff2');font-weight:100 900;}`
		: ''
	const s = geo.uiScale
	const cardR = Math.round(14 * s)
	const paneR = Math.round(8 * s)
	const strokeW = Math.max(1, Math.round(1 * s))
	const fontSize = Math.round(13.5 * s)
	const iconSize = Math.round(15 * s)
	const checkIcon = `<path d="M4 13l5 5L20 6" fill="none" stroke="#34d399" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/>`
	const undoIcon = `<path d="M3 12a9 9 0 1 0 3-6.7L3 8" fill="none" stroke="#f87171" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round"/><path d="M3 3v5h5" fill="none" stroke="#f87171" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round"/>`

	const maskHoles = geo.cards
		.map(
			c => `<rect x="${c.paneX}" y="${c.paneY}" width="${geo.pane}" height="${geo.paneH}" rx="${paneR}" fill="black"/>`
		)
		.join('')
	const cardShapes = geo.cards
		.map((c, idx) => {
			const isAfter = sides[idx].name === 'after'
			const border = isAfter ? 'rgba(52,211,153,0.34)' : 'rgba(248,113,113,0.24)'
			const fill = isAfter ? '#121514' : '#141214'
			return `<rect x="${c.x + strokeW / 2}" y="${c.y + strokeW / 2}" width="${geo.cardW - strokeW}" height="${geo.cardH - strokeW}" rx="${cardR}" fill="${fill}" stroke="${border}" stroke-width="${strokeW}"/>`
		})
		.join('')
	const paneBorders = geo.cards
		.map(
			c =>
				`<rect x="${c.paneX}" y="${c.paneY}" width="${geo.pane}" height="${geo.paneH}" rx="${paneR}" fill="none" stroke="rgba(255,255,255,0.08)" stroke-width="${strokeW}"/>`
		)
		.join('')
	const headers = geo.cards
		.map((c, idx) => {
			const isAfter = sides[idx].name === 'after'
			const label = isAfter ? 'After' : 'Before'
			const color = isAfter ? '#34d399' : '#f87171'
			const icon = isAfter ? checkIcon : undoIcon
			const ix = c.paneX
			const iy = c.y + Math.round((geo.headerH - iconSize) / 2)
			const tx = ix + iconSize + Math.round(7 * s)
			const ty = c.y + Math.round(geo.headerH / 2 + fontSize * 0.35)
			return [
				`<svg x="${ix}" y="${iy}" width="${iconSize}" height="${iconSize}" viewBox="0 0 24 24">${icon}</svg>`,
				`<text x="${tx}" y="${ty}" fill="${color}" font-family="'Geist',system-ui,sans-serif" font-size="${fontSize}" font-weight="600">${label}</text>`
			].join('')
		})
		.join('')

	const html = `<!doctype html><html><head><meta charset="utf-8"><style>${fontFace}html,body{margin:0;padding:0;width:${geo.w}px;height:${geo.h}px;background:transparent;overflow:hidden;}</style></head><body><svg xmlns="http://www.w3.org/2000/svg" width="${geo.w}" height="${geo.h}" viewBox="0 0 ${geo.w} ${geo.h}"><defs><mask id="holes"><rect width="${geo.w}" height="${geo.h}" fill="white"/>${maskHoles}</mask></defs><g mask="url(#holes)"><rect width="${geo.w}" height="${geo.h}" fill="#0b0b0e"/>${cardShapes}</g>${paneBorders}${headers}</svg></body></html>`
	const htmlPath = join(dir, 'chrome.html')
	const pngPath = join(dir, 'chrome.png')
	writeFileSync(htmlPath, html, 'utf8')
	try {
		execFileSync(
			chrome,
			[
				'--headless',
				'--disable-gpu',
				'--no-sandbox',
				'--hide-scrollbars',
				'--default-background-color=00000000',
				`--window-size=${geo.w},${geo.h}`,
				`--screenshot=${pngPath}`,
				`file://${htmlPath}`
			],
			{stdio: 'ignore'}
		)
		return existsSync(pngPath) ? pngPath : undefined
	} catch {
		return undefined
	}
}

/** @typedef {{sides: Side[], scale: number, height: number, pane: number, timeline: Column[], total: number}} Plan */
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
			return `${source}trim=start=${time},setpts=PTS-STARTPTS,trim=end_frame=1,loop=loop=${Math.max(0, Math.round(duration * FPS) - 1)}:size=1:start=0,setpts=N/(${FPS}*TB)${shade(dim)}[${name}]`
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
						...outlined(
							`r${s}_${n}`,
							rect,
							KINDS.tap,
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

function geometryOf(plan) {
	const uiScale = plan.scale
	const padX = Math.round(16 * uiScale)
	const padY = Math.round(14 * uiScale)
	const cardGap = Math.round(14 * uiScale)
	const cardPad = Math.round(10 * uiScale)
	const headerH = Math.round(32 * uiScale)
	const barGap = Math.round(10 * uiScale)
	const barH = Math.max(4, even(Math.round(3 * uiScale)))
	const cardW = plan.pane + cardPad * 2
	const cardH = headerH + plan.height + cardPad
	const totalCardsW = cardW * plan.sides.length + cardGap * (plan.sides.length - 1)
	const w = even(padX * 2 + totalCardsW)
	const h = even(padY * 2 + cardH + barGap + barH)
	const cards = plan.sides.map((_, idx) => {
		const x = padX + idx * (cardW + cardGap)
		const y = padY
		return {x, y, paneX: x + cardPad, paneY: y + headerH}
	})
	return {
		uiScale,
		w,
		h,
		pane: plan.pane,
		paneH: plan.height,
		cardW,
		cardH,
		headerH,
		barX: padX,
		barY: padY + cardH + barGap,
		barW: totalCardsW,
		barH,
		cards
	}
}

function composeLines(plan, geo, chromePng) {
	const lines = [`color=c=${CANVAS_BG}:s=${geo.w}x${geo.h}:r=${FPS}:d=${plan.total}[bg0]`]
	let cur = 'bg0'
	plan.sides.forEach((_, idx) => {
		const c = geo.cards[idx]
		const next = `bg${idx + 1}`
		lines.push(`[${cur}][v${idx}]overlay=x=${c.paneX}:y=${c.paneY}:shortest=1[${next}]`)
		cur = next
	})
	if (chromePng) {
		lines.push(`movie=${chromePng}[chrome]`)
		lines.push(`[${cur}][chrome]overlay=x=0:y=0[framed]`)
		cur = 'framed'
	} else {
		// Fallback when Chrome is unavailable: draw explicit dark card borders and After / Before headers in ffmpeg.
		const s = geo.uiScale
		const fontSize = Math.round(13.5 * s)
		const border = Math.max(2, Math.round(1 * s))
		const draws = plan.sides.flatMap((side, idx) => {
			const c = geo.cards[idx]
			const isAfter = side.name === 'after'
			const label = isAfter ? 'After' : 'Before'
			const color = isAfter ? '0x34d399' : '0xf87171'
			const ty = c.y + Math.round(geo.headerH / 2 + fontSize * 0.35)
			return [
				`drawbox=x=${c.x}:y=${c.y}:w=${geo.cardW}:h=${geo.cardH}:color=${color}@0.35:t=${border}`,
				`drawtext=font=sans:fontsize=${fontSize}:fontcolor=${color}:x=${c.paneX}:y=${ty}:y_align=baseline:textfile=${text(`side_${idx}`, label)}`
			]
		})
		lines.push(`[${cur}]${draws.join(',')}[framed]`)
		cur = 'framed'
	}
	// Smooth bottom progress bar across card span
	lines.push(`color=c=${BAR_TRACK}:s=${geo.barW}x${geo.barH}:r=${FPS}:d=${plan.total}[btrack]`)
	lines.push(`color=c=${BAR_FILL}:s=${geo.barW}x${geo.barH}:r=${FPS}:d=${plan.total}[bfill]`)
	lines.push(`[btrack][bfill]overlay=x='-${geo.barW}+${geo.barW}*min(1,t/${Math.max(0.1, plan.total)})':y=0[pbar]`)
	lines.push(`[${cur}][pbar]overlay=x=${geo.barX}:y=${geo.barY},format=yuv420p[out]`)
	return lines
}

// Cuts the kept steps of every side into one 2x Retina rounded-card MP4 at `out`.
/** @param {string} out @param {Side[]} sides @param {{clock: number, timeline: Column[], total: number}} schedule */
export function cutVideo(out, sides, schedule) {
	const plan = {...layoutOf(sides), ...schedule}
	const geo = geometryOf(plan)
	const chromePng = renderChromeOverlay(geo, sides)
	const script = join(dir, 'filter.txt')
	writeFileSync(script, [...filterLines(plan), ...composeLines(plan, geo, chromePng)].join(';\n'))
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
			'-crf',
			'16',
			'-preset',
			'slow',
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
