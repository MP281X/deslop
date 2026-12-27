import {Number} from 'effect'

import {BufferAttribute, BufferGeometry, DoubleSide, Mesh, PlaneGeometry, ShaderMaterial, TextureLoader} from 'three'

import claw from './claw.webp?url'
import face from './face.webp?url'
import {tide} from './tide.ts'

import {forRange} from '#rules/math.ts'

export function spirit(options: {readonly hand: boolean}) {
	const tex = new TextureLoader().load(options.hand ? claw : face)
	const mesh = new Mesh(
		new PlaneGeometry(1, 1, 32, 28),
		new ShaderMaterial({
			depthWrite: false,
			forceSinglePass: true,
			fragmentShader: `varying vec2 q;uniform sampler2D image;uniform float flood;
 void main(){vec4 a=texture2D(image,q);a.a*=smoothstep(1.,8.,flood);gl_FragColor=a;}`,
			side: DoubleSide,
			transparent: true,
			uniforms: {...tide, image: {value: tex}},
			vertexShader: `varying vec2 q;uniform float clock,flood;
 void main(){q=uv;vec3 v=position;
 float t=floor(clock*18.)/18.;
 v.y+=.019*sin(t*2.+uv.x*6.)+.012*sin(t*3.+uv.y*11.)-.55*(1.-smoothstep(-2.,12.,flood));
 v.x+=.013*sin(t*2.+uv.y*10.)+.007*cos(uv.x*23.+t*3.);
 vec4 w=modelMatrix*vec4(v,1.);
 float lunge=smoothstep(9.,13.4,clock);
 w.z-=13.+lunge*5.;
 w.y-=lunge*2.7;
 if(clock>19.4)w.y+=14.*(1.-smoothstep(-3.,30.,flood))*q.y;
 w.x+=sin(t*1.6)*.31;
 w.y+=${options.hand ? '(.6+.65*sin(2.4*t))*(q.x-.9)*1.6' : 'sin(t*1.4)*.18'};
 gl_Position=projectionMatrix*viewMatrix*w;}`
		})
	)
	const size = options.hand ? 11 : 14
	mesh.scale.set(size, (size * 11) / 14, 1)
	mesh.position.set(options.hand ? 2.1 : 5.6, options.hand ? 7.7 : 8.7, options.hand ? -31 : -32)
	mesh.frustumCulled = false
	mesh.material.addEventListener('dispose', () => {
		tex.dispose()
	})
	mesh.renderOrder = options.hand ? 8 : 9
	return mesh
}

// Bursts leave the deck in the direction of the incoming wash.
export function spray() {
	const points = new Float32Array(680 * 12 * 3)
	const marks = new Float32Array(680 * 12 * 4)
	const indices = new Uint16Array(680 * 30)
	forRange(0, 680, i => {
		function r(j: number) {
			return Math.abs(Math.sin(i * 317 + j * 121.7) * 9348) % 1
		}
		const x = r(1) * 14 - 4
		const z = -r(2) * 46 - 5
		const y = Number.min(2.07, Number.max(0, -z - 11) * 0.09)
		forRange(0, 6, j => {
			const a = 12 * i + 2 * j
			points.set([x, y, z, x, y, z], 3 * a)
			marks.set([j / 5, -1, r(3), r(4), j / 5, 1, r(3), r(4)], 4 * a)
			if (j > 0) {
				indices.set(
					[a - 2, a, Number.decrement(a), a, Number.decrement(a), Number.increment(a)],
					30 * i + 6 * Number.decrement(j)
				)
			}
		})
	})
	const geo = new BufferGeometry()
	geo.setAttribute('position', new BufferAttribute(points, 3))
	geo.setAttribute('mark', new BufferAttribute(marks, 4))
	geo.setIndex(new BufferAttribute(indices, 1))
	const mat = new ShaderMaterial({
		fragmentShader: `varying float shade;void main(){gl_FragColor=vec4(mix(vec3(.05,.04,.078),vec3(1.,.95,.85),step(.88,shade)),1.);}`,
		side: DoubleSide,
		uniforms: tide,
		vertexShader: `attribute vec4 mark;
 uniform float flood,clock;
 varying float shade;
 void main(){
 vec2 q=(position.xz-vec2(9.,-39.))*vec2(1.,.52);
 float wave=flood-length(q)+.36*q.x;
 float age=(wave+1.6*mark.w)/5.;
 float t=clamp(age+mark.x*(.08+.5*pow(mark.z,6.)),0.,1.);
 vec3 p=position;
 float h=4.*t*(1.-t);
 p.y+=h*(.16+1.7*mark.z*mark.z)*(1.-smoothstep(5.58,5.98,clock)*(1.-smoothstep(8.,8.18,clock)))-.04;
 p.z+=t*(.2+mark.w*2.);
 p.x-=t*t*mark.w*1.9;
 float width=h*(.008+.061*mark.w*mark.w)*mark.y*sin(mark.x*3.14);
 p.xy+=width*vec2(.65,1.);
 shade=mark.w;
 gl_Position=projectionMatrix*viewMatrix*vec4(p,1.);}`
	})
	return new Mesh(geo, mat)
}
