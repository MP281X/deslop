// Expose a drawing for ten simulation ticks. The mounting point follows the camera every render.
import {Array, Number, MutableList} from 'effect'

import {BufferGeometry, DoubleSide, BufferAttribute, Mesh, ShaderMaterial, TextureLoader} from 'three'

import atlasUrl from './exposures.webp?url'
import type {Cel} from './mesh.ts'
import {tide} from './tide.ts'

import {smiths} from '#places/foundry.ts'
import {forRange} from '#rules/math.ts'
import type {WorldUniforms} from '#worlds/light.ts'

export function exposure(drawings: readonly Cel[]) {
	const points = new Float32Array(drawings.length * 12)
	const tags = new Float32Array(drawings.length * 16)
	const uv = new Float32Array(drawings.length * 8)
	const indices = new Uint32Array(drawings.length * 6)
	const cursor = {index: 0}
	for (const parameters of drawings) {
		const [x, y, z, w, h, kind, opacity, offset] = parameters
		const i = cursor.index * 4
		forRange(0, 4, j => {
			points.set([x, y, z], (i + j) * 3)
			tags.set([w, h, kind + offset / 10, opacity], (i + j) * 4)
		})
		uv.set([0, 0, 1, 0, 1, 1, 0, 1], i * 2)
		indices.set([i, Number.increment(i), i + 2, i, i + 2, i + 3], cursor.index * 6)
		cursor.index = Number.increment(cursor.index)
	}
	const g = new BufferGeometry()
	g.setAttribute('position', new BufferAttribute(points, 3))
	g.setAttribute('shape', new BufferAttribute(tags, 4))
	g.setAttribute('uv', new BufferAttribute(uv, 2))
	g.setIndex(new BufferAttribute(indices, 1))
	g.setDrawRange(0, cursor.index * 6)
	return g
}

export function cels(light: WorldUniforms) {
	const atlas = new TextureLoader().load(atlasUrl)
	atlas.flipY = false
	const m = new ShaderMaterial({
		depthWrite: false,
		forceSinglePass: true,
		fragmentShader: `
 varying vec2 ink;varying float alpha, soot;
 uniform sampler2D atlas;
 void main(){
 vec4 a=texture2D(atlas,ink);
 gl_FragColor=vec4(mix(a.rgb,vec3(.07,.06,.10)+a.rgb*.21,soot),a.a*alpha);
 }`,
		side: DoubleSide,
		transparent: true,
		uniforms: {...tide, atlas: {value: atlas}, uTwelve: light.uTwelve},
		vertexShader: `
 uniform float uTwelve,flood;
 attribute vec4 shape;
 varying vec2 ink;varying float alpha, soot;
 void main(){
 vec2 q=(position.xz-vec2(9.,-39.))*vec2(1.,.52);soot=smoothstep(-1.,4.,flood-length(q)+.36*q.x);float layer=floor(shape.z);
 float delay=floor(fract(shape.z)*10.+.5);
 float t=mod(uTwelve+delay*5.,18.);
 float rise=mod(uTwelve+delay*3.,13.)/13.;
 float bloom=layer==5.?sin(3.14159*rise):1.;
 bool burst=layer==4.;
 bool lick=layer==5.;
 layer=burst?4.:(lick?0.:layer);
 float f=mod(floor(uTwelve*(layer==0.?1.:.5))+floor(fract(shape.z)*10.+.5),8.);
 if(burst)f=min(7.,t*2.);
 ink=vec2((f+mix(.014,.986,uv.x))*.125,((burst?6.:(layer>1.?layer+1.:layer))+mix(.008,.992,1.-uv.y)*(layer==1.?2.:1.))/7.);
 alpha=shape.w*bloom*(burst?1.-step(3.,t):1.)*smoothstep(1.7,3.8,distance(cameraPosition,position));
 vec3 side=normalize(vec3(viewMatrix[0][0],0.,viewMatrix[2][0]));
 vec3 pos=position+side*((uv.x-.5)*shape.x)+vec3(0.,uv.y*shape.y,0.);
 if(lick){pos.y+=rise*4.38;pos.x+=.51*rise*sin(delay*2.7+rise*3.);pos.xz+=side.xz*shape.x*(uv.x-.5)*(bloom-1.);}
 gl_Position=projectionMatrix*viewMatrix*vec4(pos,1.);
 }`
	})

	const list = MutableList.make<Cel>()
	function draw(...parameters: Cel) {
		if (parameters[6] > 0) MutableList.append(list, parameters)
	}

	forRange(0, 12, i => {
		const x = i % 2 === 0 ? 23 : -15
		const z = 7 - 5 * i
		if (i % 3 !== 0) draw(x, -6, z, 9 + (i % 3) * 3, 11 + (i % 3) * 3, 1, 0.23, i % 8)
		draw(x, -2, z, 26, 6, 2, 0.39, i % 8)
	})
	Array.forEach([-1, 1], s => {
		draw(5 + s * 3.62, 6.12, -51.95, 1.44, 1.52, 0, 1, Number.increment(s))
		draw(5 + s * 3.62, 7.15, -52, 3.8, 5, 1, 0.38, s + 2)
		draw(5 + s * 9, 8, -54, 9, 15, 1, 0.25, s + 3)
	})
	draw(-6.96, 5.67, -24, 7.3, 9.3, 1, 0.57, 1)
	draw(-7, -3.6, -24, 10, 15, 1, 0.31, 6)
	draw(-5.84, 0.09, -23.39, 1.84, 2.9, 0, 0.64, 3)
	draw(-5.9, -1.28, 14.5, 4.1, 5.3, 0, 0.9, 4)
	draw(-6, 5, 15.4, 8, 12, 1, 0.61, 4)
	draw(-5.7, 2.3, 14.5, 3.41, 5.1, 3, 1, 6)
	Array.forEach(smiths, (s, i) => {
		draw(s.x + s.side, s.y + 0.54, s.z, 1.19, 1.24, 4, 1, i)
	})
	forRange(0, 9, i => {
		draw(
			-6.57 + 0.87 * Math.sin(i * 2.399),
			-2,
			-24 + 0.89 * Math.cos(i * 2.399),
			0.86 + i * 0.069,
			2.1 + i * 0.11,
			5,
			0.95,
			i % 8
		)
	})
	draw(-6.02, -1.7, -23.17, 3.8, 4.2, 0, 0.85, 0)
	draw(-6.63, -3, -24.3, 5.6, 6.4, 0, 0.9, 5)
	draw(-10.7, 7, -15, 10, 16, 1, 0.36, 3)
	draw(-9, -2, -18, 21, 6, 2, 0.8, 4)
	draw(-5.69, 1, -23.1, 4, 4.1, 3, 1, 3)
	Array.forEach([-1, 1], l => {
		draw(5 + l * 3.62, 6.3, -51.87, 1.9, 2.1, 3, 0.94, Number.increment(l))
	})
	const g = exposure(MutableList.toArray(list))
	m.addEventListener('dispose', () => {
		atlas.dispose()
		g.dispose()
	})
	return new Mesh(g, m)
}
