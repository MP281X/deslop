// Hand-drawn icons, tab signs and torn-paper shapes shared by the Settings sheet and Admin Dev tab.
import {Array, Function, Match, Number, Option, Record, Schema, String, pipe} from 'effect'

import type {Rect} from './controls.ts'
import {INK, RED, TEAL} from './ink.ts'
import type {Pen, Point} from './pen.ts'

import {lerp} from '#rules/math.ts'

const ICON_STROKES = {
	back: '=989424 #044147',
	bench: '=326284876939171432 =4051 ~4664',
	fight: '=0077 =9017 =5985 =4915 =8899 =1809',
	guard: '#108085594915 o42525747',
	heal: '+022042527092944904',
	map: '=124072909779471912 =4047 =7279',
	place: '=1019 +109215',
	shapes: '=1161661611 =3383883833',
	still: '#2040492920 #6080896960',
	undying: '=44220405274554729495775544'
} as const
export const Icon = Schema.Literals(Record.keys(ICON_STROKES))

export function pairs(path: readonly number[]) {
	return Array.makeBy(path.length / 2, i => ({x: path[i * 2] ?? 0, y: path[Number.increment(i * 2)] ?? 0}))
}

export function torn(pen: Pen, r: Rect, colour: string) {
	const [x, y, w, h] = r
	const round = [x, y, x + w, y, x + w - 2, y + h, x + 2, y + h, x, y]
	const edge = Array.flatMap(Array.range(0, 3), side =>
		Array.flatMap(Array.range(0, 6), i =>
			Array.map(
				[0, 1],
				across => lerp(round[side * 2 + across] ?? 0, round[side * 2 + 2 + across] ?? 0, i / 7) + pen.jitter(1.2)
			)
		)
	)
	pen.band(pairs(edge), [], colour)
}

export function icon(
	pen: Pen,
	name: typeof Icon.Type,
	at: Point,
	look: {readonly ink: string; readonly paper: string; readonly size: number}
) {
	for (const word of String.split(ICON_STROKES[name], ' ')) {
		const mark = word[0] ?? ''
		const path = pairs(
			pipe(
				String.split(word, ''),
				Array.drop(1),
				Array.map(
					(digit, i) =>
						(Option.getOrElse(Number.parse(digit), Function.constant(0)) * look.size) / 9 + (i % 2 === 0 ? at.x : at.y)
				)
			)
		)
		const colour = pipe(
			Match.value(mark),
			Match.whenOr('+', '~', () => RED),
			Match.when('o', () => look.paper),
			Match.orElse(() => look.ink)
		)
		if (mark === '=' || mark === '~') {
			pen.line(
				Array.flatMap(path, point => [point.x, point.y]),
				look.size * 0.11,
				colour
			)
		} else if (path.length > 2) {
			const wobbly = Array.map(path, point => ({x: point.x + pen.jitter(0.4), y: point.y + pen.jitter(0.4)}))
			pen.band(wobbly, [], colour)
		}
	}
}

function line(width: number, path: readonly number[], colour = INK) {
	return {colour, path, width}
}

function curve(width: number, path: readonly number[]) {
	const points = pairs(path)
	return line(
		width,
		pipe(
			points,
			Array.dropRight(1),
			Array.flatMap((from, i) => {
				const to = points[Number.increment(i)] ?? from
				const before = points[Number.decrement(i)] ?? from
				const after = points[i + 2] ?? to
				return Array.flatMap([0, 0.33, 0.67, 1], t => {
					function mix(a: number, b: number, c: number, d: number) {
						return 0.5 * (2 * b + (c - a) * t + (2 * a - 5 * b + 4 * c - d) * t * t + (3 * b - a - 3 * c + d) * t ** 3)
					}
					return [mix(before.x, from.x, to.x, after.x), mix(before.y, from.y, to.y, after.y)]
				})
			})
		)
	)
}

