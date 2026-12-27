// Shared 120 Hz simulation rules for server and phone (lab/net/game.js + Many seam).
// Runs identically without a browser or DOM.
import {Array, Function, MutableRef, Number, Option, Predicate, pipe} from 'effect'

import {exactAtan2, exactCos, exactExp, exactHypot, exactSin} from './exact.ts'
import {BODY_RADIUS, distanceToSolid} from './land.ts'
import type {Land, SpawnPoint} from './land.ts'
import {atNum, clamp, dist2d, forRange, isFiniteNumber, wrap} from './math.ts'
import {ACTORS, ENEMIES, FRIENDS, HZ, Word, makeInputs} from './wire.ts'
import type {ActorInput, FrameActorSource} from './wire.ts'

const STAND_IN_MOVES = ['', 'cut1', 'heavy', 'dodge', 'parry', 'jump', 'hurt', 'fall'] as const
const DASH_SPEED = 14.5
const DASH_DURATION = 0.165
const STRIDE_FLOATS = 12
export const SEED = 1655

// Exact cooperative aid and respawn timings (lab/net/game.js).
export const AID = {
	calm: 9,
	fraction: 0.4,
	hold: 180,
	immune: 72,
	max: 25,
	min: 15,
	radius: 1.5,
	reset: 12,
	space: BODY_RADIUS,
	wait: 2400,
	wipe: 240
} as const

export type ActorView = {-readonly [K in keyof FrameActorSource]: FrameActorSource[K]} & {down: boolean}

export type RibbonPose = {
	readonly name: string
	readonly points: Float32Array<ArrayBuffer>
	readonly width: Float32Array<ArrayBuffer>
}

export type ActorPose = {
	readonly cloth: Record<string, Float32Array<ArrayBuffer>>
	ink: number
	readonly pieces: Float32Array<ArrayBuffer>
	readonly ribbons: RibbonPose[]
}

export type SimEvent = {
	readonly at: Option.Option<readonly [number, number, number]>
	readonly atTick: Option.Option<number>
	readonly harm: number
	readonly m: string
	readonly n: string
	readonly rate: Option.Option<number>
	readonly source: number
	readonly start: Option.Option<number>
	readonly target: number
	readonly tick: number
}

export type EventRing = {head: number; readonly list: SimEvent[]}

export type SimulationOptions = {
	readonly cloth?: boolean
	readonly enemies: number
	readonly friends: number
	readonly land: Land
	readonly seed: number
}

// Contract implemented by frozen moves/many.js and the stand-in below.
export type Simulation = {
	readonly events: EventRing
	readonly hear: (slot: number, word: number, way: number, held: number) => void
	readonly input: readonly ActorInput[]
	readonly join: (slot: number, at: SpawnPoint) => void
	readonly leave: (slot: number) => void
	readonly load: (buf: Float64Array) => void
	readonly lock: Int16Array
	readonly names: readonly string[]
	notice: number
	readonly on: Uint8Array
	readonly pose: Option.Option<(slot: number, out: ActorPose) => void>
	readonly raise: (
		slot: number,
		hp: number,
		at: Option.Option<SpawnPoint>,
		immune: number,
		by: Option.Option<number>
	) => void
	readonly record: () => ActorView
	readonly save: (buf: Float64Array) => void
	readonly size: number
	readonly step: () => void
	readonly tick: number
	readonly view: (slot: number, out: ActorView) => void
}

export type SimulationFactory = (options: SimulationOptions) => Simulation

export type EnemyPlan = {move: number; rate: number; start: number; target: number; until: number}

type StandInBody = {
	air: number
	dead: boolean
	full: number
	hp: number
	immune: number
	move: number
	moveT: number
	vx: number
	vy: number
	vz: number
	x: number
	y: number
	yaw: number
	z: number
}

export function makeActorView(): ActorView {
	return {
		dead: false,
		down: false,
		full: 100,
		hp: 100,
		immune: 0,
		move: 0,
		on: false,
		rate: 1,
		t: 0,
		vx: 0,
		vz: 0,
		x: 0,
		y: 0,
		yaw: 0,
		z: 0
	}
}

export function emptySimEvent(): SimEvent {
	return {
		at: Option.none(),
		atTick: Option.none(),
		harm: 0,
		m: '',
		n: '',
		rate: Option.none(),
		source: -1,
		start: Option.none(),
		target: -1,
		tick: 0
	}
}

