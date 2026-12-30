// The game on one phone: a copy of what is over, a copy that runs ahead with what he does now, and what is shown.
import {Array, Function, Number, Option, Predicate, String, pipe} from 'effect'

import {ActorView} from './actor.ts'
import {Commands, LET_IN, letsIn, readChanges} from './commands.ts'
import {exactHypot} from './exact.ts'
import {FRAME, Mark, readFrame} from './frame.ts'
import type {WireEvent} from './frame.ts'
import {EnemyPlan} from './game.ts'
import type {Friend, Game} from './game.ts'
import {JOURNAL, Replica} from './journal.ts'
import {SIGNS} from './many.ts'
import {clamp, forRange, larger, smaller} from './math.ts'
import {Puppet} from './puppet.ts'
import {Vec} from './vector.ts'
import {ACTORS, ActorInput, BLOCK, FRIENDS, HZ, WAIT, Word, makeInputs} from './wire.ts'

// Steps after which what runs ahead is begun again from what is over.
const RENEWS = 24
const RAN_RING = 128
// How much of what is wrong is made good in a picture, for himself and for enemies.
const GAINS = {others: 0.22, own: 0.34} as const
// Metres of it that are made good in one 60 Hz picture at most.
const FURTHEST = {others: 0.022, own: 0.086} as const
// Pictures a second in which what is shown moves on.
const PICTURES = 60
const PATH_RING = 16
// Minimum and maximum adaptive display buffer for remote friends (ms).
const DELAY_LIMIT = {max: 275, min: (BLOCK * 1000) / HZ + 14} as const
// Rate at which peak downlink lateness decays when the line calms down (ms per second).
const JITTER_DECAY = 10
// Milliseconds per baseline window so a slower route adapts within seconds.
const BASE_WINDOW = 4000

export type Known = {
	readonly closed: ActorView
	readonly friend: Option.Option<Friend>
	readonly live: ActorView
	readonly mark: Mark
	readonly move: {readonly move: number; readonly t: number}
	readonly striking: boolean
	readonly towed: boolean
}

function copyInputs(to: readonly ActorInput[], from: readonly ActorInput[]) {
	for (const pair of Array.zip(to, from)) pair[0].copy(pair[1])
}

function keepForward(
	next: {x: number; z: number},
	state: {
		readonly cap: number
		readonly prevX: number
		readonly prevZ: number
		readonly vx: number
		readonly vz: number
	}
) {
	const speed = exactHypot(state.vx, state.vz)
	if (speed <= 0.5) return
	const stepX = next.x - state.prevX
	const stepZ = next.z - state.prevZ
	const ux = state.vx / speed
	const uz = state.vz / speed
	const minForward = (speed / PICTURES) * 0.25
	if (stepX * ux + stepZ * uz >= minForward) return
	const clampedLat = clamp(stepX * -uz + stepZ * ux, -state.cap, state.cap)
	const out = next
	out.x = state.prevX + ux * minForward - uz * clampedLat
	out.z = state.prevZ + uz * minForward + ux * clampedLat
}

function hashInputs(inputs: readonly ActorInput[]) {
	const state = {h: 2_166_136_261}
	forRange(0, FRIENDS, slot => {
		const one = inputs[slot]
		if (Predicate.isUndefined(one)) return
		state.h = Math.imul(state.h + one.stick, 16_777_619)
		state.h = Math.imul(state.h + (one.word === Word.None ? one.lock : one.gesture), 16_777_619)
	})
	return state.h
}

function clearTicks(ticks: Int32Array) {
	const out: Int32Array = ticks
	forRange(0, out.length, i => {
		out[i] = -1
	})
}

class PathNode {
	tick = -Infinity
	readonly at = new Vec()
}

// The lobby paints sixty poses per second. A faster display needs the position
// between those poses, not two identical pictures followed by a double step.
// A short ring absorbs frame bursts without overwriting unplayed poses.
class Path {
	readonly at = new Vec()
	private readonly ring: readonly PathNode[] = Array.makeBy(PATH_RING, () => new PathNode())
	private count = 0
	private head = -1
	private tick = -Infinity
	private cursor = 0
	private stamp = 0
	private returned = -Infinity

