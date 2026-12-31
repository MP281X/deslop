// The one world everybody is in: it has a single clock, and a step that is over is over.
import {Array, Hash, Match, MutableHashMap, Number, Option, Predicate, Result, String, pipe} from 'effect'

import {LobbyVisitor} from './contract.ts'
import type {AdminAction} from './contract.ts'

import {Commands, writeChanges} from '#rules/commands.ts'
import type {Change} from '#rules/commands.ts'
import type {SimEvent} from '#rules/events.ts'
import {isTold, writeFrame} from '#rules/frame.ts'
import {AID} from '#rules/game.ts'
import type {Game} from '#rules/game.ts'
import {Journal} from '#rules/journal.ts'
import type {SpawnPoint} from '#rules/land.ts'
import {forRange} from '#rules/math.ts'
import {cleanName, pickName} from '#rules/names.ts'
import {Sight} from '#rules/sight.ts'
import {ACTORS, ActorInput, BLOCK, FRIENDS, HZ, WAIT, Word, makeInputs} from '#rules/wire.ts'

// A step late, at most this many are made up for at once.
const CATCH_UP = 6
// Steps between two pictures of how all stand.
const FRAMES = 15
// How many things may happen before they are told at once.
const CROWDED = 96
// Most departing players remembered at once.
const KEPT = 64
// Pieces of land a pulse surveys for each player: faster than anybody runs into new country.
const PIECES = 3
// Lease in ticks after the last line goes away.
const LEASE = 20 * HZ
// Longer gone, somebody arrives anew.
const ABSENT = 3 * HZ
// Ticks to remember a departing player's world spot for smooth return across backgrounding (10 minutes).
const REMEMBER = 10 * 60 * HZ

type Remembered = {
	readonly at: SpawnPoint
	readonly calm: SpawnPoint
	readonly colour: number
	expiresAt: number
	readonly name: string
	readonly wanted: string
}

// How one phone is reached. The state is borrowed: it has to be packed at once.
export type Line = {
	readonly departed: (slot: number, how: {readonly lost: boolean}) => void
	readonly end: () => void
	readonly names: (entries: readonly LobbyVisitor[]) => void
	readonly seals: (keys: readonly number[]) => void
	readonly seed: (state: Float64Array) => void
	readonly send: (bytes: Uint8Array<ArrayBuffer>) => void
}

export class Seat {
	commands = new Commands()
	key = ''
	name = ''
	namesDirty = false
	played = false
	sealsDirty = false
	visit = 0
	// The name it asked for, which another seat may have.
	wanted = ''
	line: Option.Option<Line> = Option.none()
	readonly sight = new Sight()
	// The last step it has, and the first in which it may have the state again.
	from = 0
	private again = false
	private notBefore = 0
	// When it was last heard and active.
	private last = 0
	private active = 0
	since = 0
	// What the others were last told it asks.
	private echoed = 0
	private readonly told = new ActorInput()

	get isFree() {
		return String.isEmpty(this.key)
	}

	take(key: string, clock: number) {
		this.commands = new Commands()
		this.active = clock
		this.key = key
		this.name = ''
		this.played = false
	}

	open(line: Line, clock: number, tick: number) {
		this.line = Option.some(line)
		this.commands.reopen(tick)
		this.sight.forget()
		this.told.clear()
		this.since = clock
		this.last = clock
		this.echoed = clock
		this.from = tick
		this.notBefore = 0
		this.again = true
		this.namesDirty = true
		this.sealsDirty = false
	}

	// Ending the stream can synchronously call disconnect with this same line.
	detach() {
		const old = this.line
		this.line = Option.none()
		Option.map(old, line => line.end())
	}

