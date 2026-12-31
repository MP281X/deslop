// How everybody in sight stands and what happened, told a few times a second. It never enters the fight.
import {Array, Number, Option, Predicate} from 'effect'

import type {ActorView} from './actor.ts'
import {Reader, Writer} from './bytes.ts'
import {EVENTS, EventName} from './events.ts'
import type {SimEvent} from './events.ts'
import type {Game} from './game.ts'
import {moveOf} from './kinds.ts'
import {forRange} from './math.ts'
import type {Sight} from './sight.ts'
import {Material} from './structures.ts'

// One, as it travels in a byte.
const ONE = 127

export const FRAME = 2

// Of an announced blow `z` is no place, but how fast it goes.
export type WireEvent = Readonly<ReturnType<typeof readEvent>>

// How somebody was when the server last said so. The record is reused.
export class Mark {
	down = false
	immune = 0
	life = 1
	on = false
	x = 0
	y = 0
	z = 0

	hide() {
		this.on = false
	}

	read(reader: Reader) {
		this.on = true
		this.x = reader.f32()
		this.z = reader.f32()
		this.life = reader.u8() / 255
		this.down = reader.u8() === 1
		this.immune = reader.u8()
		this.y = reader.f32()
	}
}

function writeMark(writer: Writer, view: ActorView) {
	writer.f32(view.x)
	writer.f32(view.z)
	writer.u8((255 * view.hp) / view.full)
	writer.u8(view.down ? 1 : 0)
	writer.u8(view.immune)
	writer.f32(view.y)
}

function indexIn<Name extends string>(names: readonly Name[], name: Name) {
	return Array.takeWhile(names, one => one !== name).length
}

function writeContact(writer: Writer, event: SimEvent) {
	writer.i8(event.along.x * ONE)
	writer.i8(event.along.y * ONE)
	writer.i8(event.along.z * ONE)
	writer.f32(event.at.y)
	if (EVENTS[event.n] === 'wall') writer.u8(indexIn(Material.literals, event.material))
}

function writeEvent(writer: Writer, event: SimEvent) {
	writer.u8(indexIn(EventName.literals, event.n))
	writer.i8(event.source)
	writer.i8(event.target)
	writer.u32(event.tick)
	writer.u8(moveOf(event.m))
	writer.f32(event.power)
	if (event.n === 'hit') writer.u8(event.full ? 1 : 0)
	writer.f32(event.at.x)
	writer.f32(event.n === 'plan' ? event.rate : event.at.z)
	if (EVENTS[event.n] === 'warning') writer.f32(event.ms)
	if (EVENTS[event.n] !== 'trace') writeContact(writer, event)
}

// Filter the events against the fight just replayed. A new member
// receives a seed and positions, not blows from before their arrival.
export function writeFrame(game: Game, events: readonly SimEvent[], marks: Option.Option<Sight>) {
	const seen = Option.match(marks, {
		onNone: () => Array.empty<number>(),
		onSome: sight => Array.filter(Array.range(0, Number.decrement(game.v.length)), slot => sight.sees(slot))
	})
	const writer = new Writer(7 + seen.length * 16 + events.length * 34)
	writer.u8(FRAME)
	writer.u32(game.m.tick)
	writer.u8(seen.length)
	writer.u8(events.length)
	for (const slot of seen) {
		const view = game.v[slot]
		if (Predicate.isNotUndefined(view)) {
			writer.u8(slot)
			writeMark(writer, view)
		}
	}
	for (const event of events) writeEvent(writer, event)
	return writer.bytes
}

// Read in the order it was written.
function readContact(reader: Reader, n: EventName) {
	const strike = EVENTS[n] !== 'trace'
	const dx = strike ? reader.i8() / ONE : 0
	const dy = strike ? reader.i8() / ONE : 0
	const dz = strike ? reader.i8() / ONE : 0
	const y = strike ? reader.f32() : 0
	return {dx, dy, dz, material: Material.literals[EVENTS[n] === 'wall' ? reader.u8() : 0] ?? 'stone', y}
}
function readEvent(reader: Reader) {
	const n = EventName.literals[reader.u8()] ?? 'hit'
	const source = reader.i8()
	const target = reader.i8()
	const tick = reader.u32()
	const move = reader.u8()
	const power = reader.f32()
	const full = n === 'hit' && reader.u8() === 1
	const x = reader.f32()
	const z = reader.f32()
	const ms = EVENTS[n] === 'warning' ? reader.f32() : 0
	return {...readContact(reader, n), full, move, ms, n, power, source, target, tick, x, z}
}

// The step it was told of.
export function readFrame(bytes: Uint8Array, marks: readonly Mark[], hear: (event: WireEvent) => void) {
	const reader = new Reader(bytes)
	reader.u8()
	const tick = reader.u32()
	const seen = reader.u8()
	const events = reader.u8()
	if (seen > 0) for (const mark of marks) mark.hide()
	forRange(0, seen, () => {
		marks[reader.u8()]?.read(reader)
	})
	forRange(0, events, () => {
		hear(readEvent(reader))
	})
	return seen > 0 ? Option.some(tick) : Option.none<number>()
}
