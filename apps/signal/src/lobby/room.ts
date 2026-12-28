// The one world everybody is in: it has a single clock, and a step that is over is over.
import {Array, Number, Option, Predicate, Result, String, pipe} from 'effect'

import {Commands, writeChanges} from '#rules/commands.ts'
import type {Change} from '#rules/commands.ts'
import type {SimEvent} from '#rules/events.ts'
import {isTold, writeFrame} from '#rules/frame.ts'
import type {Game} from '#rules/game.ts'
import {Journal} from '#rules/journal.ts'
import {forRange} from '#rules/math.ts'
import {Sight} from '#rules/sight.ts'
import {ActorInput, BLOCK, FRIENDS, HZ, WAIT, Word, makeInputs} from '#rules/wire.ts'

// Steps for which the first word of somebody new is waited for.
const FIRST_WAIT = 2 * BLOCK
// Leave room for a first packet on a 150 ms trip plus jitter.
const JOIN_MARGIN = HZ * 0.15 + 3 * BLOCK
// A 300 ms trip and three packets of jitter. Even an old stream cannot
// keep new steps open for longer than this.
const MAX_BEHIND = HZ * 0.3 + 3 * BLOCK
// A step late, at most this many are made up for at once.
const CATCH_UP = 6
// Steps between two pictures of how all stand.
const FRAMES = 15
// How many things may happen before they are told at once.
const CROWDED = 96
// Lease in ticks after the last line goes away.
const LEASE = 20 * HZ
// Longer gone, somebody arrives anew.
const ABSENT = 3 * HZ
// Everybody gets the whole state once a minute, not all in the same moment, and nobody more than once a second.
const ANEW = 60 * HZ
const APART = ANEW / FRIENDS

// How one phone is reached. The state is borrowed: it has to be packed at once.
export type Line = {
	readonly departed: (slot: number, how: {readonly lost: boolean}) => void
	readonly end: () => void
	readonly seed: (state: Float64Array) => void
	readonly send: (bytes: Uint8Array<ArrayBuffer>) => void
}

export class Seat {
	commands = new Commands()
	key = ''
	played = false
	line: Option.Option<Line> = Option.none()
	readonly sight = new Sight()
	// The last step it has, and the first in which it may have the state again.
	from = 0
	private again = false
	private notBefore = 0
	// When it was last heard, how long that may be ago, and whether the others wait for it.
	private last = 0
	private active = 0
	private limit = FIRST_WAIT
	since = 0
	private waited = false
	// What the others were last told it asks.
	private echoed = 0
	private readonly told = new ActorInput()

	get isFree() {
		return String.isEmpty(this.key)
	}

	take(key: string, clock: number) {
		this.active = clock
		this.key = key
		this.played = false
		this.commands = new Commands()
	}

	open(line: Line, clock: number, tick: number) {
		this.line = Option.some(line)
		this.sight.forget()
		this.told.clear()
		this.waited = true
		this.since = clock
		this.last = clock
		this.limit = 2 * MAX_BEHIND
		this.echoed = clock
		this.from = tick
		this.notBefore = 0
		this.again = true
	}

	// Ending the stream can synchronously call disconnect with this same line.
	detach() {
		const old = this.line
		this.line = Option.none()
		Option.map(old, line => line.end())
	}

	close(clock: number) {
		this.detach()
		this.commands = new Commands()
		if (!this.played) this.key = ''
		this.since = clock
	}

	keepFor(key: string, clock: number) {
		this.key = key
		this.played = true
		this.active = clock
		this.since = clock
	}

	// A short break in the line is no arrival.
	isAway(clock: number) {
		return Option.isNone(this.line) && clock - this.since > ABSENT
	}

	renew() {
		this.again = true
	}

	// Whether it wants the state, and may have it.
	wants(clock: number) {
		return this.again && clock >= this.notBefore
	}

	begins(clock: number, tick: number) {
		this.sight.take()
		this.again = false
		this.notBefore = clock + HZ
		this.from = tick
	}

	// In a full world only a connected but silent seat can give way.
	idle(clock: number) {
		return Option.isSome(this.line) && clock - this.active >= LEASE
	}

	// Even a still phone sends a packet every three steps. A socket can outlive a dead radio.
	silent(clock: number) {
		return Option.isSome(this.line) && clock - this.last > (this.last === this.since ? 2 * HZ : HZ)
	}

