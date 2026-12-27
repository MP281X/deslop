// Exact binary protocol shared by server and phone (lab/kept/88-net/wire.js).
import {Array, Function, HashMap, MutableRef, Number, Option, Predicate, Schema, Tuple, pipe} from 'effect'

import {exactAtan2, exactCos, exactHypot, exactSin} from './exact.ts'
import {clamp, forRange} from './math.ts'

const MARK_SIZE = 26
const EVENT_SIZE = 18
const FRAME_HEADER = 16
export const HZ = 120
export const FRIENDS = 32
export const ENEMIES = 4
export const ACTORS = FRIENDS + ENEMIES
export const BLOCK = 3
export const WAIT = 30
export const RADIUS = 32
export const KEEP = HZ * 20
export const LANES = 4

export const Word = {
	Charge: 3,
	Cut: 2,
	Dodge: 6,
	Drop: 8,
	Heavy: 4,
	Jump: 9,
	Let: 7,
	None: 0,
	Parry: 5,
	Touch: 1
} as const

export type EventKind = typeof EventKind.Type
export const EventKind = Schema.Literals([
	'hit',
	'parry',
	'block',
	'dodge',
	'dash',
	'white',
	'red',
	'plan',
	'unplan',
	'raise',
	'die',
	'down',
	'crit',
	'wall',
	'jump',
	'cut',
	'heavy',
	'charge',
	'land',
	'slam',
	'hurt',
	'dashend',
	'cutend',
	'fallcut'
])

function quantiseAngle(angle: number) {
	return Number.round((exactAtan2(exactSin(angle), exactCos(angle)) * 32_767) / Math.PI, 0)
}

// What one friend asks of one tick. The record is reused, so it copies and decodes into itself.
export class ActorInput {
	held = 0
	lock = -1
	way = 0
	word = 0
	x = 0
	z = 0

	clear() {
		this.x = 0
		this.z = 0
		this.word = 0
		this.way = 0
		this.held = 0
		this.lock = -1
	}

	copy(from: ActorInput) {
		this.x = from.x
		this.z = from.z
		this.word = from.word
		this.way = from.way
		this.held = from.held
		this.lock = from.lock
	}

	// Low four bits of the third byte are the gesture, high four the enemy it is locked on, counted from 1.
	write(view: DataView, offset: number) {
		view.setInt8(offset, clamp(Number.round(this.x * 127, 0), -127, 127))
		view.setInt8(Number.increment(offset), clamp(Number.round(this.z * 127, 0), -127, 127))
		const lock = this.lock >= FRIENDS && this.lock < ACTORS ? Number.increment(this.lock - FRIENDS) : 0
		view.setUint8(offset + 2, (this.word % 16) + lock * 16)
		view.setInt16(offset + 3, quantiseAngle(this.way))
		view.setUint8(offset + 5, clamp(Number.round(this.held / 4, 0), 0, 255))
	}

	read(view: DataView, offset: number) {
		const rawX = view.getInt8(offset) / 127
		const rawZ = view.getInt8(Number.increment(offset)) / 127
		const length = exactHypot(rawX, rawZ)
		const flags = view.getUint8(offset + 2)
		const lock = Math.floor(flags / 16)
		const word = flags % 16
		this.x = length > 1 ? rawX / length : rawX
		this.z = length > 1 ? rawZ / length : rawZ
		this.lock = lock > 0 ? Number.decrement(FRIENDS) + lock : -1
		this.word = word <= Word.Jump ? word : 0
		this.way = (view.getInt16(offset + 3) * Math.PI) / 32_767
		this.held = view.getUint8(offset + 5) * 4
	}
}

export type ActorKinematics = {
	move: number
	on: boolean
	rate: number
	t: number
	vx: number
	vz: number
	x: number
	y: number
	yaw: number
	z: number
}

export type ActorMark = ActorKinematics & {down: boolean; held: number; helper: number; immune: number; life: number}

export type WireEvent = {
	readonly harm: number
	readonly move: number
	readonly n: EventKind
	readonly source: number
	readonly target: number
	readonly tick: number
	readonly x: number
	readonly z: number
}

export function makeInputs(): readonly ActorInput[] {
	return Array.makeBy(FRIENDS, () => new ActorInput())
}

export function emptyMark(): ActorMark {
	return {
		down: false,
		held: 0,
		helper: -1,
		immune: 0,
		life: 1,
		move: 0,
		on: false,
		rate: 1,
		t: 0,
		vx: 0,
		vz: 0,
		x: 0,
		y: 0,
		yaw: 0,
		z: 0
	}
}

