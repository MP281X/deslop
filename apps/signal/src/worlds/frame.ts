// What every world does for a frame, whatever it is made of.
import {LinearSRGBColorSpace} from 'three'

import type {WorldUniforms} from './light.ts'
import {Shadow} from './shadow.ts'

import type {Body} from '#rules/body.ts'
import type {Vec3} from '#rules/math.ts'
import type {Stage} from '#stage/drawing.ts'

export class View {
	readonly shadow: Shadow
	private readonly stage: Stage
	private readonly uniforms: WorldUniforms

	constructor(stage: Stage, uniforms: WorldUniforms) {
		this.stage = stage
		this.uniforms = uniforms
		this.shadow = new Shadow(stage.renderer, uniforms)
		this.stage.renderer.outputColorSpace = LinearSRGBColorSpace
		this.stage.renderer.setClearColor(0, 0)
	}

	// Tells the shaders the time and where both fighters stand.
	tell(me: Body, foe: Vec3, focus: number) {
		this.uniforms.uTwelve.value = Math.floor(me.clock * 12)
		this.uniforms.uHero.value.set(me.x, me.y, me.z)
		this.uniforms.uFoe.value.set(...foe)
		this.uniforms.uDuel.value = focus
	}

	render(me: Body) {
		const across = 2 * Math.tan((this.stage.camera.fov * Math.PI) / 360)
		this.uniforms.uPix.value = across / this.stage.renderer.domElement.height
		this.shadow.render(me)
		this.stage.renderer.render(this.stage.scene, this.stage.camera)
	}
}
