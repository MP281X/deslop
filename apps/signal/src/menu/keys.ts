// Key bindings use the free rows of the same sheet.
import {Array} from 'effect'

import type {Rect} from './controls.ts'
import {INK, RED, WEIGHT} from './ink.ts'
import type {Pen} from './pen.ts'

import {smaller} from '#rules/math.ts'

const KEYS: readonly (readonly [string, string])[] = [
	['WASD', 'MOVE'],
	['MOUSE', 'LOOK'],
	['C', 'WALK'],
	['SHIFT', 'RUN'],
	['LEFT', 'STRIKE'],
	['HOLD', 'LOAD'],
	['SPACE', 'JUMP'],
	['RIGHT', 'PARRY'],
	['F', 'DASH'],
	['E', 'HOOK'],
	['Q  MID', 'LOCK'],
	['WHEEL', 'SWITCH'],
	['M', 'ATLAS']
] as const
const PAD: readonly (readonly [string, string])[] = [
	['L STICK', 'MOVE'],
	['R STICK', 'LOOK'],
	['X', 'STRIKE'],
	['Y', 'LOAD'],
	['A', 'JUMP'],
	['LB', 'PARRY'],
	['B', 'DASH'],
	['RB', 'HOOK'],
	['R3', 'LOCK'],
	['L3', 'RUN']
] as const

export function bindings(pen: Pen, rect: Rect, options: {readonly pad: boolean}) {
	const list = options.pad ? PAD : KEYS
	const [x, y, w, h] = rect
	const columns = w >= 420 ? 3 : 2
	const step = h / Math.ceil(list.length / columns)
	const unit = smaller(step / 10, w / columns / 70)
	Array.forEach(list, (line, i) => {
		const left = x + 7 + (w / columns) * (i % columns)
		const top = y + step * (Math.floor(i / columns) + 0.5) - 3 * unit
		pen.write(line[0], left, top, {colour: RED, unit, width: WEIGHT.letter})
		pen.write(line[1], left + 33 * unit, top, {colour: INK, unit, width: WEIGHT.letter})
	})
}
