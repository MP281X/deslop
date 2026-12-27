// Closed-step input journal and deterministic client replica (lab/net/journal.js).
import {MutableRef, Number, Option, Predicate} from 'effect'

import {forRange} from './math.ts'
import type {Game, SimEvent} from './simulation.ts'
import {FRIENDS, isNear, makeInputs, readCommand} from './wire.ts'
import type {ActorInput, Tape} from './wire.ts'

export class Journal {
	base = 0
	count = 0
	// oxlint-disable-next-line @deslop/lint/no-native-method-call -- TypedArray.fill is not Array.fill.
	readonly prev = new Int32Array(FRIENDS).fill(-1)
	readonly storage = new DataView(new ArrayBuffer(512 * FRIENDS * 9))

	begin(tick: number) {
		if (this.count === 0) this.base = tick
	}

	add(slot: number, tick: number, tape: Tape) {
		const ringSlot = tick % tape.tag.length
		const have = tape.tag[ringSlot] === tick
		const pair = have ? tape.data.getUint16(ringSlot * 6) : 0
		const flags = have ? tape.data.getUint8(ringSlot * 6 + 2) : 0
		// oxlint-disable-next-line eslint/no-bitwise -- High nibble holds enemy lock slot.
		const lock = flags >> 4
		// oxlint-disable-next-line eslint/no-bitwise -- Combine stick pair and lock nibble into one change key.
		const stick = pair | (lock << 16)
		// oxlint-disable-next-line eslint/no-bitwise -- Low nibble holds gesture word.
		const word = flags & 15
		const prevStick = this.prev[slot] ?? -1
		if (word === 0 && stick === prevStick) return
		const offset = this.count * 9
		if (tick - this.base >= 512 || offset + 9 > this.storage.byteLength) return
		// oxlint-disable-next-line eslint/no-bitwise -- Compare lock nibble across steps.
		const lockChanged = lock !== prevStick >> 16
		this.prev[slot] = stick
		this.storage.setUint16(offset, tick - this.base)
		// oxlint-disable-next-line eslint/no-bitwise -- Bit 6 marks a lock-slot change.
		this.storage.setUint8(offset + 2, slot | (lockChanged ? 64 : 0))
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
				// oxlint-disable-next-line eslint/no-bitwise -- Low 5 bits encode friend slot 0..31.
				const slot = code & 31
				const actor = game.v[slot]
				if (Predicate.isUndefined(actor) || !isNear(self, actor)) return
				const delta = this.storage.getUint16(offset)
				if (this.base + delta <= since) return
				// oxlint-disable-next-line eslint/no-bitwise -- Low nibble is gesture word.
				const edge = this.storage.getUint8(offset + 5) & 15
				// oxlint-disable-next-line eslint/no-bitwise -- Bit 6 flags a lock-slot change.
				const lockBit = (code & 64) === 0 ? 0 : 16_384
				// Bit 15 marks full word payload; bit 14 marks lock change.
				const extra = edge === 0 ? lockBit : 32_768
				// oxlint-disable-next-line eslint/no-bitwise -- Pack flags, tick delta and slot into 16 bits.
				view.setUint16(cursor.current, extra | (delta << 5) | slot)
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
	// oxlint-disable-next-line eslint/no-bitwise -- Low 5 bits store friend slot 0..31.
	const input = options.control[options.code & 31]
	options.tmp.setUint16(0, options.view.getUint16(options.cursor + 2))
	const nextCursor = MutableRef.make(options.cursor + 4)
	options.tmp.setUint32(2, 0)
	// oxlint-disable-next-line eslint/no-bitwise -- Bit 15 marks full 32-bit word payload.
	if ((options.code & 32_768) === 0) {
		const fallbackLock =
			Predicate.isNotUndefined(input) && input.lock >= FRIENDS ? Number.increment(input.lock - FRIENDS) : 0
		// oxlint-disable-next-line eslint/no-bitwise -- Bit 14 marks an explicit lock-slot byte.
		const hasLock = (options.code & 16_384) !== 0
		// oxlint-disable-next-line eslint/no-bitwise -- Shift fallback lock into high nibble.
		const lockByte = hasLock ? options.view.getUint8(nextCursor.current) : fallbackLock << 4
		if (hasLock) MutableRef.increment(nextCursor)
		options.tmp.setUint8(2, lockByte)
	} else {
		options.tmp.setUint32(2, options.view.getUint32(nextCursor.current))
		nextCursor.current += 4
	}
	if (Predicate.isNotUndefined(input)) readCommand({offset: 0, out: input, view: options.tmp})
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
			while (
				cursor.current + 4 <= stop &&
				// oxlint-disable-next-line eslint/no-bitwise -- Bits 5..13 store tick delta from base.
				base + ((view.getUint16(cursor.current) & 16_383) >> 5) <= tick
			) {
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
