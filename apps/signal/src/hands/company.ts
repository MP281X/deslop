// Two quick strokes on the margin, in the same dyes as the cloak.
import {Array, Option, Predicate, Result} from 'effect'

import type {Lens} from './lens.ts'
import type {Dot, Strokes} from './strokes.ts'
import {shiftOf} from './subject.ts'
import type {Standing} from './subject.ts'

import {dyesOf} from '#figure/dyes.ts'
import {clamp, larger} from '#rules/math.ts'
import type {Spot} from '#rules/math.ts'
import {FRIENDS} from '#rules/wire.ts'

function point(strokes: Strokes, at: Dot, direction: Dot, one: Standing) {
	const dyes = Option.getOrUndefined(dyesOf(one.colour))
	if (Predicate.isUndefined(dyes)) return
	for (const side of [-1, 1]) {
		const from = {
			x: at.x - direction.x * 10 - side * direction.y * 5,
			y: at.y - direction.y * 10 + side * direction.x * 5
		}
		strokes.add({
			alpha: 0.96,
			by: {x: (from.x + at.x) * 0.5, y: (from.y + at.y) * 0.5},
			end: 1,
			from,
			half: side === 1 ? 2 : 1.55,
			ink: side === 1 ? dyes.main : dyes.trim,
			rim: 1,
			seed: one.nth + side,
			start: 0,
			tear: 0.8,
			to: at
		})
	}
}

function separate(near: number, low: number, high: number, used: readonly number[]) {
	for (const i of Array.range(0, used.length * 2)) {
		const shift = Math.ceil(i / 2) * (i % 2 === 0 ? 16 : -16)
		const at = clamp(near + shift, low, high)
		if (!Array.some(used, x => Math.abs(x - at) < 15)) return at
	}
	return near
}

// Where others stand already along the same side.
function along(used: readonly Dot[], at: Dot, options: {readonly upright: boolean}) {
	return options.upright
		? Array.filterMap(used, one => (one.x === at.x ? Result.succeed(one.y) : Result.failVoid))
		: Array.filterMap(used, one => (one.y === at.y ? Result.succeed(one.x) : Result.failVoid))
}

// Where the way to somebody outside the picture crosses its margin, on which side, and which way he is.
function crossing(lens: Lens, chest: Spot) {
	const spot = lens.project(chest, {absolute: true})
	const w = lens.wide / 2
	const h = lens.high / 2
	const dx = spot.x - w
	const dy = spot.far > 0 ? spot.y - h : h
	const x = dx > 0 ? lens.wide - lens.right - 13 : lens.left + 13
	const y = dy > 0 ? lens.high - lens.low - 15 : lens.top + 26
	const tx = Math.abs(x - w) / larger(0.001, Math.abs(dx))
	const ty = Math.abs(y - h) / larger(0.001, Math.abs(dy))
	const far = larger(0.001, Math.hypot(dx, dy))
	const way = {x: dx / far, y: dy / far} satisfies Dot
	return tx < ty ? {at: {x, y: h + dy * tx}, upright: true, way} : {at: {x: w + dx * ty, y}, upright: false, way}
}

export function company(strokes: Strokes, lens: Lens, standing: readonly Standing[]) {
	const outside = Array.filterMap(standing, one => {
		const chest = shiftOf(one).add(one.body.rig.chest.at)
		return one.nth <= 0 || one.nth > FRIENDS || one.ink >= 1 || lens.holds(chest)
			? Result.failVoid
			: Result.succeed({...crossing(lens, chest), one})
	})
	const used = Array.empty<Dot>()
	const placed = Array.map(outside, from => {
		const line = along(used, from.at, from)
		const at = from.upright
			? {x: from.at.x, y: separate(from.at.y, lens.top + 34, lens.high - lens.low - 24, line)}
			: {x: separate(from.at.x, lens.left + 23, lens.wide - lens.right - 23, line), y: from.at.y}
		used[used.length] = at
		return {...from, at}
	})
	for (const from of placed) point(strokes, from.at, from.way, from.one)
}
