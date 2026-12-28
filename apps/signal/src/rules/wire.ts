// What server and phone agree on: who fits in, how time runs, and what a friend asks of one step.
import {Array, Number} from 'effect'

import {exactAtan2, exactCos, exactHypot, exactSin} from './exact.ts'
import {clamp} from './math.ts'
import type {Tape} from './tape.ts'
import {Vec} from './vector.ts'

const BYTE = 256
const SHORT = 65_536
// A top has as many.
const EDGES = 4
export const HZ = 120
export const FRIENDS = 32
export const ENEMIES = 4
// Cloaks that are told apart at a glance.
export const COLOURS = 8
// Steps between two packets, and steps a packet repeats: a lost one is made up for by the next.
export const BLOCK = 3
export const WAIT = 30
export const LANES = 4

export const ACTORS = FRIENDS + ENEMIES
// A gesture is the lock, the word, the way and how long it was held, from the highest bits to the lowest.
const FLAGS = SHORT * BYTE
const LOCK = FLAGS * 16

// How far the stick leans when he is to run: past its edge.
export const RUN = 1.25

export const Word = {
	Charge: 3,
	Cut: 2,
	Dodge: 6,
	Drop: 8,
	Guard: 12,
	Heavy: 4,
	Hook: 10,
	Jump: 9,
	Let: 7,
	None: 0,
	Parry: 5,
	Touch: 1,
	Unhook: 11
} as const

function signed(value: number, size: number) {
	return value >= size / 2 ? value - size : value
}

function unsigned(value: number, size: number) {
	return (value + size) % size
}

function stickByte(value: number) {
	return unsigned(clamp(Number.round(value * 100, 0), -127, 127), BYTE)
}

// An angle in the 16 bits it travels with.
export function shortAngle(angle: number) {
	return (exactAtan2(exactSin(angle), exactCos(angle)) * 32_767) / Math.PI
}

export function fromShortAngle(value: number) {
	return (value * Math.PI) / 32_767
}

export function wordOfGesture(gesture: number) {
	return Math.floor(gesture / FLAGS) % 16
}

export function lockOfGesture(gesture: number) {
	return Math.floor(gesture / LOCK)
}

// What a hook is thrown at, in its last byte: an enemy's slot, or which edge of a roof. A roof needs its place too.
function targetOf(gesture: number) {
	return gesture % BYTE
}

export function hooksRoof(gesture: number) {
	return wordOfGesture(gesture) === Word.Hook && targetOf(gesture) < EDGES
}

// Somebody could have asked for it.
export function isGesture(gesture: number) {
	const target = targetOf(gesture)
	return (
		lockOfGesture(gesture) <= ENEMIES &&
		wordOfGesture(gesture) <= Word.Guard &&
		(wordOfGesture(gesture) !== Word.Hook ||
			hooksRoof(gesture) ||
			target === clamp(target, FRIENDS, Number.decrement(ACTORS)))
	)
}

// The same lock with nothing asked.
export function gestureOfLock(lock: number) {
	return lock * LOCK
}

// What one friend asks of one step. The record is reused, so it copies and decodes into itself.
export class ActorInput {
	held = 0
	lock = -1
	// Of a hook: which edge of a roof and where he comes down on it, or the enemy's slot.
	side = 0
	readonly to = new Vec()
	way = 0
	who = -1
	word = 0
	x = 0
	z = 0

	clear() {
		this.steer(0)
		this.ask(0)
	}

	keep(tape: Tape) {
		this.held = tape.num(this.held)
		this.lock = tape.num(this.lock)
		this.side = tape.num(this.side)
		tape.vec(this.to)
		this.who = tape.num(this.who)
		this.way = tape.num(this.way)
		this.word = tape.num(this.word)
		this.x = tape.num(this.x)
		this.z = tape.num(this.z)
	}

	// Its word was heard; the stick and the lock go on.
	done() {
		// An omitted gesture and a decoded empty one must leave the same checkpoint.
		this.held = 0
		this.side = 0
		this.to.put(0, 0, 0)
		this.way = 0
		this.who = -1
		this.word = 0
	}

	leaves(slot: number) {
		if (this.lock === slot) this.lock = -1
	}

	copy(from: ActorInput) {
		this.x = from.x
		this.z = from.z
		this.word = from.word
		this.way = from.way
		this.held = from.held
		this.lock = from.lock
		this.side = from.side
		this.to.set(from.to)
		this.who = from.who
	}

	// The stick as it travels, a byte each way.
	get stick() {
		return stickByte(this.x) * BYTE + stickByte(this.z)
	}

	get gesture() {
		return this.locked * LOCK + (this.word % 16) * FLAGS + (this.word === Word.Hook ? this.target : this.press)
	}

	private get locked() {
		return this.lock === clamp(this.lock, FRIENDS, Number.decrement(ACTORS)) ? Number.increment(this.lock - FRIENDS) : 0
	}

	private get target() {
		return this.who < 0 ? this.side : this.who
	}

	private get press() {
		return unsigned(Number.round(shortAngle(this.way), 0), SHORT) * BYTE + clamp(Number.round(this.held / 4, 0), 0, 255)
	}

	steer(stick: number) {
		const x = signed(Math.floor(stick / BYTE), BYTE) / 100
		const z = signed(stick % BYTE, BYTE) / 100
		const length = exactHypot(x, z)
		// All the way is one, and nothing lies between that and a run.
		const most = length > 1.1 ? RUN : 1
		this.x = length > 1 ? (x / length) * most : x
		this.z = length > 1 ? (z / length) * most : z
	}

	ask(gesture: number) {
		const lock = lockOfGesture(gesture)
		const word = wordOfGesture(gesture)
		this.lock = lock > 0 ? Number.decrement(FRIENDS) + lock : -1
		this.word = word <= Word.Guard ? word : 0
		this.side = targetOf(gesture) % EDGES
		this.who = hooksRoof(gesture) ? -1 : targetOf(gesture)
		this.way = fromShortAngle(signed(Math.floor(gesture / BYTE) % SHORT, SHORT))
		this.held = (gesture % BYTE) * 4
	}
}

export function makeInputs(): readonly ActorInput[] {
	return Array.makeBy(FRIENDS, () => new ActorInput())
}
