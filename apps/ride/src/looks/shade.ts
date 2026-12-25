// The round shadow under a rider: it says how high you are and where you come down.
import {Array, Number, Option} from 'effect'

import {COMMON, GROUND} from './paint.ts'
import type {Program, Stage} from './stage.ts'

import {hash} from '#rig/space.ts'

const RINGS = [0, 1, 2]
const SLICES = Array.range(0, 31)

function rim(slice: number, ring: number) {
	const angle = (slice / SLICES.length) * 6.2832
	const away = (0.86 + 0.14 * hash(slice % SLICES.length)) * (ring / RINGS.length)
	return [Math.cos(angle) * away, Math.sin(angle) * away]
}

export class Shade {
	private readonly gl: WebGL2RenderingContext
	private readonly program: Program
	private readonly layout: WebGLVertexArrayObject

	public constructor(stage: Stage) {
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
		this.program = stage.program(
			`${COMMON}${GROUND}
layout(location = 0) in vec2 a;
out vec2 w;
out vec3 l;
void main() {
	vec4 r = riders[gl_InstanceID];
	vec2 p = r.xz + a * vec2(1.0, 1.35) * r.w;
	w = p;
	l = lay(p);
	vec3 q = vec3(p.x, hh(p) + 0.07, -p.y);
	q += normalize(eye.xyz - q) * 0.10;
	gl_Position = VP * vec4(q, 1.0);
}`,
			`${COMMON}${GROUND}
in vec2 w;
in vec3 l;
out vec4 o;
void main() {
	vec4 a = texture(paint, vec2(2.0 * w.y - w.x, 2.0 * w.x + w.y) / 64.0);
	o = vec4(turf(l - vec3(0.35, 0.0, 0.0), a.r, 0.02) * vec3(0.46, 0.55, 0.66), 1.0);
}`
		)
	}

	public draw(riders: number) {
		this.program.use()
		this.gl.bindVertexArray(this.layout)
		this.gl.drawArraysInstanced(this.gl.TRIANGLES, 0, SLICES.length * RINGS.length * 6, riders)
	}
}