function moveDuration(move: number) {
	if (move === 1) return 0.32
	if (move === 2) return 0.56
	if (move === 3) return DASH_DURATION
	if (move === 4) return 0.28
	if (move === 6) return 0.24
	return 0
}

// Lightweight deterministic stand-in implementing the frozen Many contract over Land until kept/88-net freezes.
function nextFriendVelocity(options: {
	readonly bodies: readonly StandInBody[]
	readonly body: StandInBody
	readonly dt: number
	readonly input: ActorInput
	readonly locked: number
	readonly on: Uint8Array
}) {
	if (options.body.move === 3) {
		const brake = options.body.moveT > DASH_DURATION * 0.67 ? 0.88 : 0.99
		return {vx: options.body.vx * brake, vz: options.body.vz * brake, yaw: options.body.yaw}
	}
	const mag = exactHypot(options.input.x, options.input.z)
	const speed = mag > 0.05 ? clamp(mag, 0, 1) * 5.4 : 0
	const targetVx = mag > 0.05 ? (options.input.x / mag) * speed : 0
	const targetVz = mag > 0.05 ? (options.input.z / mag) * speed : 0
	const blend = 1 - exactExp(-options.dt * 18)
	const yaw = MutableRef.make(options.body.yaw)
	if (options.locked >= FRIENDS && options.locked < ACTORS && options.on[options.locked] === 1) {
		const foe = options.bodies[options.locked]
		if (Predicate.isNotUndefined(foe) && !foe.dead) {
			yaw.current = wrap(exactAtan2(foe.x - options.body.x, foe.z - options.body.z))
		}
	} else if (mag > 0.08) {
		yaw.current = wrap(exactAtan2(options.input.x, options.input.z))
	}
	return {
		vx: options.body.vx + (targetVx - options.body.vx) * blend,
		vz: options.body.vz + (targetVz - options.body.vz) * blend,
		yaw: yaw.current
	}
}

function nextFriendVertical(body: StandInBody, ground: number, dt: number) {
	if (body.air > 0 || (isFiniteNumber(ground) && body.y > ground + 0.04) || ground === -Infinity) {
		const nextVy = body.vy - 22 * dt
		const nextY = body.y + nextVy * dt
		if (isFiniteNumber(ground) && nextY <= ground && nextVy <= 0) {
			return {air: 0, vy: 0, y: ground}
		}
		return {air: body.air + dt, vy: nextVy, y: nextY}
	}
	return isFiniteNumber(ground) ? {air: 0, vy: 0, y: ground} : {air: body.air, vy: body.vy, y: body.y}
}

function findRescuer(options: {
	readonly actor: ActorView
	readonly busy: Uint8Array
	readonly down: Uint32Array
	readonly prevHelper: number
	readonly views: readonly ActorView[]
}) {
	if (Array.isReadonlyArrayEmpty(options.views)) return -1
	const chosen = MutableRef.make(-1)
	forRange(-1, FRIENDS, candidateIndex => {
		if (chosen.current >= 0) return
		const helperSlot = candidateIndex < 0 ? options.prevHelper : candidateIndex
		if (helperSlot < 0 || helperSlot >= FRIENDS) return
		const rescuer = options.views[helperSlot]
		if (
			Predicate.isNotUndefined(rescuer) &&
			rescuer.on &&
			(options.down[helperSlot] ?? 0) === 0 &&
			options.busy[helperSlot] === 0 &&
			dist2d(options.actor.x, options.actor.z, rescuer.x, rescuer.z) <= AID.radius
		) {
			chosen.current = helperSlot
		}
	})
	return chosen.current
}

export class StandInMany implements Simulation {
	readonly events: EventRing = {head: 0, list: Array.makeBy(64, emptySimEvent)}
	readonly input = makeInputs()
	// oxlint-disable-next-line @deslop/lint/no-native-method-call -- TypedArray.fill is not Array.fill.
	readonly lock = new Int16Array(FRIENDS).fill(-1)
	readonly names: readonly string[] = STAND_IN_MOVES
	notice = 0
	readonly on = new Uint8Array(ACTORS)
	readonly pose = Option.none()
	readonly size = Number.increment(ACTORS * STRIDE_FLOATS)
	tick = 0

