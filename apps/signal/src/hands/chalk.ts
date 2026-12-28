// White chalk, violet-black ink, then the marks between the fingers.
// Two alternating grips and a scratch for the other reachable edges.
import {Array, Option, Predicate} from 'effect'

import type {Dot} from './strokes.ts'

const WIDTH = 60
const LONG = 252
const BOX = [296, 212] as const
const INK = '#1c1024'
const DRAWN = [
	[
		'M-109 31l39-44-9 46 54-34-9 31 43-35-1 38 42-33-5 35 45-49-8 51 55-46 4-12-11 6 5-10-8 4-4-3-39 41 8-46-54 42 13-30-41 29-2-31-44 33 11-30-50 32 5-43-50 46-6 11 12-8-7 13 9-6zM-50 -34l-5 11-2 10-1 12-13 13 2 27 2 24 3 10 4-11 3 15 4-12 4-1 7-23 2-22 11-3 3-16 3-14 3-12-4-10-8 9-1-16-7 10zM-9 -43l-11 8-2 15-5 17-2 17 1 34-7 33 6 9 5-10 2 13 5-9 7 0 4-33 10-33 2-15 3-14 1-10 7-11-3-17-11 13 2-16-9 10zM26 -41l-6 10-10 12 2 18-8 13-3 29 4 30 1 7 5-7 2 10 5-7 5 0 12-27 7-27-1-15 3-12 5-8 1-14 5-14-13 14 4-18-10 9zM63 -31l-10 12-4 9 3 9-15 10 3 22 3 19 1 9 5-9 2 11 5-8 6 1 7-17 5-15 5-5 2-15 10-14-7-15 1-17-8 18-1-21-8 16zM-124 14l42 1 42 1 50-1 50 3 34-6 34-6 2-1-2 0 3-2-3 0 0-1-34 0-34-1-50-2-50 1-42 4-42 3-3 1 3 1-5 2 5 1z',
		'M-118 19l42-39-8 42 53-33-9 33 42-37 0 36 42-30-7 28 47-39-8 44 49-47 2-4-4 2 3-4-4 2-1-1-44 43 8-52-51 47 11-33-42 30-1-35-44 36 11-30-50 31 5-42-47 48-2 4 5-3-3 6 4-3zM-51 -40l-6 11-1 10-9 8-2 17-5 25 4 24 1 7 3-7 2 8 3-6 4-1 3-23 2-23 6-8 14-9 0-15 0-13-3-7-5 6 1-13-6 10zM-15 -51l-8 10-7 13-5 17-1 17 2 34-1 34 1 6 3-7 2 8 3-6 5 0 5-33 8-32 7-15-4-16 7-9-3-15 2-6-6 6 2-11-6 7zM26 -46l-8 10-5 13-10 14-2 14 2 29-5 29 2 8 4-8 2 8 3-5 2-1 12-27 7-28 4-13 0-13 2-11 4-11 1-6-6 4 4-14-8 10zM58 -38l-2 13-5 11-8 4-3 14-3 20 2 19 0 6 4-6 1 10 4-8 1 0 9-17 6-16 3-7 12-9-4-17 0-14-2-6-4 6-1-10-4 7z',
		'M-53 6l-5 17-6 17 0 2 2-2 0 4 1-3 1 0 5-17 4-17 0-2-1 2 0-2-1 1zM-17 9l-5 23-7 23 1 2 2-2 0 4 1-3 2 0 4-23 4-24 0-1-1 1 0-2-1 2zM21 8l-5 20-6 21 0 2 2-2-1 4 2-3 2 0 4-21 4-21 0-1-1 1 0-1-1 1zM57 5l-5 14-7 13 1 3 2-3-1 4 2-2 1 0 5-14 4-14 0-2-1 2 0-2-1 1z'
	],
	[
		'M-103 31l29-42-2 44 51-36-6 38 39-40-3 40 48-33-4 30 39-44-6 48 52-46 3-10-10 5 7-12-9 5-5-3-37 42 6-49-47 44 10-31-43 32-3-35-40 36 9-32-49 38 0-50-45 49-1 11 10-7-5 12 8-5zM-47 -38l-2 14-11 13 2 14-4 10-3 24-3 23-1 7 6-7 0 17 7-13 6 1 12-22 7-23-1-12 6-7 4-11 0-16 1-11-10 10 4-19-11 11zM-15 -48l-1 15-7 13-7 17-3 16 2 36 1 35 0 9 5-10 2 16 5-13 2-1 11-33 5-34 8-15 0-15 1-12 8-12-6-12-8 9 0-16-8 10zM29 -40l-8 11-10 12 4 17-2 14-8 29-3 30 3 12 6-12 0 17 7-13 2 0 16-28 10-29-6-16 6-12 2-12 4-13-2-13-9 12 2-22-10 16zM61 -30l-8 11-1 10-3 8-9 12 5 22-2 18 3 11 5-13 2 17 5-13 4 0 7-17 9-14-5-9 7-10 9-12-2-14 0-17-10 17 1-22-9 16zM-124 12l42 1 42 2 50 0 50 1 34-5 34-6 2 0-2 0 3-2-3 0 0-1-34 2-34 0-50-4-50-3-42 4-42 7-3 0 4 1-6 2 5 1z',
		'M-112 21l32-43-2 48 51-41-6 42 38-42-1 39 47-30-6 24 41-38-6 41 47-45 1-3-3 2 3-4-4 2-2-2-41 41 6-47-45 44 8-34-44 35-1-38-40 40 8-35-49 34 0-47-39 52-2 4 5-3-3 6 4-4zM-49 -44l-3 14-14 11 2 14-1 11-8 22-4 24 3 9 5-9 0 11 4-8 5 1 9-22 7-23 2-12 6-8 0-13 2-14 3-9-7 8 1-9-6 4zM-14 -53l-6 13-7 13-9 16 2 17-2 35-1 35 2 5 3-6 2 12 3-9 4-1 4-34 11-33 5-16 4-14-1-13 1-14 0-9-6 9 1-13-6 8zM24 -48l-10 11-8 13 3 16-3 13-3 31-6 30 3 9 4-9 1 9 4-6 4 0 10-29 6-30 3-14 8-12 0-12-1-15-1-6-5 6 0-9-5 5zM59 -36l-3 12-7 9-8 5 1 16-5 18 1 19 3 5 4-6 1 12 3-9 5 0 7-17 2-17 6-5 6-10 1-15 1-12-2-11-6 10 0-9-5 5z',
		'M-53 6l-6 17-5 17 0 3 2-3-1 4 2-3 1 0 5-17 4-17 0-1-1 1 0-2-1 1zM-18 9l-4 23-6 23 0 3 2-3 0 3 1-2 1 0 5-23 4-24 0-1-1 1 0-1-1 1zM21 8l-6 20-5 21 0 3 2-3 0 3 1-2 1 0 4-21 6-21-1-1-1 1 0-2-1 2zM57 5l-6 13-5 14 0 2 2-2-1 4 2-2 2 0 4-14 4-14 0-2-1 2 0-2-1 1z'
	],
	[
		'M-73 22l41-21-6 21 50-26-7 27 43-24-7 22 46-28 5-6-9 3 7-7-7 2-2-1-42 26 8-24-41 25 5-29-50 28 8-21-48 19-5 7 8-2-8 7 9-2z',
		'M-79 11l43-19-6 22 50-27-7 26 42-23-7 23 45-29 1-2-2 1 2-3-3 1 0 0-44 24 8-22-41 21 6-23-51 25 8-22-46 23-1 2 2-1-2 2 2 0z'
	]
] as const
const WIPE = 30
// Milliseconds each grip stays on the page.
const REDRAW = 250