	record(tick: number, actor: Shown) {
		const step = HZ / PICTURES
		const reset =
			this.count === 0 || tick <= this.tick || tick - this.tick > step * 4 || actor.returned !== this.returned
		this.tick = tick
		this.returned = actor.returned
		if (reset) {
			this.head = 0
			this.count = 1
			const first = this.ring[0]
			if (Predicate.isNotUndefined(first)) {
				first.tick = tick
				first.at.put(actor.x, actor.y + actor.ride, actor.z)
			}
			this.at.put(actor.x, actor.y + actor.ride, actor.z)
			this.cursor = tick - step
			this.stamp = 0
			return
		}
		this.head = Number.increment(this.head) % PATH_RING
		this.count = smaller(PATH_RING, Number.increment(this.count))
		const slot = this.ring[this.head]
		if (Predicate.isNotUndefined(slot)) {
			slot.tick = tick
			slot.at.put(actor.x, actor.y + actor.ride, actor.z)
		}
	}

	read(ms: number) {
		const step = HZ / PICTURES
		if (this.count === 0) return this.at
		const elapsed = this.stamp === 0 ? 0 : ((ms - this.stamp) * HZ) / 1000
		this.stamp = ms
		// Gently pull cursor toward 1 step behind head only when buffer drifts by more than a full step.
		const lag = this.tick - step - this.cursor
		const rate = this.count <= 2 || Math.abs(lag) <= step ? 1 : clamp(1 + lag * 0.04, 0.9, 1.25)
		this.cursor = clamp(this.cursor + elapsed * rate, this.tick - PATH_RING * step, this.tick)
		const newest = this.ring[this.head]
		if (Predicate.isUndefined(newest)) return this.at
		if (this.count === 1) {
			this.at.set(newest.at)
			return this.at
		}
		const found = {done: false, hi: newest, lo: newest}
		forRange(0, this.count, i => {
			if (found.done) return
			const node = this.ring[(this.head - i + PATH_RING) % PATH_RING]
			if (Predicate.isUndefined(node)) {
				found.done = true
				return
			}
			if (node.tick <= this.cursor) {
				found.lo = node
				found.done = true
				return
			}
			found.hi = node
			found.lo = node
		})
		if (found.lo === found.hi || found.hi.tick <= found.lo.tick) {
			this.at.set(found.hi.at)
		} else {
			const u = clamp((this.cursor - found.lo.tick) / (found.hi.tick - found.lo.tick))
			this.at.between(found.lo.at, found.hi.at, u)
		}
		return this.at
	}
}

// One of them as shown. His place follows the copy that runs ahead without jumping; whether he lives, only the server says.
export class Shown extends ActorView {
	held = 0
	helper = -1
	life = 1
	// The largest step it was ever put right by.
	peak = 0
	// Largest drawn overshoot above speed * dt in metres since last window reset.
	jump = 0
	readonly path = new Path()
	readonly plan = new EnemyPlan()
	private readonly gain: number
	private readonly furthest: number
	private readonly own: boolean
	// How far above the copy that runs ahead he still is.
	private height = 0
	private jumps = true
	private prevX = 0
	private prevY = 0
	private prevZ = 0
	private prevSpeed = 0
	private prevReturned = -Infinity
	private hasDrawn = false
	private towed = false

	constructor(options: {readonly own: boolean}) {
		super()
		this.own = options.own
		this.gain = options.own ? GAINS.own : GAINS.others
		this.furthest = options.own ? FURTHEST.own : FURTHEST.others
	}

	// From here on he is where he is, without coming from where he was.
	appear() {
		this.jumps = true
		this.hasDrawn = false
		this.towed = false
	}

	rises(by: number) {
		this.height += by
	}

