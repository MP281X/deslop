// Closed-step input journal and deterministic client replica (lab/net/journal.js).
import {Array, Function, MutableRef, Number, Option, Predicate} from 'effect'

import {forRange} from './math.ts'
import type {Game, SimEvent} from './simulation.ts'
import {FRIENDS, isNear, makeInputs} from './wire.ts'
import type {ActorInput, Tape} from './wire.ts'

const NOTHING = Int32Array.from(Array.makeBy(FRIENDS, Function.constant(-1)))

export class Journal {
	base = 0
	count = 0
	// The stick and lock last written for each friend, -1 when nothing was.
	private readonly prev = new Int32Array(FRIENDS)
	readonly storage = new DataView(new ArrayBuffer(512 * FRIENDS * 9))

	constructor() {
		this.forget()
	}

	// Makes the next journal readable without the ones before it.
	forget() {
		this.prev.set(NOTHING)
	}

	begin(tick: number) {
		if (this.count === 0) this.base = tick
	}

	add(slot: number, tick: number, tape: Tape) {
		const ringSlot = tick % tape.tag.length
		const have = tape.tag[ringSlot] === tick
		const pair = have ? tape.data.getUint16(ringSlot * 6) : 0
		const flags = have ? tape.data.getUint8(ringSlot * 6 + 2) : 0
		const lock = Math.floor(flags / 16)
		const stick = pair + lock * 65_536
		const word = flags % 16
		const prevStick = this.prev[slot] ?? -1
		if (word === 0 && stick === prevStick) return
		const offset = this.count * 9
		if (tick - this.base >= 512 || offset + 9 > this.storage.byteLength) return
		const lockChanged = lock !== Math.floor(prevStick / 65_536)
		this.prev[slot] = stick
		this.storage.setUint16(offset, tick - this.base)
		this.storage.setUint8(offset + 2, slot + (lockChanged ? 64 : 0))
		this.storage.setUint16(offset + 3, pair)
		this.storage.setUint32(offset + 5, flags === 0 ? 0 : tape.data.getUint32(ringSlot * 6 + 2))
		this.count = Number.increment(this.count)
	}

	packet(game: Game, viewerSlot: number, since: number) {
		const buffer = new ArrayBuffer(9 + this.count * 9)
		const view = new DataView(buffer)
		view.setUint8(0, 4)
		view.setUint32(1, this.base)
		view.setUint32(5, game.m.tick)
		const cursor = MutableRef.make(9)
		const self = game.v[viewerSlot]
		if (Predicate.isNotUndefined(self)) {
			forRange(0, this.count, index => {
				const offset = index * 9
				const code = this.storage.getUint8(offset + 2)
				const slot = code % 32
				const actor = game.v[slot]
				if (Predicate.isUndefined(actor) || !isNear(self, actor)) return
				const delta = this.storage.getUint16(offset)
				if (this.base + delta <= since) return
				const edge = this.storage.getUint8(offset + 5) % 16
				const lockBit = code >= 64 ? 16_384 : 0
				// Bit 15 marks full word payload; bit 14 marks lock change.
				const extra = edge === 0 ? lockBit : 32_768
				view.setUint16(cursor.current, extra + delta * 32 + slot)
				view.setUint16(cursor.current + 2, this.storage.getUint16(offset + 3))
				cursor.current += 4
				if (edge !== 0) {
					view.setUint32(cursor.current, this.storage.getUint32(offset + 5))
					cursor.current += 4
				} else if (extra !== 0) {
					view.setUint8(cursor.current, this.storage.getUint8(offset + 5))
					MutableRef.increment(cursor)
				}
			})
		}
		return new Uint8Array(buffer, 0, cursor.current)
	}

	clear() {
		this.count = 0
	}
}

function decodeJournalCommand(options: {
	readonly code: number
	readonly control: readonly ActorInput[]
	readonly cursor: number
	readonly tmp: DataView
	readonly view: DataView
}) {
	const input = options.control[options.code % 32]
	options.tmp.setUint16(0, options.view.getUint16(options.cursor + 2))
	const nextCursor = MutableRef.make(options.cursor + 4)
	options.tmp.setUint32(2, 0)
	if (options.code < 32_768) {
		const fallbackLock =
			Predicate.isNotUndefined(input) && input.lock >= FRIENDS ? Number.increment(input.lock - FRIENDS) : 0
		const hasLock = options.code >= 16_384
		const lockByte = hasLock ? options.view.getUint8(nextCursor.current) : fallbackLock * 16
		if (hasLock) MutableRef.increment(nextCursor)
		options.tmp.setUint8(2, lockByte)
	} else {
		options.tmp.setUint32(2, options.view.getUint32(nextCursor.current))
		nextCursor.current += 4
	}
	if (Predicate.isNotUndefined(input)) input.read(options.tmp, 0)
	return nextCursor.current
}

export class Replica {
	audit: Option.Option<(event: SimEvent) => void> = Option.none()
	readonly control = makeInputs()
	readonly g: Game
	private readonly tmp = new DataView(new ArrayBuffer(6))

	constructor(game: Game) {
		this.g = game
	}

	apply(bytes: Uint8Array) {
		if (bytes.byteLength < 9) return
		const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
		const base = view.getUint32(1)
		const end = view.getUint32(5)
		const stop = bytes.byteLength
		const cursor = MutableRef.make(9)
		forRange(Number.increment(this.g.m.tick), Number.increment(end), tick => {
			while (cursor.current + 4 <= stop && base + Math.floor((view.getUint16(cursor.current) % 16_384) / 32) <= tick) {
				cursor.current = decodeJournalCommand({
					code: view.getUint16(cursor.current),
					control: this.control,
					cursor: cursor.current,
					tmp: this.tmp,
					view
				})
			}
			this.g.step(this.control, this.audit)
			for (const entry of this.control) entry.word = 0
		})
	}
}
