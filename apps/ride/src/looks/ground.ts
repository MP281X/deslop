// The ground: columns stand still, rows move on in steps of two metres.
import {Array, Number, Option, Tuple} from 'effect'

import type {Drawn, Thing} from './look.ts'
import type {Skin} from './skin.ts'
import type {Stage} from './stage.ts'

const ROWS = Array.range(0, 289)

// How far apart the columns are, x metres from the middle.
function apart(x: number) {
	if (x < 30) return 2
	return x < 60 ? 4 : 9
}

export class GroundPicture implements Thing {
	private readonly gl: WebGL2RenderingContext
	private readonly layout: WebGLVertexArrayObject
	private readonly count: number

	constructor(stage: Stage) {
		const half = Array.unfold(2, x => (x < 150 ? Option.some(Tuple.make(x, x + apart(x))) : Option.none()))
		// The last two on each side go on outwards, so no edge shows from high up.
		const columns = [-620, -260, ...Array.map(Array.reverse(half), x => -x), 0, ...half, 260, 620]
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
	}

	dress(skin: Skin) {
		const program = skin.program(
			`layout(location = 0) in vec2 a;
out vec3 w, e;
out vec4 l;
out float d, rock;
void main() {
	vec2 p = vec2(mix(clamp(a.x, -150.0, 150.0), a.x, rim.z), a.y + floor(-eye.z / 2.0) * 2.0);
	vec4 at = land(p);
	float f = max(0.0, abs(p.x) - 150.0);
	at.x += min(1.0, f * 0.01) * (9.0 * sin(p.y * TURN * 2.0 + p.x) + 5.0 * sin(p.y * TURN * 5.0)) - f * 0.22;
	w = vec3(p.x, at.x, -p.y);
	l = lay(p, at);
	e = vein(p);
	rock = at.w;
	d = distance(w, eye.xyz);
	gl_Position = VP * vec4(w, 1.0);
}`,
			`in vec3 w, e;
in vec4 l;
in float d, rock;
out vec4 o;
void main() {
	o = vec4(haze(ground(Land(vec2(w.x, -w.z), w, e, l, d, rock, whose(vec2(w.x, -w.z)))), w, d), 1.0);
}`,
			{layout: this.layout}
		)
		return {
			draw: () => {
				program.use()
				this.gl.bindVertexArray(this.layout)
				this.gl.drawElements(this.gl.TRIANGLES, this.count, this.gl.UNSIGNED_SHORT, 0)
			},
			isClear: false
		} satisfies Drawn
	}
}
