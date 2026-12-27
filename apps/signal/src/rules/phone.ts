// Client-side closed truth + staged local predicted copy with 3D blended correction (lab/kept/88-net/phone.js).
import {Array, MutableRef, Number, Option, Predicate, Schema} from 'effect'

import {exactHypot} from './exact.ts'
import {Replica} from './journal.ts'
import {atNum, forRange} from './math.ts'
import type {EnemyPlan, Game, SimEvent} from './simulation.ts'
import {ACTORS, FRIENDS, HZ, KEEP, Tape, copyInput, decodeFrame, emptyMark, makeInputs} from './wire.ts'
import type {ActorInput, ActorMark, WireEvent} from './wire.ts'

type ActorBucket = typeof ActorBucket.Type
const ActorBucket = Schema.Literals([0, 1, 2])

export type DisplayActor = ActorMark & {dead: boolean; full: number; hp: number}

function copyPlan(options: {readonly from: EnemyPlan; readonly to: EnemyPlan}) {
	// oxlint-disable-next-line eslint/no-param-reassign -- Zero-allocation plan copy into preallocated slot.
	options.to.move = options.from.move
	// oxlint-disable-next-line eslint/no-param-reassign -- Zero-allocation plan copy into preallocated slot.
	options.to.rate = options.from.rate
	// oxlint-disable-next-line eslint/no-param-reassign -- Zero-allocation plan copy into preallocated slot.
	options.to.start = options.from.start
	// oxlint-disable-next-line eslint/no-param-reassign -- Zero-allocation plan copy into preallocated slot.
	options.to.target = options.from.target
	// oxlint-disable-next-line eslint/no-param-reassign -- Zero-allocation plan copy into preallocated slot.
	options.to.until = options.from.until
}

function isEnemyAttack(name: string) {
	return name === 'sweep' || name === 'reap' || name === 'slam'
}

function resolveDisplayStatus(options: {
	readonly base: Game['v'][number]
	readonly closed: Game
	readonly enemy: boolean
	readonly index: number
	readonly live: Game['v'][number]
	readonly mark: ActorMark
	readonly names: readonly string[]
	readonly now: number
	readonly plan: EnemyPlan
}) {
	const planActive = options.enemy && options.now <= options.plan.until && options.plan.start <= options.now
	const suppressEnemyAttack = !planActive && options.enemy && isEnemyAttack(options.names[options.live.move] ?? '')
	const fallbackMove = suppressEnemyAttack ? 0 : options.live.move
	const fallbackT = suppressEnemyAttack ? 0 : options.live.t
	const move = planActive ? options.plan.move : fallbackMove
	const t = planActive ? ((options.now - options.plan.start) * options.plan.rate) / HZ : fallbackT
	if (options.mark.on) {
		return {
			down: options.mark.down,
			held: options.mark.held,
			helper: options.mark.helper,
			immune: options.mark.immune,
			life: options.mark.life,
			move,
			t
		}
	}
	return {
		down: options.base.dead || options.base.hp <= 0,
		held: options.closed.held[options.index] ?? 0,
		helper: options.closed.helper[options.index] ?? -1,
		immune: options.base.immune,
		life: options.base.full > 0 ? options.base.hp / options.base.full : 0,
		move,
		t
	}
}

