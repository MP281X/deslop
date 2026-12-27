// Single-clock authoritative lobby managing 32 friend seats + 4 enemies (lab/net/room.js).
import {Array, Function, MutableRef, Number, Option, Predicate, String, pipe} from 'effect'

import {Journal} from '#rules/journal.ts'
import {forRange} from '#rules/math.ts'
import type {Game, SimEvent} from '#rules/simulation.ts'
import {BLOCK, FRIENDS, HZ, Tape, WAIT, encodeFrame, isNear, makeInputs} from '#rules/wire.ts'
import type {ActorInput, FrameEventSource} from '#rules/wire.ts'

export const LEASE = 20 * HZ
export const FIRST_INPUT_WAIT = 90

export type PacketSink = (bytes: Uint8Array<ArrayBuffer>) => void

export type Seat = {
	echo: number
	expired: number
	from: number
	key: string
	last: number
	limit: number
	lock: number
	send: Option.Option<PacketSink>
	since: number
	tape: Tape
	waiting: boolean
	x: number
	z: number
}

type ChangeRecord = readonly [slot: number, tick: number, stickAndWord: number, extra: number]

export class Lobby {
	after: Option.Option<(step: number) => void> = Option.none()
	audit: Option.Option<(event: SimEvent) => void> = Option.none()
	before: Option.Option<(step: number, control: readonly ActorInput[]) => void> = Option.none()
	clock: number
	closed: number
	readonly control = makeInputs()
	first = 0
	readonly g: Game
	gap: Option.Option<(slot: number, clock: number) => void> = Option.none()
	readonly history = new Journal()
	readonly seats: readonly Seat[] = Array.makeBy(FRIENDS, () => ({
		echo: 0,
		expired: 0,
		from: 0,
		key: '',
		last: 0,
		limit: FIRST_INPUT_WAIT,
		lock: -1,
		send: Option.none(),
		since: 0,
		tape: new Tape(),
		waiting: false,
		x: 0,
		z: 0
	}))

	private changes: readonly ChangeRecord[] = []
	private events: readonly FrameEventSource[] = []

	constructor(game: Game) {
		this.g = game
		this.clock = game.m.tick
		this.closed = game.m.tick
	}

	private readonly onEvent = (event: SimEvent) => {
		const actor = this.g.v[event.source >= 0 ? event.source : event.target]
		const pos = Option.getOrUndefined(event.at)
		this.events = [
			...this.events,
			{
				harm: event.harm,
				m: event.m,
				n: event.n,
				rate: Option.getOrElse(event.rate, Function.constant(1)),
				source: event.source,
				start: pipe(
					event.start,
					Option.orElse(() => event.atTick),
					Option.getOrElse(() => event.tick)
				),
				target: event.target,
				tick: event.tick,
				x: pos?.[0] ?? actor?.x ?? 0,
				z: pos?.[2] ?? actor?.z ?? 0
			}
		]
		Option.map(this.audit, fn => {
			fn(event)
		})
	}

	private findSeat(key: string, preferred: number) {
		const existing = Array.findFirstIndex(this.seats, seat => seat.key === key)
		if (Option.isSome(existing)) return existing
		if (preferred >= 0 && preferred < FRIENDS && String.isEmpty(this.seats[preferred]?.key ?? 'x')) {
			return Option.some(preferred)
		}
		return Array.findFirstIndex(this.seats, seat => String.isEmpty(seat.key))
	}

	connect(key: string, send: PacketSink, preferred = -1) {
		return Option.match(this.findSeat(key, preferred), {
			onNone: Function.constant(-1),
			onSome: open => {
				const seat = this.seats[open]
				if (Predicate.isUndefined(seat)) return -1
				if (seat.key !== key) {
					if (this.g.m.on[open] === 1) this.g.leave(open)
					if (!this.g.join(open)) return -1
					seat.key = key
					seat.tape = new Tape()
					seat.expired = 0
				}
				seat.waiting = true
				seat.send = Option.some(send)
				seat.since = this.clock
				seat.last = this.clock
				seat.echo = this.clock
				seat.x = 0
				seat.z = 0
				seat.lock = -1
				seat.limit = FIRST_INPUT_WAIT
				seat.from = this.g.m.tick
				// oxlint-disable-next-line @deslop/lint/no-native-method-call -- TypedArray.fill is not Array.fill.
				this.history.prev.fill(-1)
				return open
			}
		})
	}

	disconnect(slot: number, send: PacketSink) {
		const seat = this.seats[slot]
		if (Predicate.isUndefined(seat)) return
		if (Option.contains(seat.send, send)) {
			seat.send = Option.none()
			seat.since = this.clock
		}
	}

