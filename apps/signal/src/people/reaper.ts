// How the reaper moves: his poses, his feet, and whether he still has his sickle.
import {Option} from 'effect'

import {poseReaper} from './reaper-poses.ts'
import {mount} from './reaper-rig.ts'
import {Tread} from './reaper-tread.ts'
import {fraction} from './vectors.ts'

import type {FoeView} from '#rules/body.ts'
import {clamp} from '#rules/math.ts'

const SIZE = 1.676
// Seconds of a breath while he waits.
const BREATH = 1.373

export class Reaper {
	readonly size = SIZE
	private isCaught = false
	private isDisarmed = false
	private readonly tread = new Tread(SIZE)

	reset() {
		this.isCaught = false
		this.isDisarmed = false
		this.tread.reset()
	}

	// `age` is how long he has been at it.
	pose(clock: number, foe: FoeView, age: number) {
		const progress = Option.match(foe.progress, {onNone: () => fraction(age / BREATH), onSome: share => clamp(share)})
		const footing = this.tread.step(clock, {x: foe.at[0], yaw: foe.yaw, z: foe.at[2]}, foe.action, progress, {
			keepPlanted: false
		})
		if (foe.action === 'deflect') {
			this.isDisarmed = !foe.isGuarding
			this.isCaught = false
		}
		if (foe.action === 'warn' || foe.action === 'idle') {
			this.isDisarmed = false
			this.isCaught = false
		}
		// The sickle comes back to his hand.
		if (foe.action === 'stagger' && this.isDisarmed && progress > 0.647) this.isCaught = true
		return mount(
			poseReaper({
				action: foe.action,
				attack: foe.attack,
				footing,
				isDisarmed: foe.action === 'fall' ? !this.isCaught : this.isDisarmed,
				isGuarding: foe.isGuarding,
				progress
			})
		).rows
	}
}