function computeDisplayStep(options: {
	readonly base: Game['v'][number]
	readonly closed: Game
	readonly display: DisplayActor
	readonly heightOffset: number
	readonly index: number
	readonly live: Game['v'][number]
	readonly mark: ActorMark
	readonly markTick: number
	readonly names: readonly string[]
	readonly now: number
	readonly plan: EnemyPlan
	readonly slot: number
	readonly snap: number
}) {
	const own = options.index === options.slot
	const enemy = options.index >= FRIENDS
	const otherBucket: ActorBucket = enemy ? 2 : 1
	const bucket: ActorBucket = own ? 0 : otherBucket
	if (!options.live.on || !options.base.on || (!own && options.markTick >= 0 && !options.mark.on)) {
		return Option.none()
	}
	const wasVisible = options.display.on && options.snap === 0
	const stepX = options.live.vx / 60
	const stepZ = options.live.vz / 60
	const dx = options.live.x - options.display.x - stepX
	const dz = options.live.z - options.display.z - stepZ
	const err = exactHypot(dx, options.heightOffset, dz)
	const gain = Number.min(own ? 0.34 : 0.24, 0.086 / Number.max(0.0001, err))
	const nextX = wasVisible ? options.display.x + stepX + dx * gain : options.live.x
	const nextZ = wasVisible ? options.display.z + stepZ + dz * gain : options.live.z
	const nextHeight = wasVisible ? options.heightOffset * (1 - gain) : 0
	const nextY = options.live.y + nextHeight
	const status = resolveDisplayStatus({
		base: options.base,
		closed: options.closed,
		enemy,
		index: options.index,
		live: options.live,
		mark: options.mark,
		names: options.names,
		now: options.now,
		plan: options.plan
	})

	return Option.some({
		bucket,
		correction: wasVisible
			? exactHypot(nextX - options.display.x - stepX, options.heightOffset * gain, nextZ - options.display.z - stepZ)
			: 0,
		err,
		moveDist: wasVisible ? exactHypot(nextX - options.display.x, nextZ - options.display.z) : 0,
		next: {
			dead: status.down,
			down: status.down,
			full: options.live.full,
			held: status.held,
			helper: status.helper,
			hp: options.base.hp,
			immune: status.immune,
			life: status.life,
			move: status.move,
			on: true,
			rate: options.live.rate,
			t: status.t,
			vx: options.live.vx,
			vz: options.live.vz,
			x: nextX,
			y: nextY,
			yaw: options.live.yaw,
			z: nextZ
		} satisfies DisplayActor,
		nextHeight,
		wasVisible
	})
}

export class Phone {
	alignments = 0
	readonly big: [number, number, number] = [0, 0, 0]
	readonly buf: Float64Array<ArrayBuffer>
	checked = 0
	readonly closed: Game
	readonly control = makeInputs()
	readonly corrected: [number, number, number] = [0, 0, 0]
	readonly display: readonly DisplayActor[] = Array.makeBy(ACTORS, () => ({
		dead: false,
		down: false,
		full: 100,
		held: 0,
		helper: -1,
		hp: 100,
		immune: 0,
		life: 1,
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
	}))
	readonly height = new Float64Array(ACTORS)
	readonly jumps: [number, number, number] = [0, 0, 0]
	readonly live: Game
	readonly mark: readonly ActorMark[] = Array.makeBy(ACTORS, emptyMark)
	markTick = -1
	readonly mine: Tape
	mirrorFaults = 0
	now = 0
	readonly peak: [number, number, number] = [0, 0, 0]
	readonly pending = makeInputs()
	readonly plans: readonly EnemyPlan[] = Array.makeBy(ACTORS, () => ({
		move: 0,
		rate: 1,
		start: -1,
		target: -1,
		until: -1
	}))
	predict: Option.Option<(event: SimEvent) => void> = Option.none()
	repairing = false
	revision = 0
	show: Option.Option<(event: WireEvent) => void> = Option.none()
	since = 0
	readonly slot: number
	readonly snap = new Uint8Array(ACTORS)
	readonly stage: Game
	readonly tapes: readonly Tape[] = Array.makeBy(FRIENDS, () => new Tape())
	readonly truth: Replica

	constructor(make: () => Game, slot: number, seed: Float64Array) {
		this.slot = slot
		this.truth = new Replica(make())
		this.live = make()
		this.stage = make()
		this.closed = this.truth.g
		this.buf = new Float64Array(this.live.size)
		this.mine = this.tapes[slot] ?? new Tape()
		this.reset(seed)
	}

	reset(seed: Float64Array) {
		this.closed.load(seed)
		this.live.load(seed)
		this.repairing = false
		this.now = this.closed.m.tick
		this.since = this.now
		this.markTick = -1
		forRange(0, ACTORS, index => {
			this.snap[index] = 1
			this.height[index] = 0
			if (index >= FRIENDS) {
				const plan = this.plans[index]
				const source = this.closed.plan[index - FRIENDS]
				if (Predicate.isNotUndefined(plan) && Predicate.isNotUndefined(source)) copyPlan({from: source, to: plan})
			}
		})
	}