	private readonly bodies: readonly StandInBody[] = Array.makeBy(ACTORS, () => ({
		air: 0,
		dead: false,
		full: 100,
		hp: 100,
		immune: 0,
		move: 0,
		moveT: 0,
		vx: 0,
		vy: 0,
		vz: 0,
		x: 0,
		y: 0,
		yaw: 0,
		z: 0
	}))
	private readonly land: Land

	constructor(options: SimulationOptions) {
		this.land = options.land
	}

	record() {
		return Array.isReadonlyArrayNonEmpty(this.bodies) ? makeActorView() : makeActorView()
	}

	join(slot: number, at: SpawnPoint) {
		const body = this.bodies[slot]
		if (Predicate.isUndefined(body)) return
		const floor = this.land.floor(at.x, at.z, 100)
		body.x = at.x
		body.z = at.z
		body.y = isFiniteNumber(floor) ? floor : 0
		body.yaw = at.yaw
		body.vx = 0
		body.vy = 0
		body.vz = 0
		body.hp = 100
		body.full = 100
		body.dead = false
		body.immune = 0
		body.move = 0
		body.moveT = 0
		body.air = 0
		this.on[slot] = 1
	}

	leave(slot: number) {
		this.on[slot] = 0
	}

	hear(slot: number, word: number, way: number, held: number) {
		const input = this.input[slot]
		if (Predicate.isUndefined(input)) return
		input.word = word
		input.way = way
		input.held = held
	}

	raise(slot: number, hp: number, at: Option.Option<SpawnPoint>, immune: number) {
		const body = this.bodies[slot]
		if (Predicate.isUndefined(body)) return
		body.hp = hp
		body.dead = false
		body.immune = immune
		body.move = 0
		body.moveT = 0
		body.vx = 0
		body.vy = 0
		body.vz = 0
		Option.map(at, spot => {
			const floor = this.land.floor(spot.x, spot.z, body.y + 40)
			body.x = spot.x
			body.z = spot.z
			body.y = isFiniteNumber(floor) ? floor : body.y
			body.yaw = spot.yaw
		})
	}

	private emit(event: SimEvent) {
		const index = this.events.head % this.events.list.length
		this.events.list[index] = event
		this.events.head = Number.increment(this.events.head)
	}

	private resolveSolids(slot: number) {
		const body = this.bodies[slot]
		if (Predicate.isUndefined(body)) return
		const solids = this.land.near(body.x, body.z, BODY_RADIUS + 0.5)
		for (const solid of solids) {
			if (solid.y1 > body.y + 0.08 && solid.y0 <= body.y + 1.8) {
				const hit = distanceToSolid(solid, body.x, body.y + 0.9, body.z)
				if (hit.d < BODY_RADIUS) {
					const push = BODY_RADIUS - hit.d
					body.x += hit.x * push
					body.z += hit.z * push
				}
			}
		}
	}

	private applyWord(slot: number, input: ActorInput, word: number) {
		const body = this.bodies[slot]
		if (Predicate.isUndefined(body)) return
		if (word === Word.Cut && body.move === 0) {
			body.move = 1
			body.moveT = 0
			this.emit({
				at: Option.some([body.x, Number.increment(body.y), body.z]),
				atTick: Option.none(),
				harm: 0,
				m: 'cut1',
				n: 'cut',
				rate: Option.none(),
				source: slot,
				start: Option.none(),
				target: -1,
				tick: this.tick
			})
		} else if (word === Word.Heavy && body.move === 0) {
			body.move = 2
			body.moveT = 0
			this.emit({
				at: Option.some([body.x, Number.increment(body.y), body.z]),
				atTick: Option.none(),
				harm: 0,
				m: 'heavy',
				n: 'heavy',
				rate: Option.none(),
				source: slot,
				start: Option.none(),
				target: -1,
				tick: this.tick
			})
		} else if (word === Word.Dodge) {
			body.move = 3
			body.moveT = 0
			body.yaw = input.way
			body.vx = exactSin(input.way) * DASH_SPEED
			body.vz = exactCos(input.way) * DASH_SPEED
			this.emit({
				at: Option.some([body.x, Number.increment(body.y), body.z]),
				atTick: Option.none(),
				harm: 0,
				m: 'dodge',
				n: 'dash',
				rate: Option.none(),
				source: slot,
				start: Option.none(),
				target: -1,
				tick: this.tick
			})
		} else if (word === Word.Parry) {
			body.move = 4
			body.moveT = 0
		} else if (word === Word.Jump && body.air <= 0) {
			body.vy = 6.8
			body.air = 0.01
			this.emit({
				at: Option.some([body.x, body.y, body.z]),
				atTick: Option.none(),
				harm: 0,
				m: 'jump',
				n: 'jump',
				rate: Option.none(),
				source: slot,
				start: Option.none(),
				target: -1,
				tick: this.tick
			})
		}
	}

