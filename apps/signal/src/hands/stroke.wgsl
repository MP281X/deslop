// One stroke of a pen, its edges torn and never the same (lab/hands/marks.js).
@group(0) @binding(0) var<uniform> glass: vec4f; // width, height, pixels a point
struct Pen { @builtin(position) p: vec4f, @location(0) at: vec3f, @location(1) @interpolate(flat) a: vec4f, @location(2) @interpolate(flat) b: vec4f }
fn chance(n: f32) -> f32 { return fract(sin(n * 127.1) * 43758.547); }
fn wave(x: f32) -> f32 { let i = floor(x); let u = x - i; return mix(chance(i), chance(i + 1), u * u * (3 - 2 * u)); }
@vertex fn line(@builtin(vertex_index) i: u32, @location(0) q: vec4f, @location(1) e: vec4f, @location(2) d: vec4f, @location(3) c: vec4f) -> Pen {
	let long = distance(q.xy, q.zw) + distance(q.zw, e.xy); let m = e.z * 1.4 + d.w + 2.2; let len = max(d.y - d.x, 0) * long; let u = mix(-m, len + m, f32(i >> 1) / 12); let t = clamp(d.x + u / max(long, .01), d.x, d.y);
	var way = mix(q.zw - q.xy, e.xy - q.zw, t); let l = length(way); way = select(vec2f(1, 0), way / max(l, 1e-4), l > .01); let on = mix(mix(q.xy, q.zw, t), mix(q.zw, e.xy, t), t) + way * (u - clamp(u, 0, len)); let s = select(-m, m, (i & 1) == 1); let at = on + vec2f(-way.y, way.x) * s;
	return Pen(vec4f(at.x / glass.x * 2 - 1, 1 - at.y / glass.y * 2, 0, 1), vec3f(u, s, t), vec4f(len, e.z, e.w, d.z), vec4f(c.x, c.y, d.w, long));
}
@fragment fn ink(o: Pen) -> @location(0) vec4f {
	let u = o.at.x; let seed = o.a.z; let rough = o.a.w; var d: f32;
	if (rough == 0) { d = length(vec2f(u - clamp(u, 0, o.a.x), o.at.y)) - o.a.y * (.93 + .1 * wave(u * .4 + 3)); }
	else {
		// presses down, eases off, and its two sides never agree
		let along = o.at.z * o.b.w; let press = .74 + .34 * sin(3.1 * pow(clamp(o.at.z * .94 + .05, 0, 1), .7)) - .2 * o.at.z; let side = sign(o.at.y); let w = o.a.y * (press + .5 * (wave(along * .05 + seed * 3.1 + side * 5) - .5) + .07 * (wave(along * .4 + seed + side * 9) - .5));
		let s = o.at.y + o.a.y * .3 * (wave(along * .03 + seed * 7) - .5); let start = rough * (wave(s * .75 + seed * 11) * .8 - .1); let end = rough * (wave(s * .85 + seed * 17) * 1.25 - .1); d = max(abs(s) - w, max(start - u, u - (o.a.x - end)));
	}
	let tone = i32(o.b.x); var c = vec3f(.965, .93, .85); if (tone == 1) { c = vec3f(.045, .035, .06); } else if (tone == 2) { c = vec3f(.93, .17, .08); } else if (tone == 3) { c = vec3f(.33, .8, .77); } else if (tone > 3) { c = unpack4x8unorm(u32(tone)).zyx; }
	let hair = select(vec3f(.045, .035, .06), vec3f(.74, .68, .68), tone == 1); let k = glass.z;
	// ink is caught by light on its lower side only: a hair, not a second line round it
	// red over red: outside its ink a pale edge as well
	let rim = select(0., .95, tone == 2); let wide = o.b.z * select(1., select(0., 1., o.at.y > 0), tone == 1) + rim; let all = clamp(.5 - (d - wide) * k, 0, 1) * o.b.y; let inner = clamp(.5 - d * k, 0, 1); let ink = clamp(.5 - (d - o.b.z) * k, 0, 1); return vec4f(mix(mix(vec3f(.93, .87, .8), hair, select(1., ink, tone == 2)), c, inner) * all, all);
}