	hear(slot: number, packet: Uint8Array) {
		const seat = this.seats[slot]
		if (Predicate.isUndefined(seat) || Option.isNone(seat.send)) return false
		return Option.exists(seat.tape.hear(packet, this.clock, this.g.m.tick), accepted => {
			if (!accepted) return true
			seat.last = Number.increment(this.clock)
			seat.waiting = true
			seat.limit = WAIT

			const block = seat.tape.block
			const end = block.getUint32(1)
			const count = Number.min(WAIT, end)
			const input = this.control[slot]
			if (Predicate.isNotUndefined(input)) {
				const start = Number.max(Number.increment(end) - count, Number.increment(seat.echo))
				forRange(start, Number.increment(end), tick => {
					if (!seat.tape.get(tick, input)) return
					if (
						input.word !== 0 ||
						input.lock !== seat.lock ||
						(tick % 6 === 0 && (input.x !== seat.x || input.z !== seat.z))
					) {
						const offset = 5 + (Number.decrement(tick + count) - end) * 6
						this.changes = [...this.changes, [slot, tick, block.getUint32(offset), block.getUint16(offset + 4)]]
						seat.x = input.x
						seat.z = input.z
						seat.lock = input.lock
					}
				})
			}
			seat.echo = end
			return true
		})
	}

	flush() {
		const changes = this.changes
		forRange(0, FRIENDS, viewer => {
			const seat = this.seats[viewer]
			if (Predicate.isUndefined(seat)) return
			Option.map(seat.send, send => {
				const self = this.g.v[viewer]
				if (Array.isReadonlyArrayNonEmpty(changes) && Predicate.isNotUndefined(self)) {
					const buffer = new ArrayBuffer(Number.increment(changes.length * 11))
					const view = new DataView(buffer)
					view.setUint8(0, 3)
					const cursor = MutableRef.make(1)
					for (const change of changes) {
						const slot = change[0]
						const other = this.g.v[slot]
						if (slot !== viewer && Predicate.isNotUndefined(other) && isNear(self, other)) {
							view.setUint8(cursor.current, slot)
							view.setUint32(Number.increment(cursor.current), change[1])
							view.setUint32(cursor.current + 5, change[2])
							view.setUint16(cursor.current + 9, change[3])
							cursor.current += 11
						}
					}
					if (cursor.current > 1) send(new Uint8Array(buffer, 0, cursor.current))
				}
				if (this.g.m.tick > Number.max(this.closed, seat.from)) {
					send(this.history.packet(this.g, viewer, seat.from))
				}
				if (this.clock % 15 === 0 || Array.isReadonlyArrayNonEmpty(this.events)) {
					send(
						encodeFrame({
							clock: this.clock,
							events: this.events,
							first: this.first,
							slot: viewer,
							source: {
								held: this.g.held,
								helper: this.g.helper,
								names: this.g.m.names,
								tick: this.g.m.tick,
								views: this.g.v
							}
						})
					)
				}
			})
		})
		this.history.clear()
		this.closed = this.g.m.tick
		this.first += this.events.length
		this.events = []
		this.changes = []
	}

	pulse() {
		const game = this.g
		this.clock = Number.increment(this.clock)
		const now = this.clock

		forRange(0, FRIENDS, slot => {
			const seat = this.seats[slot]
			if (Predicate.isUndefined(seat) || String.isEmpty(seat.key)) return
			if (seat.waiting && now - seat.last >= seat.limit) {
				seat.waiting = false
				seat.expired = Number.increment(seat.expired)
				Option.map(this.gap, fn => {
					fn(slot, now)
				})
			}
			if (Option.isNone(seat.send) && now - seat.since > LEASE) {
				game.leave(slot)
				seat.key = ''
				seat.echo = 0
				seat.x = 0
				seat.z = 0
			}
		})

		const stopped = MutableRef.make(false)
		forRange(0, 6, () => {
			if (stopped.current || game.m.tick >= now) return
			const step = Number.increment(game.m.tick)
			const ready = MutableRef.make(true)
			forRange(0, FRIENDS, slot => {
				if (!ready.current || game.m.on[slot] !== 1) return
				const seat = this.seats[slot]
				const input = this.control[slot]
				if (Predicate.isUndefined(seat) || Predicate.isUndefined(input)) return
				if (!seat.tape.get(step, input) && seat.waiting && step > seat.since && step > seat.tape.last) {
					ready.current = false
				}
			})
			if (!ready.current) {
				stopped.current = true
				return
			}
			this.history.begin(step)
			forRange(0, FRIENDS, slot => {
				const seat = this.seats[slot]
				if (game.m.on[slot] === 1 && Predicate.isNotUndefined(seat)) this.history.add(slot, step, seat.tape)
			})
			Option.map(this.before, fn => {
				fn(step, this.control)
			})
			game.step(this.control, Option.some(this.onEvent))
			Option.map(this.after, fn => {
				fn(step)
			})
			if (this.events.length > 96) this.flush()
		})

		if (now % BLOCK === 0) this.flush()
	}
}