	private stepFriend(slot: number, dt: number) {
		const body = this.bodies[slot]
		const input = this.input[slot]
		if (Predicate.isUndefined(body) || Predicate.isUndefined(input)) return
		if (body.immune > 0) body.immune = Number.decrement(body.immune)
		if (body.dead || body.hp <= 0) {
			body.dead = true
			body.vx = 0
			body.vz = 0
			input.word = 0
			return
		}

		const word = input.word
		input.word = 0
		this.applyWord(slot, input, word)

		if (body.move > 0) {
			body.moveT += dt
			const duration = moveDuration(body.move)
			if (duration > 0 && body.moveT >= duration) {
				body.move = 0
				body.moveT = 0
			}
		}

		const motion = nextFriendVelocity({
			bodies: this.bodies,
			body,
			dt,
			input,
			locked: this.lock[slot] ?? -1,
			on: this.on
		})
		body.vx = motion.vx
		body.vz = motion.vz
		body.yaw = motion.yaw

		const nextX = body.x + body.vx * dt
		const nextZ = body.z + body.vz * dt
		if (this.land.floor(nextX, nextZ, body.y) !== Infinity) {
			body.x = nextX
			body.z = nextZ
		}
		this.resolveSolids(slot)
		const vertical = nextFriendVertical(body, this.land.floor(body.x, body.z, body.y), dt)
		body.y = vertical.y
		body.vy = vertical.vy
		body.air = vertical.air
	}

	step() {
		const dt = 1 / HZ
		this.tick = Number.increment(this.tick)
		Option.map(this.land.tick, advance => {
			advance(this.tick)
		})
		forRange(0, FRIENDS, slot => {
			if (this.on[slot] === 1) this.stepFriend(slot, dt)
		})
		forRange(FRIENDS, ACTORS, slot => {
			if (this.on[slot] !== 1) return
			const body = this.bodies[slot]
			if (Predicate.isUndefined(body)) return
			if (body.immune > 0) body.immune = Number.decrement(body.immune)
			if (body.hp <= 0) body.dead = true
		})
	}

	view(slot: number, out: ActorView) {
		const body = this.bodies[slot]
		if (Predicate.isUndefined(body) || this.on[slot] !== 1) {
			// oxlint-disable-next-line eslint/no-param-reassign -- Zero-allocation Simulation.view contract writes into caller-owned record.
			out.on = false
			return
		}
		// oxlint-disable-next-line eslint/no-param-reassign -- Zero-allocation Simulation.view contract writes into caller-owned record.
		out.on = true
		// oxlint-disable-next-line eslint/no-param-reassign -- Zero-allocation Simulation.view contract writes into caller-owned record.
		out.x = body.x
		// oxlint-disable-next-line eslint/no-param-reassign -- Zero-allocation Simulation.view contract writes into caller-owned record.
		out.y = body.y
		// oxlint-disable-next-line eslint/no-param-reassign -- Zero-allocation Simulation.view contract writes into caller-owned record.
		out.z = body.z
		// oxlint-disable-next-line eslint/no-param-reassign -- Zero-allocation Simulation.view contract writes into caller-owned record.
		out.yaw = body.yaw
		// oxlint-disable-next-line eslint/no-param-reassign -- Zero-allocation Simulation.view contract writes into caller-owned record.
		out.vx = body.vx
		// oxlint-disable-next-line eslint/no-param-reassign -- Zero-allocation Simulation.view contract writes into caller-owned record.
		out.vz = body.vz
		// oxlint-disable-next-line eslint/no-param-reassign -- Zero-allocation Simulation.view contract writes into caller-owned record.
		out.move = body.move
		// oxlint-disable-next-line eslint/no-param-reassign -- Zero-allocation Simulation.view contract writes into caller-owned record.
		out.rate = 1
		// oxlint-disable-next-line eslint/no-param-reassign -- Zero-allocation Simulation.view contract writes into caller-owned record.
		out.t = body.moveT
		// oxlint-disable-next-line eslint/no-param-reassign -- Zero-allocation Simulation.view contract writes into caller-owned record.
		out.hp = body.hp
		// oxlint-disable-next-line eslint/no-param-reassign -- Zero-allocation Simulation.view contract writes into caller-owned record.
		out.full = body.full
		// oxlint-disable-next-line eslint/no-param-reassign -- Zero-allocation Simulation.view contract writes into caller-owned record.
		out.dead = body.dead
		// oxlint-disable-next-line eslint/no-param-reassign -- Zero-allocation Simulation.view contract writes into caller-owned record.
		out.down = body.dead || body.hp <= 0
		// oxlint-disable-next-line eslint/no-param-reassign -- Zero-allocation Simulation.view contract writes into caller-owned record.
		out.immune = body.immune
	}

