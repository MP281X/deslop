import {Option, Predicate} from 'effect'

import type {Program, Stage} from './stage.ts'

// One small tile of brush strokes, laid once. r: which stroke, g: a finer layer, b: slow clouds, a: hairs.
const TILE = 512

export class Tile {
	private readonly gl: WebGL2RenderingContext
	private readonly stage: Stage
	private readonly program: Program
	private readonly texture: WebGLTexture

	public constructor(stage: Stage) {
		this.gl = stage.gl
		this.stage = stage
		this.texture = stage.gl.createTexture()
		this.use()
		stage.gl.texStorage2D(stage.gl.TEXTURE_2D, 10, stage.gl.RGBA8, TILE, TILE)
		stage.gl.texParameteri(stage.gl.TEXTURE_2D, stage.gl.TEXTURE_MIN_FILTER, stage.gl.LINEAR_MIPMAP_LINEAR)
		const sharp = stage.gl.getExtension('EXT_texture_filter_anisotropic')
		if (Predicate.isNotNull(sharp)) stage.gl.texParameteri(stage.gl.TEXTURE_2D, sharp.TEXTURE_MAX_ANISOTROPY_EXT, 8)
		this.program = stage.program(
			`layout(location = 0) in vec2 a;
out vec2 u;
void main() {
	u = a * 0.5 + 0.5;
	gl_Position = vec4(a, 0, 1);
}`,
			`precision highp float;
in vec2 u;
out vec4 o;
layout(std140) uniform Frame {
	vec4 none[15];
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
float strokes(vec2 g, float s) {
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
void main() {
	float b = 0.0, k = 0.5;
	for (int i = 0; i < 5; i++) {
		float m = exp2(float(i) + 2.0);
		b += k * v(u * m + float(i) * 0.37, vec2(m));
		k *= 0.5;
	}
	o = vec4(strokes(vec2(9.0, 26.0), 0.0), strokes(vec2(20.0, 52.0), 40.0), b * 1.03, v(u * vec2(24.0, 256.0), vec2(24.0, 256.0)));
}`
		)
	}

	public use() {
		this.gl.activeTexture(this.gl.TEXTURE0)
		this.gl.bindTexture(this.gl.TEXTURE_2D, this.texture)
	}

	public paint() {
		const onto = this.gl.createFramebuffer()
		const sheet = this.stage.layout(
			[[this.stage.buffer(new Float32Array([-1, -1, 3, -1, -1, 3])), [{at: 0, size: 2}]]],
			Option.none()
		)
		this.gl.bindFramebuffer(this.gl.FRAMEBUFFER, onto)
		this.gl.framebufferTexture2D(this.gl.FRAMEBUFFER, this.gl.COLOR_ATTACHMENT0, this.gl.TEXTURE_2D, this.texture, 0)
		this.gl.viewport(0, 0, TILE, TILE)
		this.gl.disable(this.gl.DEPTH_TEST)
		this.program.use()
		this.gl.bindVertexArray(sheet)
		this.gl.drawArrays(this.gl.TRIANGLES, 0, 3)
		this.gl.enable(this.gl.DEPTH_TEST)
		// oxlint-disable-next-line unicorn/no-null -- WebGL names the screen itself null
		this.gl.bindFramebuffer(this.gl.FRAMEBUFFER, null)
		this.gl.deleteFramebuffer(onto)
		this.use()
		this.gl.generateMipmap(this.gl.TEXTURE_2D)
	}
}
