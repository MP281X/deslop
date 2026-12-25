// Clay figures with bones in them, painted: riders and giants.
import {Array, Option, pipe} from 'effect'

import {COMMON, TONES} from './paint.ts'
import type {Mesh, Program, Stage} from './stage.ts'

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

// How a figure's corners lie in its buffer: place, side and colour, bones, and how much each bone pulls.
export function layClay(stage: Stage, mesh: Mesh) {
	return stage.layout(
		[
			[
				mesh.corners,
				[
					{at: 0, size: 3, stride: 16, type: stage.gl.SHORT},
					{at: 1, isUnit: true, offset: 8, size: 4, stride: 16, type: stage.gl.BYTE},
					{at: 2, isWhole: true, offset: 6, size: 2, stride: 16, type: stage.gl.UNSIGNED_BYTE},
					{at: 3, isUnit: true, offset: 12, size: 2, stride: 16, type: stage.gl.UNSIGNED_BYTE}
				]
			]
		],
		Option.some(mesh.triangles)
	)
}

// `noise` is how fine the brush is on this figure, `far` how thick its outline grows with the distance.
export function clayProgram(stage: Stage, bones: number, noise: string, far: string) {
	return stage.program(
		`${COMMON}
layout(location = 0) in vec3 a;
layout(location = 1) in vec4 n;
layout(location = 2) in uvec2 b;
layout(location = 3) in vec2 w;
uniform vec4 B[${bones * 3}];
uniform vec4 M[3];
uniform vec3 pal[16];
uniform float k, hull;
out vec3 v, nn, c, to;
out float d;
vec3 go(vec4 p) {
	vec3 r = vec3(0.0);
	for (int i = 0; i < 2; i++) {
		int j = int(i == 0 ? b.x : b.y) * 3;
		r += (i == 0 ? w.x : w.y) * vec3(dot(B[j], p), dot(B[j + 1], p), dot(B[j + 2], p));
	}
	return r;
}
void main() {
	v = a * k;
	vec4 p = vec4(go(vec4(v, 1.0)), 1.0), q = vec4(go(vec4(n.xyz, 0.0)), 0.0);
	vec3 o = vec3(dot(M[0], p), dot(M[1], p), dot(M[2], p));
	nn = normalize(vec3(dot(M[0], q), dot(M[1], q), dot(M[2], q)));
	d = distance(o, eye.xyz);
	if (hull > 0.0) {
		vec2 u = v.xy * 2.3 + v.z * 1.7;
		float t = textureLod(paint, u * 0.21 * ${noise}, 3.0).b;
		o += nn * hull * smoothstep(0.36, 0.62, t) * clamp(d * 0.12, 0.7, ${far});
	}
	to = o - eye.xyz;
	c = pal[int(n.w * 127.0 + 0.5)];
	gl_Position = VP * vec4(o, 1.0);
}`,
		`${COMMON}${TONES}
in vec3 v, nn, c, to;
in float d;
uniform float hull, glow, clear, open;
out vec4 o;
void main() {
	if (open > 0.0) {
		// Nothing of it stands between the eye and you: the brush leaves a hole there.
		vec3 line = vec3(org.y, org.w + 1.2, -org.z) - eye.xyz;
		float t = dot(to, line) / dot(line, line);
		if (t < 0.96 && length(to - line * t) < open * (1.0 + bristle(v, ${noise}))) discard;
	}
	if (hull > 0.0) {
		vec3 ink = vec3(0.075, 0.06, 0.115);
		o = vec4(mix(haze(ink, d), ink, clear), 1.0);
		return;
	}
	float k = dot(normalize(nn), SUN) + bristle(v, ${noise});
	vec3 q = tones(c, k);
	if (glow > 0.0 && c.r > 0.98 && c.g < 0.6) {
		float s = dot(normalize(nn), SUN) * 0.8 + bristle(v, 1.9) * 2.0;
		q = mix(q, mix(mix(mix(vec3(0.80, 0.13, 0.13), vec3(1.0, 0.30, 0.16), step(-0.10, s)), vec3(1.0, 0.55, 0.22), step(0.34, s)), vec3(1.0, 0.86, 0.50), step(0.66, s)), glow);
	}
	o = vec4(mix(haze(q, d), q, clear), 1.0);
}`
	)
}

export class Clay {
	private readonly gl: WebGL2RenderingContext
	private readonly program: Program
	private readonly layout: WebGLVertexArrayObject
	private readonly mesh: Mesh
	// How thick the ink line around it is.
	private readonly line: number

	constructor(stage: Stage, program: Program, mesh: Mesh, line: number) {
		this.gl = stage.gl
		this.program = program
		this.mesh = mesh
		this.line = line
		this.layout = layClay(stage, mesh)
	}

	// The figure, and once more a little larger and inside out: its outline.
	draw() {
		this.gl.bindVertexArray(this.layout)
		this.program.one('k', this.mesh.grain)
		this.program.one('hull', 0)
		this.gl.drawElements(this.gl.TRIANGLES, this.mesh.count, this.gl.UNSIGNED_SHORT, 0)
		this.program.one('hull', this.line)
		this.gl.enable(this.gl.CULL_FACE)
		this.gl.cullFace(this.gl.FRONT)
		this.gl.drawElements(this.gl.TRIANGLES, this.mesh.outside, this.gl.UNSIGNED_SHORT, 0)
		this.gl.disable(this.gl.CULL_FACE)
	}
}