	save(buf: Float64Array) {
		buf.set([this.tick], 0)
		forRange(0, ACTORS, slot => {
			const body = this.bodies[slot]
			if (Predicate.isUndefined(body)) return
			buf.set(
				[
					this.on[slot] ?? 0,
					body.x,
					body.y,
					body.z,
					body.yaw,
					body.vx,
					body.vy,
					body.vz,
					body.hp,
					body.immune,
					body.move,
					body.moveT
				],
				Number.increment(slot * STRIDE_FLOATS)
			)
		})
	}

	load(buf: Float64Array) {
		this.tick = buf[0] ?? 0
		Option.map(this.land.tick, advance => {
			advance(this.tick)
		})
		forRange(0, ACTORS, slot => {
			const body = this.bodies[slot]
			if (Predicate.isUndefined(body)) return
			const base = Number.increment(slot * STRIDE_FLOATS)
			this.on[slot] = buf[base] ?? 0
			body.x = buf[Number.increment(base)] ?? 0
			body.y = buf[base + 2] ?? 0
			body.z = buf[base + 3] ?? 0
			body.yaw = buf[base + 4] ?? 0
			body.vx = buf[base + 5] ?? 0
			body.vy = buf[base + 6] ?? 0
			body.vz = buf[base + 7] ?? 0
			body.hp = buf[base + 8] ?? 100
			body.full = 100
			body.dead = body.hp <= 0
			body.immune = buf[base + 9] ?? 0
			body.move = buf[base + 10] ?? 0
			body.moveT = buf[base + 11] ?? 0
			body.air = 0
		})
	}
}

function isBusyMove(name: string) {
	return (
		name === 'cut1' ||
		name === 'cut2' ||
		name === 'cut3' ||
		name === 'heavy' ||
		name === 'charge' ||
		name === 'hurt' ||
		name === 'fall' ||
		name === 'dodge' ||
		name === 'leap' ||
		name === 'broken'
	)
}

export type GameOptions = {readonly cloth?: boolean; readonly notice?: number}

// Authoritative shared world rules wrapping Many + Land + cooperative aid/wipe/respawn (lab/net/game.js).
export class Game {
	allDown = 0
	readonly busy = new Uint8Array(FRIENDS)
	readonly calm: readonly {x: number; yaw: number; z: number}[]
	readonly count = ACTORS
	readonly down = new Uint32Array(FRIENDS)
	readonly held = new Uint16Array(FRIENDS)
	// oxlint-disable-next-line @deslop/lint/no-native-method-call -- TypedArray.fill is not Array.fill.
	readonly helper = new Int16Array(FRIENDS).fill(-1)
	readonly hit = new Uint8Array(FRIENDS)
	readonly home: SpawnPoint
	readonly land: Land
	readonly m: Simulation
	origin = 0
	readonly plan: readonly EnemyPlan[]
	readonly raiseAt = new Uint32Array(ACTORS)
	readonly saved: Float64Array<ArrayBuffer>
	readonly v: readonly ActorView[]

	private emitFn: Option.Option<(event: SimEvent) => void> = Option.none()

