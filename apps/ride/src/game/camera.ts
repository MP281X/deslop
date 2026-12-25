// The camera: low, behind and a little to the right. It hangs back when you dive and swings round when something breaks.
import {Array, Number, Option, pipe} from 'effect'

import type {Rider, Spot} from './rider.ts'
import type {World} from './world.ts'

import {add, clamp, cross, dot, length, mix, normal, scale, smooth, sub} from '#rig/space.ts'
import type {Vector} from '#rig/space.ts'

const NEAR = 0.4
const FAR = 900
// Everything drawn is counted from a place near you, in steps after which the land's pattern repeats, so small numbers stay exact.
const BLOCK = 256
// Where between the eye and you a crest is looked for.
const BETWEEN = [0.3, 0.5, 0.7]

export class Camera {
	// For drawing: where the numbers are counted from, the matrix to the screen, and the eye (x, y and -s from there).
	origin = 0
	readonly clip = new Float32Array(16)
	eye: Vector = [0, 0, 0]
	// How many pixels a metre has one metre away.
	pixels = 0
	// How many pixels an edge may be off without anybody seeing it, and how much of the grass' reach is drawn.
	rough = 1
	reach = 1
	// The picture's size in pixels.
	width = 1
	height = 1

	private aspect = 1
	// The eye's height without the shaking.
	private low = 0
	private pitch = 0
	private tilt = 0
	private high = 0
	private y = 0
	private up = 0
	private side = 0
	private fast = 0
	private over = 0
	private hit = 0
	// How much there is to aim at just ahead.
	private aims = 0
	// Friends close by: how much of a crowd they are, and where its middle is from you.
	private many = 0
	private beside = 0
	private above = 0
	// Hand in hand with others: all of the chain is in the picture.
	private chain = 0
	private isReady = false
	// Where you would come down if you pressed now.
	below: Spot = {s: 0, x: 0, y: 0}
	// Which way is right, up and ahead, and how much of the picture a metre fills one metre away.
	private right: Vector = [1, 0, 0]
	private top: Vector = [0, 1, 0]
	private front: Vector = [0, 0, -1]
	private wide = 1
	private tall = 1

	resize(width: number, height: number, aspect: number) {
		this.width = width
		this.height = height
		this.aspect = aspect
	}

	// A phone that cannot keep up is spared such a share of the drawing, see ease.ts: things get coarser and the grass ends sooner, too slowly to notice.
	spare(share: number, dt: number) {
		this.rough = mix(this.rough, 1 + share * 2, clamp(dt * 3, 0, 1))
		this.reach = mix(this.reach, 1 - share * 0.4, clamp(dt * 3, 0, 1))
	}

	// Everything it follows, softly. `dt` are seconds, `rate` how fast it catches up.
	private follow(world: World, rider: Rider, dt: number) {
		const share = (rate: number) => (this.isReady ? 1 - Math.exp(-dt * rate) : 1)
		this.y = clamp(mix(this.y, rider.y, share(rider.air ? 9 : 15)), rider.y - 1.5, rider.y + 1.8)
		this.up = mix(this.up, clamp(rider.vy / 60, -0.6, 0.6), share(3.2))
		this.side = clamp(mix(this.side, rider.x, share(6)), rider.x - 0.55, rider.x + 0.55)
		// Where you would come down if you pressed now stays in the picture, so you can choose the moment.
		if (rider.air) {
			this.below = world.pilot.below(rider)
			const angle = Math.atan2(this.below.y - this.low, this.below.s - rider.s + 8.5)
			// Flicked off, that is right below, and looking down there you would lose yourself.
			const most = rider.vs < 0 && rider.thrown < 3 ? 0.25 : 0.7
			this.tilt = mix(this.tilt, clamp(this.pitch - (angle + 0.46), 0, most), share(5))
		} else {
			this.below = rider
			this.tilt = mix(this.tilt, 0, share(4))
		}
		this.high = mix(this.high, smooth(5, 24, rider.y - world.land.height(rider.x, rider.s)), share(3))
		this.fast = mix(this.fast, smooth(30, 90, rider.speed()), share(2.5))
		this.hit = mix(this.hit, smooth(0.95, 0.3, world.slow), share(5))
		const giant = world.giants.next(rider.s)
		const isAiming = !world.giants.isBroken(giant)
		this.aims = mix(this.aims, isAiming ? smooth(300, 170, giant.s - rider.s) : 0, share(1.6))
		this.gather(world, rider, share(world.missed.since < 1.4 ? 9 : 1))
		this.isReady = true
	}

