// What one friend asked, step by step, and how it travels.
import {Array, Function, Number, Option} from 'effect'

import {Reader, Writer} from './bytes.ts'
import {isFiniteNumber, u32} from './math.ts'
import {Vec} from './vector.ts'
import {HZ, WAIT, Word, gestureOfLock, hooksRoof, isGesture, lockOfGesture, wordOfGesture} from './wire.ts'
import type {ActorInput} from './wire.ts'

// What a packet of a phone begins with.
const KIND = 1
// Marks in the lock's place that a whole gesture follows.
const WHOLE = 5
// Steps that are remembered: twenty seconds.
const KEPT = 2400
// Bytes of the longest gesture, a hook onto a roof.
const GESTURE = 16
const NOTHING: Asked = {gesture: 0, stick: 0, to: new Vec()}
const LONGEST = 5 + WAIT * (3 + GESTURE)
// How far ahead of the server's clock a phone may be.
const AHEAD = HZ / 2

export const CHANGES = 3

// Where a hook is to bring him counts only with a roof.
export type Asked = {readonly gesture: number; readonly stick: number; readonly to: Vec}

export function writeGesture(writer: Writer, asked: Asked) {
	writer.u32(asked.gesture)
	if (!hooksRoof(asked.gesture)) return
	writer.f32(asked.to.x)
	writer.f32(asked.to.y)
	writer.f32(asked.to.z)
}

export function readGesture(reader: Reader) {
	const gesture = reader.u32()
	return {gesture, to: hooksRoof(gesture) ? new Vec(reader.f32(), reader.f32(), reader.f32()) : NOTHING.to}
}

// A step is written once, however often it arrives, and in any order.
export class Commands {
	last = 0
	// Defences that came after their step was over.
	refused = 0
	private readonly gestures = new Uint32Array(KEPT)
	heard = 0
	private past = 0
	private lateStick = 0
	private until = 0

	private readonly sticks = new Uint16Array(KEPT)
	private readonly tags = new Uint32Array(KEPT)
	private readonly tos: Vec[] = Array.makeBy(KEPT, Function.constant(NOTHING.to))

	// A held stick can still move him on the next open steps. Never replay a
	// press or a defence, displace a timely input, or extend a stale packet.
	carry(tick: number) {
		if (tick <= this.until && !this.has(tick)) this.put(tick, {...NOTHING, stick: this.lateStick})
	}

	has(tick: number) {
		return tick > 0 && this.tags[tick % KEPT] === tick
	}

	asked(tick: number) {
		if (!this.has(tick)) return NOTHING
		return {
			gesture: u32(this.gestures, tick % KEPT),
			stick: this.sticks[tick % KEPT] ?? 0,
			to: this.tos[tick % KEPT] ?? NOTHING.to
		}
	}

	put(tick: number, asked: Asked) {
		this.gestures[tick % KEPT] = asked.gesture
		this.sticks[tick % KEPT] = asked.stick
		this.tos[tick % KEPT] = hooksRoof(asked.gesture) ? new Vec().set(asked.to) : NOTHING.to
		this.tags[tick % KEPT] = tick
		this.last = Number.max(this.last, tick)
	}

	get(tick: number, out: ActorInput) {
		const asked = this.asked(tick)
		out.steer(asked.stick)
		out.ask(asked.gesture)
		out.to.set(asked.to)
		return this.has(tick)
	}

	// The last quarter of a second, only where something changed: a gap on one connection cannot swallow a cut.
	packet(end: number) {
		const writer = new Writer(LONGEST)
		const before = {lock: 0, stick: -1}
		writer.u8(KIND)
		writer.u32(end)
		const count = Number.min(WAIT, end)
		for (const nth of Array.range(0, Number.decrement(count))) {
			const asked = this.asked(Number.increment(end - count + nth))
			const lock = lockOfGesture(asked.gesture)
			const asks = wordOfGesture(asked.gesture) !== Word.None
			if (asks || asked.stick !== before.stick || lock !== before.lock) {
				writer.u8(nth + (asks ? WHOLE : lock) * 32)
				writer.u16(asked.stick)
				if (asks) writeGesture(writer, asked)
				before.lock = lock
				before.stick = asked.stick
			}
		}
		return writer.bytes
	}

	// None when nobody could have sent it, else whether it brought anything new.
	hear(bytes: Uint8Array, clock: number, settled: number) {
		if (bytes.byteLength > LONGEST) return Option.none<boolean>()
		const reader = new Reader(bytes)
		const kind = reader.u8()
		const end = reader.u32()
		if (reader.broken || reader.over) return Option.none<boolean>()
		if (kind !== KIND || end > clock + AHEAD || end <= this.heard) return Option.some(false)
		return this.take(reader, end, settled)
	}

	private take(reader: Reader, end: number, settled: number) {
		const now = {lock: 0, stick: 0}
		const count = Number.min(WAIT, end)
		const steps = Array.makeBy(count, nth => {
			if (reader.over || reader.peek % 32 !== nth) {
				return {gesture: gestureOfLock(now.lock), stick: now.stick, to: NOTHING.to}
			}
			const edge = Math.floor(reader.u8() / 32)
			now.stick = reader.u16()
			const asked = edge === WHOLE ? readGesture(reader) : {gesture: gestureOfLock(edge), to: NOTHING.to}
			now.lock = lockOfGesture(asked.gesture)
			return {...asked, stick: now.stick}
		})
		const isPossible = Array.every(
			steps,
			asked => isGesture(asked.gesture) && isFiniteNumber(asked.to.x + asked.to.y + asked.to.z)
		)
		if (!reader.complete || !isPossible) return Option.none<boolean>()
		if (end <= settled && settled - end < WAIT) {
			this.lateStick = now.stick
			this.until = settled + Number.min(end - this.heard, WAIT - (settled - end))
		} else {
			this.until = 0
		}
		this.heard = end
		Array.forEach(steps, (asked, nth) => {
			this.settle(Number.increment(end - count + nth), asked, settled)
		})
		return Option.some(true)
	}

	private settle(tick: number, asked: Asked, settled: number) {
		if (tick <= this.past || this.has(tick)) return
		if (tick > settled) {
			this.put(tick, asked)
			return
		}
		const word = wordOfGesture(asked.gesture)
		if (word === Word.Parry || word === Word.Guard || word === Word.Dodge) this.refused = Number.increment(this.refused)
		this.past = tick
	}
}

export type Change = Asked & {readonly slot: number; readonly tick: number}

// What some have just asked, for the others, before the steps it is for are over.
export function writeChanges(changes: readonly Change[]) {
	const writer = new Writer(Number.increment(changes.length * (7 + GESTURE)))
	writer.u8(CHANGES)
	for (const change of changes) {
		writer.u8(change.slot)
		writer.u32(change.tick)
		writer.u16(change.stick)
		writeGesture(writer, change)
	}
	return writer.bytes
}

export function readChanges(bytes: Uint8Array, commands: readonly Commands[]) {
	const reader = new Reader(bytes)
	reader.u8()
	while (!reader.over) {
		const slot = reader.u8()
		const tick = reader.u32()
		const stick = reader.u16()
		const asked = readGesture(reader)
		commands[slot]?.put(tick, {...asked, stick})
	}
}
