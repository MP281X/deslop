// A drum under the fight, quicker once he has turned; a low note now and then while nothing happens.
import type {Sound} from './sound.ts'

import type {Sim} from '#rules/sim.ts'

const FIRST = [1, 0, 0, 0.5, 0, 0, 0.8, 0, 1, 0, 0.4, 0, 0, 0.6, 0, 0] as const
const SECOND = [1, 0, 0.5, 0.7, 0, 0.6, 0.9, 0, 1, 0.4, 0, 0.8, 0.5, 0, 0.9, 0.6] as const

export class Music {
	private readonly sound: Sound
	private beat = 0
	private bar = 0

	constructor(sound: Sound) {
		this.sound = sound
	}

	again() {
		this.beat = 0
	}

	step(dt: number, sim: Sim) {
		if (!sim.boss.alive || sim.boss.s === 'wait' || sim.lost) {
			this.bar += dt
			if (this.bar > 2) {
				this.bar = 0
				this.sound.play('low', 0.5)
			}
			return
		}
		this.beat += dt * (sim.boss.face === 2 ? 2.35 : 1.8)
		const n = Math.floor(this.beat * 2)
		if (n === this.bar) return
		this.bar = n
		const p = n % FIRST.length
		const loud = ((sim.boss.face === 2 ? SECOND : FIRST)[p] ?? 0) * (sim.boss.open > 0 ? 0.5 : 1)
		if (loud > 0) this.sound.play('drum', loud * 0.55)
		if (p % 4 === 2) this.sound.play('rim', 0.5)
		if (p === 0) this.sound.play('low', 0.8)
	}
}
