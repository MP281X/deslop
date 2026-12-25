// What grows on the skin of a giant, whatever its body: thousands of feathers, each on a corner of the clay and moving with it.
import {Array, Number, Option} from 'effect'

import {CORNER, blankClay, clayInputs} from './clay.ts'
import type {Many} from './look.ts'
import type {Skin} from './skin.ts'
import type {Mesh, Program, Stage} from './stage.ts'

// `into` in `clay` says where a place in the clay is in the world, or with 0 at its end a way, and `dye` which colour a part of it has. `big` is how many metres one of the clay is, `hot` and `kind` as in Body. All of it GLSL.
export type CoatOptions = {readonly big: string; readonly clay: string; readonly hot: string; readonly kind: string}

// The coat of one look, on every shape of clay it is drawn on.
export class Coat {
	readonly program: Program
	private readonly stage: Stage
	private readonly tufts: Many
	private readonly tuft: WebGLBuffer
	private readonly triangles: WebGLBuffer
	private on: readonly {readonly count: number; readonly layout: WebGLVertexArrayObject; readonly mesh: Mesh}[] = []

	constructor(skin: Skin, tufts: Many, options: CoatOptions) {
		this.stage = skin.stage
		this.tufts = tufts
		this.tuft = skin.stage.buffer(new Float32Array(tufts.corners))
		this.triangles = skin.stage.triangles(new Uint16Array(tufts.triangles))
		this.program = skin.program(
			`${options.clay}
layout(location = 4) in vec3 corner;
uniform float k, size, glow, who, clear, open;
uniform vec3 you;
out vec3 c;
void main() {
	vec3 v = a * k, w = into(vec4(v, 1.0)), up = into(vec4(n.xyz, 0.0)), nn = normalize(up), down = into(vec4(v.x * 0.5, -1.0, v.z * 0.5, 0.0));
	float d = distance(w, eye.xyz), r = float(gl_InstanceID % 1021);
	int part = int(n.w * 127.0 + 0.5);
	Tuft t = Tuft(corner, normalize(down - nn * dot(down, nn)), vec2(h1(r), h1(r + 0.5)), Body(dye(part), nn, n.xyz, v, w, d, ${options.hot}, ${options.big}, ${options.kind}, part, int(who)));
	c = tuft(t);
	c = mix(haze(c, w, d), c, clear);
	vec3 way = you - eye.xyz, to = w - eye.xyz;
	float s = dot(to, way) / dot(way, way);
	// None grows on a part that is gone, which has no size, nor where the brush leaves a hole between the eye and you.
	if (length(cross(up, down)) > 0.0 && (s >= 0.96 || length(to - way * s) >= open * 1.4)) w = grow(t);
	gl_Position = VP * vec4(w, 1.0);
}`,
			`in mediump vec3 c;
out mediump vec4 o;
void main() {
	o = vec4(c, 1.0);
}`,
			{layout: this.lay(blankClay(skin.stage))}
		)
	}

	private lay(corners: WebGLBuffer) {
		return this.stage.layout(
			[
				[corners, clayInputs(this.stage, {each: true})],
				[this.tuft, [{at: 4, size: 3}]]
			],
			Option.some(this.triangles)
		)
	}

	// Which corners of a shape carry one, picked evenly and laid on the chip once. Says whether that was now.
	sew(mesh: Mesh) {
		if (Array.some(this.on, one => one.mesh === mesh)) return false
		const size = mesh.skin.length / CORNER
		const count = Number.min(size, this.tufts.count)
		const corners = new Uint8Array(count * CORNER)
		Array.forEach(Array.range(0, Number.decrement(count)), n => {
			const from = Math.floor((n * size) / count) * CORNER
			corners.set(mesh.skin.subarray(from, from + CORNER), n * CORNER)
		})
		this.on = [...this.on, {count, layout: this.lay(this.stage.buffer(corners)), mesh}]
		return true
	}

	draw(mesh: Mesh) {
		this.sew(mesh)
		this.program.one('k', mesh.grain)
		for (const one of this.on) {
			if (one.mesh === mesh) {
				this.stage.gl.bindVertexArray(one.layout)
				this.stage.gl.drawElementsInstanced(
					this.stage.gl.TRIANGLES,
					this.tufts.triangles.length,
					this.stage.gl.UNSIGNED_SHORT,
					0,
					one.count
				)
			}
		}
	}
}