	close(clock: number, tick: number) {
		this.detach()
		this.commands.reopen(tick)
		if (!this.played) {
			this.key = ''
			this.name = ''
		}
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

	forceRenew() {
		this.again = true
		this.notBefore = 0
	}

	takeNamesDirty() {
		if (!this.namesDirty) return false
		this.namesDirty = false
		return true
	}

	takeSealsDirty() {
		if (!this.sealsDirty) return false
		this.sealsDirty = false
		return true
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

	// Even a still phone sends a packet every three steps. Keep a short page freeze seated while still dropping dead radios.
	silent(clock: number) {
		return Option.isSome(this.line) && clock - this.last > 3 * HZ
	}

	// Free again when nobody came back in time.
	expires(clock: number, elapsed = 0) {
		this.since -= elapsed
		this.active -= elapsed
		if (String.isEmpty(this.key) || Option.isSome(this.line) || clock - this.since <= LEASE) return false
		this.key = ''
		this.name = ''
		return true
	}

	// None for what nobody could have sent, else what the others have to know.
	hear(bytes: Uint8Array, clock: number, settled: number) {
		return Option.map(this.commands.hear(bytes, clock, settled), isNew => {
			if (!isNew) return []
			this.last = Number.increment(clock)
			return this.news(clock)
		})
	}

	playedAt(clock: number) {
		this.played = true
		this.active = clock
	}

	private news(clock: number) {
		const first = Number.increment(Number.max(this.commands.last - WAIT, this.echoed))
		this.echoed = Number.max(this.echoed, this.commands.last)
		const input = new ActorInput()
		return Array.filterMap(Array.range(first, this.commands.last), tick => {
			if (!this.commands.get(tick, input)) return Result.failVoid
			// A stream of neutral sticks and automatic locks keeps time, not a seat.
			if (input.word !== Word.None || input.x !== 0 || input.z !== 0) {
				this.playedAt(clock)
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
	private sealCount: number
	private visits = 0
	// What only one phone is told is cut out of this copy.
	private readonly part: Game
	private readonly remembered = MutableHashMap.empty<string, Remembered>()
	private readonly state: Float64Array

	constructor(game: Game, part: Game) {
		this.game = game
		this.part = part
		this.sealCount = game.seals().length
		this.state = new Float64Array(game.size)
		this.few = new Float64Array(game.size)
		this.clock = game.m.tick
		this.closed = game.m.tick
	}

	// With nobody connected the fight sleeps, but absent friends' leases still run.
	wake(elapsed: number) {
		Array.forEach(this.seats, (seat, slot) => {
			if (seat.expires(this.clock, elapsed)) {
				this.game.free(slot)
				this.dirtyNames()
			}
		})
		for (const entry of this.remembered) {
			entry[1].expiresAt -= elapsed
			if (entry[1].expiresAt <= this.clock) MutableHashMap.remove(this.remembered, entry[0])
		}
	}

	private remember(slot: number, seat: Seat) {
		if (String.isEmpty(seat.key)) return
		const view = this.game.v[slot]
		if (view?.on !== true) return
		const spot: SpawnPoint = {x: view.x, y: view.y, yaw: view.yaw, z: view.z}
		const friend = this.game.friends[slot]
		const calm = friend?.calm ?? spot
		MutableHashMap.set(this.remembered, seat.key, {
			at: view.dead ? calm : spot,
			calm,
			colour: friend?.colour ?? -1,
			expiresAt: this.clock + REMEMBER,
			name: seat.name,
			wanted: seat.wanted
		})
		if (MutableHashMap.size(this.remembered) <= KEPT) return
		const oldest = Array.reduce(Array.fromIterable(this.remembered), {expiresAt: Infinity, key: ''}, (best, entry) => {
			if (entry[1].expiresAt <= this.clock) {
				MutableHashMap.remove(this.remembered, entry[0])
				return best
			}
			return entry[1].expiresAt < best.expiresAt ? {expiresAt: entry[1].expiresAt, key: entry[0]} : best
		})
		if (MutableHashMap.size(this.remembered) > KEPT && String.isNonEmpty(oldest.key)) {
			MutableHashMap.remove(this.remembered, oldest.key)
		}
	}

	connect(key: string, line: Line, requestedName = '') {
		const assigned = pipe(
			Array.findFirstIndex(this.seats, seat => seat.key === key),
			Option.orElse(() => Array.findFirstIndex(this.seats, seat => seat.isFree)),
			Option.orElse(() => Array.findFirstIndex(this.seats, seat => seat.idle(this.clock))),
			Option.filter(slot => this.sit(slot, key, line))
		)
		Option.map(assigned, slot => {
			const seat = this.seats[slot]
			if (Predicate.isUndefined(seat)) return
			this.visits = Number.increment(this.visits)
			seat.visit = this.visits
			this.call(slot, String.isNonEmpty(requestedName) ? requestedName : seat.name)
		})
		return assigned
	}

	rename(slot: number, requested: string) {
		const seat = this.seats[slot]
		if (Predicate.isUndefined(seat) || seat.isFree) return ''
		if (Option.isNone(cleanName(requested))) {
			if (Option.isSome(seat.line)) seat.namesDirty = true
			return seat.name
		}
		this.call(slot, requested)
		return seat.name
	}

	// The same key gets the same stand-in, even after its seat was given up or the server began anew.
	private call(slot: number, wanted: string) {
		const seat = this.seats[slot]
		if (Predicate.isUndefined(seat)) return
		const standIn = seat.wanted === wanted ? seat.name : ''
		seat.name = pickName(wanted, this.takenNames(slot), Hash.string(seat.key), standIn)
		seat.wanted = wanted
		this.dirtyNames()
	}

	private takenNames(except: number) {
		return Array.filterMap(this.seats, (seat, slot) =>
			slot !== except && !seat.isFree && String.isNonEmpty(seat.name) ? Result.succeed(seat.name) : Result.failVoid
		)
	}

	private named() {
		return Array.filterMap(this.seats, (seat, slot) =>
			Option.isSome(seat.line)
				? Result.succeed(LobbyVisitor.make({name: seat.name, slot, visit: seat.visit}))
				: Result.failVoid
		)
	}

	private dirtyNames() {
		for (const seat of this.seats) {
			if (Option.isSome(seat.line)) seat.namesDirty = true
		}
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
		seat.name = ''
		if (this.game.m.on[slot] === 1) this.game.leave(slot)
		this.dirtyNames()
	}

	private sit(slot: number, key: string, line: Line) {
		const seat = this.seats[slot]
		if (Predicate.isUndefined(seat)) return false
		if (seat.key === key) {
			MutableHashMap.remove(this.remembered, key)
			this.game.resume(slot, {arrives: seat.isAway(this.clock)})
			seat.detach()
		} else {
			if (Option.isSome(seat.line)) {
				if (seat.played) this.remember(slot, seat)
				seat.close(this.clock, this.game.m.tick)
			}
			seat.key = ''
			if (this.game.m.on[slot] === 1) this.game.leave(slot)
			const saved = pipe(
				this.remembered,
				MutableHashMap.get(key),
				Option.filter(entry => entry.expiresAt > this.clock)
			)
			MutableHashMap.remove(this.remembered, key)
			if (
				!Option.match(saved, {
					onNone: () => {
						if (!this.game.arrive(slot, Hash.string(key))) return false
						seat.take(key, this.clock)
						return true
					},
					onSome: entry => {
						if (!this.game.rejoin(slot, entry)) return false
						seat.take(key, this.clock)
						seat.played = true
						seat.name = entry.name
						seat.wanted = entry.wanted
						return true
					}
				})
			) {
				return false
			}
		}
		seat.open(line, this.clock, this.game.m.tick)
		return true
	}

	disconnect(slot: number, line: Line, how: {readonly lost: boolean}) {
		const seat = this.seats[slot]
		if (Predicate.isUndefined(seat) || !Option.contains(seat.line, line)) return
		if (seat.played) this.remember(slot, seat)
		seat.close(this.clock, this.game.m.tick)
		this.dirtyNames()
		if (seat.isFree) {
			this.game.free(slot)
		} else {
			this.game.leave(slot)
		}
		for (const other of this.seats) {
			if (other.sight.sees(slot)) Option.map(other.line, watcher => watcher.departed(slot, how))
		}
	}

	// Its copy is not what it should be.
	again(slot: number) {
		this.seats[slot]?.renew()
	}

	// Resolve against the live line, not the lease, name or a reused slot. No yield
	// between looking up the destination, testing the ground and moving the caller.
	meet(slot: number, visit: number) {
		const seat = this.seats[slot]
		if (Predicate.isUndefined(seat) || Option.isNone(seat.line)) return 'offline'
		const target = Option.getOrUndefined(
			Array.findFirstIndex(this.seats, other => other.visit === visit && Option.isSome(other.line))
		)
		if (Predicate.isUndefined(target) || target === slot) return 'gone'
		if (!this.game.meet(slot, target)) return 'blocked'
		// Travel is play even if neither stick has moved before backgrounding.
		seat.playedAt(this.clock)
		this.flush()
		return 'arrived'
	}

	travel(slot: number, shrine: number) {
		const seat = this.seats[slot]
		if (Predicate.isUndefined(seat) || Option.isNone(seat.line)) return 'offline'
		const site = Option.getOrUndefined(this.game.land.country)?.site(shrine)
		if (site?.kind !== 'shrine' || !this.game.cleared(shrine)) return 'gone'
		if (!this.game.travel(slot, shrine)) return 'blocked'
		seat.playedAt(this.clock)
		this.flush()
		return 'arrived'
	}

	// Admin-only world actions in the live shared world, synced immediately to every connected seat.
	admin(slot: number, action: AdminAction) {
		Match.valueTags(action, {
			Clear: () => {
				for (const foeSlot of Array.range(FRIENDS, Number.decrement(ACTORS))) {
					if (this.game.m.on[foeSlot] === 1) this.game.leave(foeSlot)
				}
			},
			NoDeath: input => {
				Option.map(this.game.m.fighter(slot), me => {
					if (input.on && me.dead) {
						this.game.m.raise(
							slot,
							me.full,
							Option.some({x: me.place.x, y: me.place.y, yaw: me.yaw, z: me.place.z}),
							AID.immune
						)
						this.game.friends[slot]?.stand()
					}
					if (input.on) me.spend(me.hp - me.full)
					me.keepAlive(input.on ? 1 : -Infinity)
				})
			},
			Spawn: input => {
				this.game.spawnAhead(slot, input.kind)
			},
			Stance: input => {
				this.game.m.manner = input.manner
			},
			Teleport: input => {
				const spot = this.game.land.places[input.place]?.spot
				if (Predicate.isUndefined(spot)) return
				const undying = Option.exists(this.game.m.fighter(slot), me => me.least > 0)
				const placed = this.game.place(spot, slot, {max: 8, min: 0})
				if (Option.isNone(placed)) return
				this.game.m.raise(slot, 100, placed, AID.immune)
				this.game.friends[slot]?.stand()
				Option.map(this.game.m.fighter(slot), me => {
					me.keepAlive(undying ? 1 : -Infinity)
				})
			},
			Weather: input => {
				this.game.sky[input.field] = input.value
			}
		})
		this.game.read()
		for (const seat of this.seats) {
			if (Option.isSome(seat.line)) seat.forceRenew()
		}
		this.flush()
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
		if (seat.takeNamesDirty()) line.names(this.named())
		if (seat.takeSealsDirty()) line.seals(this.game.seals())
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
			if (seat.expires(this.clock)) {
				this.game.free(slot)
				this.dirtyNames()
			}
		})
		forRange(0, CATCH_UP, () => {
			const step = Number.increment(this.game.m.tick)
			if (step <= this.clock) this.step(step)
		})
		this.scout()
		if (this.clock % BLOCK === 0) this.flush()
	}

	// The land ahead of everybody who plays is surveyed in small pieces, never at the step that first treads on it.
	private scout() {
		const playing = Array.getSomes(
			Array.map(this.seats, (_seat, slot) => (this.game.m.on[slot] === 1 ? this.game.m.fighter(slot) : Option.none()))
		)
		Option.map(this.game.land.country, country => {
			for (const one of playing) {
				forRange(0, PIECES, () => {
					country.scout(one.place.x, one.place.z)
				})
			}
		})
	}

	private syncSeals() {
		const count = this.game.seals().length
		if (count === this.sealCount) return false
		this.sealCount = count
		for (const seat of this.seats) {
			if (Option.isSome(seat.line)) seat.sealsDirty = true
		}
		return true
	}

	private step(step: number) {
		this.game.encounter()
		if (this.syncSeals() || this.game.changed) this.flush()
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
