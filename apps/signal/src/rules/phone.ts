// The game on one phone: a copy of what is over, a copy that runs ahead with what he does now, and what is shown.
import {Array, Function, Number, Option, Predicate, String, pipe} from 'effect'

import {ActorView} from './actor.ts'
import {Commands, readChanges} from './commands.ts'
import {exactHypot} from './exact.ts'
import {FRAME, Mark, readFrame} from './frame.ts'
import type {WireEvent} from './frame.ts'
import {EnemyPlan} from './game.ts'
import type {Friend, Game} from './game.ts'
import {JOURNAL, Replica} from './journal.ts'
import {SIGNS} from './many.ts'
import {clamp, forRange} from './math.ts'
import {Vec} from './vector.ts'
import {ACTORS, ActorInput, BLOCK, FRIENDS, HZ, WAIT, makeInputs} from './wire.ts'

// Steps after which what runs ahead is begun again from what is over.
const RENEWS = 24
// How much of what is wrong is made good in a picture, for himself and for others.
const GAINS = {others: 0.24, own: 0.34} as const
// Metres of it that are made good in one picture at most.
const FURTHEST = 0.086
// Pictures a second in which what is shown moves on.
const PICTURES = 60

export type Known = {
	readonly closed: ActorView
	readonly friend: Option.Option<Friend>
	readonly live: ActorView
	readonly mark: Mark
	readonly move: {readonly move: number; readonly t: number}
}

function copyInputs(to: readonly ActorInput[], from: readonly ActorInput[]) {
	for (const pair of Array.zip(to, from)) pair[0].copy(pair[1])
}

// The lobby paints sixty poses per second. A faster display needs the position
// between those poses, not two identical pictures followed by a double step.
// Sample the slope the rig stands on, not the individual treads the feet use.
// This clock moves drawings and the local pivot, never input or replay.
class Path {
	readonly at = new Vec()
	private readonly past = new Vec()
	private readonly last = new Vec()
	private readonly here = new Vec()
	private tick = -Infinity
	private cursor = 0
	private stamp = 0
	private returned = -Infinity

