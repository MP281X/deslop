import {Array, MutableList, Option, Tuple, pipe} from 'effect'

import {
	BufferAttribute,
	BufferGeometry,
	Color,
	DepthTexture,
	DoubleSide,
	InterleavedBuffer,
	InterleavedBufferAttribute,
	LessEqualCompare,
	LinearFilter,
	Matrix4,
	Mesh,
	MeshBasicMaterial,
	OrthographicCamera,
	Scene,
	ShaderMaterial,
	Vector3,
	WebGLRenderTarget
} from 'three'
import type {Material} from 'three'

import {City} from './grow.ts'
import {fragment, vertex} from './paint.ts'

import {exposure} from '#foundry/cels.ts'
import {OUTLET} from '#places/ground.ts'
import type {ValleyGround} from '#places/ground.ts'
import type {Body} from '#rules/body.ts'
import type {Stage} from '#stage/drawing.ts'

function kindle(hot: Vector3[], lights: Vector3[], me: Body) {
	const range = new Float64Array([Infinity, Infinity, Infinity])
	for (const a of lights) {
		const r = (a.x - me.x) ** 2 + (a.z - me.z) ** 2
		if (r < 625 && r < (range[2] ?? 0)) {
			pipe(
				range,
				Array.findFirstIndex(value => value > r),
				Option.map(i => {
					if (i < 2) {
						range[2] = range[1] ?? Infinity
						hot[2]?.copy(hot[1] ?? a)
					}
					if (i === 0) {
						range[1] = range[0] ?? Infinity
						hot[1]?.copy(hot[0] ?? a)
					}
					range[i] = r
					hot[i]?.copy(a)
				})
			)
		}
	}
	Array.forEach(range, (d, i) => {
		if (d === Infinity) hot[i]?.set(5000, 0, 0)
	})
}

export function valley(stage: Stage, land: ValleyGround, base: ShaderMaterial, smoke: Material) {
	const offset = new Vector3(-land.survey.gate.x, -land.survey.gate.y, OUTLET - land.survey.gate.z)
	const hot = Array.makeBy(3, () => new Vector3())
	const size = 1536
	const depthTexture = new DepthTexture(size, size)
	depthTexture.compareFunction = LessEqualCompare
	depthTexture.minFilter = LinearFilter
	depthTexture.magFilter = LinearFilter
	const target = new WebGLRenderTarget(size, size, {depthTexture})
	const sun = new OrthographicCamera(-45, 45, 45, -45, 1, 580)
	const shadow = new Matrix4()
	const depth = new MeshBasicMaterial({side: DoubleSide})
	const scene = new Scene()
	const last = new Vector3(Infinity, 0, 0)
	const light = {
		cast: (one: Mesh) => {
			const shape = new Mesh(one.geometry, depth)
			shape.position.copy(one.position)
			scene.add(shape)
			return shape
		},
		dispose: () => {
			depth.dispose()
			target.dispose()
		},
		draw: (me: Body) => {
			if (Math.hypot(me.x - last.x, me.z - last.z) < 16) return
			last.set(me.x, me.y, me.z)
			sun.position.set(me.x - 144, me.y + 152, me.z - 82)
			sun.lookAt(last)
			sun.updateMatrixWorld()
			shadow.multiplyMatrices(sun.projectionMatrix, sun.matrixWorldInverse)
			const previous = stage.renderer.getRenderTarget()
			stage.renderer.setRenderTarget(target)
			stage.renderer.render(scene, sun)
			stage.renderer.setRenderTarget(previous)
		},
		uniforms: {smap: {value: depthTexture}, sun: {value: shadow}}
	}

	const material = new ShaderMaterial({
		fragmentShader: fragment,
		side: DoubleSide,

		uniforms: {
			...base.uniforms,
			...light.uniforms,
			fire: {value: hot},
			haze: {value: new Color(['#adc8ea', '#ffe6d3', '#bcdfec'][land.survey.type] ?? '#adc8ea').convertLinearToSRGB()},
			kind: {value: land.survey.type}
		},
		vertexShader: vertex
	})
	const lights = MutableList.make<Vector3>()
	const parts = MutableList.make<{
		fire: Option.Option<Mesh>
		mesh: Mesh
		radius: number
		shade: Mesh
		x: number
		z: number
	}>()
	new City(land.survey, land.town, batch => {
		const geometry = new BufferGeometry()
		const buffer = new InterleavedBuffer(batch.data, 9)
		geometry.setAttribute('position', new InterleavedBufferAttribute(buffer, 3, 0))
		geometry.setAttribute('pigment', new InterleavedBufferAttribute(buffer, 3, 3))
		geometry.setAttribute('mode', new InterleavedBufferAttribute(buffer, 1, 6))
		geometry.setAttribute('uv', new InterleavedBufferAttribute(buffer, 2, 7))
		geometry.setIndex(new BufferAttribute(batch.index, 1))
		const mesh = new Mesh(geometry, material)
		mesh.position.copy(offset)
		mesh.renderOrder = batch.far ? 2 : 0
		stage.scene.add(mesh)

		MutableList.append(parts, {
			fire: pipe(
				Option.some(batch.fx),
				Option.filter(Array.isArrayNonEmpty),
				Option.map(fx => {
					const drawings = Array.map(fx, one => {
						const point = new Vector3(one[0], one[1], one[2]).add(offset)
						if (one[5] === 3 && one[3] > 5) MutableList.append(lights, point)
						return Tuple.make(point.x, point.y, point.z, one[3], one[4], one[5], one[6], one[7])
					})
					const sheet = new Mesh(exposure(drawings), smoke)
					stage.scene.add(sheet)
					return sheet
				})
			),
			mesh,
			radius: batch.far ? Infinity : batch.radius,
			shade: light.cast(mesh),
			x: batch.x + offset.x,
			z: batch.z + offset.z
		})
	}).build()

	const lamps = MutableList.toArray(lights)
	const sections = MutableList.toArray(parts)
	material.addEventListener('dispose', () => {
		light.dispose()
		for (const part of sections) {
			part.mesh.geometry.dispose()
			Option.map(part.fire, fire => {
				fire.geometry.dispose()
			})
		}
	})
	return {
		material,
		show: (me: Body) => {
			const inValley = me.z > -13 || Math.abs(me.x) > 12
			for (const section of sections) {
				const edge = Math.hypot(section.x - me.x, section.z - me.z) - section.radius
				section.mesh.visible = inValley && edge < 128
				section.shade.visible = edge < 72
				for (const layer of Option.toArray(section.fire)) layer.visible = section.mesh.visible
			}
			if (inValley) {
				kindle(hot, lamps, me)
				light.draw(me)
			}
		}
	}
}
