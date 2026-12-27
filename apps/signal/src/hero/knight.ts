import {Array, Number} from 'effect'

import {DataTexture, DoubleSide, FloatType, FrontSide, Mesh, RGBAFormat, ShaderMaterial} from 'three'

import {Cloth} from './cloth.ts'
import {Rig} from './rig.ts'
import type {unpack} from './rig.ts'

import {blushing} from '#brush/struck.ts'
import type {Body} from '#rules/body.ts'
import {damp, forRange} from '#rules/math.ts'
import type {Vec3} from '#rules/math.ts'
import type {Footfall} from '#rules/pose.ts'
import {DT} from '#rules/timings.ts'
import type {Drawing} from '#stage/drawing.ts'

// Skin and cloth share one atlas and a single draw.
const VERTEX = `
attribute float ink;attribute vec3 pigment;attribute vec4 joint;attribute vec4 weight;
uniform sampler2D atlas;uniform float flow;varying vec3 col,world;
vec3 deform(float idx){int j=int(idx)*3;vec4 v=vec4(position*.0001,1.);
if(ink>.5){
 float d=v.z*19.+idx*1.8-flow+v.x*11.;
 v.x+=sin(d+.4*cos(2.2*d))*.021+.02*sin(v.z*9.-flow*.68);
 v.y+=.014*cos(d*.8+flow*.24);v.z+=.011*sin(d*.72);
}
return vec3(dot(texelFetch(atlas,ivec2(j,0),0),v),dot(texelFetch(atlas,ivec2(j+1,0),0),v),dot(texelFetch(atlas,ivec2(j+2,0),0),v));}
void main(){vec3 p=deform(joint.x)*weight.x;
if(weight.x<251.5)p+=deform(joint.y)*weight.y+deform(joint.z)*weight.z+deform(joint.w)*weight.w;
world=(modelMatrix*vec4(p/252.,1.)).xyz;col=pigment;
gl_Position=projectionMatrix*viewMatrix*vec4(world,1.);}`

// A single translucent silhouette, not a screen of coloured holes.
const FRAGMENT = `varying vec3 col,world; uniform float thin,seat;
void main(){
 float g=fract(sin(dot(gl_FragCoord.xy,vec2(12.9898,78.233)))*43758.54);

 vec3 N=normalize(cross(dFdx(world),dFdy(world)));vec3 V=normalize(cameraPosition-world);
 float key=dot(N,normalize(vec3(-.78,.56,.45)));
 float rim=(1.-smoothstep(.07,.38,abs(dot(N,V))))*smoothstep(.1,.7,key);
 vec3 dye=col;
 if(col.b>col.r*1.35&&col.g>col.r&&seat>0.)dye*=.92+.48*cos(vec3(.4,2.,4.)+seat*2.39);
 float scratch=sin(dot(world,vec3(92.,15.,-38.))+.4*sin(world.y*70.));
 vec3 paint=dye*(.95+.14*key+.09*step(.76,scratch))+vec3(1.,.57,.25)*rim*.64+vec3(.18,.36,.48)*max(0.,-key-.44)*.29;
 gl_FragColor=vec4(paint+(.5-g)*.025,1.-thin);}`

export class Knight {
	private readonly rig: Rig
	private readonly cloth = new Cloth()
	private readonly rows = new Float32Array(132 * 12)
	private readonly atlas = new DataTexture(this.rows, 132 * 3, 1, RGBAFormat, FloatType)
	private readonly blush
	private readonly dye = {value: 0}
	private readonly thin = {value: 0}
	private readonly flow = {value: 0}
	private readonly drawing: Drawing

	private stride = 0
	readonly root
	constructor(model: ReturnType<typeof unpack>, drawing: Drawing) {
		this.drawing = drawing
		this.rig = new Rig(model)
		const material = new ShaderMaterial({
			fragmentShader: FRAGMENT,
			side: DoubleSide,
			uniforms: {atlas: {value: this.atlas}, flow: this.flow, seat: this.dye, thin: this.thin},
			vertexShader: VERTEX
		})
		this.root = new Mesh(model.geometry, material)
		this.root.frustumCulled = false
		this.blush = blushing(this.root)
		drawing.castFrom(this.root)
	}
	clear(dt: number, share: number) {
		this.thin.value = damp(this.thin.value, share, 22, dt)
		this.veil()
	}
	private veil() {
		const faded = this.thin.value > 0.005
		this.root.material.transparent = faded
		this.root.material.depthWrite = !faded
		this.root.material.side = faded ? FrontSide : DoubleSide
	}
	step(body: Body, edge: readonly Vec3[], seat: number) {
		this.dye.value = seat
		if (seat === 0) {
			this.thin.value = 0
			this.veil()
		}
		this.blush.step(DT, body)
		this.rig.step(body, edge)
		this.root.matrixAutoUpdate = false
		this.root.matrix.copy(this.rig.matrix)
		this.root.matrixWorldNeedsUpdate = true
		this.flow.value = body.clock * 6
		this.cloth.step(body, this.rig.bones)
		Array.forEach(this.rig.bones, (bone, i) => {
			const a = bone.elements
			forRange(0, 3, r => {
				const k = i * 12 + r * 4
				this.rows[k] = a[r] ?? 0
				this.rows[Number.increment(k)] = a[4 + r] ?? 0
				this.rows[k + 2] = a[8 + r] ?? 0
				this.rows[k + 3] = a[12 + r] ?? 0
			})
		})
		this.atlas.needsUpdate = true

		const previous = Math.floor(this.stride)
		this.stride += body.pace / 180
		const foot = previous % 2 === 0 ? 6 : 12
		return {
			footfalls: (previous !== Math.floor(this.stride) && body.air === 0
				? [{at: this.rig.bonePoint(foot), kind: 'step', power: 1}]
				: []) satisfies readonly Footfall[],
			pose: this.rig.pose
		}
	}
	dispose() {
		this.drawing.castNoMore(this.root)
		this.root.removeFromParent()
		this.root.material.dispose()
		this.atlas.dispose()
	}
}
