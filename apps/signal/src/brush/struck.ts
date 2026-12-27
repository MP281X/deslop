// The fighters' own drawings when something happens to them: the enemy white when it is hurt, black when it falls, only its blade lit when it blocks; a knight red.
// A few lines more in the shaders those bodies already have: no mesh, no texture, no pass. Call both before `raw` and before anything compiles.
import {Array, Function, Option, Record, Schema, String, pipe} from 'effect'

import {Mesh, ShaderMaterial} from 'three'
import type {Object3D} from 'three'

import {FOE_BEND, FOE_LINE, FOE_SKIN, FOE_WORLD, KNIGHT_SKIN} from './struck-shaders.ts'

import type {Body, FoeView} from '#rules/body.ts'
import type {Uniforms} from '#stage/drawing.ts'

const MAIN = /void\s+main\s*\(\s*(?:void)?\s*\)/u
// Which drawing shows until when, in seconds. One stays about as long as the fight stands still.
const SHOWS = {
	blocked: [[4, 0.11]],
	fallen: [
		[3, 0.13],
		[2, 0.21]
	],
	heavy: [
		[1, 0.054],
		[2, 0.122]
	],
	hurt: [
		[1, 0.085],
		[2, 0.16]
	],
	red: [
		[1, 0.1],
		[2, 0.19]
	]
} as const
// How much of the bend is left until when.
const BENDS = [
	[1, 0.085],
	[0.62, 0.16],
	[0.26, 0.235]
] as const

// With its geometry and materials typed, which `instanceof` alone forgets.
export function isMesh(one: unknown): one is Mesh {
	return one instanceof Mesh
}

// Every hand-written material of a figure once, with the name of its mesh.
function paintAll(root: Object3D, paint: (one: {readonly material: ShaderMaterial; readonly name: string}) => void) {
	root.traverse(one => {
		if (!isMesh(one)) return
		for (const material of Array.ensure(one.material)) {
			if (material instanceof ShaderMaterial && !Record.has(material.uniforms, 'uStruck')) {
				paint({material, name: one.name})
			}
		}
	})
}

function paintOver(material: ShaderMaterial, uniforms: Uniforms, paint: string) {
	material.setValues({
		fragmentShader: `${String.replace(material.fragmentShader, MAIN, 'void painted()')}\n${paint}`,
		uniforms: {...material.uniforms, ...uniforms}
	})
}

function shownAt(shows: readonly (readonly [number, number])[], since: number) {
	return pipe(
		shows,
		Array.findFirst(show => since < show[1]),
		Option.match({onNone: Function.constant(0), onSome: show => show[0]})
	)
}

export type StruckAs = typeof StruckAs.Type
const StruckAs = Schema.Literals(['blocked', 'fallen', 'heavy', 'hurt'])

// How the enemy shows what was done to it.
export class Strike {
	readonly uniforms = {uJolt: {value: new Float32Array(4)}, uStruck: {value: new Float32Array(4)}}
	private bend = {since: Infinity, x: 0, z: 0}
	private show: {readonly as: StruckAs; readonly since: number} = {as: 'hurt', since: Infinity}

	// x and z are the way of the blow, `bend` how far its head goes, in metres.
	begin(as: StruckAs, x: number, z: number, bend: number) {
		this.show = {as, since: 0}
		if (bend > 0) this.bend = {since: 0, x: (x * bend) / 2.7, z: (z * bend) / 2.7}
	}

	step(dt: number, foe: FoeView) {
		const left = shownAt(BENDS, this.bend.since)
		this.uniforms.uStruck.value[0] = shownAt(SHOWS[this.show.as], this.show.since)
		const grip = foe.stop > 0.26 && foe.stop < 0.55 ? 2 : 1
		this.uniforms.uStruck.value[2] = foe.action === 'strike' && foe.stop > 0.15 ? grip : 0
		this.uniforms.uStruck.value[1] = 1 - foe.hp / foe.most
		this.uniforms.uJolt.value[0] = this.bend.x * left
		this.uniforms.uJolt.value[1] = this.bend.z * left
		this.show = {...this.show, since: this.show.since + dt}
		this.bend = {...this.bend, since: this.bend.since + dt}
	}
}

// `root` is the crowd: the enemy is found by the names of its two meshes, `hook` and `hook-ink`.
export function strikable(root: Object3D) {
	const strike = new Strike()
	paintAll(root, one => {
		if (one.name === 'gate' || one.name === 'gate-ink') {
			paintOver(
				one.material,
				strike.uniforms,
				`uniform vec4 uStruck;
 void main(){painted();float k=uStruck.x;
 if(k==1.)gl_FragColor.rgb=mix(vec3(.06,.018,.079),vec3(1.,.965,.825),smoothstep(.19,.29,gl_FragColor.r));
 else if(k==2.)gl_FragColor.rgb+=vec3(.34,.18,.04);
 else if(k==3.)gl_FragColor.rgb=vec3(.04,.012,.06);
 else if(k==4.&&slot.z==39.)gl_FragColor.rgb=vec3(1.);
 }`
			)
			return
		}
		if (one.name !== 'hook' && one.name !== 'hook-ink') return
		one.material.setValues({
			vertexShader: `uniform vec4 uJolt; varying vec3 vBody; varying float vBone;\n${String.replace(one.material.vertexShader, FOE_WORLD, FOE_BEND)}`
		})
		paintOver(one.material, strike.uniforms, one.name === 'hook' ? FOE_SKIN : FOE_LINE)
	})
	return strike
}

// A knight turns red for a moment when a blow or hot metal gets them. Needs nothing but their body.
export class Blush {
	readonly uniforms = {uStruck: {value: new Float32Array(4)}}
	private last = {isDown: false, since: 0}
	private since = Infinity

	step(dt: number, body: Body) {
		const isDown = body.act.kind === 'hurt' || body.act.kind === 'ko'
		if (
			(isDown && (!this.last.isDown || body.act.since < this.last.since - 0.05)) ||
			Option.contains(body.passage, 'burn')
		) {
			this.since = 0
		}
		this.last = {isDown, since: body.act.since}
		this.uniforms.uStruck.value[0] = shownAt(SHOWS.red, this.since)
		this.since += dt
	}
}

// `root` is one knight, with materials of its own.
export function blushing(root: Object3D) {
	const blush = new Blush()
	paintAll(root, one => {
		paintOver(one.material, blush.uniforms, KNIGHT_SKIN)
	})
	return blush
}
