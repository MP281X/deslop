// The panel's little pictures, on a grid of ten by ten, drawn with the same hand as its letters.
import {Array, Match, String, pipe} from 'effect'

import {RED} from '#menu/pen.ts'
import type {Pen, Point} from '#menu/pen.ts'
import {atNum} from '#rules/math.ts'

// Pairs of digits, across and down. First a mark: = a line, # a shape, + a red shape, ~ a red line, o the paper's own colour, @ the player's.
const ICONS = {
	again: '=7240120528598795 #808443',
	back: '=989424 #044147',
	bench: '=0999 =1949 =4939 #1619393616 #4349696343 #7179999171',
	camera: '#04646909 +66949967 #011020312313 #415060716353',
	company: '#609299797241 @3163690903 #25454726',
	dawn: '#273544546577 =0898 =4042 =1223 =8273',
	day: '#3443536465564635 =4041 =4849 =0414 =8494 =1122 =7281 =1827 =7788',
	down: '#06767809 #75959777',
	dusk: '+273544546577 =0898 =2969',
	far: '=0595 =0523 =0527 =9573 =9577',
	fight: '=0077 =9017 =5985 =4915 =8899 =1809',
	fold: '=134793',
	full: '~0595 =0393 =0797',
	game: '=0292 +20404424 =0797 +65858969',
	guard: '#108085594915 o42525747',
	half: '=1014 =8109 =558587575989',
	heal: '+022042527092944904',
	hook: '=9054 =5424153758766563',
	ink: '#3172849475897958293613211031',
	leave: '~0099 ~9009',
	low: '~0525 =0393 =0797',
	mark: '#4914123060828459 o42525444',
	mask: '#1191876949271511 o2334432423 o7364746373',
	me: '@509279891929325050 #4474664544',
	night: '#50334667967949170421',
	numbers: '=3010040819393505 =5080895950',
	place: '=1019 +109215',
	quarter: '=1014 =8109 =555787 =8589',
	rain: '=2013 =5043 =8073 =2518 =5548 =8578',
	shapes: '=1161661611 =3383883833',
	sound: '#032350592606 =7276 =9198',
	step: '#10646519 =8089',
	still: '#2040492920 #6080896960',
	undying: '=44220405274554729495775544',
	unfold: '=174397',
	walk: '#3151556687893934',
	whole: '=2240 =4049',
	wind: '=0363829270 =0676877959 =0555'
} as const
export type Icon = keyof typeof ICONS

function points(path: string, at: Point, size: number): readonly Point[] {
	const digits = pipe(
		path,
		String.split(''),
		Array.map(digit => (globalThis.Number(digit) * size) / 9)
	)
	return Array.makeBy(digits.length / 2, i => ({x: at.x + atNum(digits, i * 2), y: at.y + atNum(digits, i * 2 + 1)}))
}

export function icon(
	pen: Pen,
	name: Icon,
	at: Point,
	look: {readonly ink: string; readonly own: string; readonly paper: string; readonly size: number}
) {
	for (const word of String.split(ICONS[name], ' ')) {
		const mark = word.slice(0, 1)
		const path = points(word.slice(1), at, look.size)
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
			if (mark === '@') pen.line(Array.flatMap(wobbly, point => [point.x, point.y]), 1.5, look.ink)
		}
	}
}