	follow(known: Known) {
		// The camera snaps back to dry land with him. Never glide there through the wall he fell from.
		const moves = this.on && !this.jumps && this.returned === known.live.returned
		const prevX = this.x
		const prevZ = this.z
		const fromX = this.x + known.live.vx / PICTURES
		const fromZ = this.z + known.live.vz / PICTURES
		if (!moves) this.height = 0
		this.copy(known.live)
		this.move = known.move.move
		this.t = known.move.t
		this.state(known)
		this.jumps = false
		if (!moves) return
		const x = this.x - fromX
		const z = this.z - fromZ
		const off = exactHypot(x, this.height, z)
		const tight = this.isTight(known, off)
		if (off > (tight ? 0.6 : 18)) {
			this.height = 0
			this.towed = false
			return
		}
		const soft = this.own ? 0.2 : this.furthest
		const cap = tight ? FURTHEST.own : soft
		const gain = Number.min(tight ? GAINS.own : this.gain, cap / Number.max(0.0001, off))
		const next = {x: fromX + x * gain, z: fromZ + z * gain}
		if (!tight) keepForward(next, {cap, prevX, prevZ, vx: known.live.vx, vz: known.live.vz})
		this.x = next.x
		this.z = next.z
		this.peak = Number.max(this.peak, off * gain)
		this.height *= 1 - gain
		this.y += this.height
	}

	private isTight(known: Known, off: number) {
		if (this.own) {
			if (known.towed) this.towed = true
			else if (off < 0.05) this.towed = false
		}
		return (this.own && !this.towed) || known.striking
	}

	sampleDrawn(ms: number, dt: number, vy: number) {
		const at = this.path.read(ms)
		const speed = exactHypot(this.vx, vy, this.vz)
		if (this.hasDrawn && this.returned === this.prevReturned && dt > 0) {
			const over =
				exactHypot(at.x - this.prevX, at.y - this.prevY, at.z - this.prevZ) -
				larger(larger(speed, this.prevSpeed), 0.5) * dt
			if (over > this.jump) this.jump = over
		}
		this.prevX = at.x
		this.prevY = at.y
		this.prevZ = at.z
		this.prevSpeed = speed
		this.prevReturned = this.returned
		this.hasDrawn = true
		return at
	}

	private state(known: Known) {
		this.hp = known.closed.hp
		this.life = known.mark.on ? known.mark.life : known.closed.hp / known.closed.full
		this.down = known.mark.on ? known.mark.down : known.closed.down
		this.dead = this.down
		this.immune = known.mark.on ? known.mark.immune : known.closed.immune
		const help = known.mark.on ? known.mark : Option.getOrElse(known.friend, Function.constant(known.mark))
		this.held = help.held
		this.helper = help.helper
	}
}

export class Phone {
	readonly closed: Game
	// How often what is over was not what the server says it is.
	faults = 0
	// Substeps and server-reconciliation replay steps executed in the most recent play() call.
	lastReplays = 0
	lastSubsteps = 0
	readonly live: Game
	mine: Commands
	now = 0
	// Hears when catching up with the server begins and ends.
	onReplay: (begins: boolean) => void = Function.constVoid
	show: Option.Option<(event: WireEvent) => void> = Option.none()
	readonly shown: readonly Shown[]
	readonly slot: number
	private readonly ahead = makeInputs()
	private commands: readonly Commands[] = Array.makeBy(FRIENDS, () => new Commands())
	private readonly held = new ActorInput()
	private readonly missed = {gesture: 0, last: 0, step: 0}
	private readonly neutral = new ActorInput()
	private joined = -1
	private readonly marks: readonly Mark[] = Array.makeBy(ACTORS, () => new Mark())
	private readonly next: Game
	private readonly nextInputs = makeInputs()
	private readonly page: Float64Array
	private readonly puppets: Option.Option<Puppet>[] = Array.makeBy(FRIENDS, () => Option.none())
	private readonly ran = new Int32Array(RAN_RING)
	private readonly ranTick = new Int32Array(RAN_RING)
	private readonly nextRan = new Int32Array(RAN_RING)
	private readonly nextRanTick = new Int32Array(RAN_RING)
	private dirty = false
	private freezeGraceUntil = -Infinity
	private inPlay = false
	private replayLeft = 3
	private towGraceUntil = -Infinity
	private renewing = false
	// The step what runs ahead was last begun from.
	private since = 0
	private stranded = false
	private told = false
	private readonly truth: Replica

