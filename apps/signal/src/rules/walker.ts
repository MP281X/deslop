// How a knight runs, jumps, glides, dashes, burns and falls outside a fight, on whatever the ground is there.
import {Array, HashSet, Number, Option, Tuple, pipe} from 'effect'

import {RESTING} from './body.ts'
import type {Act, ActKind, Passage} from './body.ts'
import {Dash} from './dash.ts'
import {STEP_UP} from './ground.ts'
import type {Ground} from './ground.ts'
import {clamp, damp, wrap} from './math.ts'
import type {Vec3} from './math.ts'
import type {Place} from './place.ts'
import {DT, HEAVY, KO} from './timings.ts'

// Seconds a cut on the way takes, and a dash with its landing.
const CUT = 0.4
const DASH = 0.34
const PLUNGE = 0.52
const NO_SWING = {isHeavy: false, isHeld: false, left: 0, total: 0}
// Only here does a road carry somebody who comes back from a fall.
const FIRM = HashSet.make('apron', 'bridge', 'forge', 'join', 'steps')

export type Steer = {
	// Where the eyes look, and how far the road bends the way of the feet from there.
	readonly aim: number
	readonly tilt: number
	readonly turn: number
	// The stick: right is positive, forward is negative.
	readonly u: number
	readonly v: number
}

export class Walker {
	air = 0
	aim = 0
	airHeight = 0
	beyond = 0
	deck = Option.none<string>()
	dx = 0
	dy = 0
	dz = 0
	floor = 0
	isCharging = false
	isFatal = false
	isJumped = true
	pace = 0
	passage = Option.none<Passage>()
	swing = 0
	tilt = 0
	x = 0
	y = 0
	yaw = 0
	z = 0

	private cool = 0
	private cut = NO_SWING
	private dash = Option.none<Dash>()
	private dashLeft = 0
	private readonly ground: Ground
	private isRising = false
	// Seconds the jump button still counts, and whether it is held to glide.
	private jumps = 0
	private isHolding = false
	private kind: ActKind = 'idle'

	private lies = 0
	private lost = 0
	private readonly isRoad: boolean
	private rested = 0
	private rises = 0
	private safe: readonly [number, number, number, number, number]
	private stands = 0
	private stung = 0
	private unheld = 0

	constructor(place: Place) {
		this.ground = place.ground

		this.isRoad = place.isRoad
		this.safe = place.start
		this.warp(place.start)
	}

	warp(to: readonly [number, number, number, number, number]) {
		const top = this.ground.under(to[0], to[1] + 1.94, to[2])
		const y = Option.contains(top.kind, 'freight') && top.level > to[1] ? top.level : to[1]
		const floor = this.ground.under(to[0], y + 0.31, to[2])
		this.x = to[0]
		this.y = y
		this.z = to[2]
		this.aim = to[3]
		this.tilt = to[4]
		this.yaw = to[3] + Math.PI
		this.deck = floor.kind
		this.still()
		this.air = 0
		this.cool = 0
		this.beyond = 0
		this.isFatal = false
		this.isCharging = false
		this.stands = 0.12
		this.jumps = 0
		this.rises = 0
		this.lost = 0
		this.unheld = 0
		this.cut = NO_SWING
		this.stung = 0
		this.lies = 0
		this.isHolding = false
		this.dashLeft = 0
		this.rested = 0
		// Put down in the air, they come back where they last stood.
		if (Option.isSome(this.deck)) this.safe = [to[0], y, to[2], to[3], to[4]]
		this.isJumped = true
	}

	private still() {
		this.dx = 0
		this.dy = 0
		this.dz = 0
		this.pace = 0
	}

	// Set down by a fight that ended here.
	land(at: Vec3, yaw: number) {
		this.x = at[0]
		this.y = at[1]
		this.z = at[2]
		this.yaw = yaw
		this.air = 0
		this.dy = 0
		this.deck = this.ground.under(at[0], at[1] + 0.33, at[2]).kind
		this.cut = NO_SWING
		this.dashLeft = 0
		this.kind = 'idle'
	}

	get isSwinging() {
		return this.cut.left > 0
	}

	get isBusy() {
		return this.isFatal || this.dashLeft > 0 || this.lies > 0 || this.rises > 0 || this.lost > 0
	}

