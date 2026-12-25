// The painted ground: columns stand still, rows move on in steps of two metres.
import {Array, Number, Option, Tuple} from 'effect'

import {COMMON, GROUND} from './paint.ts'
import type {Program, Stage} from './stage.ts'

const ROWS = Array.range(0, 289)

// How far apart the columns are, x metres from the middle.
function apart(x: number) {
	if (x < 30) return 2
	return x < 60 ? 4 : 9
}

export class GroundPicture {
	private readonly gl: WebGL2RenderingContext
	private readonly program: Program
	private readonly layout: WebGLVertexArrayObject
	private readonly count: number

	public constructor(stage: Stage) {
		const half = Array.unfold(2, x => (x < 150 ? Option.some(Tuple.make(x, x + apart(x))) : Option.none()))
		const columns = [...Array.map(Array.reverse(half), x => -x), 0, ...half]
		const corners = new Float32Array(Array.flatMap(ROWS, row => Array.flatMap(columns, x => [x, (row - 14) * 2])))
		// The far rows first.
		const triangles = new Uint16Array(
			Array.flatMap(Array.range(2, ROWS.length), back =>
				Array.flatMap(Array.range(0, columns.length - 2), column => {
					const a = (ROWS.length - back) * columns.length + column
					const b = a + columns.length
					return [a, Number.increment(a), b, Number.increment(a), Number.increment(b), b]
				})
			)
		)
		this.gl = stage.gl
		this.count = triangles.length
		this.layout = stage.layout([[stage.buffer(corners), [{at: 0, size: 2}]]], Option.some(stage.triangles(triangles)))
		this.program = stage.program(
			`${COMMON}${GROUND}
layout(location = 0) in vec2 a;
out vec4 w;
out vec3 l;
void main() {
	vec2 p = vec2(a.x, a.y + floor(-eye.z / 2.0) * 2.0);
	vec3 q = vec3(p.x, hh(p), -p.y);
	l = lay(p);
	w = vec4(p, distance(q, eye.xyz), 0.0);
	gl_Position = VP * vec4(q, 1.0);
}`,
			`${COMMON}${GROUND}
in vec4 w;
in vec3 l;
out vec4 o;
void main() {
	vec2 p = w.xy;
	vec4 a = texture(paint, vec2(2.0 * p.y - p.x, 2.0 * p.x + p.y) / 64.0), b = texture(paint, vec2(2.0 * p.y + p.x, 2.0 * p.x - p.y).yx / 256.0);
	float r = a.r * 0.55 + b.r * 0.45;
	vec3 c = turf(l, r, clamp(fwidth(l.x + r * 0.74) * 0.7, 0.004, 0.2));
	float t = a.g + l.y * 0.34;
	c = mix(c, mix(vec3(0.96, 0.60, 0.20), vec3(0.99, 0.76, 0.30), b.g), smoothstep(1.10, 1.13, t));
	c *= 1.0 - 0.16 * smoothstep(0.93, 0.95, b.g);
	c *= mix(vec3(0.62, 0.70, 0.72), vec3(1.0), smoothstep(4.0, 30.0, w.z));
	o = vec4(haze(c, w.z), 1.0);
}`
		)
	}

	public draw() {
		this.program.use()
		this.gl.bindVertexArray(this.layout)
		this.gl.drawElements(this.gl.TRIANGLES, this.count, this.gl.UNSIGNED_SHORT, 0)
	}
}
