// Lakes: strokes of water that drift slowly along. White along the shore, over the springs and where somebody goes in or out.
import {Array, Number, Option, Predicate, pipe} from 'effect'

import type {Drawn, Thing} from './look.ts'
import type {Skin} from './skin.ts'
import type {Program, Stage} from './stage.ts'

import type {Camera} from '#game/camera.ts'
import type {World} from '#game/world.ts'
import type {Pool} from '#land/ground.ts'
import type {Spring} from '#land/land.ts'
import {mix} from '#rig/space.ts'

// More springs than a lake has.
const SPRINGS = 4
const ROWS = Array.range(0, 40)
const COLUMNS = Array.range(0, 20)

export class Water implements Thing {
	private readonly gl: WebGL2RenderingContext
	private readonly layout: WebGLVertexArrayObject
	private readonly count: number
	private readonly pool = new Float32Array(4)
	private readonly hole = new Float32Array(4)
	private readonly springs = new Float32Array(SPRINGS * 4)

	constructor(stage: Stage) {
		const corners = Array.flatMap(ROWS, row => Array.flatMap(COLUMNS, column => [(column - 10) / 10, row / 40]))
		const triangles = pipe(
			ROWS,
			Array.dropRight(1),
			Array.cartesianWith(COLUMNS, (row, column) => ({a: row * COLUMNS.length + column, column})),
			Array.flatMap(cell =>
				cell.column === 0
					? []
					: [
							Number.decrement(cell.a),
							cell.a,
							Number.decrement(cell.a) + COLUMNS.length,
							cell.a,
							cell.a + COLUMNS.length,
							Number.decrement(cell.a) + COLUMNS.length
						]
			)
		)
		this.gl = stage.gl
		this.count = triangles.length
		this.layout = stage.layout(
			[[stage.buffer(new Float32Array(corners)), [{at: 0, size: 2}]]],
			Option.some(stage.triangles(new Uint16Array(triangles)))
		)
	}

	// Where the line from the eye to a swimmer goes through the surface.
	private look(world: World, camera: Camera, level: number) {
		const above = camera.eye[1] - level
		const share = Number.min(1, above / Number.max(0.5, Number.decrement(camera.eye[1] - world.mine.rider.y)))
		this.hole.set([
			mix(camera.eye[0], world.mine.rider.x, share),
			mix(-camera.eye[2], world.mine.rider.s - camera.origin, share),
			world.mine.rider.wet && above > 0 ? 1 : 0
		])
	}

	private show(program: Program, pool: Pool, springs: readonly Spring[], world: World, camera: Camera) {
		this.look(world, camera, pool.level)
		this.pool.set([pool.level, pool.from - camera.origin, pool.to - camera.origin])
		this.springs.set(
			Array.flatMap(Array.range(0, 3), n => {
				const spring = springs[n]
				return Predicate.isUndefined(spring) ? [0, 0, 0, 0] : [spring.x, spring.s - camera.origin, spring.r, 0]
			})
		)
		program.use()
		program.fours('pool', this.pool)
		program.fours('hole', this.hole)
		program.fours('spring', this.springs)
		this.gl.bindVertexArray(this.layout)
		this.gl.drawElements(this.gl.TRIANGLES, this.count, this.gl.UNSIGNED_SHORT, 0)
	}

	private draw(program: Program, world: World, camera: Camera) {
		for (const things of world.land.sight(world.mine.rider.s)) {
			for (const pool of things.pools) {
				if (pool.from < world.mine.rider.s + 600 && pool.to > world.mine.rider.s - 20) {
					this.show(program, pool, things.springs, world, camera)
				}
			}
		}
	}