	get isDown() {
		return this.lies > 0
	}

	// Whoever falls or burns answers to nothing.
	private get isDeaf() {
		return this.lost > 0 || this.rises > 0 || this.stung > 0 || this.lies > 0 || this.isFatal || this.beyond > 0
	}

	jump(options: {readonly isHeld: boolean}) {
		if (this.isDeaf) return
		this.isHolding = options.isHeld
		if (options.isHeld) this.jumps = 0.15
	}

	// `way` is right and ahead of the eyes.
	dodge(way: Option.Option<readonly [number, number]>) {
		if (this.isDeaf || this.dashLeft > 0 || this.air > 0) return
		this.yaw = Option.match(way, {onNone: () => this.yaw, onSome: to => this.aim + Math.atan2(to[0], to[1])})
		this.dash = Option.some(
			new Dash(this.ground, [this.x, this.y, this.z], [Math.sin(this.yaw), Math.cos(this.yaw)], Option.none())
		)
		this.dashLeft = DASH
		this.cut = NO_SWING
		this.jumps = 0
	}

	// A stroke at the air, and in how many seconds its edge arrives.
	strike(options: {readonly isHeavy: boolean}) {
		if (this.isDeaf) return Option.none<number>()
		const isHeld = options.isHeavy && this.isCharging
		const windup = isHeld ? HEAVY.fastWindup : HEAVY.windup
		const total = options.isHeavy ? windup + HEAVY.active + HEAVY.recovery : CUT
		this.cut = {isHeavy: options.isHeavy, isHeld, left: total, total}
		this.swing = Number.increment(this.swing)
		return Option.some(options.isHeavy ? windup + 0.28 * HEAVY.active : 0.15)
	}

	step(steer: Steer) {
		this.aim = steer.aim
		this.tilt = steer.tilt
		this.passage = Option.none()
		if (this.isLying() || this.isLost() || this.isGathering()) return
		this.isJumped = false
		this.cool = Number.max(0, this.cool - DT)
		this.stung = Number.max(0, this.stung - DT)
		if (this.dashLeft > 0) {
			this.dashOn()
			return
		}
		const from = [this.x, this.z] as const
		this.run(steer)
		this.leaveEdge()
		this.settle()
		this.pace = Number.min(Math.hypot(this.dx, this.dz), Math.hypot(this.x - from[0], this.z - from[1]) / DT)
		this.tire()
		this.kind = this.kindNow()
	}

	private isLying() {
		if (this.isFatal && Option.isSome(this.deck)) {
			this.isFatal = false
			this.lies = KO.lies
		}
		if (this.lies <= 0) return false
		this.still()
		this.kind = 'ko'
		this.lies -= DT
		if (this.lies <= 0) {
			this.passage = Option.some('back')
			this.rises = KO.rises
		}
		return true
	}

	// The last span fell away. The next sound footing is on the approach, outside the broken grid.
	plunge(id: number) {
		const seat = Number.decrement(id)
		this.safe = [((seat % 4) - 1.5) * 1.28, 0, 4.12 + Math.floor(seat / 4) * 1.24, 0, -0.098]
		this.deck = Option.none()
		this.passage = Option.some('lost')
		this.lost = PLUNGE
		this.kind = 'lost'
		this.still()
	}
	private isLost() {
		if (this.lost <= 0) return false
		this.lost -= DT
		if (this.lost > 0) {
			this.pace = 0
			this.kind = 'lost'
			return true
		}
		this.warp(this.safe)
		this.passage = Option.some('back')
		this.rises = KO.rises
		return false
	}

	private isGathering() {
		this.isRising = this.rises > 0
		if (!this.isRising) return false
		this.airHeight = 0
		this.floor = this.y
		this.pace = 0
		this.kind = 'rise'
		this.rises = Number.max(0, this.rises - DT)
		return true
	}

	private dashOn() {
		const to = Option.match(this.dash, {
			onNone: () => Tuple.make(this.x, this.y, this.z),
			onSome: dash => dash.spotAt(DASH - this.dashLeft + DT)
		})
		this.dx = (to[0] - this.x) / DT
		this.dz = (to[2] - this.z) / DT
		this.pace = Math.hypot(this.dx, this.dz)
		this.dy = 0
		this.air = 0
		this.airHeight = 0
		this.x = to[0]
		this.y = to[1]
		this.z = to[2]
		this.floor = to[1]
		this.deck = this.ground.under(this.x, this.y + 0.28, this.z).kind
		this.kind = 'dodge'
		this.dashLeft -= DT
		this.stands = 0.115
		this.jumps -= DT
	}