	// Same interest set only, on the ordered stream after its journal.
	// Leaves displayed bodies, gesture history, live rig and local clock untouched.
	realign(seed: Float64Array) {
		this.closed.load(seed)
		const sim = this.closed.m
		forRange(0, FRIENDS, slot => {
			if (sim.on[slot] !== 1) return
			const dest = this.truth.control[slot]
			const src = sim.input[slot]
			if (Predicate.isNotUndefined(dest) && Predicate.isNotUndefined(src)) {
				copyInput({from: src, to: dest})
				dest.word = 0
				dest.lock = sim.lock[slot] ?? -1
			}
		})
		forRange(0, this.closed.plan.length, index => {
			const source = this.closed.plan[index]
			const plan = this.plans[FRIENDS + index]
			if (Predicate.isNotUndefined(plan) && Predicate.isNotUndefined(source)) copyPlan({from: source, to: plan})
		})
		this.repairing = false
		this.since = sim.tick - 24
		this.alignments = Number.increment(this.alignments)
	}

	receive(packet: Uint8Array) {
		if (packet.byteLength === 0) return
		const view = new DataView(packet.buffer, packet.byteOffset, packet.byteLength)
		const kind = view.getUint8(0)
		if (kind === 3) {
			const cursor = MutableRef.make(1)
			while (cursor.current + 11 <= packet.byteLength) {
				const id = view.getUint8(cursor.current)
				const tick = view.getUint32(Number.increment(cursor.current))
				const tape = this.tapes[id]
				if (Predicate.isNotUndefined(tape)) {
					const ringSlot = tick % KEEP
					tape.tag[ringSlot] = tick
					tape.data.setUint32(ringSlot * 6, view.getUint32(cursor.current + 5))
					tape.data.setUint16(ringSlot * 6 + 4, view.getUint16(cursor.current + 9))
					tape.last = tick
				}
				cursor.current += 11
			}
			return
		}
		if (kind === 4) {
			this.truth.apply(packet)
			return
		}
		if (kind === 2) {
			Option.map(
				decodeFrame(packet, this.mark, event => {
					if (event.n === 'plan') {
						const plan = this.plans[event.source]
						if (Predicate.isNotUndefined(plan)) {
							plan.rate = event.z > 0 ? event.z : 1
							plan.start = event.x
							plan.until = event.x + 180
							plan.target = event.target
							plan.move = event.move
						}
					} else if (event.n === 'unplan') {
						const plan = this.plans[event.source]
						if (Predicate.isNotUndefined(plan)) plan.until = -1
					} else if (event.n === 'raise') {
						this.snap[event.target] = 1
					}
					Option.map(this.show, fn => {
						fn(event)
					})
				}),
				tick => {
					this.markTick = tick
					if (this.markTick === this.closed.m.tick) {
						forRange(0, ACTORS, index => {
							const mark = this.mark[index]
							const base = this.closed.v[index]
							if (Predicate.isUndefined(mark) || Predicate.isUndefined(base) || !mark.on) return
							this.checked = Number.increment(this.checked)
							const expectedLife = base.full > 0 ? Number.max(0, base.hp / base.full) : 0
							if (
								!base.on ||
								exactHypot(mark.x - base.x, mark.y - base.y, mark.z - base.z) > 0.02 ||
								Math.abs(mark.life - expectedLife) > 0.005
							) {
								this.mirrorFaults = Number.increment(this.mirrorFaults)
							}
						})
					}
				}
			)
		}
	}

	private simulate(tick: number, game: Game, control: readonly ActorInput[]) {
		forRange(0, FRIENDS, slot => {
			if (game.m.on[slot] !== 1) return
			const input = control[slot]
			const tape = this.tapes[slot]
			if (Predicate.isUndefined(input) || Predicate.isUndefined(tape)) return
			if (tape.tag[tick % KEEP] === tick) tape.get(tick, input)
			else input.word = 0
		})
		game.step(
			control,
			game === this.live
				? Option.some(event => {
						if (this.live.m.tick === this.now) {
							Option.map(this.predict, fn => {
								fn(event)
							})
						}
					})
				: Option.none()
		)
	}

