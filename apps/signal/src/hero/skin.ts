// What a knight is painted with: the stone and its outline, the cloak, and the living ink. Each knight has values of its own; the texts are the same, so the graphics chip has them once.
import {Number, Option, String, Tuple} from 'effect'

import {BackSide, DoubleSide, ShaderMaterial, Vector2} from 'three'
import type {IUniform} from 'three'

import type {Bones} from './bones.ts'
import {CLOAK_SHEET, CLOAK_VERTEX} from './cloak-text.ts'
import type {Cloak} from './cloak.ts'
import {BOOT} from './limbs.ts'
import {maskUniforms} from './masks.ts'
import type {Pose} from './pose.ts'
import {robeOf} from './robes.ts'
import {SKIN_COLOUR, SKIN_VERTEX, VARYINGS} from './skin-text.ts'
import {SPIRIT_COLOUR, SPIRIT_VERTEX} from './spirit-text.ts'

import {lerp, soft} from '#rules/math.ts'
import type {Drawing} from '#stage/drawing.ts'

const LAST = 'gl_FragColor=vec4(a,1.);\n\t}\n'
// The harbour's own light cools the knights a little.
const COOLED = `a=mix(a,vec3(dot(a,vec3(.25,.55,.2)))*vec3(.941,1.03,1.),.26);${LAST}`
// Drawings a second of the ink: it moves in steps, as if drawn.
const DRAWN = 12

// A friend between the eyes and my own knight is drawn with holes, on every third pixel or so.
const THIN = `uniform float thin;
	void main(){
		if(thin>0.&&fract(52.9829189*fract(dot(floor(gl_FragCoord.xy),vec2(.06711056,.00583715))))<thin)discard;
`

function graded(text: string, drawing: Drawing) {
	const thinned = String.replace(text, 'void main(){', THIN)
	return drawing.hand === 'harbour' ? String.replace(thinned, LAST, COOLED) : thinned
}

export type Dyes = {
	readonly bones: Bones
	readonly cloak: Cloak
	readonly drawing: Drawing
	readonly mask: number
	readonly vellum: IUniform
}

export class Skin {
	readonly cloak: ShaderMaterial
	readonly ink: ShaderMaterial
	readonly outline: ShaderMaterial
	readonly stone: ShaderMaterial
	readonly robe
	// How much of the knight is left out, from 0 to 1.
	readonly thin = {value: 0}
	private readonly empty = {value: 0}
	private readonly exposure = {value: 0}
	private readonly fist = {value: 0}
	private readonly flight = {value: 0}
	private readonly hang = {value: new Vector2()}
	private readonly wave = {value: new Vector2()}

	constructor(dyes: Dyes) {
		this.robe = {value: robeOf(dyes.drawing.hand, Option.none())}
		const fragmentShader = graded(`${VARYINGS}${dyes.drawing.light.prelude}${SKIN_COLOUR}`, dyes.drawing)
		const poses3D = {value: dyes.bones.places}
		const shared = {robe: this.robe, thin: this.thin, vellum: dyes.vellum, ...dyes.drawing.light.uniforms}
		const hard = {...shared, ...maskUniforms(dyes.mask), fist: this.fist, poses3D}
		this.stone = new ShaderMaterial({
			fragmentShader,
			side: DoubleSide,
			uniforms: {...hard, outline: {value: false}},
			vertexShader: `${VARYINGS}${SKIN_VERTEX}`
		})
		this.outline = new ShaderMaterial({
			fragmentShader,
			side: BackSide,
			uniforms: {...hard, outline: {value: true}},
			vertexShader: `${VARYINGS}${SKIN_VERTEX}`
		})
		this.cloak = new ShaderMaterial({
			fragmentShader,
			side: DoubleSide,
			uniforms: {
				...shared,
				flight: this.flight,
				hang: this.hang,
				outline: {value: false},
				wool: {value: dyes.cloak.points},
				woolWave: this.wave,
				yoke: {value: dyes.bones.chest}
			},
			vertexShader: `${CLOAK_SHEET}${VARYINGS}${CLOAK_VERTEX}`
		})
		this.ink = new ShaderMaterial({
			fragmentShader: graded(SPIRIT_COLOUR, dyes.drawing),
			side: DoubleSide,
			uniforms: {empty: this.empty, exposure: this.exposure, pigment: dyes.vellum, poses3D, thin: this.thin},
			vertexShader: SPIRIT_VERTEX
		})
	}

	get materials() {
		return Tuple.make(this.stone, this.outline, this.cloak, this.ink)
	}

	step(dt: number, pose: Pose, cloak: Cloak) {
		this.exposure.value = Math.floor(pose.time * DRAWN)
		this.empty.value = pose.empty
		this.fist.value = 0.4 + 0.6 * pose.two
		const isStruck = pose.mode === 'heavy' || pose.mode === 'light' || pose.mode === 'hurt'
		// The cloak leaves the back in a run, a lean or a blow.
		const runs = soft(Math.hypot(pose.velocity[0], pose.velocity[2]), 0.12, 2.1)
		const leans = soft(1 - pose.chest[1][1], 0.015, 0.145)
		const sail = isStruck ? 1 : Number.max(runs, leans)
		const pace = sail > this.flight.value ? 25 : 5
		this.flight.value = lerp(this.flight.value, sail, 1 - Math.exp(-dt * pace))
		this.hang.value.set(cloak.calm, Number.min(pose.legs[0].ankle[1], pose.legs[1].ankle[1]) - BOOT.high)
		this.wave.value.set(cloak.roll, cloak.ripple)
	}

	dispose() {
		for (const material of this.materials) material.dispose()
	}
}