	constructor(factory: SimulationFactory, land: Land, options: GameOptions = {}) {
		this.land = land
		this.m = factory({cloth: options.cloth ?? false, enemies: ENEMIES, friends: FRIENDS, land, seed: SEED})
		this.m.notice = options.notice ?? 0
		this.home = land.start.hero
		this.v = Array.makeBy(ACTORS, () => this.m.record())
		this.saved = new Float64Array(this.m.size)
		this.calm = Array.makeBy(FRIENDS, () => ({x: this.home.x, yaw: this.home.yaw, z: this.home.z}))
		this.plan = Array.makeBy(ENEMIES, () => ({move: 0, rate: 1, start: -1, target: -1, until: -1}))
		this.read()
	}

	read() {
		forRange(0, ACTORS, slot => {
			const view = this.v[slot]
			if (Predicate.isUndefined(view)) return
			if (this.m.on[slot] === 1) {
				this.m.view(slot, view)
				view.on = true
			} else {
				view.on = false
			}
		})
	}

	open(x: number, z: number, skip: number) {
		const floor = this.land.floor(x, z, 100)
		if (!isFiniteNumber(floor)) return false
		if (
			Array.some(
				this.land.near(x, z, AID.space + 0.25),
				solid =>
					solid.y1 > floor + 0.05 &&
					solid.y0 <= floor + 2.05 &&
					distanceToSolid(solid, x, Number.increment(floor), z).d < AID.space
			)
		) {
			return false
		}
		const crowded = MutableRef.make(false)
		forRange(0, ACTORS, slot => {
			if (crowded.current || slot === skip) return
			const actor = this.v[slot]
			if (Predicate.isNotUndefined(actor) && actor.on && dist2d(x, z, actor.x, actor.z) < 1.1) {
				crowded.current = true
			}
		})
		return !crowded.current
	}

	// Expanding golden-angle ring search for open placement without hardcoded street geometry.
	place(at: SpawnPoint, slot: number, min = 0, max = 8) {
		const found = MutableRef.make<Option.Option<SpawnPoint>>(Option.none())
		forRange(0, 640, step => {
			if (Option.isSome(found.current)) return
			const radius = min + ((max - min) * Math.floor(step / 32)) / 19
			const angle = step * 2.39996323 + slot * 1.272
			const x = at.x + radius * exactSin(angle)
			const z = at.z + radius * exactCos(angle)
			if (this.open(x, z, slot)) found.current = Option.some({x, yaw: at.yaw, z})
		})
		return found.current
	}

	join(slot: number, at: Option.Option<SpawnPoint> = Option.none()) {
		if (this.m.on[slot] === 1) return true
		return pipe(
			at,
			Option.orElse(() => this.place(this.home, slot)),
			Option.match({
				onNone: Function.constFalse,
				onSome: spot => {
					this.m.join(slot, spot)
					this.read()
					if (slot < FRIENDS) {
						this.held[slot] = 0
						this.down[slot] = 0
						this.helper[slot] = -1
						const calm = this.calm[slot]
						if (Predicate.isNotUndefined(calm)) {
							calm.x = spot.x
							calm.z = spot.z
							calm.yaw = spot.yaw
						}
					}
					return true
				}
			})
		)
	}

	leave(slot: number) {
		this.m.leave(slot)
		const view = this.v[slot]
		if (Predicate.isNotUndefined(view)) view.on = false
	}

	start(players = 0, enemies = ENEMIES) {
		forRange(0, players, slot => {
			this.join(slot)
		})
		forRange(0, enemies, index => {
			Option.map(this.place(this.home, FRIENDS + index, 3.8, 7.5), point =>
				this.join(FRIENDS + index, Option.some(point))
			)
		})
	}

	private onSimEvent(event: SimEvent) {
		if (event.source >= FRIENDS) {
			const plan = this.plan[event.source - FRIENDS]
			if (Predicate.isNotUndefined(plan)) {
				if (event.n === 'plan') {
					plan.target = event.target
					plan.move = pipe(
						this.m.names,
						Array.findFirstIndex(name => name === event.m),
						Option.getOrElse(Function.constant(-1))
					)
					plan.rate = Option.getOrElse(event.rate, Function.constant(1))
					plan.start = pipe(
						event.start,
						Option.orElse(() => event.atTick),
						Option.getOrElse(() => event.tick)
					)
					plan.until = plan.start + 180
				} else if (event.n === 'unplan') {
					plan.until = -1
				}
			}
		}
		if ((event.n === 'hit' || (event.n === 'block' && event.harm > 0)) && event.target >= 0 && event.target < FRIENDS) {
			this.hit[event.target] = 1
		}
		if (
			(event.n === 'cut' || event.n === 'charge' || event.n === 'heavy') &&
			event.source >= 0 &&
			event.source < FRIENDS
		) {
			this.busy[event.source] = 1
		}
		Option.map(this.emitFn, fn => {
			fn(event)
		})
	}