export function isNear(
	a: {readonly on: boolean; readonly x: number; readonly z: number},
	b: {readonly on: boolean; readonly x: number; readonly z: number}
) {
	if (!a.on || !b.on) return false
	const dx = a.x - b.x
	const dz = a.z - b.z
	return Math.abs(dx) <= RADIUS && Math.abs(dz) <= RADIUS && dx * dx + dz * dz <= RADIUS * RADIUS
}

// Ring buffer of 120 Hz commands indexed by step tick. Delayed or repeated blocks never double-count.
export class Tape {
	readonly block = new DataView(new ArrayBuffer(5 + WAIT * 6))
	readonly data = new DataView(new ArrayBuffer(KEEP * 6))
	heard = 0
	last = 0
	past = 0
	refused = 0
	readonly tag = Int32Array.from(Array.makeBy(KEEP, Function.constant(-1)))

	put(tick: number, input: ActorInput) {
		const slot = tick % KEEP
		input.write(this.data, slot * 6)
		this.tag[slot] = tick
		this.last = Number.max(this.last, tick)
	}

	get(tick: number, out: ActorInput) {
		const slot = tick % KEEP
		if (this.tag[slot] !== tick) {
			out.clear()
			return false
		}
		out.read(this.data, slot * 6)
		return true
	}

	packet(end: number) {
		const count = Number.min(WAIT, end)
		const buffer = new ArrayBuffer(5 + 7 * count)
		const view = new DataView(buffer)
		view.setUint8(0, 1)
		view.setUint32(1, end)
		const cursor = MutableRef.make(5)
		const prevPair = MutableRef.make(-1)
		const prevLock = MutableRef.make(0)
		forRange(0, count, index => {
			const tick = Number.increment(end) - count + index
			const slot = tick % KEEP
			const offset = slot * 6
			const have = this.tag[slot] === tick
			const xy = have ? this.data.getUint16(offset) : 0
			const flags = have ? this.data.getUint8(offset + 2) : 0
			const word = flags % 16
			const lock = Math.floor(flags / 16)
			if (xy !== prevPair.current || word !== 0 || lock !== prevLock.current) {
				prevLock.current = lock
				const edge = word === 0 ? lock : 5
				// Low five bits are the step, high three the lock, or 5 when a whole gesture follows.
				view.setUint8(cursor.current, index + edge * 32)
				view.setUint16(Number.increment(cursor.current), xy)
				cursor.current += 3
				prevPair.current = xy
				if (word !== 0) {
					view.setUint32(cursor.current, this.data.getUint32(offset + 2))
					cursor.current += 4
				}
			}
		})
		return new Uint8Array(buffer, 0, cursor.current)
	}

	hear(bytes: Uint8Array, clock: number, settled: number) {
		if (!Number.between(bytes.byteLength, {maximum: 5 + 7 * WAIT, minimum: 8})) return Option.none<boolean>()
		const packed = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
		const end = packed.getUint32(1)
		const count = Number.min(WAIT, end)
		if (end === 0 || end > clock + 60 || packed.getUint8(0) !== 1 || end <= this.heard) {
			return Option.some(false)
		}
		this.block.setUint32(1, end)
		const pair = MutableRef.make(0)
		const pos = MutableRef.make(5)
		const lock = MutableRef.make(0)
		const invalid = MutableRef.make(false)
		forRange(0, count, index => {
			if (invalid.current) return
			const dest = 5 + 6 * index
			this.block.setUint32(dest + 2, 0)
			this.block.setUint8(dest + 2, lock.current)
			if (pos.current < bytes.byteLength && packed.getUint8(pos.current) % 32 === index) {
				const edge = Math.floor(packed.getUint8(pos.current) / 32)
				if (pos.current + 3 > bytes.byteLength) {
					invalid.current = true
					return
				}
				pair.current = packed.getUint16(Number.increment(pos.current))
				pos.current += 3
				this.block.setUint8(dest + 2, edge * 16)
				if (edge === 5) {
					if (pos.current + 4 > bytes.byteLength) {
						invalid.current = true
						return
					}
					this.block.setUint32(dest + 2, packed.getUint32(pos.current))
					pos.current += 4
				}
				const flags = this.block.getUint8(dest + 2)
				lock.current = flags - (flags % 16)
				if (lock.current > ENEMIES * 16) {
					invalid.current = true
					return
				}
			}
			this.block.setUint16(dest, pair.current)
		})
		if (invalid.current || pos.current !== bytes.byteLength) return Option.none()
		const previous = this.heard
		this.heard = Number.max(this.heard, end)
		forRange(0, count, index => {
			const tick = Number.increment(end - count) + index
			const slot = tick % KEEP
			const offset = slot * 6
			const word = this.block.getUint8(7 + index * 6) % 16
			if (word > Word.Jump || tick <= this.past || this.tag[slot] === tick) return
			if (tick <= settled) {
				if (word === Word.Parry || word === Word.Dodge) this.refused = Number.increment(this.refused)
				this.past = tick
				return
			}
			this.data.setUint32(offset, this.block.getUint32(5 + index * 6))
			this.data.setUint16(offset + 4, this.block.getUint16(9 + index * 6))
			this.tag[slot] = tick
			this.last = Number.max(tick, this.last)
		})
		return Option.some(previous !== this.heard)
	}
}

