// The same numbered keystones as the rules. Cut through the actual bridge (including the underside),
// and send a loose block tumbling down through the hole. No per-client clock or particles.
import {Array, Function, Number, Option} from 'effect'

import {BoxGeometry, InstancedMesh, Matrix4, ShaderMaterial, Vector4} from 'three'

import type {FoeView} from '#rules/body.ts'
import {FUSE, GATE, SPAN, WHOLE} from '#rules/threshold.ts'
import {ATTACKS, DT} from '#rules/timings.ts'

export const FRACTURE = `
 uniform float uFloor[${WHOLE.length}];
 uniform vec4 uTell,uLane;
 vec3 ironRoad(vec3 paint,float brush){
 vec2 p=vP.xz-vec2(${GATE.x},${GATE.z}.);
 vec2 grid=p/vec2(${SPAN.wide},${SPAN.deep})+vec2(${SPAN.columns}.,${SPAN.rows}.)*.5;
 if(all(greaterThanEqual(grid,vec2(0.))) && all(lessThan(grid,vec2(${SPAN.columns}.,${SPAN.rows}.)))){
 float age=uFloor[int(grid.x)+int(grid.y)*${SPAN.columns}];
 if(age>${FUSE}.)discard;
 if(age!=0.){
 vec2 f=fract(grid)-.5;
 float line=min(abs(f.x+.47*f.y+.038*sin(44.*f.y)+.07*sin(13.*f.y)),abs(f.y-.34*f.x+.057*cos(18.*f.x)+.026*cos(51.*f.x)));
 float rim=.5-max(abs(f.x),abs(f.y));
 float cut=min(line,rim)+brush*.023;
 paint=mix(vec3(.048,.011,.061),paint,smoothstep(.02,.047,cut));
 float split=age<0.?.009:.022+.018*age/${FUSE}.;
 paint=mix(vec3(1.,age<0.?.32:.66,.032),paint,smoothstep(split,split+.008,cut));
 }
 }
 if(uTell.z>0. && vP.y>.76){
 float reach=length(p);
 float angle=acos(clamp(dot(p,uTell.xy)/max(reach,.001),-1.,1.));
 float edge=min(uLane.x-reach,(uLane.y-angle)*reach);
 if(uLane.y>3.13)edge=uLane.x-reach;
 float rag=edge+brush*.127;
 float mark=1.-smoothstep(.0,.052,abs(rag));
 float hot=1.-smoothstep(.02,.093,abs(edge-uLane.x*(1.-uTell.w)+brush*.1));
 vec3 red=vec3(1.,.026,.018),chalk=vec3(1.,.956,.82);
 vec3 tint=uLane.z>.5?chalk:red;
 float fill=(.22+.22*uTell.w+.11*brush)*smoothstep(.0,.05,rag)*smoothstep(.5,.91,reach);
 paint=mix(paint,tint,uTell.z*max(fill,max(mark,.82*hot)));
 }
 return paint;
 }
`

export function warning() {
	return {uFloor: {value: new Float32Array(WHOLE.length)}, uLane: {value: new Vector4()}, uTell: {value: new Vector4()}}
}

export class Falling {
	private readonly matrix = new Matrix4()
	readonly mesh = new InstancedMesh(
		new BoxGeometry(SPAN.wide - 0.026, 0.58, SPAN.deep - 0.026),
		new ShaderMaterial({
			fragmentShader: `varying vec3 p;void main(){float seam=abs(p.x+.41*p.z+.08*sin(p.z*27.));
 vec3 slag=mix(vec3(.103,.061,.16),vec3(.39,.21,.211),step(.28,p.y));
 gl_FragColor=vec4(mix(vec3(1.,.37,.04),slag,smoothstep(.018,.056,seam)),1.);}`,
			vertexShader: `varying vec3 p;void main(){p=position;gl_Position=projectionMatrix*viewMatrix*instanceMatrix*vec4(position,1.);}`
		}),
		WHOLE.length
	)

	constructor() {
		this.mesh.frustumCulled = false
		this.mesh.count = 0
	}

	step(foe: FoeView, uniforms: ReturnType<typeof warning>) {
		const spec = ATTACKS[foe.attack]
		const warn = Option.getOrElse(foe.progress, Function.constant(0))
		const fading = foe.action === 'strike' ? Number.max(0, 1 - warn * 4) : 0
		const power = foe.action === 'warn' ? 1 : fading
		uniforms.uTell.value.set(
			Math.sin(foe.yaw),
			Math.cos(foe.yaw),
			foe.kind === 'doorman' ? power : 0,
			foe.action === 'warn' ? warn : 1
		)
		uniforms.uLane.value.set(spec.reach, spec.arc, spec.sign === 'white' ? 1 : 0, 0)
		uniforms.uFloor.value.set(foe.kind === 'doorman' ? foe.floor : WHOLE)
		this.mesh.count = 0
		Array.forEach(foe.floor, (age, i) => {
			const time = (age - FUSE) * DT
			if (time <= 0 || time > 1.3) return
			const x = GATE.x + ((i % SPAN.columns) - 0.5 * Number.decrement(SPAN.columns)) * SPAN.wide
			const z = GATE.z + (Math.floor(i / SPAN.columns) - 0.5 * Number.decrement(SPAN.rows)) * SPAN.deep
			this.matrix.makeRotationX(time * 2.7).setPosition(x, GATE.y - 0.29 - 11 * time * time, z)
			this.mesh.setMatrixAt(this.mesh.count, this.matrix)
			this.mesh.count += 1
		})
		this.mesh.visible = this.mesh.count > 0
		if (this.mesh.visible) this.mesh.instanceMatrix.needsUpdate = true
	}

	dispose() {
		this.mesh.removeFromParent()
		this.mesh.dispose()
		this.mesh.geometry.dispose()
		this.mesh.material.dispose()
	}
}