	private slide(free: {x: number; z: number}) {
		const holds = (x: number, z: number) =>
			Math.abs(this.ground.under(x, this.y + STEP_UP, z, 0.06).level - this.y) < 0.4
		if (!holds(free.x, free.z)) {
			if (holds(free.x, this.z)) {
				return {x: free.x, z: this.z}
			}
			return {x: this.x, z: holds(this.x, free.z) ? free.z : this.z}
		}
		return free
	}
	private run(steer: Steer) {
		const cos = Math.cos(steer.turn)
		const sin = Math.sin(steer.turn)
		const u = steer.u * cos + steer.v * sin
		const v = steer.v * cos - steer.u * sin
		const speed = Math.hypot(u, v)
		const wish = Math.atan2(u, v) + this.aim
		const wanted = 6.7 * Number.min(speed, 1)
		const grip = speed > 0.01 ? 17.4 : 28.7
		if (this.stung <= 0) {
			if (speed > 0.012) this.yaw += wrap(wish - this.yaw) * (1 - Math.exp(-DT * 20.8))
			if (this.beyond <= 0) {
				const rate = this.air > 0 ? 6.6 : grip
				this.dx = damp(this.dx, Math.sin(wish) * wanted, rate, DT)
				this.dz = damp(this.dz, Math.cos(wish) * wanted, rate, DT)
			}
		}
		const proposed = this.ground.free({
			isAirborne: this.air > 0,
			isBeyond: this.beyond > 0,
			radius: 0.451,
			x: this.x + this.dx * DT,
			y: this.y,
			z: this.z + this.dz * DT
		})
		// Pressing into a wall is not running: only what is left along it moves the legs.
		const free = this.air === 0 && Option.isSome(this.deck) ? this.slide(proposed) : proposed
		const dx = (free.x - this.x) / DT
		const dz = (free.z - this.z) / DT
		this.x = free.x
		this.z = free.z
		if (dx * dx + dz * dz <= this.dx * this.dx + this.dz * this.dz + 0.01) {
			this.dx = dx
			this.dz = dz
		}
		if (this.cool <= 0) Option.map(proposed.burn, way => this.burn(way))
	}

	private burn(way: readonly [number, number]) {
		this.cool = 1.27
		this.passage = Option.some('burn')
		this.stung = 0.236
		this.dx = 6.01 * way[0]
		this.dz = 6.01 * way[1]
		this.dy = 2.14
		this.isHolding = false
		this.jumps = 0
	}

	// A jump over a low lip carries both feet clear of it, away from whatever lies inside.
	private leaveEdge() {
		if (this.air <= 0 || this.ground.isInside(this.x, this.z)) {
			this.beyond = 0
			return
		}
		if (this.beyond <= 0) {
			this.isHolding = false
			const away = pipe(
				Array.range(0, 19),
				Array.map(turn => Tuple.make(Math.sin(turn * Math.PI * 0.1), Math.cos(turn * Math.PI * 0.1))),
				Array.filter(way => this.ground.isInside(this.x + way[0] * 0.282, this.z + way[1] * 0.282)),
				Array.reduce({x: 0, z: 0}, (sum, way) => ({x: sum.x - way[0], z: sum.z - way[1]}))
			)
			const by = 3.78 / Number.max(1, Math.hypot(away.x, away.z))
			this.dx = this.dx * 0.126 + away.x * by
			this.dz = this.dz * 0.126 + away.z * by
			this.dy = Number.min(0, this.dy)
		}
		this.beyond += DT
	}