	// Confirmed-time adaptive playback clock for remote friends.
	private playTick = -Infinity
	private lastPresentMs = 0
	private winMinOffset = Infinity
	private prevMinOffset = Infinity
	private winStartMs = 0
	private lastNewsMs = 0
	private peakLateMs = 0
	private windowJitterMs = 0

	constructor(make: () => Game, slot: number, seed: Float64Array) {
		this.slot = slot
		this.shown = Array.makeBy(ACTORS, nth => new Shown({own: nth === slot}))
		this.closed = make()
		this.truth = new Replica(this.closed)
		this.truth.onStep = tick => {
			if (Option.exists(this.closed.m.fighter(this.slot), fighter => fighter.hook.towed || fighter.act.flies)) {
				this.towGraceUntil = Number.max(this.towGraceUntil, this.now + 2 * WAIT)
			}
			this.heed(tick)
			this.checkDiverged(tick)
			this.recordFriends(tick)
		}
		this.live = make()
		this.next = make()
		this.page = new Float64Array(this.live.size)
		this.mine = this.commands[slot] ?? new Commands()
		this.resume(seed)
		this.live.load(seed)
		copyInputs(this.ahead, this.truth.control)
		this.now = this.closed.m.tick
		this.since = this.now
		clearTicks(this.ranTick)
		clearTicks(this.nextRanTick)
		this.recordFriends(this.closed.m.tick)
		this.paint()
	}

	get friendDelayMs() {
		return clamp(DELAY_LIMIT.min + this.peakLateMs, DELAY_LIMIT.min, DELAY_LIMIT.max)
	}

	puppet(slot: number) {
		return this.puppets[slot] ?? Option.none<Puppet>()
	}

	// Clear stale remote puppet history and lateness baselines on reconnect or after a long pause.
	resetDisplay() {
		forRange(0, FRIENDS, slot => {
			if (slot === this.slot) return
			Option.map(this.puppets[slot] ?? Option.none(), puppet => {
				puppet.hide()
			})
		})
		this.playTick = -Infinity
		this.lastPresentMs = 0
		this.winMinOffset = Infinity
		this.prevMinOffset = Infinity
		this.winStartMs = 0
		this.lastNewsMs = 0
		this.peakLateMs = 0
	}

	// Called when a JOURNAL packet advances closed.m.tick, to track downlink unevenness.
	newsArrived(nowMs: number) {
		const offset = nowMs - (this.closed.m.tick * 1000) / HZ
		if (this.lastNewsMs > 0 && nowMs - this.lastNewsMs > 1000) {
			this.winMinOffset = offset
			this.prevMinOffset = offset
			this.winStartMs = nowMs
			this.peakLateMs = 0
			this.lastNewsMs = nowMs
			return
		}
		if (this.lastNewsMs > 0) {
			const elapsedSec = larger(0, (nowMs - this.lastNewsMs) / 1000)
			this.peakLateMs = larger(0, this.peakLateMs - elapsedSec * JITTER_DECAY)
			if (nowMs - this.winStartMs >= BASE_WINDOW) {
				this.prevMinOffset = this.winMinOffset
				this.winMinOffset = offset
				this.winStartMs = nowMs
			}
		} else {
			this.winStartMs = nowMs
		}
		if (offset < this.winMinOffset) this.winMinOffset = offset
		const base = smaller(this.winMinOffset, this.prevMinOffset)
		const late = larger(0, offset - base)
		if (late > this.peakLateMs) this.peakLateMs = smaller(DELAY_LIMIT.max - DELAY_LIMIT.min, late)
		if (late > this.windowJitterMs) this.windowJitterMs = late
		this.lastNewsMs = nowMs
	}

