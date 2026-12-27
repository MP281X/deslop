// Everybody of one build in one draw call, and their pen lines in a second one.
import {Array} from 'effect'

import {
	DataTexture,
	DynamicDrawUsage,
	FloatType,
	Frustum,
	InstancedBufferAttribute,
	Matrix4,
	Mesh,
	RGBAFormat,
	Sphere,
	Vector3
} from 'three'
import type {Camera, ShaderMaterial} from 'three'

import type {Sewn} from './garment.ts'
import {ROW} from './skeleton.ts'

import type {Vec3} from '#rules/math.ts'

// Farther away nobody sees a pen line.
const INKED = 21

// One of them, where it stands and which pose is its own.
export type Stand = {
	readonly at: Vec3
	// Which of the four workers it is, 4 for the enemy and 5 for the cart.
	readonly dress: number
	readonly row: number
	// 1 while a white warning shows, 2 while a red one does.
	readonly sign: number
	readonly size: number
	readonly yaw: number
}

// The ball round a figure: how far ahead of its feet and how high its middle is.
export type Ball = {readonly ahead: number; readonly high: number; readonly radius: number}

// A row of numbers per figure for the shader, three of them per texel row of a bone.
export function posesOf(rows: Float32Array) {
	return new DataTexture(rows, ROW / 4, rows.length / ROW, RGBAFormat, FloatType)
}

export class View {
	private readonly ball = new Sphere()
	private readonly eye = new Vector3()
	private readonly frustum = new Frustum()

	constructor(camera: Camera) {
		this.eye.copy(camera.position)
		this.frustum.setFromProjectionMatrix(
			new Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse)
		)
	}

	private around(stand: Stand, ball: Ball) {
		const ahead = ball.ahead * stand.size
		this.ball.center.set(
			stand.at[0] + Math.sin(stand.yaw) * ahead,
			stand.at[1] + ball.high * stand.size,
			stand.at[2] + Math.cos(stand.yaw) * ahead
		)
		this.ball.radius = ball.radius * stand.size
		return this.ball
	}

	sees(stand: Stand, ball: Ball) {
		return this.frustum.intersectsSphere(this.around(stand, ball))
	}

	isNear(stand: Stand, ball: Ball) {
		return this.around(stand, ball).center.distanceToSquared(this.eye) < (INKED + ball.radius * stand.size) ** 2
	}
}

export class Figure {
	readonly ink: Mesh
	readonly mesh: Mesh
	private readonly detail: InstancedBufferAttribute
	private readonly geometry: Sewn
	private readonly origin: InstancedBufferAttribute

	constructor(options: {
		readonly geometry: Sewn
		readonly line: ShaderMaterial
		readonly most: number
		readonly name: string
		readonly paint: ShaderMaterial
	}) {
		this.geometry = options.geometry
		this.detail = new InstancedBufferAttribute(new Float32Array(4 * options.most), 4).setUsage(DynamicDrawUsage)
		this.origin = new InstancedBufferAttribute(new Float32Array(4 * options.most), 4).setUsage(DynamicDrawUsage)
		this.geometry.setAttribute('origin', this.origin)
		this.geometry.setAttribute('detail', this.detail)
		this.mesh = new Mesh(this.geometry, options.paint)
		this.mesh.name = options.name
		this.mesh.frustumCulled = false
		this.ink = new Mesh(this.geometry, options.line)
		this.ink.name = `${options.name}-ink`
		this.ink.frustumCulled = false
	}

	show(stands: readonly Stand[], options: {readonly isInked: boolean}) {
		Array.forEach(stands, (stand, index) => {
			this.origin.setXYZW(index, stand.at[0], stand.at[1], stand.at[2], stand.yaw)
			this.detail.setXYZW(index, stand.row, stand.dress, stand.size, stand.sign)
		})
		this.geometry.instanceCount = stands.length
		this.mesh.visible = Array.isReadonlyArrayNonEmpty(stands)
		this.ink.visible = options.isInked
		this.origin.needsUpdate = true
		this.detail.needsUpdate = true
	}

	// Only those the camera sees. Their poses and their way go on behind the lens.
	showSeen(stands: readonly Stand[], view: View, ball: Ball) {
		const seen = Array.filter(stands, stand => view.sees(stand, ball))
		this.show(seen, {isInked: Array.some(seen, stand => view.isNear(stand, ball))})
	}

	dispose() {
		this.geometry.dispose()
	}
}