	private settle() {
		const floor = this.ground.under(this.x, this.y + STEP_UP, this.z, 0.103)
		if (Option.isSome(this.deck) && this.y - floor.level < 0.41 && this.dy <= 0) {
			this.y = floor.level
			this.deck = floor.kind
			this.stands = 0.115
			this.air = 0
		} else {
			this.deck = Option.none()
		}
		if (this.stands > 0 && this.jumps > 0) {
			this.dy = 7.65
			this.deck = Option.none()
			this.stands = 0
			this.jumps = 0
		}
		if (Option.isNone(this.deck)) this.fly(floor)
		this.remember()
		this.vanish(floor.level)
		this.floor = floor.level
		this.airHeight = this.air > 0 ? clamp(this.y - floor.level, 0, 4) : 0
	}

	private fly(floor: ReturnType<Ground['under']>) {
		const isGliding = this.isHolding && this.beyond <= 0 && this.dy < 0.7
		this.dy = Number.max(isGliding ? -2.25 : -36, this.dy - DT * (isGliding ? 6.2 : 20))
		this.y += this.dy * DT
		if (this.y + 2.118 > floor.ceiling) {
			this.dy = Number.min(this.dy, 0)
			this.y = floor.ceiling - 2.118
		}
		if (this.dy <= 0 && this.y <= floor.level) {
			this.y = floor.level
			this.dy = 0
			this.deck = floor.kind
			this.air = 0
		} else {
			this.air += DT
		}
	}

	// Where a foot was planted well enough to come back to.
	private remember() {
		this.rested += DT
		if (this.rested <= 0.18 || Option.isNone(this.deck)) return
		if (
			!(this.isRoad
				? Option.exists(this.deck, kind => HashSet.has(FIRM, kind)) &&
					this.ground.isInside(this.x + 0.69, this.z) &&
					this.ground.isInside(this.x - 0.69, this.z) &&
					this.ground.isInside(this.x, this.z + 0.69) &&
					this.ground.isInside(this.x, this.z - 0.69)
				: Option.isSome(this.ground.under(this.x, this.y + 0.3, this.z, -0.6).kind))
		) {
			return
		}
		this.safe = [this.x, this.y, this.z, this.aim, this.tilt]
		this.rested = 0
	}

	// Without a floor somebody drops just below the edge and turns to ink there.
	private vanish(level: number) {
		if (!this.isRoad) return
		const lip = this.safe[1]
		const isFlying = Option.isNone(this.deck)
		this.unheld = isFlying && level === -Infinity && this.air > 0.025 ? this.unheld + DT : 0
		if (!isFlying || (this.y >= lip - 0.35 && this.unheld <= 0.316)) return
		this.y = Number.max(lip - 0.56, this.y)
		this.passage = Option.some('lost')
		this.lost = 0.158
		this.dy = 0
	}

	private tire() {
		this.dashLeft = 0
		this.stands -= DT
		this.jumps -= DT
		this.cut = this.cut.left > DT ? {...this.cut, left: this.cut.left - DT} : NO_SWING
	}

	private kindNow() {
		const isGliding = this.isHolding && this.dy < 0.7
		if (this.cut.left > 0) return this.cut.isHeavy ? 'heavy' : 'cut'
		if (this.isCharging) return 'charge'
		if (this.air > 0) return isGliding ? 'glide' : 'jump'
		return this.pace > 0.16 ? 'run' : 'idle'
	}

	get act() {
		if (this.kind === 'dodge') {
			return {
				...RESTING,
				isBlocked: Option.exists(this.dash, dash => dash.isBlocked),
				kind: this.kind,
				left: this.dashLeft,
				since: DASH - this.dashLeft,
				total: DASH,
				x: Math.sin(this.yaw),
				z: Math.cos(this.yaw)
			} satisfies Act
		}
		if (this.kind === 'lost') {
			return {...RESTING, kind: 'lost', left: this.lost, since: PLUNGE - this.lost, total: PLUNGE} satisfies Act
		}
		if (this.kind === 'ko') {
			return {...RESTING, kind: 'ko', left: this.lies, since: KO.lies - this.lies, total: KO.lies} satisfies Act
		}
		if (this.kind === 'rise') {
			return {...RESTING, kind: 'rise', left: this.rises, since: KO.rises - this.rises, total: KO.rises} satisfies Act
		}
		return {
			...RESTING,
			isHeld: this.cut.isHeld,
			isHolding: this.isCharging,
			kind: this.kind,
			left: this.cut.left,
			since: this.cut.total - this.cut.left,
			swing: this.swing,
			total: this.cut.total
		} satisfies Act
	}
}