	// Free again when nobody came back in time.
	expires(clock: number, elapsed = 0) {
		this.since -= elapsed
		this.active -= elapsed
		if (this.waited && clock - this.last >= this.limit) this.waited = false
		if (String.isEmpty(this.key) || Option.isSome(this.line) || clock - this.since <= LEASE) return false
		this.key = ''
		return true
	}

	holdsUp(tick: number, clock: number, nth: number) {
		if (clock - tick >= MAX_BEHIND) return false
		// Late first packets: build up delay at half speed instead of stopping all seats.
		if (this.commands.last <= this.since) {
			const heard = this.commands.heard > this.since
			if (!heard && clock - tick >= JOIN_MARGIN) return false
			if (nth === 0 && clock % 2 === 0 && (heard || clock - this.since >= FIRST_WAIT)) return false
		}
		return this.waited && !this.commands.has(tick) && tick > this.since && tick > this.commands.last
	}

	// None for what nobody could have sent, else what the others have to know.
	hear(bytes: Uint8Array, clock: number, settled: number) {
		return Option.map(this.commands.hear(bytes, clock, settled), isNew => {
			if (!isNew) return []
			this.last = Number.increment(clock)
			this.waited = true
			this.limit = WAIT
			return this.news(clock)
		})
	}

	private news(clock: number) {
		const first = Number.increment(Number.max(this.commands.last - WAIT, this.echoed))
		this.echoed = Number.max(this.echoed, this.commands.last)
		const input = new ActorInput()
		return Array.filterMap(Array.range(first, this.commands.last), tick => {
			if (!this.commands.get(tick, input)) return Result.failVoid
			// A stream of neutral sticks and automatic locks keeps time, not a seat.
			if (input.word !== Word.None || input.x !== 0 || input.z !== 0) {
				this.played = true
				this.active = clock
			}
			const strays = tick % 6 === 0 && (input.x !== this.told.x || input.z !== this.told.z)
			if (input.word === Word.None && input.lock === this.told.lock && !strays) return Result.failVoid
			this.told.copy(input)
			return Result.succeed({...this.commands.asked(tick), tick})
		})
	}
}

export class Lobby {
	clock: number
	readonly game: Game
	readonly seats: readonly Seat[] = Array.makeBy(FRIENDS, () => new Seat())
	private changes: readonly Change[] = []
	private closed: number
	private readonly control = makeInputs()
	private events: readonly SimEvent[] = []
	private readonly few: Float64Array
	private readonly history = new Journal()
	// What only one phone is told is cut out of this copy.
	private readonly part: Game
	private readonly state: Float64Array

	constructor(game: Game, part: Game) {
		this.game = game
		this.part = part
		this.state = new Float64Array(game.size)
		this.few = new Float64Array(game.size)
		this.clock = game.m.tick
		this.closed = game.m.tick
	}

	// With nobody connected the fight sleeps, but absent friends' leases still run.
	wake(elapsed: number) {
		Array.forEach(this.seats, (seat, slot) => {
			if (seat.expires(this.clock, elapsed)) this.game.free(slot)
		})
	}

	connect(key: string, line: Line) {
		return pipe(
			Array.findFirstIndex(this.seats, seat => seat.key === key),
			Option.orElse(() => Array.findFirstIndex(this.seats, seat => seat.isFree)),
			Option.orElse(() => Array.findFirstIndex(this.seats, seat => seat.idle(this.clock))),
			Option.filter(slot => this.sit(slot, key, line))
		)
	}

	// Whether a place is held, by a line or for somebody who may come back.
	holds(slot: number) {
		return this.seats[slot]?.isFree === false
	}

	// Gives up a place that was only held for somebody to come back to.
	release(slot: number) {
		const seat = this.seats[slot]
		if (Predicate.isUndefined(seat) || Option.isSome(seat.line)) return
		seat.key = ''
		if (this.game.m.on[slot] === 1) this.game.leave(slot)
	}

	private sit(slot: number, key: string, line: Line) {
		const seat = this.seats[slot]
		if (Predicate.isUndefined(seat)) return false
		if (seat.key === key) {
			this.game.resume(slot, {arrives: seat.isAway(this.clock)})
			seat.detach()
		} else {
			if (Option.isSome(seat.line)) seat.close(this.clock)
			seat.key = ''
			if (this.game.m.on[slot] === 1) this.game.leave(slot)
			if (!this.game.join(slot)) return false
			seat.take(key, this.clock)
		}
		seat.open(line, this.clock, this.game.m.tick)
		return true
	}

