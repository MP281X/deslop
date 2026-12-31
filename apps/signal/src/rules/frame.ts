// How everybody in sight stands and what happened, told a few times a second. It never enters the fight.
import {Array, Function, Number, Option, Predicate} from 'effect'

import type {ActorView} from './actor.ts'
import {Reader, Writer} from './bytes.ts'
import type {SimEvent} from './events.ts'
import type {Game} from './game.ts'
import {moveOf} from './kinds.ts'
import {forRange} from './math.ts'
import type {Sight} from './sight.ts'

// One, as it travels in a byte.
const ONE = 127
const SOFT_RE = /crate|bench|tree|trunk|branch|bread/u
const IRON_RE = /iron|metal|rail|lamp|gate|bike|post|tongs|steel/iu
const WOOD_RE = /crate|bench|tree|trunk|branch|wood|board|counter|stall/iu
const THINGS = ['stone', 'wood', 'iron']
const KINDS = [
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
	'limp',
	'crit',
	'wall',
	'jump',
	'cut',
	'heavy',
	'charge',
	'land',
	'slam',
	'dashend',
	'fallcut',
	'hook',
	'bite',
	'letgo',
	'stagger',
	'critend',
	'beckon',
	'broken',
	'step',
	'scrape',
	'grasp',
	'through',
	'flop',
	'sheet',
	'crack',
	'turn'
] as const
// The sign before a blow is told with the milliseconds left until it.
const WARNS = ['white', 'red']
// All others open the ink or leave a trace where they are: told with their height and their way.
const PLAIN = ['dodge', 'plan', 'raise', 'turn', 'unplan']

export const FRAME = 2

// Of an announced blow `x` and `z` are no place, but the step it starts in and how fast it goes.
export type WireEvent = Readonly<ReturnType<typeof readEvent>>

function kindOf(name: string) {
	return Array.findFirstIndex(KINDS, kind => kind === name)
}

export function isTold(event: SimEvent) {
	return Option.isSome(kindOf(event.n))
}

function strikes(kind: string) {
	return !Array.contains(PLAIN, kind)
}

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

export function material(name: string) {
	if (IRON_RE.test(name)) return 2
	return WOOD_RE.test(name) ? 1 : 0
}
function wall(n: string) {
	return n === 'wall' || n === 'scrape'
}
function writeContact(writer: Writer, event: SimEvent) {
	writer.i8(event.along.x * ONE)
	writer.i8(event.along.y * ONE)
	writer.i8(event.along.z * ONE)
	writer.f32(event.at.y)
	if (wall(event.n)) writer.u8(material(event.thing) + (SOFT_RE.test(event.thing) ? 3 : 0))
}

function writeEvent(writer: Writer, event: SimEvent) {
	writer.u8(Option.getOrElse(kindOf(event.n), Function.constant(0)))
	writer.i8(event.source)
	writer.i8(event.target)
	writer.u32(event.tick)
	writer.u8(moveOf(event.m))
	writer.f32(event.power)
	if (event.n === 'hit') writer.u8(event.full ? 1 : 0)
	writer.f32(event.n === 'plan' ? event.start : event.at.x)
	writer.f32(event.n === 'plan' ? event.rate : event.at.z)
	if (Array.contains(WARNS, event.n)) writer.f32(event.ms)
	if (strikes(event.n)) writeContact(writer, event)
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
function readContact(reader: Reader, n: string) {
	const strike = strikes(n)
	const dx = strike ? reader.i8() / ONE : 0
	const dy = strike ? reader.i8() / ONE : 0
	const dz = strike ? reader.i8() / ONE : 0
	const y = strike ? reader.f32() : 0
	const thing = wall(n) ? reader.u8() : 0
	return {dx, dy, dz, soft: thing >= 3, thing: THINGS[thing % 3] ?? '', y}
}
function readEvent(reader: Reader) {
	const n = KINDS[reader.u8()] ?? ''
	const source = reader.i8()
	const target = reader.i8()
	const tick = reader.u32()
	const move = reader.u8()
	const power = reader.f32()
	const full = n === 'hit' && reader.u8() === 1
	const x = reader.f32()
	const z = reader.f32()
	const ms = Array.contains(WARNS, n) ? reader.f32() : 0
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
