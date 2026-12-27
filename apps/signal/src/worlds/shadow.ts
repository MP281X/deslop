// The real shadow of whoever moves near me: their figures drawn once more, from where the sun stands, into a picture the floor reads.
import {Array, Predicate} from 'effect'

import {
	DoubleSide,
	LinearFilter,
	Matrix4,
	Mesh,
	OrthographicCamera,
	RawShaderMaterial,
	ShaderMaterial,
	WebGLRenderTarget
} from 'three'
import type {Object3D, WebGLRenderer} from 'three'

import type {WorldUniforms} from './light.ts'

import type {Body} from '#rules/body.ts'
import {raw} from '#stage/raw.ts'

// Outlines and strokes throw none.
const SHADELESS = /-ink$|Brush/u
// Metres the picture shows to each side of me, and its pixels.
const REACH = 4.2
const SIZE = 640
// From the picture's own -1..1 to the 0..1 a texture is read with.
const BIAS = new Matrix4().set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1)

type Caster = {readonly dark: RawShaderMaterial; readonly figure: Object3D; readonly mesh: Mesh}

function throwsShadow(node: Object3D): node is Mesh {
	return node instanceof Mesh && !SHADELESS.test(node.name)
}

export class Shadow {
	private readonly box = new WebGLRenderTarget(SIZE, SIZE, {
		generateMipmaps: false,
		magFilter: LinearFilter,
		minFilter: LinearFilter,
		resolveDepthBuffer: false,
		samples: 4
	})
	private casters: readonly Caster[] = []
	private readonly lamp = new OrthographicCamera(-REACH, REACH, REACH, -REACH, 6, 18)
	private readonly renderer: WebGLRenderer
	private readonly uniforms: WorldUniforms

	constructor(renderer: WebGLRenderer, uniforms: WorldUniforms) {
		this.renderer = renderer
		this.uniforms = uniforms
		this.uniforms.uBody.value = this.box.texture
	}

	castFrom(figure: Object3D) {
		this.castNoMore(figure)
		figure.traverse(node => {
			if (!throwsShadow(node)) return
			if (!(node.material instanceof ShaderMaterial)) return
			raw(node.material, {isCasting: !node.material.transparent})
			if (!Predicate.hasProperty(node.material.uniforms, 'uDark')) return
			const dark = raw(
				new RawShaderMaterial({
					defines: node.material.defines,
					fragmentShader: node.material.fragmentShader,
					glslVersion: node.material.glslVersion,
					side: DoubleSide,
					uniforms: {...node.material.uniforms, uDark: {value: 1}},
					vertexShader: node.material.vertexShader
				})
			)
			this.casters = [...this.casters, {dark, figure, mesh: node}]
		})
	}

	castNoMore(figure: Object3D) {
		for (const caster of this.casters) {
			if (caster.figure === figure) caster.dark.dispose()
		}
		this.casters = Array.filter(this.casters, caster => caster.figure !== figure)
	}

	render(me: Body) {
		const height = me.y + 0.9
		this.lamp.position.set(me.x, height, me.z).addScaledVector(this.uniforms.uSun.value, 12)
		this.lamp.lookAt(me.x, height, me.z)
		this.lamp.updateMatrixWorld()
		this.uniforms.uBodyM.value.copy(BIAS).multiply(this.lamp.projectionMatrix).multiply(this.lamp.matrixWorldInverse)
		this.renderer.setRenderTarget(this.box)
		this.renderer.clear()
		this.renderer.autoClear = false
		for (const caster of Array.filter(this.casters, one => one.mesh.visible)) {
			const own = caster.mesh.material
			caster.mesh.material = caster.dark
			caster.mesh.updateWorldMatrix(true, false)
			this.renderer.render(caster.mesh, this.lamp)
			caster.mesh.material = own
		}
		// oxlint-disable-next-line unicorn/no-null -- three.js calls the screen null.
		this.renderer.setRenderTarget(null)
		this.renderer.autoClear = true
	}

	dispose() {
		for (const caster of this.casters) caster.dark.dispose()
		this.box.dispose()
	}
}