	dress(skin: Skin) {
		// pool: its height, its two ends. hole: x and s of the place through which one sees a swimmer, and whether there is one.
		const program = skin.program(
			`layout(location = 0) in vec2 a;
uniform vec4 pool;
out vec3 w;
out float d;
void main() {
	vec2 p = vec2(a.x * 96.0, mix(pool.y, pool.z, a.y));
	w = vec3(p.x, pool.x, -p.y);
	d = distance(w, eye.xyz);
	gl_Position = VP * vec4(w, 1.0);
}`,
			`in vec3 w;
in float d;
uniform vec4 pool, hole, spring[${SPRINGS}];
out vec4 o;
void main() {
	vec2 p = vec2(w.x, -w.z), f = vec2(p.x, p.y + org.x + tm.y * 1.6), g = vec2(f.x * 0.9 + f.y * 0.12, f.y * 0.42);
	vec4 a = texture(paint, g / 22.0), b = texture(paint, vec2(f.x, f.y * 0.5) / 90.0), n = texture(paint, g / 5.3);
	float deep = pool.x - hh(p), see = clamp((eye.y - pool.x) / d, 0.0, 1.0);
	float k = (a.r - 0.5) * 0.8 + (b.b - 0.5) * 1.5 + ((n.r - 0.5) * 0.5 + (n.g - 0.5) * 0.3) * (1.0 - smoothstep(12.0, 48.0, d));
	vec3 c = mix(water(0), water(1), smoothstep(-0.36, -0.33, k));
	c = mix(c, water(2), smoothstep(0.20, 0.23, k + 0.22 * (1.0 - see)));
	c = mix(c, water(3), smoothstep(0.56, 0.59, k + 0.30 * (1.0 - see)));
	// From below the sky shines in where you look up.
	if (eye.y < pool.x) c = mix(c, water(3), (0.75 + n.r * 0.3) * (1.0 - smoothstep(4.0, 22.0 + n.g * 9.0, length(p - eye.xz * vec2(1.0, -1.0) - vec2(0.0, 14.0)))));
	float white = 1.0 - smoothstep(0.45, 0.6, deep + (a.r - 0.5) * 1.5 + sin(tm.y * 1.3 + p.x * 0.2) * 0.25);
	for (int i = 0; i < 4; i++) {
		vec2 q = p - riders[i].xz;
		float near = 1.0 - smoothstep(1.5, 3.5, abs(riders[i].y)), r = length(q * vec2(1.0, 0.8));
		white = max(white, near * step(0.3, a.r) * (1.0 - smoothstep(2.4, 2.5, r * (q.y < 0.0 ? 0.72 : 1.0) + a.g * 1.1)));
		if (riders[i].y < -0.8) c = mix(c, water(0) * 0.7, 0.7 * (1.0 - smoothstep(1.2, 1.9, length(q) + a.r)));
	}
	for (int i = 0; i < ${SPRINGS}; i++) {
		vec2 q = (p - spring[i].xy) * vec2(1.0, 0.78);
		float r = length(q), R = spring[i].z;
		vec4 z = textureLod(paint, vec2(atan(q.x, q.y) * 0.64 + float(i) * 0.3, r * 0.09 - tm.y * 0.35), 1.0);
		if (r >= R * 1.35) continue;
		float e = r / R + (z.r - 0.5) * 0.5;
		white = max(white, (1.0 - smoothstep(0.93, 0.97, e)) * step(0.42, z.g + 0.35 * (1.0 - e)));
		if (e < 1.12) c = mix(c, water(3), 0.75);
	}
	c = mix(c, water(4), white);
	float thick = mix(0.80, 1.0, max(max(white, 1.0 - see * 1.6), smoothstep(2.0, 14.0, deep) * 0.55));
	thick *= mix(1.0, smoothstep(1.2, 1.5, length((p - hole.xy) * vec2(1.0, 0.6)) * 0.42 + a.r * 0.4) * 0.7 + 0.3, hole.z);
	o = vec4(haze(c, w, d), 1.0) * thick;
}`,
			{isClear: true, layout: this.layout}
		)
		return {
			draw: (world, camera) => {
				this.draw(program, world, camera)
			},
			isClear: true
		} satisfies Drawn
	}
}