export function chalkSheet() {
	const scale = (WIDTH * 3) / LONG
	const w = Math.ceil(BOX[0] * scale)
	const h = Math.ceil(BOX[1] * scale)
	const sheet = new OffscreenCanvas(w, h * 4)
	const g = sheet.getContext('2d')
	if (Predicate.isNull(g)) return sheet
	const paint = g.fill.bind(g)
	Array.forEach(DRAWN, (drawing, i) => {
		g.setTransform(w / BOX[0], 0, 0, h / BOX[1], w / 2, h * (i + 0.5))
		g.fillStyle = INK
		g.strokeStyle = INK
		g.lineJoin = 'round'
		g.lineWidth = 9
		const path = new Path2D(drawing[0])
		g.stroke(path)
		paint(path)
		g.fillStyle = '#fbf1dc'
		paint(new Path2D(drawing[1]))
		if (Predicate.isNotUndefined(drawing[2])) {
			g.fillStyle = INK
			paint(new Path2D(drawing[2]))
		}
	})
	g.setTransform(w / BOX[0], 0, 0, h / BOX[1], w / 2, h * 3.5)
	g.fillStyle = INK
	paint(new Path2D('M-80 -96 L76 -93 L81 92 L-83 97 Z'))
	g.strokeStyle = '#fbf1dc'
	g.lineWidth = 18
	g.stroke(new Path2D('M42 -58 L-33 -55 L-37 59 L44 56 M-33 0 L31 -2'))
	return sheet
}