	// People this near should be in the picture, whatever they do there, and a heart you are about to miss, so you see why.
	private gather(world: World, rider: Rider, share: number) {
		const crowd = {many: 0, x: 0, y: 0}
		for (const place of world.people) {
			const friend = world.figure(place).rider
			const near = friend === rider ? 0 : smooth(24, 12, friend.away(rider))
			crowd.many += near
			crowd.x += (friend.x - rider.x) * near
			crowd.y += (friend.y - rider.y) * near
		}
		const looks = 1.6 * smooth(0.75, 0.45, world.missed.since)
		const [x, y] = world.missed.at
		crowd.many += looks
		crowd.x += clamp(x - rider.x, -22, 22) * looks
		crowd.y += clamp(y - rider.y, -30, 30) * looks
		this.chain = mix(this.chain, world.mine.isStruck(world.time) ? 1 : 0, share)
		this.many = mix(this.many, Number.min(1, crowd.many), share)
		this.beside = mix(this.beside, crowd.x / (1 + crowd.many), share)
		this.above = mix(this.above, crowd.y / (1 + crowd.many), share)
	}

	// No crest between the eye and you.
	private rise(world: World, eye: Vector, dt: number) {
		const most = Array.reduce(world.land.hasWalls(world.mine.rider.s) ? BETWEEN : [], 0, (high, share) => {
			const ground =
				world.land.height(mix(eye[0], world.mine.rider.x, share), mix(eye[2], world.mine.rider.s, share)) + 0.9
			return clamp((ground - share * (world.mine.rider.y + 1.3)) / (1 - share) - eye[1], high, 9)
		})
		this.over = mix(this.over, most, 1 - Math.exp(-dt * (most > this.over ? 14 : 5)))
	}

	step(world: World, dt: number) {
		const isTall = this.aspect < 0.8
		this.follow(world, world.mine.rider, dt)
		const away =
			(isTall ? 8.7 : 8.4) * world.choice.sliders.camera * (1 + this.fast * 0.22 + this.hit * 0.9 + this.many * 0.5)
		const isLeft = pipe(
			world.pieces,
			Array.findLast(pieces => pieces.isBurst()),
			Option.exists(pieces => pieces.giant.n % 2 === 1)
		)
		// Before a giant it looks along your way, not across it: who slides until the heart is over them then flies into it, not past its right side.
		const around = (isTall ? 0.27 : 0.4) * (1 - this.aims * 0.75) + this.hit * (isLeft ? -0.95 : 0.5)
		const x = this.side + Math.sin(around) * away
		const s = world.mine.rider.s - Math.cos(around) * away
		const low = Number.max(this.y + 2.5 - this.up * 3.4 + this.hit * 2.5, world.land.height(x, s) + 1.5)
		this.rise(world, [x, low, s], dt)
		const y = low + this.over

		// The picture is built around the rider: a little left, a little low, with the way ahead beside them.
		const wide = this.aspect > 1.25 ? 0.9 : 1.05
		const view = (isTall ? 1.2 : wide) + this.fast * 0.16 + this.hit * 0.1
		const open = Math.tan(view / 2)
		const dx = this.side + this.beside * (0.6 + this.chain * 0.7) - x
		const ds = world.mine.rider.s - s
		const yaw =
			Math.atan2(dx, ds) +
			Math.atan((isTall ? 0.3 : 0.34) * (1 - this.many * 0.85) * (1 - this.aims * 0.5) * open * this.aspect)
		const pitch =
			Math.atan2(this.y + this.above + 1.7 - y, Math.hypot(dx, ds)) +
			Math.atan((0.3 + this.up * 0.42 - this.hit * 0.2 - this.high * 0.2) * open) -
			this.tilt
		this.low = y
		this.pitch = pitch + this.tilt
		// Whatever it looks at, your head stays in the picture.
		const front = Number.max(
			pitch,
			Math.atan2(world.mine.rider.y + 2.4 - y, Math.hypot(dx, ds)) - Math.atan(open * 0.84)
		)
		this.pixels = this.height / 2 / open
		this.origin = Math.floor(world.mine.rider.s / BLOCK) * BLOCK
		this.aim(
			world,
			[x, y, this.origin - s],
			[Math.sin(yaw) * Math.cos(front), Math.sin(front), -Math.cos(yaw) * Math.cos(front)],
			open
		)
	}

