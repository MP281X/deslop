import {Finger, Phase} from './finger.ts'
import type {Landing} from './finger.ts'
import type {Glass} from './glass.ts'

export class View {
	// Points since the last picture.
	x = 0
	y = 0
	turning = false

	private slideX = 0
	private slideY = 0

	slide(x: number, y: number) {
		this.slideX += x
		this.slideY += y
	}

	forget() {
		this.slideX = 0
		this.slideY = 0
	}

	tick(options: {readonly held: boolean}) {
		this.x = this.slideX
		this.y = this.slideY
		this.forget()
		this.turning = options.held
	}
}

export class LookFinger extends Finger {
	override phase: number = Phase.Look
	private readonly view: View

	constructor(glass: Glass, landing: Landing, view: View) {
		super(glass, landing)
		this.view = view
	}

	// All of it, at once, at any speed.
	protected override goes = (dx: number, dy: number) => {
		this.view.slide(dx, dy)
	}
}
