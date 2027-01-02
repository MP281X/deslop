// What server and phone agree on: who fits in, how time runs, and what a friend asks of one step.
import {Array, Number} from 'effect'

import {exactAtan2, exactCos, exactHypot, exactSin} from './exact.ts'
import {clamp} from './math.ts'
import type {Tape} from './tape.ts'

const MOVING = 14
const BYTE = 256
// A 32-bit gesture: five lock bits, four verb bits, fifteen direction
// bits and eight hold/target bits. A full-turn error stays below 0.006°.
const TURN = 32_768
export const HZ = 120
// Seconds of one step.
export const DT = 1 / HZ
// Milliseconds of one step.
export const MS = 1000 / HZ
export const FRIENDS = 32
// Two overlapping garrisons plus four nearby solo trials/watchposts.
export const ENEMIES = 24
// Cloaks that are told apart at a glance.
export const COLOURS = 8
// Steps between two packets, and steps a packet repeats: a lost one is made up for by the next.
export const BLOCK = 3
export const WAIT = 30
export const LANES = 4

export const ACTORS = FRIENDS + ENEMIES
// Whom a hook holds when that is nobody: the land itself.
export const LAND = 64
// A gesture is the lock, the word, the way and how long it was held, from the highest bits to the lowest.
export const FLAGS = TURN * BYTE
const LOCK = FLAGS * 16

// How far the stick leans when he is to run: past its edge.
export const RUN = 1.25

export const Word = {
	Bite: 12,
	Charge: 3,
	Cut: 2,
	Dodge: 6,
	Drop: 8,
	Guard: 11,
	Heavy: 4,
	Hook: 10,
	Jump: 9,
	Let: 7,
	Loose: 13,
	None: 0,
	Parry: 5,
	Touch: 1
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

// A moving hold travels as its index, not as the world position that it occupied a packet ago.
// The extra encoding still asks for precisely the same bite.
function verb(gesture: number) {
	return Math.floor(gesture / FLAGS) % 16
}
export function wordOfGesture(gesture: number) {
	return verb(gesture) === MOVING ? Word.Bite : verb(gesture)
}

export function lockOfGesture(gesture: number) {
	return Math.floor(gesture / LOCK)
}

// Whom a hook is thrown at, in its last byte.
function targetOf(gesture: number) {
	return gesture % BYTE
}

// A rope let go of is heard late by so many steps: they take the room of how long a press was held.
export function lateBy(gesture: number, steps: number) {
	return wordOfGesture(gesture) === Word.Loose
		? gesture - (gesture % BYTE) + clamp(steps, 0, Number.decrement(BYTE))
		: gesture
}
export function lateOf(held: number) {
	return held / 4
}

// Somebody could have asked for it.
export function isGesture(gesture: number) {
	const target = targetOf(gesture)
	return (
		lockOfGesture(gesture) <= ENEMIES &&
		(verb(gesture) !== MOVING || gesture % FLAGS < 256) &&
		wordOfGesture(gesture) <= Word.Loose &&
		(wordOfGesture(gesture) !== Word.Hook || target < ACTORS)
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
	way = 0
	// Whom a hook is thrown at, or which hold of the land.
	who = -1
	word = 0
	x = 0
	z = 0

	clear() {
		this.steer(0)
		this.ask(0)
	}

	keep(tape: Tape) {
		tape.keep(this, 'held', 'lock', 'who', 'way', 'word', 'x', 'z')
	}

	// Its word was heard; the stick and the lock go on.
	done() {
		// An omitted gesture and a decoded empty one must leave the same checkpoint.
		this.held = 0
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
		this.who = from.who
	}

	// The stick as it travels, a byte each way.
	get stick() {
		return stickByte(this.x) * BYTE + stickByte(this.z)
	}

	get gesture() {
		if (this.word === Word.Bite && this.who >= FLAGS) return this.locked * LOCK + MOVING * FLAGS + (this.who % FLAGS)
		return this.locked * LOCK + (this.word % 16) * FLAGS + this.rest
	}

	private get locked() {
		return this.lock === clamp(this.lock, FRIENDS, Number.decrement(ACTORS)) ? Number.increment(this.lock - FRIENDS) : 0
	}

	// A hold of the land takes all the room there is: where it is travels, not a number.
	private get rest() {
		return this.word === Word.Hook || this.word === Word.Bite ? this.who : this.press
	}

	private get press() {
		return (
			unsigned(Number.round((exactAtan2(exactSin(this.way), exactCos(this.way)) * 16_383) / Math.PI, 0), TURN) * BYTE +
			clamp(Number.round(this.held / 4, 0), 0, 255)
		)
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
		this.word = word <= Word.Loose ? word : 0
		const slot = word === Word.Hook ? targetOf(gesture) : -1
		const code = verb(gesture) === MOVING ? FLAGS : 0
		this.who = word === Word.Bite ? (gesture % FLAGS) + code : slot
		this.way = (signed(Math.floor(gesture / BYTE) % TURN, TURN) * Math.PI) / 16_383
		this.held = (gesture % BYTE) * 4
	}
}

export function makeInputs(): readonly ActorInput[] {
	return Array.makeBy(FRIENDS, () => new ActorInput())
}