	// Advance confirmed-time playback for remote friends and display interpolation for self & enemies.
	present(pictureMs: number) {
		const paused = this.lastPresentMs > 0 && pictureMs - this.lastPresentMs > 500
		const dt = this.lastPresentMs === 0 ? 1 / 60 : clamp((pictureMs - this.lastPresentMs) / 1000, 0.001, 0.1)
		this.lastPresentMs = pictureMs
		const head: number = this.closed.m.tick

		// Compute fastest active remote friend speed so catch-up never exceeds speed * dt + 2.2 cm.
		const bounds = {maxSpeed: 0, oldest: head}
		forRange(0, FRIENDS, slot => {
			if (slot === this.slot) return
			Option.map(this.puppets[slot] ?? Option.none(), puppet => {
				if (!puppet.on && puppet.newestTick < 0) return
				if (puppet.speed > bounds.maxSpeed) bounds.maxSpeed = puppet.speed
				if (puppet.oldestTick > -Infinity && puppet.oldestTick < bounds.oldest) {
					bounds.oldest = puppet.oldestTick
				}
			})
		})

		if (this.playTick === -Infinity || paused || head - this.playTick > 72) {
			if (this.playTick > -Infinity) {
				this.resetDisplay()
				this.lastPresentMs = pictureMs
				this.recordFriends(head)
			}
			this.playTick = head - (this.friendDelayMs * HZ) / 1000
		} else {
			const targetDelayTicks = (this.friendDelayMs * HZ) / 1000
			const err = head - this.playTick - targetDelayTicks
			const safeCatchRate = clamp(1 + 0.012 / larger(0.05, bounds.maxSpeed * dt), 1, 1.85)
			const rate =
				err > 15 ? clamp(1 + err * 0.02, 1, safeCatchRate) : clamp(1 + err * 0.015, 0.85, smaller(1.25, safeCatchRate))
			this.playTick += dt * HZ * rate
			if (this.playTick < bounds.oldest) this.playTick = bounds.oldest
			// Never coast further than 250 ms past confirmed head.
			if (this.playTick > head + WAIT) this.playTick = head + WAIT
		}

		forRange(0, FRIENDS, slot => {
			if (slot === this.slot) return
			Option.map(this.puppets[slot] ?? Option.none(), puppet => {
				const closedView = this.closed.v[slot]
				const mark = this.marks[slot]
				if (closedView?.on === true && (!this.told || mark?.on === true)) {
					puppet.sample(this.playTick, dt, this.closed.land)
				} else {
					puppet.hide()
				}
			})
		})

		// Self and enemies interpolate through Path.
		const self = this.shown[this.slot]
		if (self?.on === true) self.path.read(pictureMs)
		forRange(FRIENDS, ACTORS, slot => {
			const enemy = this.shown[slot]
			if (enemy?.on === true) {
				const vy = Option.match(this.live.m.fighter(slot), {onNone: Function.constant(0), onSome: f => f.vy})
				enemy.sampleDrawn(pictureMs, dt, vy)
			}
		})
	}

	metrics(window: {readonly ends: boolean}) {
		const peak = {jump: 0}
		forRange(0, FRIENDS, slot => {
			if (slot === this.slot) return
			Option.map(this.puppets[slot] ?? Option.none(), puppet => {
				const jump = puppet.takeJump(window)
				if (jump > peak.jump) peak.jump = jump
			})
		})
		forRange(FRIENDS, ACTORS, slot => {
			const enemy = this.shown[slot]
			if (Predicate.isNotUndefined(enemy)) {
				if (enemy.jump > peak.jump) peak.jump = enemy.jump
				if (window.ends) enemy.jump = 0
			}
		})
		const jitter = Number.round(this.windowJitterMs, 0)
		if (window.ends) this.windowJitterMs = 0
		return {
			delay:
				this.playTick > -Infinity
					? Number.round(larger(0, ((this.closed.m.tick - this.playTick) * 1000) / HZ), 0)
					: Number.round(this.friendDelayMs, 0),
			jitter,
			jump: Number.round(peak.jump * 100, 1)
		}
	}

	// Somebody came or left, or it was not what the server has. What is shown goes on from where it is.
	realign(seed: Float64Array) {
		const prevTick: number = this.closed.m.tick
		this.resume(seed)
		if (this.closed.m.tick < prevTick) {
			this.rewind()
			return
		}
		if (Math.abs(this.closed.m.tick - prevTick) > WAIT) this.resetDisplay()
		this.recordFriends(this.closed.m.tick)
		this.dirty = true
		clearTicks(this.ranTick)
		this.renewing = false
		this.since = -Infinity
	}

