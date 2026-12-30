// Where the Doorman's door falls flat the paving breaks. One place at a time: it lies for a while and goes back into the
// ground.
import {Number, Option} from 'effect'

import {PAVING_LOOK} from '#figure/looks.ts'
import type {ActorPose, CastRenderer} from '#render/cast.ts'
import type {WireEvent} from '#rules/frame.ts'
import {forRange} from '#rules/math.ts'
import {ACTORS} from '#rules/wire.ts'

// Seconds.
const LIES = 9
const SINKS = 0.7
const BONES = 20
// No body has this place.
const PLACE = Number.increment(ACTORS)

export class Paving {
	private born = -Infinity
	private readonly cast: CastRenderer
	private readonly pose: ActorPose = {
		cloth: {},
		colour: -1,
		frost: 0,

		ink: 0,
		light: 0,
		line: Option.none(),
		pieces: new Float32Array(BONES * 12),
		plane: new Float32Array(4),
		ribbons: [],
		soaked: 0,
		tear: Option.none(),
		wake: Option.none()
	}
	private y = 0

	constructor(cast: CastRenderer) {
		this.cast = cast
	}

	hear(events: readonly WireEvent[], now: number) {
		for (const event of events) if (event.n === 'crack') this.breaks(event, now)
	}

	private breaks(event: WireEvent, now: number) {
		const far = Math.hypot(event.dx, event.dz)
		const x = event.dx / far
		const z = event.dz / far
		this.born = now
		this.y = event.y - 0.02
		forRange(0, BONES, bone => {
			this.pose.pieces.set([x, 0, -z, event.x, 0, 1, 0, this.y, z, 0, x, event.z], bone * 12)
		})
	}

	// It goes with him who broke it.
	show(now: number, options: {readonly stays: boolean}) {
		if (!options.stays) this.born = Number.min(this.born, now - LIES)
		const t = now - this.born
		if (t > LIES + SINKS) {
			this.cast.hide(PLACE)
			return
		}
		const gone = Number.max(0, t - LIES) / SINKS
		forRange(0, BONES, bone => {
			this.pose.pieces[bone * 12 + 7] = this.y - 0.4 * gone * gone
		})
		this.cast.write(PLACE, PAVING_LOOK, this.pose)
	}
}
