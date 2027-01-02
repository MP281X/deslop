// What all devices come to: the presses that are down, where he is to walk and whether he runs, and how the view turns.
import {MutableHashSet, Option, Schema} from 'effect'

import {feel} from './feel.ts'
import {Press} from './presses.ts'
import type {Change} from './presses.ts'
import type {Dot} from './strokes.ts'
import type {Touch} from './touch.ts'

import {RUN} from '#rules/wire.ts'

const REST: Dot = {x: 0, y: 0}
// Points the view turns, whom he tapped or -1, whether to lock on or let go, and which way to the next one.
const NOTHING = {pick: -1, toggle: false, wheel: 0, x: 0, y: 0}

export const Device = Schema.Literals(['keys', 'pad', 'touch'])

function leans(at: Dot) {
	return at.x !== 0 || at.y !== 0
}

export class Controls {
	device: typeof Device.Type = matchMedia('(pointer: fine)').matches ? 'keys' : 'touch'
	// Which way the walking keys point, each to 1, and how a controller's left stick leans.
	keys = REST
	pad = REST
	// Shift, as last seen.
	shift = false
	// Tapped, he runs on with nothing held: until he stands, strikes, is hit or it is tapped again.
	runsOn = false

	private asked = NOTHING
	private readonly down = MutableHashSet.empty<number>()
	private hurried = 0
	private slow = false
	private stood = 0
	private readonly on: (change: Change) => void
	private readonly touch: Touch

	constructor(touch: Touch, on: (change: Change) => void) {
		this.on = on
		this.touch = touch
	}

	change(change: Change) {
		const pressed = change.hold === 'pressed'
		if (change.press === Press.Lock) {
			if (pressed) this.asked = {...this.asked, toggle: true}
			return
		}
		if (change.press === Press.Walk) {
			if (pressed) {
				this.slow = !this.slow
				this.runsOn = false
			}
			return
		}
		if (pressed) this.pressed(change.press)
		else MutableHashSet.remove(this.down, change.press)
		if (change.press !== Press.Run) this.on(change)
	}

	private pressed(press: number) {
		MutableHashSet.add(this.down, press)
		if (press === Press.Run) this.runsOn = !this.runsOn && this.moves
		else if (press === Press.Cut || press === Press.Load || press === Press.Parry) this.runsOn = false
	}

	// With Shift: that it is held is told by every event, so it is never kept as a press that is down.
	dash(at: number) {
		this.on({at, flick: Option.none(), hold: 'pressed', press: Press.Dodge})
	}

	pick(slot: number) {
		this.asked = {...this.asked, pick: slot}
	}

	turn(x: number, y: number) {
		this.asked = {...this.asked, x: this.asked.x + x, y: this.asked.y + y}
	}

	wheel(way: number) {
		this.asked = {...this.asked, wheel: way}
	}

	// All that was asked of the view since the last picture.
	look() {
		const asked = this.asked
		this.asked = NOTHING
		return {
			...asked,
			held: this.touch.view.turning,
			x: this.touch.view.x + asked.x * feel.mouse.turn,
			y: this.touch.view.y + asked.y * feel.mouse.turn
		}
	}

	private get lean() {
		if (leans(this.keys)) {
			const share = (this.slow ? feel.walk.slow : 1) / Math.hypot(this.keys.x, this.keys.y)
			return {x: this.keys.x * share, y: this.keys.y * share}
		}
		return leans(this.pad) ? this.pad : this.touch.stick
	}

	private get moves() {
		const lean: Dot = this.lean
		return Math.hypot(lean.x, lean.y) >= 0.1
	}

	private get runs() {
		return (
			this.shift ||
			this.runsOn ||
			MutableHashSet.has(this.down, Press.Run) ||
			MutableHashSet.has(this.down, Press.Dodge)
		)
	}

	// Right and ahead, to 1, and past it when he is to run.
	get stick() {
		const lean: Dot = this.lean
		const long = Math.hypot(lean.x, lean.y)
		return long >= 0.1 && this.runs ? {x: (lean.x / long) * RUN, y: (lean.y / long) * RUN} : lean
	}

	// How far he is in a run. The rules end it, and a tapped one does not come back by itself.
	ran(hurry: number) {
		if (hurry === 0 && this.hurried > 0) this.runsOn = false
		this.hurried = hurry
	}

	// Once a picture. From one key to the next he stands for a moment.
	tick(ms: number) {
		this.stood = this.moves ? 0 : this.stood + ms
		if (this.stood > feel.walk.stands) this.runsOn = false
	}

	// Calls off everything that is held.
	release(at: number) {
		this.asked = NOTHING
		this.keys = REST
		this.pad = REST
		this.shift = false
		this.runsOn = false
		for (const press of this.down) this.on({at, flick: Option.none(), hold: 'taken', press})
		MutableHashSet.clear(this.down)
	}
}
