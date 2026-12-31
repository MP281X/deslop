// The steps of the processor in one picture.
import {Array, Number, Record, String} from 'effect'

import {f64} from '#rules/math.ts'

export const Step = {
	Camera: 0,
	Effects: 1,
	// Drawing is four steps: tiles of land, what stands on them, every write to the graphics chip, and the commands.
	Encode: 2,
	Events: 3,
	Figures: 4,
	Input: 5,
	Land: 6,
	Menu: 7,
	Props: 8,
	Replay: 9,
	Simulation: 10,
	Sound: 11,
	Terrain: 12,
	Upload: 13
} as const
export const STEPS = Record.keys(Step)
export const NO_STEPS = new Float64Array(STEPS.length)

export function stepAttributes(steps: Float64Array, pictures = 1) {
	return Record.fromEntries(
		Array.map(STEPS, (name, step) => [`step.${String.toLowerCase(name)}`, Number.round(f64(steps, step) / pictures, 2)])
	)
}

// The picture being made. What passed since the last mark was the step it names.
export class Picture {
	begun = 0
	// It went to the graphics chip; a refresh can end without one.
	drawn = false
	steps = new Float64Array(STEPS.length)
	// Those of the last one that was drawn.
	last = new Float64Array(STEPS.length)
	private marked = 0

	begin(now: number) {
		this.begun = now
		this.marked = now
		this.drawn = false
		this.steps.set(NO_STEPS)
	}

	mark(step: number) {
		const now = performance.now()
		this.steps[step] = f64(this.steps, step) + now - this.marked
		this.marked = now
	}

	// Work inside a step that is a step of its own.
	spent(step: number, ms: number) {
		this.steps[step] = f64(this.steps, step) + ms
		this.marked += ms
	}

	get work() {
		return this.marked - this.begun
	}

	end() {
		if (!this.drawn) return
		const steps = this.last
		this.last = this.steps
		this.steps = steps
	}
}
