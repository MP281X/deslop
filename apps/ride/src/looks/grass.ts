// Grass: every blade has its place. A small one is only seen from near, and grows and shrinks with the distance instead of popping.
import {Array, Function, Option} from 'effect'

import type {Drawn, Thing} from './look.ts'
import type {Skin} from './skin.ts'
import type {Stage} from './stage.ts'

import {Dice} from '#game/dice.ts'

// The most any look has.
const BLADES = 72_000

export class Grass implements Thing {
	private readonly gl: WebGL2RenderingContext
	private readonly stage: Stage
	private readonly blades: WebGLBuffer

	constructor(stage: Stage) {
		const dice = new Dice(77)
		const blades = new Uint16Array(BLADES * 4)
		for (const n of Array.makeBy(BLADES, Function.identity)) {
			blades.set([dice.next() * 65_535, dice.next() * 65_535, (n / BLADES) * 65_535, dice.next() * 65_535], n * 4)
		}
		this.gl = stage.gl
		this.stage = stage
		this.blades = stage.buffer(blades)
	}

	dress(skin: Skin) {
		const cut = skin.look.blade
		const layout = this.stage.layout(
			[
				[this.stage.buffer(new Float32Array(cut.corners)), [{at: 0, size: 2}]],
				[this.blades, [{at: 1, each: true, isUnit: true, size: 4, type: this.gl.UNSIGNED_SHORT}]]
			],
			Option.some(this.stage.triangles(new Uint16Array(cut.triangles)))
		)
		const program = skin.program(
			`layout(location = 0) in vec2 a;
layout(location = 1) in vec4 b;
out vec3 c;
void main() {
	float s2 = fract(b.w * 7.31), s3 = fract(b.w * 53.7), far = mix(64.0, 17.0, pow(b.z, 0.45)) * FAR, x = (b.x - 0.5) * mix(66.0, 28.0, b.z), s = b.y * 64.0;
	s += 64.0 * floor((-eye.z - 6.0 - s) / 64.0 + 1.0);
	vec2 p = vec2(x, s);
	float d = distance(vec2(p.x, -p.y), eye.xz);
	float grow = (1.0 - smoothstep(far * 0.66, far, d));
	if (grow <= 0.0) {
		gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
		return;
	}
	int o = whose(p);
	vec4 at = land(p);
	vec3 e = vein(p);
	float y = at.x;
	if (fract(b.w * 91.3) > tone[o + 1].w || at.w > 0.5 || y < e.z) {
		gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
		return;
	}
	vec4 l = lay(p, at);
	// On the bright band it is short, and beside it not so high that it hides the band.
	float aside = abs(e.x) + s2 - 0.5, lit = e.y * (1.0 - smoothstep(2.0, 3.2, aside)), low = e.y * (1.0 - smoothstep(3.0, 4.0, aside));
	grow *= (1.0 - low * 0.72) * (1.0 - e.y * (1.0 - low) * 0.5 * (1.0 - smoothstep(4.0, 8.0, aside))) * tone[o].w;
	// grass grows as high as the line of sight allows: under the eye, and between the eye and your board
	float sight = max(0.0, eye.y - y), high = mix(max(0.0, sight - 0.6), 9.0, smoothstep(1.2, 3.2, d));
	// On a steep side it would stand right before the eye.
	float open = max(1.0 - rim.z, max(smoothstep(1.5, 2.5, sight), smoothstep(4.0, 11.0, d)));
	grow *= mix(0.4, 1.0, open);
	high = min(high, mix(0.3, 9.0, open));
	{
		vec2 e = vec2(eye.x, -eye.z), m = org.yz - e, q = p - e;
		float u = clamp(dot(q, m) / dot(m, m), 0.0, 1.25);
		high = min(high, mix(max(0.26, (1.0 - u) * sight * 0.55), 9.0, smoothstep(1.4, 3.4, length(q - m * u))));
	}
	float wind = sin(p.x * 0.35 + p.y * TURN * 10.0 + tm.y * 2.6) * 0.45 + sin(tm.y * 4.3 + b.w * 40.0) * 0.16;
	vec2 push = vec2(0.0);
	float shade = 0.0;
	for (int i = 0; i < 4; i++) {
		vec2 q = p - riders[i].xz;
		float r = length(q);
		float up = riders[i].y;
		if (up < 1.6) push += q / max(r, 0.2) * (1.0 - smoothstep(0.3, 2.2, r)) * (1.6 - up);
		shade = max(shade, 1.0 - smoothstep(riders[i].w * 0.8, riders[i].w, length(q * vec2(1.0, 0.7))));
	}
	Blade g = Blade(a, p, push, vec3(p.x, y, -p.y), l, vec4(b.z, fract(b.w * 13.7), s2, s3), d, grow, high, shade, wind, lit, o);
	vec3 w = stand(g);
	c = haze(blade(g), w, d);
	gl_Position = VP * vec4(w, 1.0);
}`,
			`in mediump vec3 c;
out mediump vec4 o;
void main() {
	o = vec4(c, 1.0);
}`,
			{layout}
		)
		return {
			draw: () => {
				program.use()
				this.gl.bindVertexArray(layout)
				this.gl.drawElementsInstanced(this.gl.TRIANGLES, cut.triangles.length, this.gl.UNSIGNED_SHORT, 0, cut.count)
			},
			isClear: false
		} satisfies Drawn
	}
}