	// Catch up on a second staging copy (3 steps/tick) so a 300 ms RTT never stalls one frame.
	refresh() {
		if (!this.repairing) {
			this.closed.save(this.buf)
			this.stage.load(this.buf)
			forRange(0, FRIENDS, slot => {
				const dest = this.pending[slot]
				const src = this.truth.control[slot]
				if (Predicate.isNotUndefined(dest) && Predicate.isNotUndefined(src)) copyInput({from: src, to: dest})
			})
			this.since = this.closed.m.tick
			this.repairing = true
		}
		forRange(0, 3, () => {
			if (this.stage.m.tick < Number.decrement(this.now)) {
				this.simulate(Number.increment(this.stage.m.tick), this.stage, this.pending)
			}
		})
		if (this.stage.m.tick >= Number.decrement(this.now)) {
			forRange(0, ACTORS, index => {
				const liveActor = this.live.v[index]
				const stageActor = this.stage.v[index]
				if (
					Predicate.isNotUndefined(liveActor) &&
					Predicate.isNotUndefined(stageActor) &&
					liveActor.on &&
					stageActor.on
				) {
					this.height[index] = atNum(this.height, index) + (liveActor.y - stageActor.y)
				}
			})
			this.stage.save(this.buf)
			this.live.load(this.buf)
			forRange(0, FRIENDS, slot => {
				const dest = this.control[slot]
				const src = this.pending[slot]
				if (Predicate.isNotUndefined(dest) && Predicate.isNotUndefined(src)) copyInput({from: src, to: dest})
			})
			this.repairing = false
			this.revision = Number.increment(this.revision)
		}
	}

	advance(tick: number, input: ActorInput) {
		this.now = tick
		this.mine.put(tick, input)
		if (this.repairing || (this.closed.m.tick > this.since + 23 && this.closed.m.tick < tick)) this.refresh()
		if (this.live.m.tick < tick) this.simulate(tick, this.live, this.control)
		if (tick % 2 === 0) this.paint()
	}

	paint() {
		forRange(0, ACTORS, index => {
			const base = this.closed.v[index]
			const live = this.live.v[index]
			const mark = this.mark[index]
			const display = this.display[index]
			const plan = this.plans[index]
			if (
				Predicate.isUndefined(base) ||
				Predicate.isUndefined(live) ||
				Predicate.isUndefined(mark) ||
				Predicate.isUndefined(display) ||
				Predicate.isUndefined(plan)
			) {
				return
			}
			Option.match(
				computeDisplayStep({
					base,
					closed: this.closed,
					display,
					heightOffset: atNum(this.height, index),
					index,
					live,
					mark,
					markTick: this.markTick,
					names: this.live.m.names,
					now: this.now,
					plan,
					slot: this.slot,
					snap: this.snap[index] ?? 0
				}),
				{
					onNone: () => {
						display.on = false
					},
					onSome: step => {
						display.dead = step.next.dead
						display.down = step.next.down
						display.full = step.next.full
						display.held = step.next.held
						display.helper = step.next.helper
						display.hp = step.next.hp
						display.immune = step.next.immune
						display.life = step.next.life
						display.move = step.next.move
						display.on = true
						display.rate = step.next.rate
						display.t = step.next.t
						display.vx = step.next.vx
						display.vz = step.next.vz
						display.x = step.next.x
						display.y = step.next.y
						display.yaw = step.next.yaw
						display.z = step.next.z
						this.height[index] = step.nextHeight
						if (step.wasVisible) {
							if (step.correction > 0.1) this.jumps[step.bucket] = Number.increment(this.jumps[step.bucket])
							if (step.moveDist > 0.1) this.big[step.bucket] = Number.increment(this.big[step.bucket])
							if (step.err > 0.1) this.corrected[step.bucket] = Number.increment(this.corrected[step.bucket])
							this.peak[step.bucket] = Number.max(this.peak[step.bucket], step.correction)
						}
						this.snap[index] = 0
					}
				}
			)
		})
	}
}
