// The brush stroke a blade leaves behind, dry at its end.
import {Array, Number, Option, pipe} from 'effect'

import type {Painter} from '#looks/painter.ts'
import {WORLD_GLSL} from '#looks/world.ts'
import {add, lerp, mix, unit} from '#rules/math.ts'
import type {Vec3} from '#rules/math.ts'

const LASTS = 0.11
const MOST = 48

export const BRUSH_VS = `${WORLD_GLSL}
layout(location=0) in vec3 position;
layout(location=1) in vec2 uv;
out vec2 v;
void main(){ v=uv; gl_Position=uView*vec4(position,1.); }`

export const BRUSH_FS = `${WORLD_GLSL}
uniform sampler2D t_noise;
uniform vec3 uLoud;
in vec2 v;
out vec4 o;
void main(){
  float q=textureLod(t_noise,vec2(v.x*5.,v.y*70.)/256.,0.).r*.6+textureLod(t_noise,vec2(v.x*14.+9.,v.y*150.)/256.,0.).g*.4,a=v.x;
  if(a<=0.||q>a*1.25-.05+.25*v.y||v.y>.985-.10*q*(1.-a)) discard;
  o=vec4(v.y>.84?vec3(1.,.99,.95):v.y>.50+.25*(q-.5)?uLoud:uInkC,1.);
}`

type Mark = {readonly at: Vec3; readonly time: number; readonly way: Vec3}

export class Trail {
	private marks: readonly Mark[] = []
	private readonly gl: WebGL2RenderingContext
	private readonly vao: WebGLVertexArrayObject
	private readonly buffer: WebGLBuffer
	private count = 0

	constructor(gl: WebGL2RenderingContext) {
		this.gl = gl
		this.vao = gl.createVertexArray()
		this.buffer = gl.createBuffer()
		gl.bindVertexArray(this.vao)
		gl.bindBuffer(gl.ARRAY_BUFFER, this.buffer)
		gl.bufferData(gl.ARRAY_BUFFER, MOST * 40, gl.DYNAMIC_DRAW)
		for (const field of [
			[0, 3, 0],
			[1, 2, 12]
		] as const) {
			gl.enableVertexAttribArray(field[0])
			gl.vertexAttribPointer(field[0], field[1], gl.FLOAT, false, 20, field[2])
		}
	}

	// `from` and `to`: which part of the blade paints, in metres from the hand.
	step(
		now: number,
		blade: Option.Option<{readonly at: Vec3; readonly way: Vec3}>,
		reach: readonly [number, number],
		floor: number
	) {
		const fresh = Option.match(blade, {
			onNone: () => [],
			onSome: b => {
				const mark = {...b, time: now} satisfies Mark
				return pipe(
					Array.last(this.marks),
					Option.filter(last => now - last.time < 0.05 && now > last.time),
					Option.match({
						onNone: () => [mark],
						onSome: last =>
							Array.makeBy(4, i => {
								const u = Number.increment(i) / 4
								return {
									at: mix(last.at, b.at, u),
									time: lerp(last.time, now, u),
									way: unit(mix(last.way, b.way, u))
								} satisfies Mark
							})
					})
				)
			}
		})
		this.marks = pipe(
			[...this.marks, ...fresh],
			Array.filter(mark => now >= mark.time && now - mark.time <= LASTS),
			Array.takeRight(MOST)
		)
		this.count = this.marks.length > 1 ? this.marks.length * 2 : 0
		if (this.count === 0) return
		this.gl.bindBuffer(this.gl.ARRAY_BUFFER, this.buffer)
		this.gl.bufferSubData(
			this.gl.ARRAY_BUFFER,
			0,
			new Float32Array(
				Array.flatMap(this.marks, mark =>
					Array.flatMap([0, 1] as const, j => {
						const p = add(mark.at, mark.way, reach[j])
						return [p[0], Number.max(floor, p[1]), p[2], 1 - (now - mark.time) / LASTS, j]
					})
				)
			)
		)
	}

	draw(painter: Painter, loud: Vec3) {
		if (this.count === 0) return
		painter.take('brush').u3f('uLoud', loud[0], loud[1], loud[2])
		this.gl.bindVertexArray(this.vao)
		this.gl.drawArrays(this.gl.TRIANGLE_STRIP, 0, this.count)
	}

	dispose() {
		this.gl.deleteVertexArray(this.vao)
		this.gl.deleteBuffer(this.buffer)
	}
}