const EVENT_KIND_INDEX: HashMap.HashMap<string, number> = HashMap.fromIterable(
	Array.map(EventKind.literals, (item, index) => Tuple.make(item, index))
)

export type FrameActorSource = Readonly<ActorKinematics> & {
	readonly dead: boolean
	readonly full: number
	readonly hp: number
	readonly immune: number
}

export type FrameEventSource = {
	readonly harm: number
	readonly m: string
	readonly n: string
	readonly rate: number
	readonly source: number
	readonly start: number
	readonly target: number
	readonly tick: number
	readonly x: number
	readonly z: number
}

export type FrameSource = {
	readonly held: Uint16Array
	readonly helper: Int16Array
	readonly names: readonly string[]
	readonly tick: number
	readonly views: readonly FrameActorSource[]
}

function writeActorMark(options: {
	readonly actor: FrameActorSource
	readonly cursor: number
	readonly index: number
	readonly source: FrameSource
	readonly view: DataView
}) {
	options.view.setUint8(options.cursor, options.index)
	options.view.setFloat32(Number.increment(options.cursor), options.actor.x)
	options.view.setFloat32(options.cursor + 5, options.actor.z)
	options.view.setInt16(options.cursor + 9, quantiseAngle(options.actor.yaw))
	options.view.setUint8(options.cursor + 11, clamp(Number.round(options.actor.rate * 100, 0), 0, 255))
	options.view.setUint8(options.cursor + 12, options.actor.move)
	options.view.setUint16(options.cursor + 13, clamp(Number.round(options.actor.t * HZ, 0), 0, 65_535))
	const life = options.actor.full > 0 ? options.actor.hp / options.actor.full : 0
	options.view.setUint8(options.cursor + 15, clamp(Number.round(255 * life, 0), 0, 255))
	const downBit = options.actor.dead || options.actor.hp <= 0 ? 1 : 0
	const immuneBit = options.actor.immune > 0 ? 2 : 0
	options.view.setUint8(options.cursor + 16, downBit + immuneBit)
	options.view.setInt8(options.cursor + 17, clamp(Number.round(options.actor.vx * 5, 0), -127, 127))
	options.view.setInt8(options.cursor + 18, clamp(Number.round(options.actor.vz * 5, 0), -127, 127))
	options.view.setInt8(options.cursor + 19, options.source.helper[options.index] ?? -1)
	options.view.setUint8(options.cursor + 20, clamp(options.source.held[options.index] ?? 0, 0, 255))
	options.view.setUint8(options.cursor + 21, clamp(options.actor.immune, 0, 255))
	options.view.setFloat32(options.cursor + 22, options.actor.y)
}

function isEventVisible(self: FrameActorSource, views: readonly FrameActorSource[], event: FrameEventSource) {
	const sourceActor = event.source >= 0 ? views[event.source] : undefined
	const targetActor = event.target >= 0 ? views[event.target] : undefined
	return (
		(Predicate.isNotUndefined(sourceActor) && isNear(self, sourceActor)) ||
		(Predicate.isNotUndefined(targetActor) && isNear(self, targetActor))
	)
}

function writeFrameEvent(options: {
	readonly cursor: number
	readonly event: FrameEventSource
	readonly kindIndex: number
	readonly moveIndices: HashMap.HashMap<string, number>
	readonly view: DataView
}) {
	const moveIndex = pipe(options.moveIndices, HashMap.get(options.event.m), Option.getOrElse(Function.constant(0)))
	options.view.setUint8(options.cursor, options.kindIndex)
	options.view.setInt8(Number.increment(options.cursor), options.event.source)
	options.view.setInt8(options.cursor + 2, options.event.target)
	options.view.setUint32(options.cursor + 3, options.event.tick)
	options.view.setUint8(options.cursor + 7, moveIndex)
	options.view.setUint16(options.cursor + 8, clamp(Number.round(options.event.harm * 100, 0), 0, 65_535))
	options.view.setFloat32(options.cursor + 10, options.event.n === 'plan' ? options.event.start : options.event.x)
	options.view.setFloat32(options.cursor + 14, options.event.n === 'plan' ? options.event.rate : options.event.z)
}