	// The server came back with an older world. Nothing asked, run or shown past its step ever happened there.
	private rewind() {
		this.commands = Array.makeBy(FRIENDS, () => new Commands())
		this.mine = this.commands[this.slot] ?? new Commands()
		this.missed.gesture = 0
		this.told = false
		for (const mark of this.marks) mark.hide()
		this.towGraceUntil = -Infinity
		for (const shown of this.shown) shown.appear()
		this.resetDisplay()
		this.recordFriends(this.closed.m.tick)
		this.settle()
	}

	// What runs ahead begins again from what is over.
	private settle() {
		const settled: number = this.closed.m.tick
		this.closed.save(this.page)
		this.live.load(this.page)
		copyInputs(this.ahead, this.truth.control)
		this.now = settled
		this.joined = -1
		this.since = settled
		this.dirty = false
		clearTicks(this.ranTick)
		this.renewing = false
		this.freezeGraceUntil = settled + 2 * WAIT
		this.paint()
	}

	// A press that came too late for its step is let in at one of the next: played again, it is asked for there too, or what it
	// began here would be gone until the news of it.
	private heed(tick: number) {
		if (this.truth.control[this.slot]?.word !== Word.None) {
			this.missed.gesture = 0
			return
		}
		const asked = this.mine.asked(tick)
		if (letsIn(asked.gesture)) {
			this.missed.gesture = asked.gesture
			this.missed.last = tick + LET_IN
		}
		this.missed.step = Number.increment(tick)
		if (tick > this.missed.last) this.missed.gesture = 0
	}

	private checkDiverged(tick: number) {
		const idx = tick % RAN_RING
		const hash = hashInputs(this.truth.control)
		if (this.renewing && tick > this.since && this.nextRanTick[idx] === tick) {
			if (this.nextRan[idx] !== hash) this.dirty = true
			return
		}
		if (this.ranTick[idx] === tick) {
			if (this.ran[idx] !== hash) this.dirty = true
		} else if (tick <= this.now) {
			this.dirty = true
		}
	}

	// Journal rows are changes only. A thumb already held at welcome might
	// not move for many more steps. Restore the stick and lock, never the press.
	private resume(seed: Float64Array) {
		this.closed.load(seed)
		Array.forEach(this.truth.control, (input, slot) => {
			input.clear()
			this.closed.m.heard(slot, input)
		})

		Array.forEach(this.closed.plan, (plan, nth) => {
			this.shown[FRIENDS + nth]?.plan.copy(plan)
		})
	}

	private recordFriends(tick: number) {
		forRange(0, FRIENDS, slot => {
			if (slot === this.slot) return
			const view = this.closed.v[slot]
			if (view?.on !== true) {
				Option.map(this.puppets[slot] ?? Option.none(), puppet => {
					puppet.hide()
				})
				return
			}
			const fighter = Option.getOrUndefined(this.closed.m.fighter(slot))
			const mark = this.marks[slot]
			if (Predicate.isUndefined(fighter) || Predicate.isUndefined(mark)) return
			const existing = Option.getOrUndefined(this.puppets[slot] ?? Option.none())
			const puppet = Predicate.isNotUndefined(existing) ? existing : new Puppet(slot, this.closed.land)
			if (Predicate.isUndefined(existing)) this.puppets[slot] = Option.some(puppet)
			puppet.record(tick, fighter, view, Array.get(this.closed.friends, slot), mark)
		})
	}

	receive(packet: Uint8Array) {
		const kind = packet[0]
		if (kind === JOURNAL) this.truth.apply(packet)
		else if (kind === FRAME) this.mark(packet)
		else readChanges(packet, this.commands)
	}

	private mark(packet: Uint8Array) {
		Option.map(
			readFrame(packet, this.marks, event => {
				this.notice(event)
			}),
			frameTick => {
				this.told = true
				if (frameTick !== this.closed.m.tick) {
					if (frameTick > this.closed.m.tick) this.faults = Number.increment(this.faults)
					return
				}
				this.faults += Array.countBy(this.marks, (mark, slot) => this.differs(mark, slot))
			}
		)
	}

