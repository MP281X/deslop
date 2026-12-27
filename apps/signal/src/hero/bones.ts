// The 21 places the knight's skin hangs from, out of the joints of a pose.
import {Array} from 'effect'

import {Matrix4, Quaternion, Vector3} from 'three'

import {boneAt, scale, sub} from './frames.ts'
import type {Frame, Pose} from './pose.ts'

import {forRange, soft} from '#rules/math.ts'

// The first place of each kind; those of a pair lie side by side, the right one first.
const BONE = {boot: 2, chest: 1, fore: 6, head: 0, left: 8, shin: 4, spine: 11, sword: 9, thigh: 19, upper: 17} as const

function place(matrix: Matrix4, frame: Frame) {
	forRange(0, 4, column => {
		new Vector3(...(frame[column] ?? frame[3])).toArray(matrix.elements, 4 * column)
	})
}

export class Bones {
	readonly places: readonly Matrix4[] = Array.makeBy(BONE.thigh + 2, () => new Matrix4())
	private readonly from = new Quaternion()
	private readonly grasp = new Matrix4()
	private readonly to = new Quaternion()

	get chest() {
		return this.placeOf(BONE.chest)
	}

	private placeOf(bone: number) {
		return this.places[bone] ?? this.grasp
	}

	private put(bone: number, frame: Frame) {
		place(this.placeOf(bone), frame)
	}

	// The free left hand goes on along its arm, and turns onto the handle as it takes it.
	private hold(pose: Pose, fore: Frame) {
		const hand = this.placeOf(BONE.left)
		const weight = soft(pose.two, 0.035, 0.56)
		place(hand, weight >= 1 ? pose.grips[1] : [scale(fore[1], -1), scale(fore[2], -1), fore[0], fore[3]])
		if (weight <= 0 || weight >= 1) return
		place(this.grasp, pose.grips[1])
		this.from.setFromRotationMatrix(hand)
		this.to.setFromRotationMatrix(this.grasp)
		hand.makeRotationFromQuaternion(this.from.slerp(this.to, weight)).setPosition(...fore[3])
	}

	follow(pose: Pose) {
		this.put(BONE.head, pose.head)
		this.put(BONE.chest, pose.chest)
		this.put(BONE.sword, pose.grips[0])
		Array.forEach(pose.spine, (bone, index) => {
			this.put(BONE.spine + index, bone)
		})
		Array.forEach(pose.legs, (leg, index) => {
			this.put(BONE.boot + index, leg.boot)
			this.put(BONE.shin + index, boneAt(leg.ankle, sub(leg.knee, leg.ankle), leg.boot[2]))
			this.put(BONE.thigh + index, boneAt(leg.hip, sub(leg.hip, leg.knee), pose.pelvis[2]))
		})
		Array.forEach(pose.arms, (arm, index) => {
			const fore = boneAt(arm.hand, sub(arm.elbow, arm.hand), pose.chest[2])
			this.put(BONE.fore + index, fore)
			this.put(BONE.upper + index, boneAt(arm.root, sub(arm.root, arm.elbow), pose.chest[2]))
			if (index === 1) this.hold(pose, fore)
		})
	}
}