export function encodeFrame(options: {
	readonly clock: number
	readonly events: readonly FrameEventSource[]
	readonly first: number
	readonly slot: number
	readonly source: FrameSource
}): Uint8Array<ArrayBuffer> {
	const buffer = new ArrayBuffer(FRAME_HEADER + ACTORS * MARK_SIZE + options.events.length * EVENT_SIZE)
	const view = new DataView(buffer)
	const self = options.source.views[options.slot]
	view.setUint8(0, 2)
	view.setUint8(1, options.slot)
	view.setUint32(2, options.source.tick)
	view.setUint32(6, options.clock)
	view.setUint32(10, options.first)
	const cursor = MutableRef.make(FRAME_HEADER)
	const actorCount = MutableRef.make(0)
	const eventCount = MutableRef.make(0)

	if (Predicate.isNotUndefined(self)) {
		const moveIndices = HashMap.fromIterable(Array.map(options.source.names, (name, index) => Tuple.make(name, index)))
		forRange(0, ACTORS, index => {
			const actor = options.source.views[index]
			if (Predicate.isUndefined(actor) || !isNear(self, actor)) return
			MutableRef.increment(actorCount)
			writeActorMark({actor, cursor: cursor.current, index, source: options.source, view})
			cursor.current += MARK_SIZE
		})

		for (const event of options.events) {
			const kindIndex = pipe(EVENT_KIND_INDEX, HashMap.get(event.n), Option.getOrElse(Function.constant(-1)))
			if (kindIndex >= 0 && isEventVisible(self, options.source.views, event) && eventCount.current < 255) {
				MutableRef.increment(eventCount)
				writeFrameEvent({cursor: cursor.current, event, kindIndex, moveIndices, view})
				cursor.current += EVENT_SIZE
			}
		}
	}

	view.setUint8(14, actorCount.current)
	view.setUint8(15, eventCount.current)
	return new Uint8Array(buffer, 0, cursor.current)
}

export function decodeFrame(
	bytes: Uint8Array,
	marks: readonly ActorMark[],
	onEvent: (event: WireEvent) => void
): Option.Option<number> {
	if (bytes.byteLength < FRAME_HEADER) return Option.none()
	const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
	if (view.getUint8(0) !== 2) return Option.none()
	const count = view.getUint8(14)
	const eventCount = view.getUint8(15)
	const tick = view.getUint32(2)
	if (bytes.byteLength !== FRAME_HEADER + count * MARK_SIZE + eventCount * EVENT_SIZE) return Option.none()

	for (const mark of marks) mark.on = false
	const cursor = MutableRef.make(FRAME_HEADER)
	forRange(0, count, () => {
		const mark = marks[view.getUint8(cursor.current)]
		if (Predicate.isNotUndefined(mark)) {
			mark.on = true
			mark.x = view.getFloat32(Number.increment(cursor.current))
			mark.z = view.getFloat32(cursor.current + 5)
			mark.yaw = (view.getInt16(cursor.current + 9) * Math.PI) / 32_767
			mark.rate = view.getUint8(cursor.current + 11) / 100
			mark.move = view.getUint8(cursor.current + 12)
			mark.t = view.getUint16(cursor.current + 13) / HZ
			mark.life = view.getUint8(cursor.current + 15) / 255
			mark.down = view.getUint8(cursor.current + 16) % 2 === 1
			mark.vx = view.getInt8(cursor.current + 17) / 5
			mark.vz = view.getInt8(cursor.current + 18) / 5
			mark.helper = view.getInt8(cursor.current + 19)
			mark.held = view.getUint8(cursor.current + 20)
			mark.immune = view.getUint8(cursor.current + 21)
			mark.y = view.getFloat32(cursor.current + 22)
		}
		cursor.current += MARK_SIZE
	})

	forRange(0, eventCount, () => {
		const kind = EventKind.literals[view.getUint8(cursor.current)]
		if (Predicate.isNotUndefined(kind)) {
			onEvent({
				harm: view.getUint16(cursor.current + 8) / 100,
				move: view.getUint8(cursor.current + 7),
				n: kind,
				source: view.getInt8(Number.increment(cursor.current)),
				target: view.getInt8(cursor.current + 2),
				tick: view.getUint32(cursor.current + 3),
				x: view.getFloat32(cursor.current + 10),
				z: view.getFloat32(cursor.current + 14)
			})
		}
		cursor.current += EVENT_SIZE
	})
	return Option.some(tick)
}
