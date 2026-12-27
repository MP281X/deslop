// A controller: its sticks run and look, and its buttons say the same words as the thumbs.
import {Array, MutableHashSet, Number, Option, Predicate, Tuple, pipe} from 'effect'

import type {Command, Order} from '#rules/hero.ts'
import {clamp} from '#rules/math.ts'

const BUTTONS: readonly (readonly [index: number, name: Command])[] = [
	[0, 'jump'],
	[1, 'dodge'],
	[2, 'cut'],
	[3, 'deflect'],
	[4, 'deflect'],
	[5, 'deflect'],
	[6, 'dodge'],
	[7, 'cut']
]

export type PadHost = {
	readonly look: (dx: number, dy: number) => void
	readonly order: (order: Order) => void
	// Somebody holds it.
	readonly touched: () => void
}

// Nothing near the middle, all of it a little before the rim.
function stickOf(pad: Gamepad, first: number) {
	const x = pad.axes[first] ?? 0
	const y = pad.axes[Number.increment(first)] ?? 0
	const long = Math.hypot(x, y)
	const by = long > 0 ? clamp((long - 0.17) / 0.78) / long : 0
	return Tuple.make(x * by, y * by)
}

export class Pad {
	// Right and back, up to 1.
	stick: readonly [number, number] = [0, 0]

	private readonly down = MutableHashSet.empty<number>()
	private readonly host: PadHost
	// A cut that stays down becomes the heavy blow.
	private heldAt = Option.none<number>()

	constructor(host: PadHost) {
		this.host = host
	}

	read(dt: number, now: number) {
		this.stick = [0, 0]
		pipe(
			navigator.getGamepads(),
			Array.findFirst(pad => Predicate.isNotNull(pad) && pad.connected),
			Option.flatMap(Option.fromNullOr),
			Option.map(pad => {
				this.stick = stickOf(pad, 0)
				const [x, y] = stickOf(pad, 2)
				if (x !== 0 || y !== 0) {
					this.host.look(Math.sign(x) * Math.abs(x) ** 1.6 * 3.3 * dt, Math.sign(y) * Math.abs(y) ** 1.6 * 2 * dt)
				}
				for (const button of BUTTONS) this.press(pad, button, now)
				if (!Option.exists(this.heldAt, at => now - at > 220)) return
				this.heldAt = Option.none()
				this.host.order({isDown: true, name: 'heavy', way: Option.none()})
			})
		)
	}

	private press(pad: Gamepad, button: readonly [index: number, name: Command], now: number) {
		const state = pad.buttons[button[0]]
		const isDown = Predicate.isNotUndefined(state) && (state.pressed || state.value > 0.35)
		if (isDown === MutableHashSet.has(this.down, button[0])) return
		if (isDown) MutableHashSet.add(this.down, button[0])
		else MutableHashSet.remove(this.down, button[0])
		this.host.touched()
		if (button[1] === 'cut') this.heldAt = isDown ? Option.some(now) : Option.none()
		const isAimed = button[1] === 'dodge' && Math.hypot(this.stick[0], this.stick[1]) > 0.3
		this.host.order({isDown, name: button[1], way: isAimed ? Option.some(this.stick) : Option.none()})
	}
}