	private differs(mark: Mark, slot: number) {
		const view = this.closed.v[slot]
		const on = view?.on === true
		if (mark.on !== on) return true
		if (!mark.on || Predicate.isUndefined(view)) return false
		return (
			mark.down !== view.down ||
			exactHypot(mark.x - view.x, mark.y - view.y, mark.z - view.z) > 0.02 ||
			Math.abs(mark.life - Number.max(0, view.hp / view.full)) > 0.005
		)
	}

	private notice(event: WireEvent) {
		if (event.n === 'plan') {
			this.shown[event.source]?.plan.set({
				move: event.move,
				rate: event.z > 0 ? event.z : 1,
				start: event.x,
				target: event.target
			})
		} else if (event.n === 'unplan') {
			this.shown[event.source]?.plan.drop()
		} else if (event.n === 'raise') {
			this.shown[event.target]?.appear()
		}
		Option.map(this.show, show => {
			show(event)
		})
	}

	// A slow picture can leave even the next input in the settled past.
	// Skip to the last confirmed state before sampling the controls again.
	play(
		line: {readonly clock: number; readonly estimate: number; readonly heard: number; readonly woke: boolean},
		read: (tick: number) => ActorInput,
		send: (tick: number, bytes: Uint8Array<ArrayBuffer>) => void
	) {
		// The first picture after a stall can come before the news that waited. Its steps are long over:
		// a dash asked for in them would begin here and be taken back.
		if (line.woke && line.estimate > line.clock + 2 * WAIT) return
		const settled = this.closed.m.tick
		// After a page freeze, closed.m.tick has jumped ahead of this.now. Catch up live smoothly,
		// grant a short grace window so the first packet after waking reaches the server on time,
		// and never snap the hero backward.
		if (settled > this.now) this.settle()
		const grace = line.woke || settled <= this.freezeGraceUntil
		// The last ping can be stale. Give each picture one open block, but
		// never play on for seconds without the server hearing the stick.
		const latest = grace ? Infinity : Number.max(line.heard + HZ * 0.4, settled + BLOCK)
		const target = pipe(
			line.estimate,
			Number.clamp({maximum: line.clock + 2 * WAIT, minimum: line.clock + BLOCK}),
			Number.min(latest)
		)
		// If the lobby has advanced past our last packet while we are awake and sending,
		// keep sending the stick but show what it settled, not a walk it never heard.
		this.stranded = !grace && settled > line.heard && line.clock - line.heard > WAIT
		// Always advance replay strictly faster than the picture's ticks so even 20 fps phones catch up,
		// without multiplying replay by 3 per tick (12-18 steps in one slow picture).
		this.lastSubsteps = 0
		this.lastReplays = 0
		this.replayLeft = clamp(target - this.now, 0, WAIT) + 2
		this.inPlay = true
		while (this.now < target) {
			this.lastSubsteps += 1
			this.follow(target, read)
			if (this.now % BLOCK === 0) send(this.now, this.mine.packet(this.now))
		}
		this.inPlay = false
		this.replayLeft = 3
	}

	// Do not drain a live gesture into the steps before the welcome, or the news after a freeze, reached us.
	// Those steps may already be settled with neutral input. After a shorter stall the steps that are over by now go on with
	// what he held, as the server guessed, and a press waits for the first one still open.
	follow(target: number, read: (tick: number) => ActorInput) {
		if (this.joined < 0) this.joined = target
		const tick = Number.increment(this.now)
		if (tick < this.joined) this.advance(tick, this.neutral)
		else if (tick <= target - BLOCK) this.advance(tick, this.mine.hold(this.held))
		else this.advance(tick, read(tick))
	}
	advance(tick: number, input: ActorInput) {
		this.now = tick
		this.mine.put(tick, input)
		if (!this.inPlay) this.replayLeft = 3
		this.maybeRenew(tick)
		if (this.live.m.tick < tick) {
			this.run(tick, this.live, this.ahead)
			const idx = tick % RAN_RING
			this.ranTick[idx] = tick
			this.ran[idx] = hashInputs(this.ahead)
		}
		if (tick % (HZ / PICTURES) === 0 || this.shown[this.slot]?.returned !== this.live.v[this.slot]?.returned) {
			this.paint()
		}
	}

