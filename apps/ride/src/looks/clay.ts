// Clay figures with bones in them: riders and giants.
import {Array, Option, pipe} from 'effect'

import type {Look} from './look.ts'
import type {Skin} from './skin.ts'
import type {InputOptions, Mesh, Program, Stage} from './stage.ts'

import {times} from '#rig/space.ts'
import type {Frame} from '#rig/space.ts'

// Frames as the chip takes them: three rows of four for each bone.
export class Bones {
	readonly rows: Float32Array

	constructor(count: number) {
		this.rows = new Float32Array(count * 12)
	}

	set(bone: number, f: Frame) {
		this.rows.set([f[0], f[3], f[6], f[9], f[1], f[4], f[7], f[10], f[2], f[5], f[8], f[11]], bone * 12)
	}

	// All of them, from how each lay in the clay.
	lay(frames: readonly Frame[], rest: readonly Frame[]) {
		pipe(
			frames,
			Array.zip(rest),
			Array.forEach((bone, n) => {
				this.set(n, times(bone[0], bone[1]))
			})
		)
	}
}

// Bytes of one corner of a figure.
export const CORNER = 16

// How they lie in its buffer: place, side and colour, bones, and how much each bone pulls. With `each`, a corner carries a whole piece of a coat.
export function clayInputs(stage: Stage, options: Pick<InputOptions, 'each'> = {}) {
	return [
		{...options, at: 0, size: 3, stride: CORNER, type: stage.gl.SHORT},
		{...options, at: 1, isUnit: true, offset: 8, size: 4, stride: CORNER, type: stage.gl.BYTE},
		{...options, at: 2, isWhole: true, offset: 6, size: 2, stride: CORNER, type: stage.gl.UNSIGNED_BYTE},
		{...options, at: 3, isUnit: true, offset: 12, size: 2, stride: CORNER, type: stage.gl.UNSIGNED_BYTE}
	] satisfies readonly InputOptions[]
}

export function layClay(stage: Stage, corners: WebGLBuffer, triangles: Option.Option<WebGLBuffer>) {
	return stage.layout([[corners, clayInputs(stage)]], triangles)
}

// Three corners of no figure, for a program's first drawing.
export function blankClay(stage: Stage) {
	return stage.buffer(new Uint8Array(3 * CORNER))
}

// Where a place in the clay is in the world, or with 0 at its end a way.
export function bent(bones: number) {
	return `layout(location = 0) in vec3 a;
layout(location = 1) in vec4 n;
layout(location = 2) in uvec2 b;
layout(location = 3) in vec2 pull;
uniform vec4 B[${bones * 3}];
uniform vec4 M[3];
vec3 into(vec4 p) {
	vec3 r = vec3(0.0);
	for (int i = 0; i < 2; i++) {
		int j = int(i == 0 ? b.x : b.y) * 3;
		r += (i == 0 ? pull.x : pull.y) * vec3(dot(B[j], p), dot(B[j + 1], p), dot(B[j + 2], p));
	}
	p = vec4(r, p.w);
	return vec3(dot(M[0], p), dot(M[1], p), dot(M[2], p));
}`
}

export function clayProgram(skin: Skin, kind: string, bones: number) {
	return skin.program(
		`${bent(bones)}
uniform vec3 pal[16];
uniform float k, hull, size, glow, who;
out vec3 v, nn, r, c, w;
out float d;
flat out int part;
void main() {
	v = a * k;
	r = n.xyz;
	w = into(vec4(v, 1.0));
	nn = normalize(into(vec4(n.xyz, 0.0)));
	d = distance(w, eye.xyz);
	part = int(n.w * 127.0 + 0.5);
	c = pal[part];
	if (hull > 0.0) w += nn * hull * line(Body(c, nn, r, v, w, d, glow, size, ${kind}, part, int(who)));
	gl_Position = VP * vec4(w, 1.0);
}`,
		`in vec3 v, nn, r, c, w;
in float d;
flat in int part;
// open: how wide a hole the brush leaves between the eye and you. clear: how much of it no haze covers.
uniform float size, hull, glow, who, open, clear;
uniform vec3 you;
out vec4 o;
void main() {
	if (open > 0.0) {
		vec3 way = you - eye.xyz, to = w - eye.xyz;
		float t = dot(to, way) / dot(way, way);
		if (t < 0.96 && length(to - way * t) < open * (1.0 + bristle(v, 0.42))) discard;
	}
	Body b = Body(c, normalize(nn), normalize(r), v, w, d, glow, size, ${kind}, part, int(who));
	if (hull > 0.0) {
		vec3 ink = edge(b);
		o = vec4(mix(haze(ink, w, d), ink, clear), 1.0);
		return;
	}
	vec4 q = figure(b);
	o = vec4(mix(seen(q, w, d), q.rgb, clear), 1.0);
}`,
		{layout: layClay(skin.stage, blankClay(skin.stage), Option.none())}
	)
}

export class Clay {
	private readonly gl: WebGL2RenderingContext
	private readonly stage: Stage
	private readonly layout: WebGLVertexArrayObject
	readonly mesh: Mesh

	constructor(stage: Stage, mesh: Mesh) {
		this.gl = stage.gl
		this.stage = stage
		this.mesh = mesh
		this.layout = layClay(stage, mesh.corners, Option.some(mesh.triangles))
	}

	// The figure, and once more a little larger and inside out: its outline, `line` thick.
	draw(program: Program, line: number, look: Look) {
		this.gl.bindVertexArray(this.layout)
		program.one('k', this.mesh.grain)
		program.one('hull', 0)
		this.stage.trace(this.mesh, look)
		if (line === 0) return
		program.one('hull', line)
		this.gl.enable(this.gl.CULL_FACE)
		this.gl.cullFace(this.gl.FRONT)
		this.gl.drawElements(this.gl.TRIANGLES, this.mesh.outside, this.gl.UNSIGNED_SHORT, 0)
		this.gl.disable(this.gl.CULL_FACE)
	}
}
