// What grows on the skin of a giant, whatever its body: thousands of feathers, each on a corner of the clay and moving with it.
import {Array, Option, pipe} from 'effect'

import {blankClay, clayInputs} from './clay.ts'
import type {Many} from './look.ts'
import type {Skin} from './skin.ts'
import type {Mesh, Program, Stage} from './stage.ts'

// `into` in `clay` says where a place in the clay is in the world, or with 0 at its end a way, and `dye` which colour a part of it has. `big` is how many metres one of the clay is, `hot` and `kind` as in Body. All of it GLSL.
type CoatOptions = {readonly big: string; readonly clay: string; readonly hot: string; readonly kind: string}

// The coat of one look, on every shape of clay it is drawn on.
export class Coat {
	readonly program: Program
	private readonly stage: Stage
	private readonly tufts: Many
	private on: readonly {readonly count: number; readonly layout: WebGLVertexArrayObject; readonly mesh: Mesh}[] = []

	constructor(skin: Skin, tufts: Many, options: CoatOptions) {
		this.stage = skin.stage
		this.tufts = tufts
		this.program = skin.program(
			`${options.clay}
layout(location = 4) in vec3 corner;
uniform float k, size, glow, who;
out vec3 c;
void main() {
	vec3 v = a * k, w = into(vec4(v, 1.0)), nn = normalize(into(vec4(n.xyz, 0.0))), down = into(vec4(v.x * 0.5, -1.0, v.z * 0.5, 0.0));
	float d = distance(w, eye.xyz), r = float(gl_InstanceID % 1021);
	int part = int(n.w * 127.0 + 0.5);
	Tuft t = Tuft(corner, normalize(down - nn * dot(down, nn)), vec2(h1(r), h1(r + 0.5)), Body(dye(part), nn, v, w, d, ${options.hot}, ${options.big}, ${options.kind}, part, int(who)));
	c = haze(tuft(t), w, d);
	gl_Position = VP * vec4(grow(t), 1.0);
}`,
			`in mediump vec3 c;
out mediump vec4 o;
void main() {
	o = vec4(c, 1.0);
}`,
			{layout: this.lay(blankClay(skin.stage), 1)}
		)
	}

	private lay(corners: WebGLBuffer, every: number) {
		return this.stage.layout(
			[
				[corners, clayInputs(this.stage, every)],
				[this.stage.buffer(new Float32Array(this.tufts.corners)), [{at: 4, size: 3}]]
			],
			Option.some(this.stage.triangles(new Uint16Array(this.tufts.triangles)))
		)
	}

	// The first time on a shape, it says which of its corners carry one.
	private sew(mesh: Mesh) {
		const every = Math.ceil(mesh.size / this.tufts.count)
		const sewn = {count: Math.floor(mesh.size / every), layout: this.lay(mesh.corners, every), mesh}
		this.on = [...this.on, sewn]
		return sewn
	}

	draw(mesh: Mesh) {
		const sewn = pipe(
			this.on,
			Array.findFirst(one => one.mesh === mesh),
			Option.getOrElse(() => this.sew(mesh))
		)
		this.program.one('k', mesh.grain)
		this.stage.gl.bindVertexArray(sewn.layout)
		this.stage.gl.drawElementsInstanced(
			this.stage.gl.TRIANGLES,
			this.tufts.triangles.length,
			this.stage.gl.UNSIGNED_SHORT,
			0,
			sewn.count
		)
	}
}
