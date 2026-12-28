// The little pictures of Dev mode, drawn with the same hand as the menu's letters.
// First those of the cells, on a grid of ten by ten; then the larger ones of the tabs and brush strokes.
import {Array, Function, Match, Number, Option, Record, Schema, String, pipe} from 'effect'

import {GPU, INK, RED} from '#menu/pen.ts'
import type {Pen, Point} from '#menu/pen.ts'
import {atNum} from '#rules/math.ts'

// Pairs of digits, across and down. First a mark: = a line, # a shape, + a red shape, ~ a red line, o the paper's own colour, @ the player's.
const ICONS = {
	again: '=7240120528598795 #808443',
	back: '=989424 #044147',
	bench: '=326284876939171432 =4051 ~4664',
	company: '#609299797241 @3163690903 #25454726',
	critical: '#4053816495668957493708250333 ~2776',
	down: '#06767809 #75959777',
	fight: '=0077 =9017 =5985 =4915 =8899 =1809',
	full: '~0595 =0393 =0797',
	guard: '#108085594915 o42525747',
	heal: '+022042527092944904',
	hook: '=9054 =5424153758766563',
	ink: '#40647759391724 o35263738',
	low: '~0525 =0393 =0797',
	mark: '#4914123060828459 o42525444',
	place: '=1019 +109215',
	shapes: '=1161661611 =3383883833',
	step: '#10646519 =8089',
	still: '#2040492920 #6080896960',
	stop: '#22727727',
	undying: '=44220405274554729495775544',
	walk: '#3151556687893934'
} as const
const Icon = Schema.Literals(Record.keys(ICONS))

// Numbers two by two, across and down.
export function pairs(path: readonly number[]) {
	return Array.makeBy(path.length / 2, i => ({x: atNum(path, i * 2), y: atNum(path, Number.increment(i * 2))}))
}

export function icon(
	pen: Pen,
	name: typeof Icon.Type,
	at: Point,
	look: {readonly ink: string; readonly own: string; readonly paper: string; readonly size: number}
) {
	for (const word of String.split(ICONS[name], ' ')) {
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
			Match.when('@', () => look.own),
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
			if (mark === '@') {
				pen.line(
					Array.flatMap(wobbly, point => [point.x, point.y]),
					1.5,
					look.ink
				)
			}
		}
	}
}

function line(width: number, path: readonly number[], colour = INK) {
	return {colour, path, width}
}

// A curve through all of its points.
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
	dusk: [curve(3.2, [5, 22, 8, 12, 17, 8, 26, 12, 29, 22]), line(3, [0, 23, 34, 23]), line(2.6, [6, 30, 28, 30])],
	fight: [line(5, [0, 34, 26, 4]), line(3.6, [2, 21, 13, 33])],
	fog: [line(3.4, [2, 6, 24, 7]), line(3.4, [8, 14, 34, 13]), line(3.4, [0, 22, 27, 22]), line(3.4, [10, 30, 32, 31])],
	moon: [curve(3.2, [22, 3, 9, 6, 4, 17, 10, 29, 23, 31, 29, 25, 18, 21, 15, 11, 22, 3])],
	rain: [
		curve(3, [6, 19, 1, 14, 6, 7, 13, 8, 19, 1, 27, 6, 33, 12, 29, 19, 6, 19]),
		line(2.8, [9, 24, 5, 34], GPU),
		line(2.8, [17, 24, 13, 34], GPU),
		line(2.8, [25, 24, 21, 34], GPU)
	],
	settings: [
		line(3, [2, 9, 33, 8]),
		line(3, [2, 25, 33, 26]),
		line(0, [7, 1, 18, 2, 18, 17, 6, 16]),
		line(0, [9, 3, 16, 4, 16, 15, 8, 14], RED),
		line(0, [19, 18, 30, 18, 30, 34, 18, 33]),
		line(0, [21, 20, 28, 20, 28, 32, 20, 31], RED)
	],
	slow: [
		line(0, [5, 2, 29, 2, 19, 17, 28, 32, 6, 32, 15, 17], '#fbf6ea'),
		line(3, [5, 2, 29, 2, 19, 17, 28, 32, 6, 32, 15, 17, 5, 2]),
		line(0, [11, 9, 23, 9, 17, 16], RED),
		line(0, [9, 30, 17, 23, 25, 30], RED)
	],
	speed: [line(3.2, [0, 10, 10, 9, 15, 11, 20, 28, 25, 10, 36, 11]), line(4.5, [18, 31, 22, 33], RED)],
	wind: [
		curve(3, [0, 12, 20, 12, 27, 8, 24, 2, 18, 5]),
		curve(3, [0, 19, 27, 19, 33, 24, 29, 31, 23, 28]),
		line(2.6, [3, 26, 16, 26])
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
