import {execFileSync} from 'node:child_process'
import {mkdtempSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'

// The prototype's look, at three device pixels per CSS pixel, in its dark theme's colours; its change colours, amber and red, are written where used.
export const K = 3
export const BACKGROUND = '0x0a0a0a'
export const FOREGROUND = '0xf5f5f5'
export const MUTED = '0x818181'
export const ADD = '0x10b981'
// What a step touched is outlined in its kind's colour, the tap in the cut's blue.
/** @type {Record<string, string>} */
export const KINDS = {drag: '0x06b6d4', hold: '0xf59e0b', swipe: '0xec4899', tap: '0x346bf1', type: '0xa855f7'}
export const GAP = 8 * K
export const FONT = 13 * K
export const ROW = 22 * K
export const BAR = ROW + 4 * K
export const CHIP = {border: K, height: 20 * K, pad: 5 * K, radius: 5 * K}
export const FRAME = {border: K, radius: 10 * K}

// Every file a cut makes goes in this folder.
export const dir = mkdtempSync(join(tmpdir(), 'compare-'))

/** @param {number} n */
export function even(n) {
	return Math.round(n / 2) * 2
}
/** @param {string} name @param {string} value */
export function text(name, value) {
	const file = join(dir, `${name}.txt`)
	writeFileSync(file, value)
	return file
}
/** @param {string} [when] */
export function enabled(when) {
	if (when) return `:enable='${when}'`
	return ''
}
// A line of text centred in the row from `y` down.
/** @param {string} file @param {string} colour @param {number} x @param {number} y */
export function drawn(file, colour, x, y) {
	return `drawtext=font=sans:fontsize=${FONT}:fontcolor=${colour}:x=${Math.round(x)}:y=${Math.round(y + ROW / 2 + FONT * 0.35)}:y_align=baseline:textfile=${file}`
}
/** @param {string} file @param {string} colour @param {number} x @param {string} [when] */
export function words(file, colour, x, when) {
	return drawn(file, colour, x, 0) + enabled(when)
}
/** @param {string} hex @param {number} shift */
export function channel(hex, shift) {
	return Math.floor(Number(hex) / 2 ** shift) & 255
}
// A rounded outline as an image to lay over the video, since ffmpeg draws only square boxes; `fill` paints outside it.
/** @param {string} name @param {number} w @param {number} h @param {number} radius @param {number} thickness @param {string} line @param {string} [fill] */
export function outline(name, w, h, radius, thickness, line, fill) {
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
export function dashed(name, w, h, thickness, dash, line, alpha) {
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
