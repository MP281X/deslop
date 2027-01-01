import {Array, Function, Number, Option, Predicate, pipe} from 'effect'

import type {Controls} from './controls.ts'
import {feel} from './feel.ts'
import {Press} from './presses.ts'

import {smaller} from '#rules/math.ts'

// Where each press is on a controller, the last two under its sticks.
const BUTTONS = [
	{at: 0, press: Press.Jump},
	{at: 1, press: Press.Dodge},
	{at: 2, press: Press.Cut},
	{at: 3, press: Press.Load},
	{at: 4, press: Press.Parry},
	{at: 5, press: Press.Hook},
	{at: 11, press: Press.Lock},
	{at: 10, press: Press.Run}
] as const

// `share` is what a stick leaning that far counts for, 0 at rest.
function stickOf(pad: Gamepad, first: number) {
	const x = pad.axes[first] ?? 0
	const y = pad.axes[Number.increment(first)] ?? 0
	const far = Math.hypot(x, y)
	return {share: far > feel.pad.dead ? smaller(1, (far - feel.pad.dead) / (1 - feel.pad.dead)) / far : 0, x, y}
}

export class Pad {
	private readonly controls: Controls
	private down: readonly boolean[] = []
	// What was held before he played must be let go first, or it would strike on its own.
	private ready = false

	constructor(controls: Controls) {
		this.controls = controls
	}

	// Once a picture: a controller sends no events.
	tick(at: number, ms: number) {
		this.controls.pad = {x: 0, y: 0}
		if (!Predicate.hasProperty(navigator, 'getGamepads')) return
		pipe(
			navigator.getGamepads(),
			Array.findFirst(pad => pad?.connected === true),
			Option.filter(Predicate.isNotNull),
			Option.map(pad => {
				this.read(pad, at, ms)
			})
		)
	}

	private read(pad: Gamepad, at: number, ms: number) {
		const walk = stickOf(pad, 0)
		const look = stickOf(pad, 2)
		const down = Array.map(BUTTONS, one => {
			const button = pad.buttons[one.at]
			return button?.pressed === true || (button?.value ?? 0) > feel.pad.pull
		})
		const leans = walk.share > 0 || look.share > 0
		if (!leans && !Array.some(down, Function.identity)) this.ready = true
		if (!this.ready) return
		if (leans) this.controls.device = 'pad'
		const turn = look.share * smaller(ms, 50) * feel.pad.turn
		this.controls.turn(look.x * turn, look.y * turn)
		this.controls.pad = {x: walk.x * walk.share, y: -walk.y * walk.share}
		Array.forEach(BUTTONS, (one, nth) => {
			if (down[nth] === (this.down[nth] === true)) return
			this.controls.device = 'pad'
			this.controls.change({
				at,
				flick: Option.none(),
				hold: down[nth] === true ? 'pressed' : 'released',
				press: one.press
			})
		})
		this.down = down
	}

	// It is gone, or nobody listens to it any more.
	drop(at: number) {
		this.controls.runsOn = false
		this.controls.pad = {x: 0, y: 0}
		Array.forEach(BUTTONS, (one, nth) => {
			if (this.down[nth] === true) this.controls.change({at, flick: Option.none(), hold: 'taken', press: one.press})
		})
		this.release()
	}

	get holds() {
		return Array.some(this.down, Function.identity)
	}

	release() {
		this.down = []
		this.ready = false
	}
}
