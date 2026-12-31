// What one friend asked, step by step, and how it travels.
import {Array, Number, Option, pipe} from 'effect'

import {Reader, Writer} from './bytes.ts'
import {forRange, u32} from './math.ts'
import {HZ, WAIT, Word, gestureOfLock, isGesture, lockOfGesture, wordOfGesture} from './wire.ts'
import type {ActorInput} from './wire.ts'

// What a packet of a phone begins with.
const KIND = 1
// Five bits for the tick leave three for a lock. Escape to the full
// gesture for larger locks, even with no button pressed.
const WHOLE = 7
// Steps that are remembered: twenty seconds.
const KEPT = 2400
// Bytes of a gesture.
const GESTURE = 4
const NOTHING: Asked = {gesture: 0, stick: 0}
const LONGEST = 5 + WAIT * (3 + GESTURE)
// How far ahead of the server's clock a phone may be.
const AHEAD = HZ / 2

export const CHANGES = 3
// Steps a press may be late and still count.
export const LET_IN = 12

// A parry or a guard that is late is none.
export function letsIn(gesture: number) {
	const word = wordOfGesture(gesture)
	return word !== Word.None && word !== Word.Parry && word !== Word.Guard
}

export type Asked = {readonly gesture: number; readonly stick: number}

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
	private latest = {lock: 0, stick: 0, tick: 0}

	// Steps played with what he held before, for want of news.
	private readonly guessed = new Uint32Array(KEPT)
	private readonly sticks = new Uint16Array(KEPT)
	private readonly tags = new Uint32Array(KEPT)

	// A held stick can still move him on the next open steps. Never replay a
	// press or a defence, displace a timely input, or extend a stale packet.
	carry(tick: number) {
		if (this.has(tick)) return
		if (tick <= this.until) {
			this.guess(tick, this.lateStick)
			return
		}
		if (
			this.latest.tick > 0 &&
			tick > this.latest.tick &&
			tick - this.latest.tick <= WAIT &&
			(this.latest.stick !== 0 || this.latest.lock !== 0)
		) {
			this.guess(tick, this.latest.stick)
		}
	}

	private guess(tick: number, stick: number) {
		this.putCarried(tick, {gesture: gestureOfLock(this.latest.lock), stick})
		this.guessed[tick % KEPT] = tick
	}

	// Another line speaks for him from here on. What the line before asked of steps to come went with it,
	// but the steps that are over stay known: the new line says them again, and nothing may happen twice.
	reopen(settled: number) {
		forRange(0, KEPT, at => {
			if ((this.tags[at] ?? 0) > settled) this.tags[at] = 0
		})
		this.last = Number.min(this.last, settled)
		this.heard = 0
		this.until = 0
		this.lateStick = 0
		this.latest = {lock: 0, stick: 0, tick: 0}
	}

	private putCarried(tick: number, asked: Asked) {
		this.gestures[tick % KEPT] = asked.gesture
		this.sticks[tick % KEPT] = asked.stick
		this.tags[tick % KEPT] = tick
	}

	has(tick: number) {
		return tick > 0 && this.tags[tick % KEPT] === tick
	}

	asked(tick: number) {
		if (!this.has(tick)) return NOTHING
		return {gesture: u32(this.gestures, tick % KEPT), stick: this.sticks[tick % KEPT] ?? 0}
	}

	put(tick: number, asked: Asked) {
		this.putCarried(tick, asked)
		this.last = Number.max(this.last, tick)
		if (tick >= this.latest.tick) this.latest = {lock: lockOfGesture(asked.gesture), stick: asked.stick, tick}
	}

	get(tick: number, out: ActorInput) {
		const asked = this.asked(tick)
		out.steer(asked.stick)
		out.ask(asked.gesture)
		return this.has(tick)
	}

	// What he held last, without a press.
	hold(out: ActorInput) {
		out.steer(this.latest.stick)
		out.ask(gestureOfLock(this.latest.lock))
		return out
	}

	// The last quarter of a second, only where something changed: a gap on one connection cannot swallow a cut.
	packet(end: number) {
		const writer = new Writer(LONGEST)
		writer.u8(KIND)
		writer.u32(end)
		const count = Number.min(WAIT, end)
		const steps = Array.makeBy(count, nth => this.asked(Number.increment(end - count + nth)))
		Array.forEach(steps, (asked, nth) => {
			const before = steps[Number.decrement(nth)]
			const lock = lockOfGesture(asked.gesture)
			const asks = wordOfGesture(asked.gesture) !== Word.None
			if (!asks && asked.stick === before?.stick && lock === lockOfGesture(before.gesture)) return
			const whole = asks || lock >= WHOLE
			writer.u8(nth + (whole ? WHOLE : lock) * 32)
			writer.u16(asked.stick)
			if (whole) writer.u32(asked.gesture)
		})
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
				return {gesture: gestureOfLock(now.lock), stick: now.stick}
			}
			const edge = Math.floor(reader.u8() / 32)
			now.stick = reader.u16()
			const gesture = edge === WHOLE ? reader.u32() : gestureOfLock(edge)
			now.lock = lockOfGesture(gesture)
			return {gesture, stick: now.stick}
		})
		const isPossible = Array.every(steps, asked => isGesture(asked.gesture))
		if (!reader.complete || !isPossible) return Option.none<boolean>()
		if (end <= settled && settled - end < WAIT) {
			this.lateStick = now.stick
			this.until = settled + Number.min(end - this.heard, WAIT - (settled - end))
		} else {
			this.until = 0
		}
		if (end >= this.latest.tick) this.latest = {...now, tick: end}
		this.heard = end
		const late = Array.filter(steps, (asked, nth) => this.settle(Number.increment(end - count + nth), asked, settled))
		for (const asked of late) this.rescue(settled, asked)
		return Option.some(true)
	}

	private settle(tick: number, asked: Asked, settled: number) {
		const isKnown = this.knows(tick)
		if (tick <= this.past || (isKnown && !this.isTaken(tick, asked))) return false
		if (tick > settled && !isKnown) {
			this.put(tick, asked)
			return false
		}
		const word = wordOfGesture(asked.gesture)
		if (word === Word.Parry || word === Word.Guard || word === Word.Dodge) this.refused = Number.increment(this.refused)
		this.past = tick
		return letsIn(asked.gesture) && settled - tick <= LET_IN
	}

	// What he asked for in a step that was guessed is late, not known.
	private knows(tick: number) {
		return this.has(tick) && this.guessed[tick % KEPT] !== tick
	}

	// A late press was moved into the very step of this one.
	private isTaken(tick: number, asked: Asked) {
		return wordOfGesture(asked.gesture) !== Word.None && this.asked(tick).gesture !== asked.gesture
	}

	// Move a slightly late action press onto the next open step so brief jitter never swallows a gesture.
	private rescue(settled: number, asked: Asked) {
		pipe(
			Array.range(Number.increment(settled), settled + 6),
			Array.findFirst(next => wordOfGesture(this.asked(next).gesture) === Word.None),
			Option.map(next => {
				const stick = this.has(next) ? this.asked(next).stick : asked.stick
				this.putCarried(next, {gesture: asked.gesture, stick})
			})
		)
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
		writer.u32(change.gesture)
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
		const gesture = reader.u32()
		commands[slot]?.put(tick, {gesture, stick})
	}
}