// About 34 across. Without a width it is a filled shape.
const SIGNS = {
	camera: [
		line(3, [3, 7, 7, 3, 11, 7, 7, 11, 3, 7]),
		line(3, [13, 6, 17, 1, 22, 6, 17, 11, 13, 6]),
		line(0, [1, 14, 23, 13, 23, 31, 1, 32]),
		line(0, [25, 22, 34, 14, 34, 31], RED)
	],
	close: [line(6, [4, 5, 30, 31], RED), line(6, [30, 4, 4, 31], RED)],
	dev: [line(5, [4, 32, 28, 4]), line(3.6, [4, 20, 15, 31]), line(3.2, [22, 24, 31, 32], RED)],
	dusk: [curve(3.2, [5, 22, 8, 12, 17, 8, 26, 12, 29, 22]), line(3, [0, 23, 34, 23]), line(2.6, [6, 30, 28, 30])],
	fog: [line(3.4, [2, 6, 24, 7]), line(3.4, [8, 14, 34, 13]), line(3.4, [0, 22, 27, 22]), line(3.4, [10, 30, 32, 31])],
	friends: [
		line(0, [3, 8, 9, 3, 15, 8, 13, 16, 5, 16]),
		line(0, [0, 31, 3, 21, 10, 18, 18, 22, 20, 32]),
		line(0, [19, 9, 26, 4, 32, 9, 30, 17, 22, 17], RED),
		line(0, [21, 22, 26, 19, 32, 23, 34, 31, 23, 32], RED)
	],
	moon: [curve(3.2, [22, 3, 9, 6, 4, 17, 10, 29, 23, 31, 29, 25, 18, 21, 15, 11, 22, 3])],
	rain: [
		curve(3, [6, 19, 1, 14, 6, 7, 13, 8, 19, 1, 27, 6, 33, 12, 29, 19, 6, 19]),
		line(2.8, [9, 24, 5, 34], TEAL),
		line(2.8, [17, 24, 13, 34], TEAL),
		line(2.8, [25, 24, 21, 34], TEAL)
	],
	settings: [
		line(3, [2, 9, 33, 8]),
		line(3, [2, 25, 33, 26]),
		line(0, [7, 1, 18, 2, 18, 17, 6, 16]),
		line(0, [9, 3, 16, 4, 16, 15, 8, 14], RED),
		line(0, [19, 18, 30, 18, 30, 34, 18, 33]),
		line(0, [21, 20, 28, 20, 28, 32, 20, 31], RED)
	],
	sound: [
		line(0, [2, 12, 10, 12, 19, 4, 19, 30, 10, 22, 2, 22]),
		curve(3.2, [24, 11, 27, 17, 24, 23]),
		curve(3.2, [29, 6, 33, 17, 29, 28])
	],
	wind: [
		line(3, [1, 11, 23, 11, 28, 8, 27, 3, 22, 2, 19, 5]),
		line(3, [6, 18, 31, 18, 34, 14]),
		line(3, [2, 24, 21, 24, 25, 28, 21, 32, 16, 30])
	],
	world: [
		curve(3.2, [17, 9, 11, 11, 9, 17, 11, 23, 17, 25, 23, 23, 25, 17, 23, 11, 17, 9]),
		line(2.6, [29, 17, 34, 17]),
		line(2.6, [24, 26, 28, 30]),
		line(2.6, [14, 29, 13, 34]),
		line(2.6, [6, 22, 2, 24]),
		line(2.6, [6, 12, 2, 10]),
		line(2.6, [14, 5, 13, 0]),
		line(2.6, [25, 8, 28, 4])
	]
}
export const Sign = Schema.Literals(Record.keys(SIGNS))

export function sign(pen: Pen, name: typeof Sign.Type, at: Point, scale: number) {
	for (const stroke of SIGNS[name]) {
		const path = Array.map(stroke.path, (n, i) => (i % 2 === 0 ? at.x : at.y) + n * scale)
		if (stroke.width > 0) pen.line(path, stroke.width * scale, stroke.colour)
		else pen.band(pairs(path), [], stroke.colour)
	}
}
