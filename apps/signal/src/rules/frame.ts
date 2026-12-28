// How everybody in sight stands and what happened, told a few times a second. It never enters the fight.
import {Array, Function, Number, Option, Predicate} from 'effect'

import type {ActorView} from './actor.ts'
import {Reader, Writer} from './bytes.ts'
import type {SimEvent} from './events.ts'
import type {Friend, Game} from './game.ts'
import {moveOf} from './many.ts'
import {forRange} from './math.ts'
import type {Sight} from './sight.ts'
import {HZ, fromShortAngle, shortAngle} from './wire.ts'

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
	'fallcut',
	'hook',
	'bite',
	'letgo',
	'stagger',
	'critend',
	'deep',
	'wave',
	'wavehit',
	'wavebreak',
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
// These carry a clock of their own, independent of when the message arrives.
const TIMED = ['wave', 'wavehit', 'wavebreak', 'beckon', 'white', 'red', 'sheet'] as const
// Those whose blow opens the ink or leaves a trace: told with their height and their way.
const STRIKES = [
	'stagger',
	'crit',
	'deep',
	'critend',
	'hit',
	'block',
	'parry',
	'die',
	'dash',
	'dashend',
	'wall',
	'jump',
	'land',
	'slam',
	'fallcut',
	'cut',
	'heavy',
	'hurt',
	'broken',
	'step',
	'scrape',
	'down',
	'hook',
	'bite',
	'letgo',
	'charge',
	'cutend',
	'grasp',
	'through',
	'flop',
	'crack'
] as const

export const FRAME = 2

export type WireEvent = {
	readonly dx: number
	readonly dy: number
	readonly dz: number
	readonly end: number
	readonly harm: number
	readonly move: number
	readonly ms: number
	readonly n: string
	readonly power: number
	readonly seed: number
	readonly soft: boolean
	readonly source: number
	readonly t: number
	readonly target: number
	readonly thing: string
	readonly tick: number
	// Of an announced blow, instead of a place, the step it starts in and how fast it goes.
	readonly x: number
	readonly y: number
	readonly yaw: number
	readonly z: number
}

function kindOf(name: string) {
	return Array.findFirstIndex(KINDS, kind => kind === name)
}

export function isTold(event: SimEvent) {
	return Option.isSome(kindOf(event.n))
}

function timed(kind: string) {
	return Array.some(TIMED, item => item === kind)
}
function strikes(kind: string) {
	return timed(kind) || Array.some(STRIKES, strike => strike === kind)
}

// How somebody was when the server last said so. The record is reused.
export class Mark {
	down = false
	halt = false
	held = 0
	helper = -1
	immune = 0
	life = 1
	move = 0
	on = false
	rate = 1
	t = 0
	vx = 0
	vz = 0
	x = 0
	y = 0
	yaw = 0
	z = 0

	hide() {
		this.on = false
	}

	read(reader: Reader) {
		this.on = true
		this.x = reader.f32()
		this.z = reader.f32()
		this.yaw = fromShortAngle(reader.i16())
		this.rate = reader.u8() / 100
		this.move = reader.u8()
		this.t = reader.u16() / HZ
		this.life = reader.u8() / 255
		const flags = reader.u8()
		this.down = flags % 2 === 1
		this.halt = flags >= 4
		this.vx = reader.i8() / 5
		this.vz = reader.i8() / 5
		this.helper = reader.i8()
		this.held = reader.u8()
		this.immune = reader.u8()
		this.y = reader.f32()
	}
}

function writeMark(writer: Writer, view: ActorView, friend: Option.Option<Friend>) {
	writer.f32(view.x)
	writer.f32(view.z)
	writer.i16(shortAngle(view.yaw))
	writer.u8(view.rate * 100)
	writer.u8(view.move)
	writer.u16(view.t * HZ)
	writer.u8((255 * view.hp) / view.full)
	writer.u8((view.down ? 1 : 0) + (view.immune > 0 ? 2 : 0) + (view.halt ? 4 : 0))
	writer.i8(view.vx * 5)
	writer.i8(view.vz * 5)
	writer.i8(Option.match(friend, {onNone: Function.constant(-1), onSome: one => one.helper}))
	writer.u8(Option.match(friend, {onNone: Function.constant(0), onSome: one => one.held}))
	writer.u8(view.immune)
	writer.f32(view.y)
}

