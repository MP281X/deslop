// The thumb that turns the view, and the view's short run-out after it.
import {Finger, Phase} from './finger.ts'
import type {Landing} from './finger.ts'
import type {Glass} from './glass.ts'

import {smaller} from '#rules/math.ts'

// Milliseconds the view runs on after the thumb.
const GLIDE = 60
// Points a millisecond it does so at most.
const FASTEST = 1.2

export class View {
	// Points since the last picture.
	x = 0
	y = 0
	turning = false

	private glideX = 0
	private glideY = 0
	private slideX = 0
	private slideY = 0

	slide(x: number, y: number) {
		this.slideX += x
		this.slideY += y
	}

	glide(x: number, y: number) {
		this.glideX = x
		this.glideY = y
	}

	forget() {
		this.glide(0, 0)
		this.slideX = 0
		this.slideY = 0
	}

	tick(ms: number, options: {readonly held: boolean}) {
		const by = GLIDE * (1 - Math.exp(-ms / GLIDE))
		this.x = this.slideX + this.glideX * by
		this.y = this.slideY + this.glideY * by
		this.slideX = 0
		this.slideY = 0
		const left = 1 - by / GLIDE
		const runs = Math.hypot(this.glideX, this.glideY) * left >= 0.01
		this.glide(runs ? this.glideX * left : 0, runs ? this.glideY * left : 0)
		this.turning = options.held || runs
	}
}

export class LookFinger extends Finger {
	override phase: number = Phase.Look
	private readonly view: View

	constructor(glass: Glass, landing: Landing, view: View) {
		super(glass, landing)
		this.view = view
		view.glide(0, 0)
	}

	// All of it, at once, at any speed.
	protected override goes = (dx: number, dy: number) => {
		this.view.slide(dx, dy)
	}

	protected override left = (at: number, options: {readonly lost: boolean}) => {
		if (options.lost) return
		const share = at - this.at > 30 || this.speed < 0.1 ? 0 : smaller(1, FASTEST / this.speed)
		this.view.glide(this.vx * share, this.vy * share)
	}
}
