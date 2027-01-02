// The game on one phone: a copy of what is over, a copy that runs ahead with what he does now, and what is shown.
import {Array, Function, Number, Option, Predicate, String, pipe} from 'effect'

import {ActorView} from './actor.ts'
import {Commands, LET_IN, letsIn, readChanges} from './commands.ts'
import {exactHypot} from './exact.ts'
import {FRAME, Mark, readFrame} from './frame.ts'
import type {WireEvent} from './frame.ts'
import type {Game} from './game.ts'
import {JOURNAL, Replica} from './journal.ts'
import {enemyAt, motionOf, moveOf} from './kinds.ts'
import {clamp, f64, forRange, larger, smaller} from './math.ts'
import {Playback} from './playback.ts'
import {DrawnSteps, Puppet, lifeOf} from './puppet.ts'
import {Ring} from './ring.ts'
import {Vec} from './vector.ts'
import {ACTORS, ActorInput, BLOCK, FRIENDS, HZ, WAIT, Word, makeInputs, wordOfGesture} from './wire.ts'
import {WRECKAGE} from './wreckage.ts'

// Steps an announced blow is believed in.
const BELIEVED = 180
// Steps after which what runs ahead is begun again from what is over.
const RENEWS = 24
const RAN_RING = 128
const PATH_RING = 16
// How much of what is wrong is made good in a picture, and metres of it at most.
const OWN = {furthest: 0.086, gain: 0.34} as const
const OTHERS = {furthest: 0.022, gain: 0.22} as const
// Pictures a second in which what is shown moves on, and the steps of one.
const PICTURES = 60
const STEP = HZ / PICTURES

// A blow an enemy has announced: which, how fast, from when, and until when to believe it.
class EnemyPlan {
	move = 0
	rate = 1
	start = -1
	until = -1

	set(move: number, start: number, rate: number) {
		this.move = move
		this.rate = rate
		this.start = start
		this.until = start + BELIEVED
	}

	drop() {
		this.until = -1
	}
}