function material(name: string) {
	if (IRON_RE.test(name)) return 2
	return WOOD_RE.test(name) ? 1 : 0
}
function wall(n: string) {
	return n === 'wall' || n === 'scrape'
}
function writeEvent(writer: Writer, event: SimEvent) {
	writer.u8(Option.getOrElse(kindOf(event.n), Function.constant(0)))
	writer.i8(event.source)
	writer.i8(event.target)
	writer.u32(event.tick)
	writer.u8(moveOf(event.m))
	writer.u16(event.harm * 100)
	writer.f32(event.n === 'plan' ? event.start : event.at.x)
	writer.f32(event.n === 'plan' ? event.rate : event.at.z)
	if (timed(event.n)) {
		writer.f64(event.t)
		writer.f32(event.ms)
		writer.f32(event.power)
		writer.f32(event.yaw)
		writer.u16(event.seed)
		writer.f32(event.end)
	}
	if (!strikes(event.n)) return
	writer.i8(event.along.x * ONE)
	writer.i8(event.along.y * ONE)
	writer.i8(event.along.z * ONE)
	writer.f32(event.at.y)
	if (!timed(event.n)) writer.f32(event.power)
	if (wall(event.n)) writer.u8(material(event.thing) + (SOFT_RE.test(event.thing) ? 3 : 0))
}

// Filter the events against the fight just replayed. A new member
// receives a seed and positions, not blows from before their arrival.
export function writeFrame(game: Game, events: readonly SimEvent[], marks: Option.Option<Sight>) {
	const seen = Option.match(marks, {
		onNone: () => Array.empty<number>(),
		onSome: sight => Array.filter(Array.range(0, Number.decrement(game.v.length)), slot => sight.sees(slot))
	})
	const writer = new Writer(7 + seen.length * 27 + events.length * 51)
	writer.u8(FRAME)
	writer.u32(game.m.tick)
	writer.u8(seen.length)
	writer.u8(events.length)
	for (const slot of seen) {
		const view = game.v[slot]
		if (Predicate.isNotUndefined(view)) {
			writer.u8(slot)
			writeMark(writer, view, Array.get(game.friends, slot))
		}
	}
	for (const event of events) writeEvent(writer, event)
	return writer.bytes
}

// Read in the order it was written.
function readContact(reader: Reader, n: string, timedPower: number) {
	const strike = strikes(n)
	const dx = strike ? reader.i8() / ONE : 0
	const dy = strike ? reader.i8() / ONE : 0
	const dz = strike ? reader.i8() / ONE : 0
	const y = strike ? reader.f32() : 0
	const power = strike && !timed(n) ? reader.f32() : timedPower
	const thing = wall(n) ? reader.u8() : 0
	return {dx, dy, dz, power, soft: thing >= 3, thing: THINGS[thing % 3] ?? '', y}
}
function readEvent(reader: Reader) {
	const n = KINDS[reader.u8()] ?? ''
	const source = reader.i8()
	const target = reader.i8()
	const tick = reader.u32()
	const move = reader.u8()
	const harm = reader.u16() / 100
	const x = reader.f32()
	const z = reader.f32()
	const extra = timed(n)
	const t = extra ? reader.f64() : (tick * 1000) / HZ
	const ms = extra ? reader.f32() : 0
	const timedPower = extra ? reader.f32() : 1
	const yaw = extra ? reader.f32() : 0
	const seed = extra ? reader.u16() : 0
	const end = extra ? reader.f32() : 0
	return {
		...readContact(reader, n, timedPower),
		end,
		harm,
		move,
		ms,
		n,
		seed,
		source,
		t,
		target,
		tick,
		x,
		yaw,
		z
	} satisfies WireEvent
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
