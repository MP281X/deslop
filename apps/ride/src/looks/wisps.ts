// An arrow of paint for every friend you can't see: at the edge of the picture on their side, or above their head far away. The nearer they are, the larger.
import {Array, Function, Option} from 'effect'

import type {Camera} from '#game/camera.ts'
import type {Figure} from '#game/figure.ts'
import {MADE, Stroke} from '#game/strokes.ts'
import type {World} from '#game/world.ts'
import {SCARVES} from '#rig/colours.ts'
import {add, clamp, mix, normal, smooth, sub} from '#rig/space.ts'
import type {Vector} from '#rig/space.ts'
import {FIND} from '#together/find.ts'

// Two strokes that meet at its tip.
const SIDES = [-1, 1]
// Metres before the eye, so nothing hides it.
const DEEP = 3
// How far out its tip goes, 1 is the edge of the picture.
const EDGE = {x: 0.92, y: 0.88}
export const WISPS = SCARVES.length * SIDES.length

type Aim = {readonly from: Vector; readonly size: number; readonly tip: Vector}

class Wisp extends Stroke {
	readonly place: number
	private readonly side: number

	constructor(n: number) {
		super()
		this.place = Math.floor(n / SIDES.length)
		this.side = SIDES[n % SIDES.length] ?? 1
		this.colour = SCARVES[this.place] ?? this.colour
		this.made = MADE.line
		this.seed = n * 0.07
	}

	hide() {
		this.life = 0
	}

	// From its tip backwards and to its side.
	lie(aim: Aim, camera: Camera) {
		const back = sub(aim.from, aim.tip)
		const by = normal(add(back, camera.across(back), this.side * 0.7))
		const middle = add(aim.tip, by, aim.size * 0.8)
		this.age = 0.5
		this.life = 1
		this.x = middle[0]
		this.y = middle[1]
		this.s = camera.origin - middle[2]
		this.vx = by[0]
		this.vy = by[1]
		this.vs = -by[2]
		this.long = aim.size
		this.wide = aim.size * 0.42
	}
}

export class Wisps {
	readonly all = Array.makeBy(WISPS, n => new Wisp(n))
	// By place, how much of it one sees.
	private readonly seen = Array.map(SCARVES, Function.constant(0))
	private time = 0

	point(world: World, camera: Camera) {
		const dt = clamp(world.time - this.time, 0, 0.1)
		this.time = world.time
		const isOn = Array.contains(world.choice.several.together, FIND)
		for (const wisp of this.all) wisp.hide()
		if (!isOn) return
		for (const place of world.people) {
			if (place !== world.mine.place) this.show(world, world.figure(place), {camera, dt})
		}
	}

	private show(world: World, figure: Figure, now: {readonly camera: Camera; readonly dt: number}) {
		Option.map(this.aim(figure, now.camera, {away: figure.rider.away(world.mine.rider), dt: now.dt}), aim => {
			for (const wisp of this.all) if (wisp.place === figure.place) wisp.lie(aim, now.camera)
		})
	}

	private aim(figure: Figure, camera: Camera, now: {readonly away: number; readonly dt: number}) {
		const [x, y, ahead] = camera.sees([figure.rider.x, figure.rider.y + 2, camera.origin - figure.rider.s])
		const isIn = ahead > 1 && Math.abs(x) < 1 && Math.abs(y) < 1
		// So far away one does not find them among the hills.
		const goal = isIn ? smooth(38, 50, now.away) : 1
		const before = this.seen[figure.place] ?? 0
		const seen = clamp(before + clamp(goal - before, -4 * now.dt, 4 * now.dt), 0, 1)
		this.seen[figure.place] = seen
		if (seen <= 0) return Option.none<Aim>()
		// Whoever is behind you is below the picture.
		const high = ahead > 0 ? y : -9
		const across = clamp(x, -EDGE.x, EDGE.x)
		const up = clamp(isIn ? y + 0.07 : high, -EDGE.y, EDGE.y)
		return Option.some({
			from: isIn ? camera.place(across, up + 0.9, DEEP) : camera.place(across * 0.2, up * 0.2, DEEP),
			size: mix(0.1, 0.2, smooth(260, 20, now.away)) * seen,
			tip: camera.place(across, up, DEEP)
		} satisfies Aim)
	}
}