export type Drawn = {readonly angle: number; readonly at: Dot}
export type Grip = Drawn & {readonly held: boolean; readonly key: number}
type Live = Grip & {readonly born: number}

export class Signs {
	count = 0
	readonly data = new Float32Array(8 * 12)
	private readonly slots = [Option.none<Live>(), Option.none<Live>()]
	private torn: readonly {readonly grip: Live; readonly since: number}[] = []

	put(index: number, next: Option.Option<Grip>, now: number) {
		const was = this.slots[index] ?? Option.none<Live>()
		const kept = Option.filter(was, one => Option.exists(next, two => one.key === two.key))
		if (Option.isNone(kept)) {
			Option.map(was, grip => {
				this.torn = Array.takeRight([...this.torn, {grip, since: now}], 4)
			})
		}
		this.slots[index] = Option.map(next, grip => ({...grip, born: Option.getOrUndefined(kept)?.born ?? now}))
	}

	faint(spot: Drawn) {
		this.add(spot, {alpha: 0.7, drawing: 2, from: -1, size: 1.1, to: 2})
	}

	write(at: number, options: {readonly keys: boolean; readonly still: boolean}) {
		function drawing(grip: Live) {
			return options.still ? 0 : Math.floor((at - grip.born) / REDRAW) % 2
		}
		for (const slot of this.slots) {
			Option.map(slot, grip => {
				this.add(grip, {
					alpha: 1,
					drawing: drawing(grip),
					from: -1,
					size: grip.held ? 1.15 : 1,
					to: at - grip.born < WIPE && !options.still ? 0.55 : 2
				})
			})
		}
		if (options.keys) {
			Option.map(this.slots[0] ?? Option.none<Live>(), grip => {
				this.add({angle: 0, at: {x: grip.at.x, y: grip.at.y + 22}}, {alpha: 1, drawing: 3, from: -1, size: 0.42, to: 2})
			})
		}
		this.torn = Array.filter(this.torn, one => at - one.since < WIPE)
		for (const one of this.torn) this.add(one.grip, {alpha: 1, drawing: drawing(one.grip), from: 0.55, size: 1, to: 2})
	}

	private add(
		spot: Drawn,
		mark: {
			readonly alpha: number
			readonly drawing: number
			readonly from: number
			readonly size: number
			readonly to: number
		}
	) {
		const r = (WIDTH * BOX[0] * mark.size) / LONG / 2
		this.data.set(
			[
				spot.at.x,
				spot.at.y,
				Math.cos(spot.angle) * r,
				Math.sin(spot.angle) * r,
				mark.drawing,
				mark.alpha,
				mark.from,
				mark.to
			],
			this.count * 8
		)
		this.count += 1
	}
}
