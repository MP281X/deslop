// The first giant: a cloak, wide antlers and a glowing heart.
import {Array, Number} from 'effect'

import {Giant} from './giant.ts'
import type {Body, GiantKind} from './giant.ts'

import type {Rider} from '#game/rider.ts'
import {colours} from '#rig/colours.ts'
import {GIANT_BONES, GIANT_POSES, blend, giantFrames} from '#rig/poses.ts'
import type {GiantPose} from '#rig/poses.ts'
import {back, clamp, normal, sub} from '#rig/space.ts'
import {VariantId} from '#room/contract.ts'

const SHARED = '#efe6d4 #ff4326 #17141f #ffd98a #ff7a3c'
const CLOAKS = [
	// oxlint-disable-next-line @deslop/lint/no-blue -- the giant's cloak is painted at dusk, it is no colour of the interface
	colours(`#3f3d74 #2b2a55 #6b5877 #c9943a ${SHARED}`),
	// oxlint-disable-next-line @deslop/lint/no-blue -- the giant's cloak is painted at dusk, it is no colour of the interface
	colours(`#2c5a63 #1d3e4c #587a7c #8f9c3a ${SHARED}`),
	colours(`#74364a #4c2239 #8a5a6c #e2c07a ${SHARED}`)
]

const BODY: Body = {
	colours: n => CLOAKS[n % 3] ?? colours(SHARED),
	figure: 'antlers',
	// Straight out of the heart, with some of your speed.
	fling: (from, loose) => {
		const [x, y] = loose.at
		const away = sub(from, [clamp(x, -0.2, 0.2), clamp(y, 0.75, 1.2), 0.4])
		const long = Math.hypot(...away)
		const out = normal([away[0], away[1], away[2] * 0.6])
		const force = (40 * loose.size ** 0.5 * clamp(loose.speed / 58, 0.8, 1.5)) / (0.6 + long)
		return {
			by: [
				loose.vs * (0.16 + 0.24 / (0.7 + long)) - out[2] * force * 0.4 + loose.chance(1) * 9,
				out[0] * force + loose.chance(2) * 9,
				out[1] * force * 0.8 + 15 + loose.chance(3) * 12
			],
			drag: 0,
			falls: 30,
			spin: [loose.chance(4) * 5 - 2, loose.chance(5) * 4, loose.chance(6) * 5],
			wait: Number.max(0, long - 0.25) * 0.16
		}
	},
	haze: 1,
	pieces: 'rubble',
	rest: Array.map(giantFrames(GIANT_POSES.rest), back),
	shape: 'whole',
	size: 25.5,
	whole: [GIANT_BONES.head]
}

// No two in a row stand the same: the other arm up, or both wide.
function arms(pose: GiantPose, n: number) {
	if (n % 3 === 1) {
		return {
			drape: pose.drape,
			head: [-pose.head[0], pose.head[1], -pose.head[2]],
			left: [-pose.right[0], pose.right[1], pose.right[2]],
			right: [-pose.left[0], pose.left[1], pose.left[2]],
			sway: [-pose.sway[0], pose.sway[1], pose.sway[2]]
		} satisfies GiantPose
	}
	if (n % 3 === 0) return pose
	return {
		...pose,
		left: [pose.left[0] * 1.2, pose.left[1] + 0.95, pose.left[2]],
		right: [pose.right[0] * 1.15, pose.right[1] - 0.15, pose.right[2]]
	} satisfies GiantPose
}

class Antlers extends Giant {
	private now: GiantPose = GIANT_POSES.idle
	private isNew = true

	protected override pose(tick: number, near: number, rider: Rider, now: number) {
		const flinch = clamp(1 - (now - this.hit) / 0.9, 0, 1)
		const goal = blend(blend(GIANT_POSES.idle, GIANT_POSES.reach, near), GIANT_POSES.flinch, flinch)
		this.now = this.isNew ? goal : blend(this.now, goal, 0.34)
		this.isNew = false
		const slow = Math.sin(tick * 0.13 + this.n)
		const quick = Math.sin(tick * 0.21 + this.n * 2)
		const beat = 1 + 0.06 * Number.max(0, Math.sin(tick * 0.9))
		const [lift, heart] = this.now.drape
		const [yaw, nod, tilt] = this.now.head
		const [lx, ly, lz] = this.now.left
		const [rx, ry, rz] = this.now.right
		const [sway, lean, bow] = this.now.sway
		return giantFrames(
			arms(
				{
					drape: [lift + quick * 0.12 + this.up * 0.5, heart * beat, 0],
					head: [yaw + clamp((rider.x - this.x) * 0.02, -0.4, 0.4) + quick * 0.05, nod, tilt],
					left: [lx, ly + quick * 0.05 + this.up * 0.5, lz],
					right: [rx, ry + slow * 0.08 + this.up * 0.2, rz + quick * 0.05],
					sway: [sway + slow * 0.012, lean + slow * 0.05, bow + quick * 0.015]
				},
				this.n
			)
		)
	}
}

export const antlers: GiantKind = {
	body: BODY,
	giant: (n, stand) => new Antlers(n, stand, BODY),
	id: VariantId.make('antlers'),
	isHigh: true,
	name: 'Antlers'
}
