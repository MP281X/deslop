import {Array, Number, Predicate} from 'effect'

import {Vector3} from 'three'
import type {Matrix4} from 'three'

import type {Body} from '#rules/body.ts'
import {clamp, wrap} from '#rules/math.ts'

// The 13 columns are sewn to the mantle. Each row hangs from the one above, in the turning frame of the body.
export class Cloth {
	private readonly nodes = Array.makeBy(117, k => {
		const i = Math.floor(k / 9)
		const x = Number.decrement(i / 6)
		const h = (k % 9) / 8
		const rest = new Vector3(
			x * (0.305 + 0.364 * h),
			0.184 + 0.082 * Math.cos(i * 1.34 + 0.44 * Math.sin(4 * h)) + 0.17 * h + 0.045 * Math.sin(x * 9 + h * 6),
			1.582 - h * 1.36 - 0.12 * x * x * (1 - h)
		)
		return {h, i, p: rest.clone(), rest, v: new Vector3(), x}
	})
	private readonly goal = new Vector3()
	private readonly old = new Vector3()
	private readonly up = new Vector3(0, 0, 1)
	private readonly shift = new Vector3()
	private yaw = 0
	private last = -1
	private wind = 0
	step(body: Body, bones: readonly Matrix4[]) {
		const torso = bones[0]
		if (Predicate.isUndefined(torso) || body.clock - this.last < 1 / 48 - 0.001) return
		const reset = this.last < 0 || body.clock - this.last > 0.15
		const turn = clamp(wrap(this.yaw - body.yaw), -0.27, 0.27)
		this.yaw = body.yaw
		this.last = body.clock
		this.wind += (clamp(body.pace / 6) - this.wind) * 0.18
		const run = this.wind
		this.shift
			.set(body.dx / 40, -body.dz / 40, 0)
			.applyAxisAngle(this.up, -body.yaw)
			.clampLength(0, 0.21)
		Array.forEach(this.nodes, (node, k) => {
			const goal = this.goal
				.set(0.294 * node.x, 0.179 + 0.025 * Math.cos(node.i * 1.34), 0.524 - 0.074 * node.x * node.x)
				.applyMatrix4(torso)
			goal.x +=
				node.x * node.h * (0.365 - 0.23 * run) + 0.058 * node.h * Math.sin(body.clock * 4 + node.h * 4 + node.x * 2)
			goal.y += node.h * (0.23 + run * 1.24) + 0.055 * Math.cos(node.i * 1.34 + 0.5 * node.h)
			goal.z -= node.h * (1.34 - run * 0.86)
			const top = this.nodes[Number.decrement(k)]
			if (reset || node.h === 0 || Predicate.isUndefined(top)) {
				node.p.copy(goal)
				node.v.set(0, 0, 0)
			} else {
				const old = this.old.copy(node.p).sub(this.shift).applyAxisAngle(this.up, turn)
				node.v.applyAxisAngle(this.up, turn).multiplyScalar(0.8).addScaledVector(goal.sub(old), 0.065)
				node.v.setZ(node.v.z + -0.006 + 0.009 * run)
				node.v.setY(node.v.y + 0.005 * node.h * Math.sin(5 * body.clock - 4 * node.h + node.x) + 0.024 * run)
				node.p.copy(old).add(node.v)
				const gap = node.p.distanceTo(top.p)
				if (gap > 0.182) node.p.lerp(top.p, 1 - 0.182 / gap)
				const left = this.nodes[k - 9]
				if (Predicate.isNotUndefined(left)) {
					node.p.setX(node.p.x + (left.p.x + (0.59 + 0.73 * node.h - 0.46 * node.h * run) / 12 - node.p.x) * 0.14)
					node.p.setZ(node.p.z + (left.p.z - node.p.z) * 0.14)
				}
				node.p.setZ(Number.max(0.148, node.p.z))
				node.p.setY(Number.max(node.p.y, clamp(node.h * 3) * (0.35 + run * node.h * 0.97)))
				node.v.copy(node.p).sub(old).clampLength(0, 0.11)
			}
			bones[k + 15]?.makeTranslation(node.p.x - node.rest.x, node.p.y - node.rest.y, node.p.z - node.rest.z)
		})
	}
}