	record(tick: number, actor: Shown) {
		const change = tick - this.tick !== HZ / PICTURES || actor.returned !== this.returned
		this.tick = tick
		this.returned = actor.returned
		this.past.set(this.last)
		this.last.set(this.here)
		this.here.put(actor.x, actor.y + actor.ride, actor.z)
		if (change) {
			this.past.set(this.here)
			this.last.set(this.here)
			this.cursor = tick - HZ / PICTURES
			this.stamp = 0
		}
	}
	read(ms: number) {
		const step = HZ / PICTURES
		const elapsed = this.stamp === 0 ? 0 : ((ms - this.stamp) * HZ) / 1000
		this.stamp = ms
		this.cursor = clamp(this.cursor + elapsed, this.tick - 2 * step, this.tick)
		const t = (this.tick - this.cursor) / step
		if (t > 1) this.at.between(this.past, this.last, 2 - t)
		else this.at.between(this.last, this.here, 1 - t)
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
	readonly path = new Path()
	readonly plan = new EnemyPlan()
	private readonly gain: number
	// How far above the copy that runs ahead he still is.
	private height = 0
	private jumps = true

	constructor(options: {readonly own: boolean}) {
		super()
		this.gain = options.own ? GAINS.own : GAINS.others
	}

	// From here on he is where he is, without coming from where he was.
	appear() {
		this.jumps = true
	}

	rises(by: number) {
		this.height += by
	}

	follow(known: Known) {
		// The camera snaps back to dry land with him. Never glide there through the wall he fell from.
		const moves = this.on && !this.jumps && this.returned === known.live.returned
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
		// Do not walk a missed second backwards through the scenery.
		if (off > 0.6) {
			this.height = 0
			return
		}
		const gain = Number.min(this.gain, FURTHEST / Number.max(0.0001, off))
		this.x = fromX + x * gain
		this.z = fromZ + z * gain
		this.peak = Number.max(this.peak, off * gain)
		this.height *= 1 - gain
		this.y += this.height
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
	readonly live: Game
	readonly mine: Commands
	now = 0
	// Hears when catching up with the server begins and ends.
	onReplay: (begins: boolean) => void = Function.constVoid
	show: Option.Option<(event: WireEvent) => void> = Option.none()
	readonly shown: readonly Shown[]
	readonly slot: number
	private readonly ahead = makeInputs()
	private readonly commands: readonly Commands[] = Array.makeBy(FRIENDS, () => new Commands())
	private readonly neutral = new ActorInput()
	private joined = -1
	private readonly marks: readonly Mark[] = Array.makeBy(ACTORS, () => new Mark())
	private readonly next: Game
	private readonly nextInputs = makeInputs()
	private readonly page: Float64Array
	private renewing = false
	// The step what runs ahead was last begun from.
	private since = 0
	private stranded = false
	private told = false
	private readonly truth: Replica

	constructor(make: () => Game, slot: number, seed: Float64Array) {
		this.slot = slot
		this.shown = Array.makeBy(ACTORS, nth => new Shown({own: nth === slot}))
		this.closed = make()
		this.truth = new Replica(this.closed)
		this.live = make()
		this.next = make()
		this.page = new Float64Array(this.live.size)
		this.mine = this.commands[slot] ?? new Commands()
		this.resume(seed)
		this.live.load(seed)
		copyInputs(this.ahead, this.truth.control)
		this.now = this.closed.m.tick
		this.since = this.now
		this.paint()
	}

	// Somebody came or left, or it was not what the server has. What is shown goes on from where it is.
	realign(seed: Float64Array) {
		this.resume(seed)
		this.renewing = false
		this.since = -Infinity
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

	receive(packet: Uint8Array) {
		const kind = packet[0]
		if (kind === JOURNAL) this.truth.apply(packet)
		else if (kind === FRAME) this.mark(packet)
		else readChanges(packet, this.commands)
	}

	private mark(packet: Uint8Array) {
		const tick = readFrame(packet, this.marks, event => {
			this.notice(event)
		})
		if (Option.isNone(tick)) return
		this.told = true
		if (!Option.contains(tick, this.closed.m.tick)) return
		this.faults += Array.countBy(this.marks, (mark, slot) => mark.on && this.differs(mark, slot))
	}

	private differs(mark: Mark, slot: number) {
		const view = this.closed.v[slot]
		if (view?.on !== true) return true
		return (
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
		line: {readonly clock: number; readonly estimate: number; readonly heard: number},
		read: (tick: number) => ActorInput,
		send: (tick: number, bytes: Uint8Array<ArrayBuffer>) => void
	) {
		const settled = this.closed.m.tick
		// The last ping can be stale. Give each picture one open block, but
		// never play on for seconds without the server hearing the stick.
		const latest = Number.max(line.heard + HZ * 0.4, settled + BLOCK)
		const target = pipe(
			line.estimate,
			Number.clamp({maximum: line.clock + WAIT, minimum: line.clock + BLOCK}),
			Number.min(latest)
		)
		// If the lobby has advanced past our last packet, keep sending the
		// stick but show what it settled, not a walk it never heard.
		this.stranded = settled > line.heard && line.clock - line.heard > WAIT
		if (settled > this.now) {
			this.closed.save(this.page)
			this.live.load(this.page)
			copyInputs(this.ahead, this.truth.control)
			this.now = settled
			this.since = settled
			this.renewing = false
			this.shown[this.slot]?.appear()
			this.paint()
		}
		const until = Number.min(target, this.now + WAIT)
		while (this.now < until) {
			this.follow(target, read)
			if (this.now % BLOCK === 0) send(this.now, this.mine.packet(this.now))
		}
	}

	// Do not drain a live gesture into the steps before the welcome reached us.
	// Those steps may already be settled with neutral input.
	follow(target: number, read: (tick: number) => ActorInput) {
		if (this.joined < 0) this.joined = target
		const tick = Number.increment(this.now)
		this.advance(tick, tick < this.joined ? this.neutral : read(tick))
	}
	advance(tick: number, input: ActorInput) {
		this.now = tick
		this.mine.put(tick, input)
		const behind = this.closed.m.tick >= this.since + RENEWS && this.closed.m.tick < tick
		if (this.renewing || behind) {
			this.onReplay(true)
			this.renew()
			this.onReplay(false)
		}
		if (this.live.m.tick < tick) this.run(tick, this.live, this.ahead)
		if (tick % (HZ / PICTURES) === 0 || this.shown[this.slot]?.returned !== this.live.v[this.slot]?.returned) {
			this.paint()
		}
	}

	private run(tick: number, game: Game, inputs: readonly ActorInput[]) {
		Array.forEach(inputs, (input, slot) => {
			const commands = this.commands[slot]
			if (commands?.has(tick) === true) commands.get(tick, input)
			else input.done()
		})
		game.step(inputs)
	}

	// All that a slow connection is behind by would take one picture too long: three steps at a time, on another copy.
	private renew() {
		if (!this.renewing) {
			this.closed.save(this.page)
			this.next.load(this.page)
			copyInputs(this.nextInputs, this.truth.control)
			this.since = this.closed.m.tick
			this.renewing = true
		}
		const until = Number.decrement(this.now)
		forRange(0, 3, () => {
			if (this.next.m.tick < until) this.run(Number.increment(this.next.m.tick), this.next, this.nextInputs)
		})
		if (this.next.m.tick < until) return
		Array.forEach(this.shown, (shown, slot) => {
			const was = this.live.v[slot]
			const is = this.next.v[slot]
			if (was?.on === true && is?.on === true) shown.rises(was.y + was.ride - (is.y + is.ride))
		})
		this.next.save(this.page)
		this.live.load(this.page)
		copyInputs(this.ahead, this.nextInputs)
		this.renewing = false
	}

	private paint() {
		Array.forEach(this.shown, (shown, slot) => {
			const closed = this.closed.v[slot]
			const missing = this.stranded && slot === this.slot
			const live = missing ? closed : this.live.v[slot]
			if (missing) shown.appear()
			const mark = this.marks[slot]
			if (Predicate.isUndefined(closed) || Predicate.isUndefined(live) || Predicate.isUndefined(mark)) return
			if ((slot !== this.slot && this.told && !mark.on) || !live.on || !closed.on) {
				shown.hide()
			} else {
				shown.follow({closed, friend: Array.get(this.closed.friends, slot), live, mark, move: this.move(slot, live)})
				shown.path.record(this.now, shown)
			}
		})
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