export type Known = {
	readonly closed: ActorView
	readonly live: ActorView
	readonly mark: Mark
	readonly move: {readonly move: number; readonly t: number}
	readonly striking: boolean
	readonly towed: boolean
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

// What everybody asked in each of the last steps a copy ran, as one number.
class Ran {
	private readonly asked = new Int32Array(RAN_RING)
	private readonly ticks = new Int32Array(RAN_RING)

	put(tick: number, inputs: readonly ActorInput[]) {
		this.ticks[tick % RAN_RING] = tick
		this.asked[tick % RAN_RING] = hashInputs(inputs)
	}

	has(tick: number) {
		return this.ticks[tick % RAN_RING] === tick
	}

	differs(tick: number, inputs: readonly ActorInput[]) {
		return this.asked[tick % RAN_RING] !== hashInputs(inputs)
	}
}

// A copy that runs by itself, from where another one is.
class Run {
	readonly game: Game
	readonly inputs = makeInputs()
	ran = new Ran()

	constructor(game: Game) {
		this.game = game
	}

	take(from: Replica | Run, page: Float64Array) {
		from.game.save(page)
		this.game.load(page, Option.some(from.game))
		for (const pair of Array.zip(this.inputs, from.inputs)) pair[0].copy(pair[1])
		this.ran = from instanceof Run ? from.ran : new Ran()
	}

	step() {
		this.game.step(this.inputs)
		this.ran.put(this.game.m.tick, this.inputs)
	}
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
	private readonly ring = new Ring(PATH_RING, () => new PathNode())
	private tick = -Infinity
	private cursor = 0
	private stamp = 0
	private returned = -Infinity

	record(tick: number, actor: Shown) {
		const goesOn = tick > this.tick && tick - this.tick <= STEP * 4 && actor.returned === this.returned
		this.tick = tick
		this.returned = actor.returned
		if (!goesOn) {
			this.ring.clear()
			this.cursor = tick - STEP
			this.stamp = 0
		}
		const node = this.ring.next()
		node.tick = tick
		node.at.put(actor.x, actor.y + actor.ride, actor.z)
		if (!goesOn) this.at.set(node.at)
	}

	read(ms: number) {
		if (this.ring.count === 0) return this.at
		const elapsed = this.stamp === 0 ? 0 : ((ms - this.stamp) * HZ) / 1000
		this.stamp = ms
		// Gently pull cursor toward 1 step behind head only when buffer drifts by more than a full step.
		const lag = this.tick - STEP - this.cursor
		const rate = this.ring.count <= 2 || Math.abs(lag) <= STEP ? 1 : clamp(1 + lag * 0.04, 0.9, 1.25)
		this.cursor = clamp(this.cursor + elapsed * rate, this.tick - PATH_RING * STEP, this.tick)
		this.ring.around(this.cursor)
		return this.at.between(this.ring.from.at, this.ring.to.at, this.ring.share)
	}
}

// One of them as shown. His place follows the copy that runs ahead without jumping; whether he lives, only the server says.
export class Shown extends ActorView {
	life = 1
	// The largest step it was ever put right by.
	peak = 0
	readonly steps = new DrawnSteps()
	readonly path = new Path()
	readonly plan = new EnemyPlan()
	private readonly own: boolean
	// How far above the copy that runs ahead he still is.
	private height = 0
	private jumps = true
	private towed = false
	private readonly was = new Vec()

	constructor(options: {readonly own: boolean}) {
		super()
		this.own = options.own
	}

	// From here on he is where he is, without coming from where he was.
	appear() {
		this.jumps = true
		this.steps.reset()
		this.towed = false
	}

	rises(by: number) {
		this.height += by
	}

	follow(known: Known) {
		// The camera snaps back to dry land with him. Never glide there through the wall he fell from.
		const moves = this.on && !this.jumps && this.returned === known.live.returned
		this.was.put(this.x, 0, this.z)
		this.copy(known.live)
		this.move = known.move.move
		this.t = known.move.t
		this.hp = known.closed.hp
		const now = lifeOf(known.mark, known.closed)
		this.life = now.life
		this.down = now.down
		this.dead = now.down
		this.immune = now.immune
		this.jumps = false
		if (moves) this.glide(known)
		else this.height = 0
	}

	// From where he was shown, on as fast as he goes and a little nearer to where he should be.
	private glide(known: Known) {
		const fromX = this.was.x + this.vx / PICTURES
		const fromZ = this.was.z + this.vz / PICTURES
		const x = this.x - fromX
		const z = this.z - fromZ
		const off = exactHypot(x, this.height, z)
		const tight = this.isTight(known, off)
		if (off > (tight ? 0.6 : 18)) {
			this.height = 0
			this.towed = false
			return
		}
		const by = tight || this.own ? OWN : OTHERS
		const most = this.own && !tight ? 0.2 : by.furthest
		const gain = smaller(by.gain, most / larger(0.0001, off))
		this.x = fromX + x * gain
		this.z = fromZ + z * gain
		if (!tight) this.keepForward(most)
		this.peak = larger(this.peak, off * gain)
		this.height *= 1 - gain
		this.y += this.height
	}

	// Never back against the way he goes.
	private keepForward(most: number) {
		const speed = exactHypot(this.vx, this.vz)
		if (speed <= 0.5) return
		const x = this.vx / speed
		const z = this.vz / speed
		const least = (speed / PICTURES) * 0.25
		const stepX = this.x - this.was.x
		const stepZ = this.z - this.was.z
		if (stepX * x + stepZ * z >= least) return
		const aside = clamp(stepX * -z + stepZ * x, -most, most)
		this.x = this.was.x + x * least - z * aside
		this.z = this.was.z + z * least + x * aside
	}

	private isTight(known: Known, off: number) {
		if (known.towed) this.towed = true
		else if (off < 0.05) this.towed = false
		return (this.own && !this.towed) || known.striking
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
	private readonly ahead: Run
	private commands: readonly Commands[] = Array.makeBy(FRIENDS, () => new Commands())
	private readonly held = new ActorInput()
	private readonly missed = {gesture: 0, last: 0, step: 0}
	private readonly neutral = new ActorInput()
	private joined = -1
	private readonly marks: readonly Mark[] = Array.makeBy(ACTORS, () => new Mark())
	private readonly next: Run
	private readonly page: Float64Array
	private readonly puppets: Option.Option<Puppet>[] = Array.makeBy(FRIENDS, () => Option.none())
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
	// He pressed something since the last packet.
	private unsaid = false
	private readonly truth: Replica

	// Where the other friends are shown.
	private playback = new Playback()

	constructor(make: () => Game, slot: number, seed: Float64Array) {
		this.slot = slot
		this.shown = Array.makeBy(ACTORS, nth => new Shown({own: nth === slot}))
		this.closed = make()
		this.truth = new Replica(this.closed)
		this.truth.onStep = tick => {
			if (this.isPulled(this.closed)) this.towGraceUntil = Number.max(this.towGraceUntil, this.now + 2 * WAIT)
			this.heed(tick)
			this.checkDiverged(tick)
			this.recordFriends()
		}
		this.ahead = new Run(make())
		this.live = this.ahead.game
		this.next = new Run(make())
		this.page = new Float64Array(this.live.size)
		this.mine = this.commands[slot] ?? new Commands()
		this.resume(seed)
		this.ahead.take(this.truth, this.page)
		this.now = this.closed.m.tick
		this.since = this.now
		this.recordFriends()
		this.paint()
	}

	puppet(slot: number) {
		return this.puppets[slot] ?? Option.none<Puppet>()
	}

	private get friends() {
		return Array.getSomes(this.puppets)
	}

	// A rope moves him.
	private isPulled(game: Game) {
		return Option.exists(game.m.fighter(this.slot), fighter => fighter.hook.towed || fighter.act.flies)
	}

	// Clear stale remote puppet history and lateness baselines on reconnect or after a long pause.
	resetDisplay() {
		for (const puppet of this.friends) puppet.hide()
		this.playback = new Playback(this.playback.jitter)
	}

	// Called when a JOURNAL packet advances closed.m.tick, to track downlink unevenness.
	newsArrived(nowMs: number) {
		this.playback.hear(this.closed.m.tick, nowMs)
	}

	present(pictureMs: number) {
		const head: number = this.closed.m.tick
		const picture = this.playback.picture(head, pictureMs)
		if (picture.lost) {
			if (this.playback.tick > -Infinity) {
				this.resetDisplay()
				this.recordFriends()
			}
			this.playback.begin(head, pictureMs)
		} else {
			const friends = Array.filter(this.friends, puppet => puppet.oldest < Infinity)
			this.playback.follow(head, picture.dt, {
				oldest: Array.reduce(friends, head, (oldest, puppet) => smaller(oldest, puppet.oldest)),
				speed: Array.reduce(friends, 0, (speed, puppet) => larger(speed, puppet.speed))
			})
		}
		for (const puppet of this.friends) {
			const slot: number = puppet.body.slot
			if (this.closed.v[slot]?.on === true && this.hears(slot)) puppet.sample(this.playback.tick, picture.dt)
			else puppet.hide()
		}
		this.shown[this.slot]?.path.read(pictureMs)
		forRange(FRIENDS, ACTORS, slot => {
			const enemy = this.shown[slot]
			if (enemy?.on !== true) return
			const vy = Option.match(this.live.m.fighter(slot), {onNone: Function.constant(0), onSome: one => one.vy})
			const speed = exactHypot(enemy.vx, vy, enemy.vz)
			enemy.steps.sample(enemy.path.read(pictureMs), speed, enemy.returned, picture.dt)
		})
	}

	// Until the server has told of anybody, what is over counts.
	private hears(slot: number) {
		return slot === this.slot || !this.told || this.marks[slot]?.on === true
	}

	metrics(window: {readonly ends: boolean}) {
		const jump = Array.reduce([...this.friends, ...Array.drop(this.shown, FRIENDS)], 0, (most, one) =>
			larger(most, one.steps.take(window))
		)
		const jitter = Number.round(this.playback.jitter, 0)
		if (window.ends) this.playback.jitter = 0
		return {delay: Number.round(this.playback.behind(this.closed.m.tick), 0), jitter, jump: Number.round(jump * 100, 1)}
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
		this.recordFriends()
		this.dirty = true
		this.ahead.ran = new Ran()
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
		this.recordFriends()
		this.settle()
	}

	// What runs ahead begins again from what is over.
	private settle() {
		const settled: number = this.closed.m.tick
		this.ahead.take(this.truth, this.page)
		this.now = settled
		this.joined = -1
		this.since = settled
		this.dirty = false
		this.renewing = false
		this.freezeGraceUntil = settled + 2 * WAIT
		this.paint()
	}

	// A press that came too late for its step is let in at one of the next: played again, it is asked for there too, or what it
	// began here would be gone until the news of it.
	private heed(tick: number) {
		const came = this.truth.inputs[this.slot]?.word ?? Word.None
		if (came !== Word.None) this.missed.gesture = 0
		const asked = this.mine.asked(tick)
		// The one before it may have taken its step.
		if (letsIn(asked.gesture) && wordOfGesture(asked.gesture) !== came) {
			this.missed.gesture = asked.gesture
			this.missed.last = tick + LET_IN
		}
		this.missed.step = Number.increment(tick)
		if (tick > this.missed.last) this.missed.gesture = 0
	}

	private checkDiverged(tick: number) {
		const ran = this.renewing && tick > this.since && this.next.ran.has(tick) ? this.next.ran : this.ahead.ran
		if (ran.has(tick) ? ran.differs(tick, this.truth.inputs) : tick <= this.now) this.dirty = true
	}

	// Journal rows are changes only. A thumb already held at welcome might
	// not move for many more steps. Restore the stick and lock, never the press.
	private resume(seed: Float64Array) {
		this.closed.load(seed)
		Array.forEach(this.truth.inputs, (input, slot) => {
			input.clear()
			this.closed.m.heard(slot, input)
		})

		for (const shown of this.shown) shown.plan.drop()
		for (const mind of Array.filter(this.closed.m.minds, one => one.order.active)) {
			this.shown[mind.me.slot]?.plan.set(moveOf(mind.order.move), mind.order.start, mind.order.rate)
		}
	}

	private recordFriends() {
		forRange(0, FRIENDS, slot => {
			const view = this.closed.v[slot]
			const mark = this.marks[slot]
			const fighter = Option.getOrUndefined(this.closed.m.fighter(slot))
			if (slot === this.slot || Predicate.isUndefined(view) || Predicate.isUndefined(mark)) return
			if (!view.on || Predicate.isUndefined(fighter)) {
				Option.map(this.puppet(slot), puppet => {
					puppet.hide()
				})
				return
			}
			const puppet = Option.getOrElse(this.puppet(slot), () => new Puppet(slot, this.closed.land))
			this.puppets[slot] = Option.some(puppet)
			puppet.record(this.closed.m.tick, fighter, lifeOf(mark, view))
		})
	}

	receive(packet: Uint8Array) {
		const kind = packet[0]
		if (kind === JOURNAL) {
			this.truth.apply(packet)
		} else if (kind === WRECKAGE) {
			const fields = this.closed.breakage.fields
			this.closed.breakage.receive(packet)
			if (fields !== this.closed.breakage.fields) this.dirty = true
		} else if (kind === FRAME) {
			this.mark(packet)
		} else {
			readChanges(packet, this.commands)
		}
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
			// A mark travels as single floats: far out they lie centimetres apart.
			exactHypot(mark.x - Math.fround(view.x), mark.y - Math.fround(view.y), mark.z - Math.fround(view.z)) > 0.02 ||
			Math.abs(mark.life - Number.max(0, view.hp / view.full)) > 0.005
		)
	}

	private notice(event: WireEvent) {
		if (event.n === 'plan') {
			this.shown[event.source]?.plan.set(event.move, event.tick, event.z)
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
			if (this.isDue(target)) {
				send(this.now, this.mine.packet(this.now))
				this.unsaid = false
			}
		}
		this.inPlay = false
		this.replayLeft = 3
	}

	// A press never waits for the next picture: that one may come too late for it.
	private isDue(target: number) {
		return this.now % BLOCK === 0 || (this.unsaid && this.now === target)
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
		this.unsaid ||= input.word !== Word.None
		if (!this.inPlay) this.replayLeft = 3
		this.maybeRenew(tick)
		if (this.live.m.tick < tick) this.run(this.ahead)
		if (tick % STEP === 0 || this.shown[this.slot]?.returned !== this.live.v[this.slot]?.returned) {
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

	private run(copy: Run) {
		const tick = Number.increment(copy.game.m.tick)
		Array.forEach(copy.inputs, (input, slot) => {
			const commands = this.commands[slot]
			if (commands?.has(tick) === true) commands.get(tick, input)
			else input.done()
			if (slot === this.slot) this.asksAgain(tick, input)
		})
		copy.step()
	}

	// Spread catching up across pictures so a checkpoint or slow frame never stalls one refresh.
	private renew() {
		if (!this.renewing) {
			this.next.take(this.truth, this.page)
			this.since = this.closed.m.tick
			this.dirty = false
			this.renewing = true
		}
		const until = Number.decrement(this.now)
		while (this.replayLeft > 0 && this.next.game.m.tick < until) {
			this.run(this.next)
			this.replayLeft = Number.decrement(this.replayLeft)
			this.lastReplays += 1
		}
		if (this.next.game.m.tick < until) return
		Array.forEach(this.shown, (shown, slot) => {
			const was = this.live.v[slot]
			const is = this.next.game.v[slot]
			if (was?.on === true && is?.on === true) shown.rises(was.y + was.ride - (is.y + is.ride))
		})
		this.ahead.take(this.next, this.page)
		this.renewing = false
	}

	private paint() {
		if (this.stranded) this.shown[this.slot]?.appear()
		Array.forEach(this.shown, (shown, slot) => {
			this.paintOne(shown, slot)
		})
	}

	private paintOne(shown: Shown, slot: number) {
		const closed = this.closed.v[slot]
		const mark = this.marks[slot]
		const live = this.stranded && slot === this.slot ? closed : this.live.v[slot]
		if (Predicate.isUndefined(closed) || Predicate.isUndefined(live) || Predicate.isUndefined(mark)) return
		if (!live.on || !closed.on || !this.hears(slot)) {
			shown.hide()
			return
		}
		const move = this.move(slot, live)
		const striking = slot >= FRIENDS && this.strikes(shown.plan, slot, move.move)
		shown.follow({closed, live, mark, move, striking, towed: this.isSelfTowed(slot)})
		shown.path.record(this.now, shown)
	}

	private strikes(plan: EnemyPlan, slot: number, move: number) {
		return Number.between(this.now, {maximum: plan.until, minimum: plan.start - BLOCK}) || this.isSigned(slot, move)
	}

	private isSelfTowed(slot: number) {
		if (slot !== this.slot) return false
		const active = this.isPulled(this.live)
		if (active) this.towGraceUntil = this.now + WAIT
		return active || this.now <= this.towGraceUntil
	}

	private isSigned(slot: number, move: number) {
		return String.isNonEmpty(motionOf(enemyAt(f64(this.live.m.kinds, slot)), move).warn)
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
		return this.isSigned(slot, live.move) ? {move: 0, t: 0} : live
	}
}
