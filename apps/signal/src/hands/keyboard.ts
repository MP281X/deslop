import {Array, HashMap, MutableHashSet, Number, Option, Struct, pipe} from 'effect'

import type {Controls} from './controls.ts'
import {Press} from './presses.ts'

import {clamp} from '#rules/math.ts'

const KEYS = HashMap.make(['KeyQ', Press.Lock], ['Space', Press.Jump], ['KeyE', Press.Hook], ['KeyC', Press.Walk])
const WAYS = HashMap.make(
	['KeyW', {x: 0, y: 1}],
	['KeyA', {x: -1, y: 0}],
	['KeyS', {x: 0, y: -1}],
	['KeyD', {x: 1, y: 0}]
)

// Held through the opening, these count from the first picture on; any other key has to be pressed again.
export function waits(event: KeyboardEvent) {
	return HashMap.has(WAYS, event.code) || event.code === 'Space'
}

export class Keyboard {
	private readonly controls: Controls
	private readonly down = MutableHashSet.empty<string>()
	private dashed = false

	constructor(controls: Controls) {
		this.controls = controls
	}

	key(event: KeyboardEvent) {
		this.modifier(event)
		if (event.type === 'keydown' && event.repeat) return
		if (event.key === 'Shift') this.dash(event)
		else if (HashMap.has(KEYS, event.code) || HashMap.has(WAYS, event.code)) this.turn(event)
	}

	// Every key and every move of the mouse tells Shift anew: its release may be lost, and a mouse move can tell it before the
	// key does. Only the key itself dashes; any release seen lets it dash again.
	modifier(event: KeyboardEvent | PointerEvent) {
		this.controls.shift = event.shiftKey
		if (!event.shiftKey) this.dashed = false
	}

	private dash(event: KeyboardEvent) {
		event.preventDefault()
		this.controls.device = 'keys'
		if (this.dashed || event.type !== 'keydown') return
		this.dashed = true
		this.controls.dash(event.timeStamp)
	}

	private turn(event: KeyboardEvent) {
		event.preventDefault()
		const pressed = event.type === 'keydown'
		if (pressed === MutableHashSet.has(this.down, event.code)) return
		this.controls.device = 'keys'
		if (pressed) MutableHashSet.add(this.down, event.code)
		else MutableHashSet.remove(this.down, event.code)
		this.walk()
		pipe(
			KEYS,
			HashMap.get(event.code),
			Option.map(press => {
				this.controls.change({at: event.timeStamp, flick: Option.none(), hold: pressed ? 'pressed' : 'released', press})
			})
		)
	}

	private walk() {
		const ways = pipe(
			this.down,
			Array.fromIterable,
			Array.flatMap(code => Option.toArray(HashMap.get(WAYS, code)))
		)
		this.controls.keys = {
			x: clamp(Number.sumAll(Array.map(ways, Struct.get('x'))), -1),
			y: clamp(Number.sumAll(Array.map(ways, Struct.get('y'))), -1)
		}
	}

	release() {
		this.dashed = false
		MutableHashSet.clear(this.down)
	}
}