	// Where a place is in the picture, right and up of the middle, 1 at the edge, and how many metres ahead.
	sees(at: Vector) {
		const to = sub(at, this.eye)
		const ahead = dot(to, this.front)
		const deep = Number.max(1, Math.abs(ahead))
		return [(dot(to, this.right) * this.wide) / deep, (dot(to, this.top) * this.tall) / deep, ahead] satisfies Vector
	}

	// The other way round: what is there in the picture, so many metres ahead.
	place(x: number, y: number, ahead: number) {
		return add(
			add(add(this.eye, this.front, ahead), this.right, (x * ahead) / this.wide),
			this.top,
			(y * ahead) / this.tall
		)
	}

	// Across this way, as one sees it.
	across(way: Vector) {
		return cross(this.front, way)
	}

	// From where, to where, and how wide open.
	private aim(world: World, from: Vector, front: Vector, open: number) {
		const shake = world.shake * world.shake * 0.8 + world.shake * 0.12
		const roll = clamp(-world.mine.rider.vx * 0.004, -0.06, 0.06)
		const flat = normal([-front[2], 0, front[0]])
		const top = cross(flat, front)
		const right = add(scale(flat, Math.cos(roll)), top, Math.sin(roll))
		const up = add(scale(top, Math.cos(roll)), flat, -Math.sin(roll))
		const jolt = Math.sin(world.time * 61) * shake
		const eye: Vector = [from[0] + jolt * right[0], from[1] + Math.sin(world.time * 47 + 2) * shake, from[2]]
		const deep = (FAR + NEAR) / (NEAR - FAR)
		const wide = 1 / (open * this.aspect)
		const tall = 1 / open
		const ahead = front[0] * eye[0] + front[1] * eye[1] + front[2] * eye[2]
		for (const axis of [0, 1, 2] as const) {
			this.clip.set([wide * right[axis], tall * up[axis], -deep * front[axis], front[axis]], axis * 4)
		}
		this.clip.set(
			[
				-wide * (right[0] * eye[0] + right[1] * eye[1] + right[2] * eye[2]),
				-tall * (up[0] * eye[0] + up[1] * eye[1] + up[2] * eye[2]),
				deep * ahead + (2 * FAR * NEAR) / (NEAR - FAR),
				-ahead
			],
			12
		)
		this.eye = eye
		this.right = right
		this.top = up
		this.front = front
		this.wide = wide
		this.tall = tall
	}

	// Whether one sees any of a ball that far from the eye.
	looks(x: number, y: number, z: number, reach: number) {
		const ahead = x * this.front[0] + y * this.front[1] + z * this.front[2]
		const across = Math.abs(x * this.right[0] + y * this.right[1] + z * this.right[2])
		const above = Math.abs(x * this.top[0] + y * this.top[1] + z * this.top[2])
		return (
			across * this.wide - ahead <= reach * Math.sqrt(1 + this.wide * this.wide) &&
			above * this.tall - ahead <= reach * Math.sqrt(1 + this.tall * this.tall)
		)
	}

	// The same for a ball in the world, counted like the eye.
	holds(x: number, y: number, z: number, reach: number) {
		return this.looks(x - this.eye[0], y - this.eye[1], z - this.eye[2], reach)
	}

	// How many dots a metre has where a ball is nearest.
	dots(x: number, y: number, z: number, reach: number) {
		return this.pixels / Number.max(length(x - this.eye[0], y - this.eye[1], z - this.eye[2]) - reach, 0.5)
	}
}
