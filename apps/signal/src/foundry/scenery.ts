// The city as three.js draws it: stone in a few dozen parts, the haze over it, the vault behind, and the two things that move
// by themselves, the great wheel and what hangs from the yoke.
import type {Option} from 'effect'
import {Array, Number} from 'effect'

import {
	AddEquation,
	BackSide,
	BufferAttribute,
	BufferGeometry,
	CustomBlending,
	DataTexture,
	DoubleSide,
	Euler,
	GLSL3,
	LessEqualDepth,
	LinearFilter,
	Matrix4,
	Mesh,
	OneFactor,
	OneMinusSrcAlphaFactor,
	ShaderMaterial,
	Sphere,
	SphereGeometry,
	Vector3
} from 'three'
import type {Object3D} from 'three'

import {AIR_FRAGMENT, AIR_VERTEX} from './air.ts'
import type {City} from './city.ts'
import {FOUNDRY_SKY, SKY_VERTEX, skyFragment} from './sky.ts'
import {FOUNDRY_HAND, STONE_VERTEX, stoneFragment} from './stone.ts'

import type {Uniforms} from '#stage/drawing.ts'
import {raw} from '#stage/raw.ts'

export function foundryMaterials(uniforms: Uniforms) {
	return {
		air: raw(
			new ShaderMaterial({
				blendDst: OneMinusSrcAlphaFactor,
				blendEquation: AddEquation,
				blendSrc: OneFactor,
				blending: CustomBlending,
				depthWrite: false,
				fragmentShader: AIR_FRAGMENT,
				glslVersion: GLSL3,
				name: 'air',
				side: DoubleSide,
				transparent: true,
				uniforms,
				vertexShader: AIR_VERTEX
			})
		),
		sky: raw(
			new ShaderMaterial({
				depthFunc: LessEqualDepth,
				depthWrite: false,
				fragmentShader: skyFragment('', FOUNDRY_SKY),
				glslVersion: GLSL3,
				name: 'sky',
				side: BackSide,
				uniforms,
				vertexShader: SKY_VERTEX
			})
		),
		stone: raw(
			new ShaderMaterial({
				fragmentShader: stoneFragment(FOUNDRY_HAND),
				glslVersion: GLSL3,
				name: 'stone',
				side: DoubleSide,
				uniforms,
				vertexShader: STONE_VERTEX
			})
		)
	}
}

export type FoundryMaterials = ReturnType<typeof foundryMaterials>

// A small picture of numbers, read softly between its pixels.
export function numbersTexture(pixels: Uint8Array<ArrayBuffer>, width: number, height: number) {
	const texture = new DataTexture(pixels, width, height)
	texture.minFilter = LinearFilter
	texture.magFilter = LinearFilter
	texture.needsUpdate = true
	return texture
}

export function skyMesh(material: ShaderMaterial) {
	const sky = new Mesh(new SphereGeometry(12, 32, 16), material)
	sky.frustumCulled = false
	sky.renderOrder = 9
	return sky
}

export function airMesh(air: City['air'], material: ShaderMaterial) {
	const geometry = new BufferGeometry()
	geometry.setAttribute('position', new BufferAttribute(air.place, 3))
	geometry.setAttribute('aOff', new BufferAttribute(air.offset, 2))
	geometry.setAttribute('aUv', new BufferAttribute(air.uv, 2))
	geometry.setAttribute('aKind', new BufferAttribute(air.kind, 4))
	geometry.setAttribute('aLight', new BufferAttribute(air.light, 2))
	geometry.setIndex(new BufferAttribute(air.index, 1))
	const haze = new Mesh(geometry, material)
	haze.frustumCulled = false
	haze.name = 'air'
	haze.renderOrder = 12
	return haze
}

export class Scenery {
	readonly parts: readonly Mesh[]
	private readonly back = new Matrix4()
	private readonly base: Matrix4
	private readonly head: City['head']
	private readonly swing = new Euler()
	private readonly turn = new Matrix4()
	private readonly wheelAxis: Vector3

	constructor(city: City, material: ShaderMaterial) {
		const head = city.head
		const attributes = {
			aHow: new BufferAttribute(city.stone.how, 4, true),
			aNet: new BufferAttribute(city.stone.net, 2, true),
			aRim: new BufferAttribute(city.stone.rim, 4, true),
			aUv: new BufferAttribute(city.stone.uv, 2),
			normal: new BufferAttribute(city.stone.normal, 4, true),
			position: new BufferAttribute(city.stone.place, 4, true)
		}
		const index = new BufferAttribute(city.stone.index, 1)
		this.head = head
		this.base = new Matrix4().makeScale(head.scale, head.scale, head.scale).setPosition(...head.shift)
		this.wheelAxis = new Vector3(Math.sin(head.wheel.yaw), 0, Math.cos(head.wheel.yaw))
		this.parts = Array.map(head.parts, (part, order) => {
			const geometry = new BufferGeometry()
			geometry.attributes = attributes
			geometry.setIndex(index)
			geometry.setDrawRange(part[0], part[1])
			geometry.boundingSphere = new Sphere(
				new Vector3(part[2] - head.shift[0], part[3] - head.shift[1], part[4] - head.shift[2]).divideScalar(head.scale),
				part[5] / head.scale
			)
			const mesh = new Mesh(geometry, material)
			// The brush looks for the last one by name: from there the metal pours.
			mesh.name = order === Number.decrement(head.parts.length) ? 'On the yoke' : 'stone'
			if (order === Number.decrement(head.parts.length)) mesh.position.set(...head.hoist.at)
			mesh.matrixAutoUpdate = false
			mesh.matrix.copy(this.base)
			mesh.matrixWorldNeedsUpdate = true
			// The last two move, so their place says nothing about whether they are seen.
			if (order >= head.parts.length - 2) mesh.frustumCulled = false
			return mesh
		})
	}

	move(clock: number) {
		const parts = this.parts
		this.pose(Array.get(parts, parts.length - 2), this.head.wheel.at, matrix => {
			matrix.multiply(this.turn.makeRotationAxis(this.wheelAxis, -0.023 * clock))
		})
		this.pose(Array.get(parts, Number.decrement(parts.length)), this.head.hoist.at, matrix => {
			this.swing.set(
				0.037 * Math.cos(1.918 * clock),
				this.head.hoist.yaw,
				0.061 * Math.sin(1.918 * clock + 0.781),
				'YXZ'
			)
			matrix
				.multiply(this.turn.makeRotationFromEuler(this.swing))
				.multiply(this.turn.makeRotationY(-this.head.hoist.yaw))
		})
	}

	// Turns a part about a point of its own.
	private pose(part: Option.Option<Object3D>, at: readonly [number, number, number], turn: (matrix: Matrix4) => void) {
		for (const one of Array.fromOption(part)) {
			one.matrix.makeTranslation(at[0], at[1], at[2])
			turn(one.matrix)
			one.matrix.multiply(this.back.makeTranslation(-at[0], -at[1], -at[2])).multiply(this.base)
			one.matrixWorldNeedsUpdate = true
		}
	}
}
