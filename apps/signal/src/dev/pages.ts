// What Dev mode adds to the menu: a page for the fight and one for the world, the tabs to them, and the way back.
import {Array, Filter, Function, HashSet, Number, Option, Predicate, String, Struct, Tuple, pipe} from 'effect'

import {FACES} from './faces.ts'
import {icon, pairs, sign} from './icons.ts'
import {MATES} from './practice.ts'
import type {Level, Practice} from './practice.ts'

import {channels, dyesOf} from '#figure/dyes.ts'
import foldedPaper from '#menu/folded-dev.webp?url'
import openPaper from '#menu/open-dev.webp?url'
import {CPU, GPU, INK, RED} from '#menu/pen.ts'
import type {Pen, Point} from '#menu/pen.ts'
import type {Plan, Rect} from '#menu/plans.ts'
import {Tab} from '#menu/sheet.ts'
import type {Drawn, Extra, Part} from '#menu/sheet.ts'
import sidewaysPaper from '#menu/sideways-dev.webp?url'
import {ENEMY_KINDS} from '#rules/body.ts'
import {forRange, lerp, smaller} from '#rules/math.ts'
import {ENEMIES} from '#rules/wire.ts'

const BONE = '#ebe2d1'
const WHITE = '#fbf6ea'
const GREY = '#9c8f7d'
const SHADOW = '#17131b66'
// Milliseconds for which a tap stays marked.
const LIT = 220
const LAST = {name: '', until: 0}
// Milliseconds for one of 120 pictures a second.
const BUDGET = 1000 / 120
// Where things lie: folded, open and sideways, by the width of the paper.
const PLACES = {
	390: {
		face: {at: [15, 24], pitch: 61, size: 52},
		paper: foldedPaper,
		rows: [
			[13, 114, 364, 46],
			[13, 161, 364, 46],
			[13, 208, 364, 46]
		],
		rule: 108,
		slides: {across: 2, at: [16, 18], high: 54, pitch: [182, 60], wide: 172},
		table: {across: 2, at: [18, 30], pitch: [177, 21.6], unit: 1.35, wide: 155},
		tabs: {from: 12, high: 56, tall: true, to: 378, top: 256, unit: 1.6},
		tools: [13, 204, 364, 48],
		unit: 1.2,
		words: 1.55
	},
	585: {
		face: {at: [22, 26], pitch: 92.5, size: 78},
		paper: openPaper,
		rows: [
			[18, 166, 548, 52],
			[18, 220, 548, 52]
		],
		rule: 158,
		slides: {across: 2, at: [26, 22], high: 58, pitch: [278, 64], wide: 256},
		table: {across: 2, at: [28, 32], pitch: [270, 22.8], unit: 1.8, wide: 232},
		tabs: {from: 17, high: 50, tall: false, to: 569, top: 272, unit: 2},
		tools: [18, 218, 548, 54],
		unit: 1.4,
		words: 2.1
	},
	726: {
		face: {at: [16, 18], pitch: 62, size: 54},
		paper: sidewaysPaper,
		rows: [
			[392, 10, 320, 40],
			[392, 50, 320, 40],
			[392, 90, 320, 40]
		],
		rule: 0,
		slides: {across: 3, at: [20, 9], high: 42, pitch: [234, 41], wide: 220},
		table: {across: 3, at: [36, 15], pitch: [221, 12.8], unit: 1.3, wide: 196},
		tabs: {from: 11, high: 46, tall: false, to: 715, top: 127, unit: 2},
		tools: [20, 89, 686, 40],
		unit: 1.1,
		words: 1.55
	}
} as const

// The faces of the enemies there are, in their order.
const THERE = HashSet.fromIterable(Array.map(ENEMY_KINDS, Struct.get('name')))
const KNOWN = Array.filter(FACES, face => HashSet.has(THERE, face.name))
const NOTHING = {
	act: Function.constVoid,
	key: '',
	level: Option.none(),
	name: '',
	picture: Option.none(),
	pressed: Option.none(),
	rect: [0, 0, 0, 0]
} as const satisfies Omit<Part, 'draw'>

// As the pen writes it.
function widthOf(word: string, unit: number) {
	const spaces = String.split(word, ' ').length
	return ((word.length - spaces) * 4.55 + Number.decrement(spaces) * 2.6 + 3.1) * unit
}