	step(inputs: readonly ActorInput[], emit: Option.Option<(event: SimEvent) => void> = Option.none()) {
		this.emitFn = emit
		// oxlint-disable-next-line @deslop/lint/no-native-method-call -- TypedArray.fill is not Array.fill.
		this.hit.fill(0)
		// oxlint-disable-next-line @deslop/lint/no-native-method-call -- TypedArray.fill is not Array.fill.
		this.busy.fill(0)
		const before = this.m.events.head
		forRange(0, FRIENDS, slot => {
			if (this.m.on[slot] !== 1) return
			const input = inputs[slot]
			const target = this.m.input[slot]
			if (Predicate.isUndefined(input) || Predicate.isUndefined(target)) return
			target.x = input.x
			target.z = input.z
			this.m.lock[slot] = input.lock
			if (input.word !== 0) {
				if (Number.between(input.word, {maximum: Word.Heavy, minimum: Word.Cut})) this.busy[slot] = 1
				this.m.hear(slot, input.word, input.way, input.held)
			}
		})
		this.m.step()
		const ring = this.m.events.list
		forRange(before, this.m.events.head, cursor => {
			const event = ring[cursor % ring.length]
			if (Predicate.isNotUndefined(event)) this.onSimEvent(event)
		})
		this.read()
		this.assist()
		this.emitFn = Option.none()
	}

	raise(slot: number, at: Option.Option<SpawnPoint>, by = -1) {
		const view = this.v[slot]
		if (Predicate.isUndefined(view)) return
		const hp = view.full * (slot < FRIENDS ? AID.fraction : 1)
		this.m.raise(slot, hp, at, slot < FRIENDS ? AID.immune : 0, by < 0 ? Option.none() : Option.some(by))
		this.raiseAt[slot] = this.m.tick
		this.read()
		if (slot < FRIENDS) {
			this.down[slot] = 0
			this.held[slot] = 0
			this.helper[slot] = -1
		}
		Option.map(this.emitFn, fn => {
			fn({
				at: Option.some([view.x, view.y, view.z]),
				atTick: Option.none(),
				harm: 0,
				m: '',
				n: 'raise',
				rate: Option.none(),
				source: by,
				start: Option.none(),
				target: slot,
				tick: this.m.tick
			})
		})
	}

	private assist() {
		const friends = MutableRef.make(0)
		const standing = MutableRef.make(0)
		forRange(0, FRIENDS, slot => {
			const actor = this.v[slot]
			if (Predicate.isUndefined(actor) || !actor.on) return
			MutableRef.increment(friends)
			if (actor.dead || actor.hp <= 0) {
				this.down[slot] = Number.increment(this.down[slot] ?? 0)
				return
			}
			MutableRef.increment(standing)
			if (isBusyMove(this.m.names[actor.move] ?? '') || this.hit[slot] === 1) this.busy[slot] = 1
			const isCalm = MutableRef.make(this.busy[slot] === 0)
			forRange(FRIENDS, ACTORS, foeSlot => {
				if (!isCalm.current) return
				const foe = this.v[foeSlot]
				if (Predicate.isNotUndefined(foe) && foe.on && !foe.dead && dist2d(foe.x, foe.z, actor.x, actor.z) < AID.calm) {
					isCalm.current = false
				}
			})
			if (isCalm.current) {
				const calm = this.calm[slot]
				if (Predicate.isNotUndefined(calm)) {
					calm.x = actor.x
					calm.z = actor.z
					calm.yaw = actor.yaw
				}
			}
		})

		this.allDown = friends.current > 0 && standing.current === 0 ? Number.increment(this.allDown) : 0
		if (this.allDown >= AID.wipe) {
			forRange(0, FRIENDS, slot => {
				const actor = this.v[slot]
				const calm = this.calm[slot]
				if (Predicate.isUndefined(actor) || !actor.on || Predicate.isUndefined(calm)) return
				const spot = this.place(calm, slot)
				if (Option.isSome(spot)) this.raise(slot, spot)
			})
			forRange(FRIENDS, ACTORS, foeSlot => {
				const foe = this.v[foeSlot]
				if (Predicate.isUndefined(foe) || !foe.on) return
				const reset = MutableRef.make(false)
				forRange(0, FRIENDS, slot => {
					if (reset.current) return
					const actor = this.v[slot]
					const calm = this.calm[slot]
					if (
						Predicate.isNotUndefined(actor) &&
						actor.on &&
						Predicate.isNotUndefined(calm) &&
						dist2d(calm.x, calm.z, foe.x, foe.z) < AID.reset
					) {
						this.raise(foeSlot, Option.some({x: foe.x, yaw: foe.yaw, z: foe.z}))
						reset.current = true
					}
				})
			})
			this.allDown = 0
			return
		}

		forRange(0, FRIENDS, slot => {
			this.stepDownedFriend(slot, standing.current)
		})
	}