	disconnect(slot: number, line: Line, how: {readonly lost: boolean}) {
		const seat = this.seats[slot]
		if (Predicate.isUndefined(seat) || !Option.contains(seat.line, line)) return
		seat.close(this.clock)
		if (seat.isFree) this.game.free(slot)
		else this.game.leave(slot)
		for (const other of this.seats) {
			if (other.sight.sees(slot)) Option.map(other.line, watcher => watcher.departed(slot, how))
		}
	}

	// Its copy is not what it should be.
	again(slot: number) {
		this.seats[slot]?.renew()
	}

	// Whether anybody could have sent it.
	hear(slot: number, bytes: Uint8Array) {
		const seat = this.seats[slot]
		const news = seat?.hear(bytes, this.clock, this.game.m.tick) ?? Option.none()
		Option.map(news, asked => {
			this.changes = [...this.changes, ...Array.map(asked, one => ({...one, slot}))]
		})
		return Option.isSome(news)
	}

	private flush() {
		Array.forEach(this.seats, (seat, slot) => {
			Option.map(seat.line, line => {
				this.tell(seat, slot, line)
			})
		})
		this.history.clear()
		this.game.changed = false
		this.closed = this.game.m.tick
		this.events = []
		this.changes = []
	}

	private tell(seat: Seat, slot: number, line: Line) {
		const news = seat.sight.look(this.game, slot)
		if (seat.sight.sees(slot)) {
			const changes = Array.filter(this.changes, change => change.slot !== slot && seat.sight.sees(change.slot))
			if (Array.isReadonlyArrayNonEmpty(changes)) line.send(writeChanges(changes))
			if (this.game.m.tick > Number.max(this.closed, seat.from)) {
				line.send(this.history.packet(this.game.m.tick, seat.sight, seat.from))
			}
		}
		const events = Array.filter(this.events, event => seat.sight.sees(event.source) || seat.sight.sees(event.target))
		if (news || seat.wants(this.clock)) {
			seat.begins(this.clock, this.game.m.tick)
			line.seed(this.cut(seat.sight))
		}
		const marks = news || this.clock % FRAMES === 0
		if (marks || Array.isArrayNonEmpty(events)) {
			line.send(writeFrame(this.game, events, marks ? Option.some(seat.sight) : Option.none()))
		}
	}

	// The game as it stands, with only those one phone replays.
	private cut(sight: Sight) {
		this.history.forget()
		this.game.save(this.state)
		const others = Array.filter(
			Array.range(0, Number.decrement(this.game.v.length)),
			slot => this.game.m.on[slot] === 1 && !sight.sees(slot)
		)
		if (Array.isReadonlyArrayEmpty(others)) return this.state
		this.part.load(this.state)
		for (const slot of others) this.part.hide(slot)
		this.part.save(this.few)
		return this.few
	}

	pulse() {
		this.clock = Number.increment(this.clock)
		Array.forEach(this.seats, (seat, slot) => {
			if (seat.silent(this.clock)) Option.map(seat.line, line => this.disconnect(slot, line, {lost: true}))
			if (seat.expires(this.clock)) this.game.free(slot)
			if ((this.clock + slot * APART) % ANEW === 0) seat.renew()
		})
		forRange(0, CATCH_UP, nth => {
			const step = Number.increment(this.game.m.tick)
			const waits = Array.some(
				this.seats,
				(seat, slot) => this.game.m.on[slot] === 1 && seat.holdsUp(step, this.clock, nth)
			)
			if (step <= this.clock && !waits) this.step(step)
		})
		if (this.clock % BLOCK === 0) this.flush()
	}

	private step(step: number) {
		this.game.encounter()
		if (this.game.changed) this.flush()
		this.history.begin(step)
		Array.forEach(this.seats, (seat, slot) => {
			if (this.game.m.on[slot] !== 1) return
			seat.commands.carry(step)
			this.history.add(slot, step, seat.commands)
			const input = this.control[slot]
			if (Predicate.isNotUndefined(input)) seat.commands.get(step, input)
		})
		this.game.step(
			this.control,
			Option.some(event => {
				if (isTold(event)) this.events = Array.append(this.events, event)
			})
		)
		if (this.events.length > CROWDED) this.flush()
	}
}
