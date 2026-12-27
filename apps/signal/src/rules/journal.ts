// What everybody asked in the steps that are over, and the copy of the game that replays them.
import {Array, Function, Number} from 'effect'

import {Reader, Writer} from './bytes.ts'
import {readGesture, writeGesture} from './commands.ts'
import type {Asked, Commands} from './commands.ts'
import type {Game} from './game.ts'
import type {Sight} from './sight.ts'
import {Vec} from './vector.ts'
import {FRIENDS, Word, gestureOfLock, lockOfGesture, makeInputs, wordOfGesture} from './wire.ts'

// How it marks that a whole gesture follows, or only a new lock.
const WHOLE = 32_768
const LOCKS = 16_384
export const JOURNAL = 4
const UNKNOWN = Array.makeBy(FRIENDS, Function.constant({gesture: -1, stick: -1, to: new Vec()}))

type Entry = Asked & {readonly slot: number; readonly tick: number; readonly turns: boolean}

export class Journal {
	private base = 0
	private before: readonly Asked[] = UNKNOWN
	private entries: readonly Entry[] = []

	// Makes the next one readable without the ones before it.
	forget() {
		this.before = UNKNOWN
	}

	begin(tick: number) {
		if (Array.isReadonlyArrayEmpty(this.entries)) this.base = tick
	}

	// Only what differs from the step before, and every gesture.
	add(slot: number, tick: number, commands: Commands) {
		const asked = commands.asked(tick)
		const before = this.before[slot]
		const turns = lockOfGesture(asked.gesture) !== lockOfGesture(before?.gesture ?? -1)
		if (wordOfGesture(asked.gesture) === Word.None && !turns && asked.stick === before?.stick) return
		this.before = Array.map(this.before, (one, nth) => (nth === slot ? asked : one))
		this.entries = Array.append(this.entries, {...asked, slot, tick, turns})
	}

	// For one phone, only of those it has, and only since it has them.
	packet(tick: number, sight: Sight, since: number) {
		const writer = new Writer(9 + this.entries.length * 20)
		writer.u8(JOURNAL)
		writer.u32(this.base)
		writer.u32(tick)
		for (const entry of this.entries) if (sight.sees(entry.slot) && entry.tick > since) this.write(writer, entry)
		return writer.bytes
	}

	private write(writer: Writer, entry: Entry) {
		const asks = wordOfGesture(entry.gesture) !== Word.None
		const lock = entry.turns ? LOCKS : 0
		writer.u16((asks ? WHOLE : lock) + (entry.tick - this.base) * FRIENDS + entry.slot)
		writer.u16(entry.stick)
		if (asks) writeGesture(writer, entry)
		else if (entry.turns) writer.u8(lockOfGesture(entry.gesture))
	}

	clear() {
		this.entries = []
	}
}

export class Replica {
	readonly control = makeInputs()
	readonly game: Game

	constructor(game: Game) {
		this.game = game
	}

	apply(bytes: Uint8Array) {
		const reader = new Reader(bytes)
		reader.u8()
		const base = reader.u32()
		const end = reader.u32()
		while (!reader.over) {
			const code = reader.u16()
			this.runBefore(base + Math.floor((code % LOCKS) / FRIENDS))
			this.hear(code, reader)
		}
		this.runBefore(Number.increment(end))
	}

	private hear(code: number, reader: Reader) {
		const input = this.control[code % FRIENDS]
		const stick = reader.u16()
		if (code >= WHOLE) {
			const asked = readGesture(reader)
			input?.ask(asked.gesture)
			input?.to.set(asked.to)
		} else if (code >= LOCKS) {
			input?.ask(gestureOfLock(reader.u8()))
		}
		input?.steer(stick)
	}

	private runBefore(end: number) {
		while (this.game.m.tick < Number.decrement(end)) {
			this.game.step(this.control)
			for (const input of this.control) input.done()
		}
	}
}
