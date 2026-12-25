// The round shadow under a rider: it says how high you are and where you come down.
import {Array, Number, Option} from 'effect'

import type {Drawn, Thing} from './look.ts'
import type {Skin} from './skin.ts'
import type {Stage} from './stage.ts'

import {hash} from '#rig/space.ts'

const RINGS = [0, 1, 2]
const SLICES = Array.range(0, 31)

function rim(slice: number, ring: number) {
	const angle = (slice / SLICES.length) * 6.2832
	const away = (0.86 + 0.14 * hash(slice % SLICES.length)) * (ring / RINGS.length)
	return [Math.cos(angle) * away, Math.sin(angle) * away]
}

export class Shade implements Thing {
	private readonly gl: WebGL2RenderingContext
	private readonly layout: WebGLVertexArrayObject

	constructor(stage: Stage) {
		const corners = Array.flatMap(SLICES, slice =>
			Array.flatMap(RINGS, ring => {
				const next = Number.increment(slice)
				const out = Number.increment(ring)
				return [rim(slice, ring), rim(slice, out), rim(next, out), rim(slice, ring), rim(next, out), rim(next, ring)]
			})
		)
		this.gl = stage.gl
		this.layout = stage.layout(
			[[stage.buffer(new Float32Array(Array.flatten(corners))), [{at: 0, size: 2}]]],
			Option.none()
		)
	}

	dress(skin: Skin) {
		const program = skin.program(
			`layout(location = 0) in vec2 a;
out vec2 q;
out vec3 w, e;
out vec4 l;
out float d, rock;
flat out int who;
void main() {
	vec4 r = riders[gl_InstanceID];
	vec2 p = r.xz + a * vec2(1.0, 1.35) * r.w;
	who = gl_InstanceID;
	q = a;
	vec4 at = land(p);
	e = vein(p);
	l = lay(p, at);
	rock = at.w;
	w = vec3(p.x, max(at.x, e.z) + 0.07, -p.y);
	d = distance(w, eye.xyz);
	gl_Position = VP * vec4(w + normalize(eye.xyz - w) * 0.10, 1.0);
}`,
			`in vec2 q;
in vec3 w, e;
in vec4 l;
in float d, rock;
flat in int who;
out vec4 o;
void main() {
	o = spot(Land(vec2(w.x, -w.z), w, e, l, d, rock, whose(vec2(w.x, -w.z))), who, q, riders[who].y);
}`,
			{isClear: skin.look.isClear, layout: this.layout}
		)
		return {
			draw: world => {
				program.use()
				this.gl.bindVertexArray(this.layout)
				this.gl.drawArraysInstanced(this.gl.TRIANGLES, 0, SLICES.length * RINGS.length * 6, world.figures.length)
			},
			isClear: skin.look.isClear
		} satisfies Drawn
	}
}