	private stepDownedFriend(slot: number, standingCount: number) {
		const actor = this.v[slot]
		const downTicks = atNum(this.down, slot)
		if (Predicate.isUndefined(actor) || !actor.on || downTicks === 0) return
		const prevHelper = this.helper[slot] ?? -1
		const chosen =
			standingCount > 0 ? findRescuer({actor, busy: this.busy, down: this.down, prevHelper, views: this.v}) : -1
		if (chosen !== prevHelper) this.held[slot] = 0
		this.helper[slot] = chosen
		if (chosen >= 0) {
			this.busy[chosen] = 1
			const nextHeld = Number.increment(atNum(this.held, slot))
			this.held[slot] = nextHeld
			if (nextHeld >= AID.hold) this.raise(slot, Option.none(), chosen)
			return
		}
		if (standingCount > 0 && downTicks >= AID.wait) {
			const spot = this.place({x: actor.x, yaw: actor.yaw, z: actor.z}, slot, AID.min, AID.max)
			if (Option.isSome(spot)) this.raise(slot, spot)
		}
	}

	seconds(tick = this.m.tick) {
		return this.origin + tick / HZ
	}

	get size() {
		return Number.increment(this.saved.length) + FRIENDS * 6 + ENEMIES * 5 + ACTORS
	}

	save(buf: Float64Array) {
		this.m.save(this.saved)
		buf.set(this.saved, 0)
		const cursor = MutableRef.make(this.saved.length)
		buf.set([this.allDown], cursor.current)
		MutableRef.increment(cursor)
		forRange(0, FRIENDS, slot => {
			const calm = this.calm[slot]
			buf.set(
				[
					this.helper[slot] ?? -1,
					this.held[slot] ?? 0,
					this.down[slot] ?? 0,
					calm?.x ?? 0,
					calm?.z ?? 0,
					calm?.yaw ?? 0
				],
				cursor.current
			)
			cursor.current += 6
		})
		for (const entry of this.plan) {
			buf.set([entry.start, entry.until, entry.target, entry.move, entry.rate], cursor.current)
			cursor.current += 5
		}
		buf.set(this.raiseAt, cursor.current)
	}

	load(buf: Float64Array) {
		if (buf.length !== this.size) return false
		this.saved.set(buf.subarray(0, this.saved.length))
		this.m.load(this.saved)
		const cursor = MutableRef.make(this.saved.length)
		this.allDown = buf[cursor.current] ?? 0
		MutableRef.increment(cursor)
		forRange(0, FRIENDS, slot => {
			this.helper[slot] = buf[cursor.current] ?? -1
			this.held[slot] = buf[Number.increment(cursor.current)] ?? 0
			this.down[slot] = buf[cursor.current + 2] ?? 0
			const calm = this.calm[slot]
			if (Predicate.isNotUndefined(calm)) {
				calm.x = buf[cursor.current + 3] ?? 0
				calm.z = buf[cursor.current + 4] ?? 0
				calm.yaw = buf[cursor.current + 5] ?? 0
			}
			cursor.current += 6
		})
		for (const entry of this.plan) {
			entry.start = buf[cursor.current] ?? -1
			entry.until = buf[Number.increment(cursor.current)] ?? -1
			entry.target = buf[cursor.current + 2] ?? -1
			entry.move = buf[cursor.current + 3] ?? 0
			entry.rate = buf[cursor.current + 4] ?? 1
			cursor.current += 5
		}
		this.raiseAt.set(buf.subarray(cursor.current, cursor.current + ACTORS))
		this.read()
		return true
	}
}
