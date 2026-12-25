// What grows on the skin of a giant, whatever its body: thousands of feathers, each on a corner of the clay and moving with it.
import {Option} from 'effect'

import {blankClay, clayInputs} from './clay.ts'
import type {Many} from './look.ts'
import type {Skin} from './skin.ts'
import type {Mesh, Program, Stage} from './stage.ts'

function layTufts(stage: Stage, corners: WebGLBuffer, tufts: Many, every = 1) {
	return stage.layout(
		[
			[corners, clayInputs(stage, every)],
			[stage.buffer(new Float32Array(tufts.corners)), [{at: 4, size: 3}]]
		],
		Option.some(stage.triangles(new Uint16Array(tufts.triangles)))
	)
}

// GLSL. `clay` has `into`, where a place in the clay is in the world, or with 0 at its end a way, and `dye`, which colour a part of it has. `big` is how many metres one of the clay is, `hot` and `kind` as in Body.
export type Worn = {readonly big: string; readonly clay: string; readonly hot: string; readonly kind: string}

export function coatProgram(skin: Skin, tufts: Many, on: Worn) {
	return skin.program(
		`${on.clay}
layout(location = 4) in vec3 corner;
uniform float k, size, glow, who;
out vec3 c;
void main() {
	vec3 v = a * k, w = into(vec4(v, 1.0)), nn = normalize(into(vec4(n.xyz, 0.0))), down = into(vec4(v.x * 0.5, -1.0, v.z * 0.5, 0.0));
	float d = distance(w, eye.xyz), r = float(gl_InstanceID % 1021);
	int part = int(n.w * 127.0 + 0.5);
	Tuft t = Tuft(corner, normalize(down - nn * dot(down, nn)), vec2(h1(r), h1(r + 0.5)), Body(dye(part), nn, v, w, d, ${on.hot}, ${on.big}, ${on.kind}, part, int(who)));
	c = tuft(t);
	w = grow(t);
	c = haze(c, w, d);
	gl_Position = VP * vec4(w, 1.0);
}`,
		`in mediump vec3 c;
out mediump vec4 o;
void main() {
	o = vec4(c, 1.0);
}`,
		{layout: layTufts(skin.stage, blankClay(skin.stage), tufts)}
	)
}

// A coat on one shape of clay.
export class Coat {
	private readonly count: number
	private readonly gl: WebGL2RenderingContext
	private readonly layout: WebGLVertexArrayObject
	private readonly mesh: Mesh
	private readonly tufts: Many

	constructor(stage: Stage, mesh: Mesh, tufts: Many) {
		const every = Math.ceil(mesh.size / tufts.count)
		this.count = Math.floor(mesh.size / every)
		this.gl = stage.gl
		this.layout = layTufts(stage, mesh.corners, tufts, every)
		this.mesh = mesh
		this.tufts = tufts
	}

	draw(program: Program) {
		program.one('k', this.mesh.grain)
		this.gl.bindVertexArray(this.layout)
		this.gl.drawElementsInstanced(this.gl.TRIANGLES, this.tufts.triangles.length, this.gl.UNSIGNED_SHORT, 0, this.count)
	}
}