function centred(pen: Pen, word: string, at: Point, look: {readonly colour: string; readonly unit: number}) {
	pen.write(word, at.x - widthOf(word, look.unit) / 2, at.y, {...look, width: 1.22})
}

function torn(pen: Pen, r: Rect, colour: string) {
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

function hood(pen: Pen, r: Rect, look: {readonly colour: string; readonly there: boolean}) {
	const x = r[0] + r[2] / 2 - 14
	const y = r[1] + (r[3] - 40) / 2
	if (look.there) {
		pen.band(pairs([x + 14, y, x + 4, y + 16, x, y + 38, x + 29, y + 38, x + 25, y + 15]), [], look.colour)
	}
	pen.line([x + 15, y, x + 5, y + 14, x, y + 38], 3.2, look.colour)
	pen.line([x + 13, y, x + 24, y + 13, x + 29, y + 39], 3.2, look.colour)
	pen.line([x - 2, y + 38, x + 31, y + 37], 3, look.colour)
	const eyes = look.there ? INK : look.colour
	pen.line([x + 9, y + 17, x + 12, y + 19], 3.2, eyes)
	pen.line([x + 18, y + 19, x + 21, y + 17], 3.2, eyes)
}

// The key that does the same.
function letter(pen: Pen, key: string, x: number, y: number) {
	pen.write(key, x, y, {colour: RED, unit: 1.15, width: 1.2})
}

type Cell = {
	readonly act: () => void
	readonly icon: Parameters<typeof icon>[1]
	readonly key: string
	readonly on: Option.Option<boolean>
	readonly word: string
}

function press(word: string, picture: Cell['icon'], key: string, act: () => void) {
	return {act, icon: picture, key, on: Option.none<boolean>(), word}
}
function toggle(
	word: string,
	picture: Cell['icon'],
	key: string,
	does: {readonly act: () => void; readonly on: boolean}
) {
	return {act: does.act, icon: picture, key, on: Option.some(does.on), word}
}

function row(cells: readonly Cell[], r: Rect, unit: number) {
	const wide = r[2] / cells.length
	const size = r[3] - 6 * unit - 14
	return Array.map(cells, (cell, i) => {
		const middle = r[0] + (i + 0.5) * wide
		const name = String.capitalize(String.toLowerCase(cell.word))
		const foot = r[1] + r[3] - 2
		return {
			...NOTHING,
			act: () => {
				LAST.name = name
				LAST.until = performance.now() + LIT
				cell.act()
			},
			draw: (pen, keys) => {
				icon(pen, cell.icon, {x: middle - size / 2, y: r[1] + 3}, {ink: INK, own: GREY, paper: BONE, size})
				centred(pen, cell.word, {x: middle, y: r[1] + size + 8}, {colour: INK, unit})
				if (Option.contains(cell.on, true) || (LAST.name === name && performance.now() < LAST.until)) {
					const half = smaller(wide / 2 - 3, widthOf(cell.word, unit) / 2 + 3)
					pen.line([middle - half, foot, middle, foot - 2, middle + half, foot], 3.4, RED)
				}
				if (keys) letter(pen, cell.key, middle - size / 2 - 7, Number.increment(r[1]))
			},
			key: cell.key,
			name,
			pressed: cell.on,
			rect: [r[0] + i * wide, r[1], wide, r[3]] as const
		} satisfies Part
	})
}

// ------ The fight

function stance(game: Practice) {
	return [
		toggle('STILL', 'still', 'Z', {act: () => game.hold('still'), on: game.manner === 'still'}),
		toggle('GUARD', 'guard', 'X', {act: () => game.hold('guard'), on: game.manner === 'guard'}),
		toggle('FIGHT', 'fight', 'V', {act: () => game.hold('fight'), on: game.manner === 'fight'}),
		press('HEAL', 'heal', 'H', () => game.heal()),
		toggle('NO DEATH', 'undying', 'U', {act: () => game.outlive({on: !game.undying}), on: game.undying}),
		press('FULL', 'full', 'F', () => game.live(1)),
		press('LOW', 'low', 'L', () => game.live(0.15)),
		press('CRITICAL', 'critical', 'K', () => game.strike())
	]
}

function doings(game: Practice) {
	return [
		toggle('WALK', 'walk', 'T', {act: () => game.lead('walk'), on: game.friends > 0 && game.doing === 'walk'}),
		toggle('FIGHT', 'fight', 'G', {act: () => game.lead('fight'), on: game.friends > 0 && game.doing === 'fight'}),
		toggle('HOOK', 'hook', 'Y', {act: () => game.lead('hook'), on: game.friends > 0 && game.doing === 'hook'}),
		press('FALL', 'down', 'J', () => game.fall())
	]
}

function ways(game: Practice) {
	return [
		press('START', 'place', 'B', () => game.begin()),
		press('MARK', 'mark', 'M', () => game.remember()),
		press('GO BACK', 'back', 'N', () => game.return()),
		press('RESET', 'again', 'R', () => game.reset())
	]
}

function hoods(game: Practice, r: Rect) {
	const wide = r[2] / MATES
	return Array.map(game.hues, (colour, i) => {
		const nth = Number.increment(i)
		const there = game.friends >= nth
		const rect = [r[0] + i * wide, r[1], wide, r[3]] as const
		return {
			...NOTHING,
			act: () => game.gather(game.friends === nth ? i : nth),
			draw: pen =>
				hood(pen, rect, {
					colour: pipe(
						dyesOf(colour),
						Option.map(dyes => Array.map(channels(dyes.main), one => `${Number.round(one * 255, 0)}`)),
						Option.match({onNone: Function.constant(GREY), onSome: parts => `rgb(${Array.join(parts, ',')})`})
					),
					there
				}),
			name: `${nth} friends`,
			pressed: Option.some(there),
			rect
		} satisfies Part
	})
}

function titled(pen: Pen, words: readonly string[], at: Point, look: {readonly colour: string; readonly unit: number}) {
	Array.forEach(words, (word, i) => centred(pen, word, {x: at.x, y: at.y + i * look.unit * 8.6}, look))
}

function badges(
	pen: Pen,
	game: Practice,
	name: string,
	corner: {readonly left: number; readonly right: number; readonly y: number}
) {
	const y = corner.y - 13
	if (game.foes.length < ENEMIES) {
		torn(pen, [corner.right - 13, y, 20, 20], WHITE)
		pen.line([corner.right - 3, y + 3, corner.right - 3, y + 17], 3.2, RED)
		pen.line([corner.right - 10, y + 10, corner.right + 4, y + 9], 3.2, RED)
	}
	const count = Array.countBy(game.foes, foe => foe.kind.name === name)
	if (count > 0) torn(pen, [corner.left - 6, y, 10 + count * 6, 20], RED)
	forRange(0, count, n => {
		pen.line([corner.left + 2 + n * 6, y + 4, corner.left + n * 6, y + 16], 3, WHITE)
	})
}

function rule(pen: Pen, plan: Plan) {
	const y = PLACES[plan.wide].rule
	const ends = PLACES[plan.wide].tabs
	if (y > 0) pen.line([ends.from + 6, y + 2, 150, y, 300, y + 3, ends.to - 6, Number.decrement(y)], 2.6, INK, 0.09)
}

function fight(game: Practice, plan: Plan) {
	const place = PLACES[plan.wide]
	const [first, second, third] = place.rows
	const face = PLACES[plan.wide].face
	const unit = place.words
	const [x, y] = face.at
	const z = face.size / 94
	const high = 88 * z
	function box(nth: number) {
		return Tuple.make(x + nth * face.pitch - 4, y - 6, face.pitch, high + 12 + unit * 17)
	}
	const top = [
		{
			...NOTHING,
			draw: (pen: Pen) => {
				rule(pen, plan)
			}
		},
		...pipe(
			KNOWN,
			Array.map((one, i) => {
				const left = x + i * face.pitch
				return {
					...NOTHING,
					act: () => game.enter(one.name),
					draw: (pen, keys) => {
						titled(pen, one.words, {x: left + face.size / 2, y: y + high + 9}, {colour: INK, unit})
						badges(pen, game, one.name, {left, right: left + face.size, y: y + high})
						if (keys) letter(pen, `${Number.increment(i)}`, left - 9, y + 2)
					},
					key: `${Number.increment(i)}`,
					name: Array.join(one.words, ' '),
					picture: Option.some({rect: [left - 7 * z, y - 7 * z, 108 * z, 102 * z] as const, url: one.url}),
					rect: box(i)
				} satisfies Part
			}),
			Array.append({
				...NOTHING,
				act: () => game.clear(),
				draw: (pen: Pen, keys: boolean) => {
					const left = x + KNOWN.length * face.pitch
					const colour = Array.isReadonlyArrayNonEmpty(game.foes) ? INK : GREY
					const right = left + face.size
					const low = y + high
					const [tip, middle] = [left + face.size * 0.68, y + high * 0.49]
					const arrow = colour === INK ? RED : GREY
					torn(pen, [left, y, face.size, high], WHITE)
					// Out through a door.
					pen.line([left, y, right, Number.increment(y)], 2.4, colour, 0.12)
					pen.line([right, y, Number.decrement(right), low], 2.4, colour, 0.12)
					pen.line([right, low, left, Number.decrement(low)], 2.4, colour, 0.12)
					pen.line([Number.increment(left), low, left, y], 2.4, colour, 0.12)
					pen.line([left + face.size * 0.17, y + high * 0.5, tip, middle], 5, arrow)
					pen.line([tip - 11, middle - high * 0.24, tip, middle, tip - 10, middle + high * 0.26], 5, arrow)
					pen.line([right - 8, y + high * 0.16, right - 8, y + high * 0.84], 2.6, colour)
					titled(pen, ['SEND', 'AWAY'], {x: left + face.size / 2, y: y + high + 9}, {colour, unit})
					if (keys) letter(pen, '7', left - 9, y + 2)
				},
				key: '7',
				name: 'Send away',
				rect: box(KNOWN.length)
			})
		)
	]
	if (Predicate.isUndefined(third)) {
		return [
			...top,
			...row(stance(game), [first[0], first[1], 430, first[3]], place.unit),
			...row(Array.take(ways(game), 2), [first[0] + 440, first[1], 108, first[3]], place.unit),
			...hoods(game, [second[0], second[1], 250, second[3]]),
			...row(doings(game), [second[0] + 256, second[1], 176, second[3]], place.unit),
			...row(Array.drop(ways(game), 2), [second[0] + 440, second[1], 108, second[3]], place.unit)
		]
	}
	const wide = second[2] * 0.57
	return [
		...top,
		...row(stance(game), first, place.unit),
		...hoods(game, [second[0], second[1], wide, second[3]]),
		...row(doings(game), [second[0] + wide, second[1], second[2] - wide, second[3]], place.unit),
		...row(ways(game), third, place.unit)
	]
}

// ------ The world

function signOf(level: typeof Level.Type, value: number) {
	if (level === 'distance') return 'camera'
	if (level !== 'hour') return level
	if (value < 0.33) return 'world'
	return value < 0.75 ? 'dusk' : 'moon'
}

// Between two ends, neither of them nothing.
function mark(pen: Pen, r: Rect, value: number) {
	const from = r[0] + 40
	const to = r[0] + r[2] - 8
	const y = r[1] + r[3] - 15
	for (const x of [from, (from + to) / 2, to]) pen.line([x, y - 5, x, y + 6], 2.6)
	const x = from + (to - from) * value
	const next = Number.increment(x)
	pen.band(pairs([x, y - 14, x + 11, y, next, y + 14, x - 11, Number.increment(y)]), [], INK)
	pen.band(pairs([x, y - 10, x + 7, y, next, y + 10, x - 7, Number.increment(y)]), [], RED)
}

// ------ The tabs

function tabs(plan: Plan) {
	const place = PLACES[plan.wide].tabs
	const need = Array.map(Tab.literals, name => widthOf(name, place.unit) + (place.tall ? 12 : 48))
	const spare = (place.to - place.from - 20 - Number.sumAll(need)) / Tab.literals.length
	return Array.map(Tab.literals, (tab, i) => ({
		rect: [
			place.from + Number.sumAll(Array.take(need, i)) + i * (spare + 5),
			place.top,
			(need[i] ?? 0) + spare,
			place.high
		] as const,
		tab
	}))
}

function hang(pen: Pen, plan: Plan, one: {readonly on: boolean; readonly rect: Rect; readonly tab: typeof Tab.Type}) {
	const place = PLACES[plan.wide].tabs
	const [x, y, w, h] = one.rect
	pen.reset(300 + Number.round(x, 0))
	pen.g.save()
	if (!one.on) {
		pen.g.beginPath()
		pen.g.rect(0, y + 6, plan.wide, h + 20)
		pen.g.clip()
	}
	torn(pen, [x + 3, y + 4, w, h], SHADOW)
	torn(pen, [x, Number.decrement(y), w, h], one.on ? BONE : '#b9ad99')
	pen.g.restore()
	pen.line([Number.increment(x), y + 9, x + 4, y + h + 2], 3.2, INK, 0.05)
	pen.line([x + 2, Number.decrement(y + h), Number.decrement(x + w), y + h - 4], 3.4, INK, 0.05)
	pen.line([x + w, y + 7, x + w - 4, y + h], 2.8, INK, 0.05)
	const wide = widthOf(one.tab, place.unit)
	const middle = x + w / 2
	const left = place.tall ? middle - 12 : middle - (wide + 34) / 2
	const from = place.tall ? middle - wide / 2 : left + 34
	const top = place.tall ? y + h - 17 : y + h / 2 - 5
	sign(pen, one.tab, {x: left, y: y + (place.tall ? 9 : h / 2 - 11)}, 0.7)
	pen.write(String.toUpperCase(one.tab), from, top, {colour: INK, unit: place.unit, width: 1.25})
	const low = top + 6 * place.unit + 5
	if (one.on) pen.line([from - 2, low, from + wide / 2, low - 2, from + wide + 3, low], 4, RED)
}

function told(value: number) {
	return value < 0 ? '-' : value.toFixed(1)
}

// What the benchmark found: for each place the pictures a second, in the middle and in the worst hundredth, then what one
// costs the processor and the graphics chip in milliseconds. Red is what cannot be drawn 120 times a second.
function found(game: Practice, plan: Plan, measure: () => void) {
	if (Array.isReadonlyArrayEmpty(game.results)) return []
	const place = PLACES[plan.wide].table
	const rows = Math.ceil(game.results.length / place.across)
	return [
		...Array.map(game.results, (result, i) => {
			const x = place.at[0] + Math.floor(i / rows) * place.pitch[0]
			const y = place.at[1] + Number.increment(i % rows) * place.pitch[1]
			return {
				...NOTHING,
				draw: (pen: Pen) => {
					const look = {colour: INK, unit: place.unit, width: 1.2}
					const cells = [
						{
							colour: INK,
							end: 0.47,
							head: `OF ${result.goal}`,
							word: Number.min(result.goal, 1000 / result.middle).toFixed(0)
						},
						{colour: INK, end: 0.63, head: 'WORST', word: (1000 / result.worst).toFixed(0)},
						{colour: result.work > BUDGET ? RED : CPU, end: 0.83, head: 'CPU', word: told(result.work)},
						{colour: result.graphics > BUDGET ? RED : GPU, end: 1, head: 'GPU', word: told(result.graphics)}
					]
					pen.write(result.name, x, y, look)
					for (const cell of cells) {
						const right = x + cell.end * place.wide
						pen.write(cell.word, right, y, {...look, colour: cell.colour, right: true})
						if (i % rows === 0) {
							pen.write(cell.head, right, place.at[1], {colour: GREY, right: true, unit: place.unit * 0.72, width: 1.2})
						}
					}
				}
			} satisfies Part
		}),
		...row(
			[press('AGAIN', 'bench', '', measure), press('DONE', 'back', '', () => game.forget())],
			PLACES[plan.wide].tools,
			PLACES[plan.wide].unit
		)
	]
}

export function pagesOf(game: Practice, does: {readonly leave: () => void; readonly measure: () => void}) {
	return {
		gauge: () =>
			Option.map(game.share, share => (pen: Pen) => {
				pen.reset(61)
				icon(pen, 'bench', {x: 8, y: 7}, {ink: INK, own: INK, paper: BONE, size: 23})
				pen.line([42, 21, 108, 20], 1.8, GREY)
				pen.line([42, 20, 42 + 66 * share, 20], 6, RED)
			}),
		leave: does.leave,
		paper: plan => PLACES[plan.wide].paper,
		parts: (tab: typeof Drawn.Type, plan: Plan) => {
			// No key may touch what is being measured.
			if (game.measuring) return []
			if (tab === 'fight') return fight(game, plan)
			const results = found(game, plan, does.measure)
			if (Array.isReadonlyArrayNonEmpty(results)) return results

			return [
				...Array.map(
					[
						{level: 'hour', word: 'HOUR'},
						{level: 'slow', word: 'SLOW MOTION'},
						{level: 'rain', word: 'RAIN'},
						{level: 'wind', word: 'WIND'},
						{level: 'fog', word: 'FOG'},
						{level: 'distance', word: 'CAMERA'}
					] as const,
					(one, nth) => {
						const rect = [
							PLACES[plan.wide].slides.at[0] +
								(nth % PLACES[plan.wide].slides.across) * PLACES[plan.wide].slides.pitch[0],
							PLACES[plan.wide].slides.at[1] +
								Math.floor(nth / PLACES[plan.wide].slides.across) * PLACES[plan.wide].slides.pitch[1],
							PLACES[plan.wide].slides.wide,
							PLACES[plan.wide].slides.high
						] as const
						const value = game.levels[one.level]
						return {
							...NOTHING,
							draw: pen => {
								const from = rect[0] + 40
								const to = rect[0] + rect[2] - 8
								const y = rect[1] + rect[3] - 15
								sign(pen, signOf(one.level, value), {x: rect[0], y: rect[1] + rect[3] / 2 - 15}, 0.86)
								pen.write(one.word, from, y - 24.4, {colour: INK, unit: 1.85, width: 1.2})
								pen.line([from, y, (from + to) / 2, y + 2, to, Number.decrement(y)], 2, GREY, 0.13)
								if (one.level === 'hour' || one.level === 'distance' || one.level === 'wind') mark(pen, rect, value)
								else pen.stroke(rect, value)
							},
							level: Option.some({
								set: (next: number) => {
									game.set(one.level, next)
								},
								value
							}),
							name: one.word,
							rect
						} satisfies Part
					}
				),
				...row(
					[
						toggle('INK', 'ink', 'I', {act: () => game.flip('ink'), on: game.shows.ink}),
						toggle('SHAPES', 'shapes', 'O', {act: () => game.flip('shapes'), on: game.shows.shapes}),
						toggle('STOP', 'stop', 'P', {act: () => game.flip('stopped'), on: game.shows.stopped}),
						press('STEP', 'step', '8', () => game.step()),
						press(game.following.name, 'place', '9', () => game.next()),
						press('BENCHMARK', 'bench', '', does.measure)
					],
					PLACES[plan.wide].tools,
					PLACES[plan.wide].unit
				)
			]
		},
		// Back to the friends.
		slip(pen) {
			pen.reset(41)
			torn(pen, [4, 4, 60, 40], SHADOW)
			torn(pen, [2, 2, 60, 40], INK)
			torn(pen, [5, 5, 54, 34], BONE)
			icon(pen, 'company', {x: 27, y: 8}, {ink: INK, own: INK, paper: BONE, size: 26})
			pen.line([27, 22, 11, 22], 4, RED)
			pen.line([18, 13, 10, 22, 18, 31], 4, RED)
		},
		// Changes whenever something on a page does.
		state: () =>
			Array.join(
				[
					`${game.foes.length}${game.friends}${game.manner}${game.doing}${game.undying}`,
					`${game.shows.ink}${game.shows.shapes}${game.shows.stopped}${game.following.name}${game.results.length}`,
					performance.now() < LAST.until ? LAST.name : ''
				],
				' '
			),
		strip(pen, plan, open: typeof Tab.Type) {
			// The open one lies over the others.
			const [others, mine] = Array.partition(
				tabs(plan),
				Filter.fromPredicate((one: ReturnType<typeof tabs>[number]) => one.tab === open)
			)
			for (const one of [...others, ...mine]) hang(pen, plan, {...one, on: one.tab === open})
		},
		tabs
	} satisfies Extra
}
