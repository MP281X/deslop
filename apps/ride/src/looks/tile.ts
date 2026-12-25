import {Number, Predicate} from 'effect'

import type {Program, Stage} from './stage.ts'

// The painted strokes. r: which stroke, g: a finer layer, b: slow clouds, a: hairs.
export const STROKES = `float strokes(vec2 u, vec2 g, float s) {
	vec2 q = u * g, i = floor(q);
	float best = -1.0, r = h(mod(i, g) + s);
	for (int a = -1; a <= 1; a++) for (int b = -2; b <= 2; b++) {
		vec2 id = mod(i + vec2(a, b), g) + s;
		float pr = h(id + 5.5);
		vec2 j = vec2(h(id + 1.7), h(id + 9.1)), w = q - (i + vec2(a, b) + 0.5 + (j - 0.5) * 0.9);
		w.y += w.x * (j.x - 0.5) * 0.9;
		float lane = floor(w.y * 6.0 + 30.0), end = 0.62 + 0.30 * h(vec2(lane, pr * 97.0));
		float e = max(abs(w.x) / end, abs(w.y) / (0.74 + 0.12 * sin(w.x * 9.0 + pr * 50.0)));
		if (e < 1.0 && pr > best) {
			best = pr;
			r = h(id + 13.0);
		}
	}
	return r;
}
vec4 pic(vec2 u) {
	float b = 0.0, k = 0.5;
	for (int i = 0; i < 5; i++) {
		float m = exp2(float(i) + 2.0);
		b += k * v(u * m + float(i) * 0.37, vec2(m));
		k *= 0.5;
	}
	return vec4(strokes(u, vec2(9.0, 26.0), 0.0), strokes(u, vec2(20.0, 52.0), 40.0), b * 1.03, v(u * vec2(24.0, 256.0), vec2(24.0, 256.0)));
}`

// A small picture that repeats, laid once and then read by every program. `glsl` is `vec4 pic(vec2 u)`, u from 0 to 1; h is chance and v soft chance, both repeating every m.
export class Tile {
	private readonly gl: WebGL2RenderingContext
	private readonly layout: WebGLVertexArrayObject
	private readonly place: number
	private readonly program: Program
	private readonly size: number
	private readonly texture: WebGLTexture

	// `place` is where the programs find it: 0 for `paint`, 2 for `tile`.
	constructor(stage: Stage, place: number, glsl: string) {
		this.gl = stage.gl
		this.place = place
		this.size = place === 0 ? 512 : 1024
		this.texture = this.gl.createTexture()
		this.use()
		this.gl.texStorage2D(
			this.gl.TEXTURE_2D,
			Number.increment(Math.log2(this.size)),
			this.gl.RGBA8,
			this.size,
			this.size
		)
		this.gl.texParameteri(this.gl.TEXTURE_2D, this.gl.TEXTURE_MIN_FILTER, this.gl.LINEAR_MIPMAP_LINEAR)
		const sharp = this.gl.getExtension('EXT_texture_filter_anisotropic')
		if (Predicate.isNotNull(sharp)) this.gl.texParameteri(this.gl.TEXTURE_2D, sharp.TEXTURE_MAX_ANISOTROPY_EXT, 8)
		this.layout = stage.sheet()
		this.program = stage.program(
			`layout(location = 0) in vec2 a;
out vec2 at;
void main() {
	at = a * 0.5 + 0.5;
	gl_Position = vec4(a, 0, 1);
}`,
			`precision highp float;
in vec2 at;
out vec4 o;
layout(std140) uniform Frame {
	vec4 none[22];
};
float h(vec2 p) {
	vec3 q = fract(vec3(p.xyx) * 0.1031);
	q += dot(q, q.yzx + 33.33);
	return fract((q.x + q.y) * q.z);
}
float v(vec2 p, vec2 m) {
	vec2 i = floor(p), f = fract(p);
	f = f * f * (3.0 - 2.0 * f);
	return mix(mix(h(mod(i, m)), h(mod(i + vec2(1, 0), m)), f.x), mix(h(mod(i + vec2(0, 1), m)), h(mod(i + 1.0, m)), f.x), f.y);
}
${glsl}
void main() {
	o = pic(at);
}`,
			{isHidden: true, layout: this.layout}
		)
	}

	use() {
		this.gl.activeTexture(this.gl.TEXTURE0 + this.place)
		this.gl.bindTexture(this.gl.TEXTURE_2D, this.texture)
	}

	lay() {
		const onto = this.gl.createFramebuffer()
		this.gl.bindFramebuffer(this.gl.FRAMEBUFFER, onto)
		this.gl.framebufferTexture2D(this.gl.FRAMEBUFFER, this.gl.COLOR_ATTACHMENT0, this.gl.TEXTURE_2D, this.texture, 0)
		this.gl.viewport(0, 0, this.size, this.size)
		this.gl.disable(this.gl.DEPTH_TEST)
		this.program.use()
		this.gl.bindVertexArray(this.layout)
		this.gl.drawArrays(this.gl.TRIANGLES, 0, 3)
		this.gl.enable(this.gl.DEPTH_TEST)
		// oxlint-disable-next-line unicorn/no-null -- WebGL names the screen itself null
		this.gl.bindFramebuffer(this.gl.FRAMEBUFFER, null)
		this.gl.deleteFramebuffer(onto)
		this.use()
		this.gl.generateMipmap(this.gl.TEXTURE_2D)
	}
}
