// One stroke of a pen, its edges torn and never the same (lab/hands/marks.js).
@group(0) @binding(0) var<uniform> glass: vec4f; // width, height, pixels a point
struct Pen { @builtin(position) p: vec4f, @location(0) at: vec3f, @location(1) @interpolate(flat) a: vec4f, @location(2) @interpolate(flat) b: vec4f, @location(3) @interpolate(flat) brush: vec2f }
fn chance(n: f32) -> f32 { return fract(sin(n * 127.1) * 43758.547); }
fn wave(x: f32) -> f32 { let i = floor(x); let u = x - i; return mix(chance(i), chance(i + 1), u * u * (3 - 2 * u)); }
@vertex fn line(@builtin(vertex_index) i: u32, @location(0) q: vec4f, @location(1) e: vec4f, @location(2) d: vec4f, @location(3) c: vec4f) -> Pen {
	let long = distance(q.xy, q.zw) + distance(q.zw, e.xy); let m = e.z * 1.4 + d.w + 2.2; let len = max(d.y - d.x, 0) * long; let u = mix(-m, len + m, f32((i % 26u) >> 1) / 12); let t = clamp(d.x + u / max(long, .01), d.x, d.y);
	var way = mix(q.zw - q.xy, e.xy - q.zw, t); let l = length(way); way = select(vec2f(1, 0), way / max(l, 1e-4), l > .01); let on = mix(mix(q.xy, q.zw, t), mix(q.zw, e.xy, t), t) + way * (u - clamp(u, 0, len)); let s = select(-m, m, (i & 1) == 1); let at = on + vec2f(-way.y, way.x) * s;
	return Pen(vec4f(at.x / glass.x * 2 - 1, 1 - at.y / glass.y * 2, 0, 1), vec3f(u, s, t), vec4f(len, e.z, e.w, d.z), vec4f(c.x, c.y, d.w, long), select(c.zw, vec2f(-2., 0.), i >= 26u));
}
// Pull the Settings brush along a fixed track. Grain belongs to the track, not the screen or the moving cut.
fn life(o: Pen) -> vec4f {
	let x = o.at.x; let y = o.at.y; let h = o.a.y; let seed = o.a.z;
	let end = (o.brush.x - 1.) * o.a.x; let lost = o.a.w * o.a.x;
	let v = y / h; let side = sign(y);
	let edge = h * (.84 + .28 * wave(x * .103 + seed + side * 4.) + .09 * wave(x * .46 + seed));
	let black = pigment(BLACK);
	let paper = pigment(BONE);
	let aa = glass.z;
	// Thin broken grey line with a dark keyline on bright scenery.
	let track = max(abs(y - .55 * sin(o.at.z * 4.)) - .76, max(-x, x - o.a.x));
	let dry = smoothstep(.08, .27, wave(x * .17 + seed));
	var colour = mix(black, paper * .76, clamp(.5 - track * aa, 0., 1.) * dry);
	var dist = track - .95;
	let bristle = wave(floor((v + 1.) * 2.) + seed * 9.);
	let tip = end + h * (.32 + .67 * bristle) * (1. - smoothstep(.09, .24, abs(fract((v + 1.) * 2.) - .5)));
	let start = -h * (.12 + .45 * wave(v * 3. + seed));
	let fill = max(abs(y) - edge, max(start - x, x - max(lost, tip)));
	if (end > 0. || lost > 0.) {
		let trim = o.at.z > .18 && o.at.z < .3;
		var dye = pigment(u32(select(o.b.x, o.brush.y, trim)));
		let streak = abs(y - side * h * (.57 + .13 * wave(x * .08 + seed))) - max(.35, h * .089);
		let light = select(paper, black, y > 0.);
		dye = mix(dye, light, .46 * clamp(.5 - streak * aa, 0., 1.) * smoothstep(.12, .36, wave(x * .15 + side)));
		let paint = select(paper, dye, end > 0. && x <= tip);
		let rim = max(abs(y) - edge, max(start - x, x - max(lost, end))) - .95;
		colour = mix(colour, black, clamp(.5 - rim * aa, 0., 1.));
		colour = mix(colour, paint, clamp(.5 - fill * aa, 0., 1.));
		dist = min(dist, min(fill, rim));
	}
	if (end > 0.) {
		let tick = max(abs(x - end - .08 * y) - max(.8, h * .24), abs(y) - 1.48 * h);
		colour = mix(colour, black, clamp(.5 - tick * aa, 0., 1.));
		dist = min(dist, tick);
	}
	let alpha = clamp(.5 - dist * aa, 0., 1.);
	return vec4f(colour * alpha, alpha);
}
@fragment fn ink(o: Pen) -> @location(0) vec4f {
	if (o.brush.x > 0.) { return life(o); }
	let u = o.at.x; let seed = o.a.z; let rough = o.a.w; var d: f32;
	if (rough < 0.) {
		// Press at the heel and lift to a fine point. The small seal sits beyond the target end.
		let t = o.at.z;
		let width = o.a.y * .78 * (1. - t) * (.68 + .72 * sin(t * 3.14)) + .34 * (wave(u * .65) - .5);
		let stroke = max(abs(o.at.y) - width, max(-u + .55 * o.at.y, u - o.a.x));
		let tip = select(-5.4, o.a.x + 5.4, u32(o.b.x) == RED);
		let seal = length(vec2f(u - tip, o.at.y)) - 3.45;
		let edge = min(stroke, seal);
		let colour = select(pigment(BLACK), pigment(u32(o.b.x)), seal < stroke);
		let fill = clamp(.5 - edge * glass.z, 0., 1.);
		let hair = .86 * clamp(.5 - (edge - o.b.z) * glass.z, 0., 1.);
		let light = hair * (1. - fill);
		return vec4f(colour * fill + pigment(BONE) * light, fill + light);
	} else if (rough == 0) { d = length(vec2f(u - clamp(u, 0, o.a.x), o.at.y)) - o.a.y * (.93 + .1 * wave(u * .4 + 3)); }
	else {
		// presses down, eases off, and its two sides never agree
		let along = o.at.z * o.b.w; let press = .74 + .34 * sin(3.1 * pow(clamp(o.at.z * .94 + .05, 0, 1), .7)) - .2 * o.at.z; let side = sign(o.at.y); let w = o.a.y * (press + .5 * (wave(along * .05 + seed * 3.1 + side * 5) - .5) + .07 * (wave(along * .4 + seed + side * 9) - .5));
		let s = o.at.y + o.a.y * .3 * (wave(along * .03 + seed * 7) - .5); let start = rough * (wave(s * .75 + seed * 11) * .8 - .1); let end = rough * (wave(s * .85 + seed * 17) * 1.25 - .1); d = max(abs(s) - w, max(start - u, u - (o.a.x - end)));
	}
	let tone = u32(o.b.x); let c = pigment(tone);
	if (o.brush.x < 0.) {
		// All outlines first, then all fills with the same geometry and no interior rims.
		let outline = o.brush.x == -1.;
		let alpha = clamp(.5 - (d - select(0., o.b.z, outline)) * glass.z, 0., 1.) * o.b.y;
		return vec4f(select(c, pigment(BLACK), outline) * alpha, alpha);
	}
	let hair = select(pigment(BLACK), pigment(BONE) * .75, tone == BLACK); let k = glass.z;
	// ink is caught by light on its lower side only: a hair, not a second line round it
	// red over red: outside its ink a pale edge as well
	let rim = select(0., .95, tone == RED); let wide = o.b.z * select(1., select(0., 1., o.at.y > 0), tone == BLACK) + rim; let all = clamp(.5 - (d - wide) * k, 0, 1) * o.b.y; let inner = clamp(.5 - d * k, 0, 1); let ink = clamp(.5 - (d - o.b.z) * k, 0, 1); return vec4f(mix(mix(pigment(BONE), hair, select(1., ink, tone == RED)), c, inner) * all, all);
}