	private maybeRenew(tick: number) {
		const behind = this.dirty && this.closed.m.tick >= this.since + RENEWS && this.closed.m.tick < tick
		if (this.replayLeft > 0 && (this.renewing || behind)) {
			this.onReplay(true)
			this.renew()
			this.onReplay(false)
		}
	}

	private asksAgain(tick: number, input: ActorInput) {
		if (tick !== this.missed.step || this.missed.gesture === 0 || input.word !== Word.None) return
		input.ask(this.missed.gesture)
	}

	private run(tick: number, game: Game, inputs: readonly ActorInput[]) {
		Array.forEach(inputs, (input, slot) => {
			const commands = this.commands[slot]
			if (commands?.has(tick) === true) commands.get(tick, input)
			else input.done()
			if (slot === this.slot) this.asksAgain(tick, input)
		})
		game.step(inputs)
	}

	// Spread catching up across pictures so a checkpoint or slow frame never stalls one refresh.
	private renew() {
		if (!this.renewing) {
			this.closed.save(this.page)
			this.next.load(this.page)
			copyInputs(this.nextInputs, this.truth.control)
			this.since = this.closed.m.tick
			this.dirty = false
			clearTicks(this.nextRanTick)
			this.renewing = true
		}
		const until = Number.decrement(this.now)
		while (this.replayLeft > 0 && this.next.m.tick < until) {
			const step = Number.increment(this.next.m.tick)
			this.run(step, this.next, this.nextInputs)
			const idx = step % RAN_RING
			this.nextRanTick[idx] = step
			this.nextRan[idx] = hashInputs(this.nextInputs)
			this.replayLeft = Number.decrement(this.replayLeft)
			this.lastReplays += 1
		}
		if (this.next.m.tick < until) return
		Array.forEach(this.shown, (shown, slot) => {
			const was = this.live.v[slot]
			const is = this.next.v[slot]
			if (was?.on === true && is?.on === true) shown.rises(was.y + was.ride - (is.y + is.ride))
		})
		this.next.save(this.page)
		this.live.load(this.page)
		copyInputs(this.ahead, this.nextInputs)
		this.ran.set(this.nextRan)
		this.ranTick.set(this.nextRanTick)
		this.renewing = false
	}

	private paint() {
		Array.forEach(this.shown, (shown, slot) => {
			this.paintOne(shown, slot)
		})
	}

	private paintOne(shown: Shown, slot: number) {
		const closed = this.closed.v[slot]
		const missing = this.stranded && slot === this.slot
		const live = missing ? closed : this.live.v[slot]
		if (missing) shown.appear()
		const mark = this.marks[slot]
		if (Predicate.isUndefined(closed) || Predicate.isUndefined(live) || Predicate.isUndefined(mark)) return
		if ((slot !== this.slot && this.told && !mark.on) || !live.on || !closed.on) {
			shown.hide()
			return
		}
		const move = this.move(slot, live)
		const striking =
			slot >= FRIENDS &&
			(Number.between(this.now, {maximum: shown.plan.until, minimum: shown.plan.start - BLOCK}) ||
				String.isNonEmpty(SIGNS[move.move] ?? ''))
		const towed = this.isSelfTowed(slot)
		shown.follow({closed, friend: Array.get(this.closed.friends, slot), live, mark, move, striking, towed})
		shown.path.record(this.now, shown)
	}

	private isSelfTowed(slot: number) {
		if (slot !== this.slot) return false
		const active = Option.exists(this.live.m.fighter(slot), fighter => fighter.hook.towed || fighter.act.flies)
		if (active) this.towGraceUntil = this.now + WAIT
		return active || this.now <= this.towGraceUntil
	}

	// An enemy's blow is shown as announced, and none that was not.
	private move(slot: number, live: ActorView) {
		const plan = this.shown[slot]?.plan
		if (slot < FRIENDS || Predicate.isUndefined(plan)) return live
		if (Number.between(this.now, {maximum: plan.until, minimum: plan.start})) {
			// Once it is under way here too, its own clock counts: a blow may wait for him.
			if (live.move === plan.move) return live
			return {move: plan.move, t: ((this.now - plan.start) * plan.rate) / HZ}
		}
		return String.isNonEmpty(SIGNS[live.move] ?? '') ? {move: 0, t: 0} : live
	}
}
