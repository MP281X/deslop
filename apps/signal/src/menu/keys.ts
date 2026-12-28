// A slip of ink beneath Settings, only for the controls in use.
import {Array} from 'effect'

import {INK, RED} from './pen.ts'
import type {Pen} from './pen.ts'

const KEYS: readonly (readonly [string, string])[] = [
	['WASD', 'MOVE'],
	['MOUSE', 'LOOK'],
	['C', 'WALK'],
	['CTRL', 'RUN'],
	['LEFT', 'STRIKE'],
	['HOLD', 'LOAD'],
	['SPACE', 'JUMP'],
	['RIGHT', 'PARRY'],
	['SHIFT', 'DASH'],
	['E', 'HOOK'],
	['Q  MID', 'LOCK'],
	['WHEEL', 'SWITCH']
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
export function bindings(pen: Pen, options: {readonly pad: boolean}) {
	pen.g.clearRect(0, 0, 390, 166)
	pen.reset(79)
	const top = [
		{x: 6, y: 6},
		{x: 189, y: 1},
		{x: 384, y: 4}
	]
	const low = [
		{x: 9, y: 160},
		{x: 179, y: 164},
		{x: 382, y: 158}
	]
	pen.band(top, low, INK)
	pen.band(
		[
			{x: 9, y: 8},
			{x: 189, y: 4},
			{x: 381, y: 6}
		],
		[
			{x: 12, y: 157},
			{x: 179, y: 161},
			{x: 379, y: 155}
		],
		'#f4ecda'
	)
	Array.forEach(options.pad ? PAD : KEYS, (line, i) => {
		const x = 22 + 180 * (i % 2)
		const y = 15 + 24 * Math.floor(i / 2)
		pen.write(line[0], x, y, {colour: RED, unit: 2.08, width: 0.96})
		pen.write(line[1], x + 73, y, {colour: INK, unit: 1.93, width: 0.88})
	})
}
