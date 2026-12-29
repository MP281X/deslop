// Half-resolution screen-space contact AO (GTAO) + depth-aware bilateral blur & painterly composite.
// All passes are fullscreen triangles with zero discard, grounding every cliff step, wall foot and prop.

struct Frame {
	viewProj: mat4x4f, lightVP: mat4x4f, invVP: mat4x4f,
	eye: vec4f, screen: vec4f, mode: vec4f, sun: vec4f, key: vec4f, shade: vec4f, deep: vec4f, fog: vec4f, me: vec4f,
	lamps: array<vec4f, 8>, lampRGB: array<vec4f, 8>, edition: vec4f, shift: vec4f, focal: vec4f,
	dye: array<vec4f, 12>, open: array<vec4f, 8>, foe: vec4f, soleL: vec4f, soleR: vec4f, farA: vec4f, farB: vec4f,
	zone: vec4f, ebb: vec4f, faces: array<vec4f, 4>, heavy: array<vec4f, 2>, bolt: vec4f, wind: vec4f, cage: array<vec4f, 2>,
	farLightVP: mat4x4f
}

struct Palette {
	s0: vec4f, s1: vec4f, s2: vec4f, c0: vec4f, c1: vec4f, line: vec4f,
	lit: vec4f, mid: vec4f, dark: vec4f, bounce: vec4f, mist: vec4f,
	waterLow: vec4f, waterMid: vec4f, waterHigh: vec4f, foam: vec4f, foliage: vec4f
}

@group(0) @binding(0) var<uniform> frame: Frame;
@group(0) @binding(1) var<uniform> pal: Palette;
@group(0) @binding(2) var sceneDepth: texture_depth_multisampled_2d;
@group(0) @binding(3) var halfDepthTex: texture_2d<f32>;
@group(0) @binding(4) var aoTex: texture_2d<f32>;
@group(0) @binding(5) var sceneColor: texture_2d<f32>;

@vertex fn fsTri(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f {
	return vec4f(f32((i << 1u) & 2u) * 2. - 1., f32(i & 2u) * 2. - 1., 0., 1.);
}

fn linearZ(zNdc: f32) -> f32 {
	if (zNdc >= 0.99996) { return 10000.; }
	return clamp(1. / max(1e-6, frame.invVP[2].w * zNdc + frame.invVP[3].w), 0.05, 10000.);
}

fn eyeRelPos(uv: vec2f, viewZ: f32) -> vec3f {
	let ndc = vec2f(uv.x * 2. - 1., 1. - uv.y * 2.);
	let right = frame.invVP[0].xyz;
	let up = frame.invVP[1].xyz;
	let fwd = frame.invVP[3].xyz - frame.invVP[2].xyz * (frame.invVP[3].w / frame.invVP[2].w);
	return (right * ndc.x + up * ndc.y + fwd) * viewZ;
}

fn loadHalfZ(coord: vec2i, dims: vec2i) -> f32 {
	return textureLoad(halfDepthTex, clamp(coord, vec2i(0), dims - vec2i(1)), 0).r;
}

// Pass 1: Extract half-res linear view-space depth directly from MSAA 4x depth (1 sample, zero resolve pass).
@fragment fn halfDepth(@builtin(position) pos: vec4f) -> @location(0) vec4f {
	let fullDims = vec2i(textureDimensions(sceneDepth));
	let p = min(vec2i(pos.xy) * 2, fullDims - vec2i(1));
	let z = textureLoad(sceneDepth, p, 0);
	return vec4f(linearZ(z), 0., 0., 1.);
}

// Pass 2: Half-resolution Ground-Truth Horizon Ambient Occlusion (2 orthogonal slices x 3 steps = 12 taps).
@fragment fn gtao(@builtin(position) pos: vec4f) -> @location(0) vec4f {
	let dims = vec2i(textureDimensions(halfDepthTex));
	let fDims = vec2f(dims);
	let pix = vec2i(pos.xy);
	let z0 = loadHalfZ(pix, dims);
	if (z0 > 135.) { return vec4f(1., 0., 0., 1.); }

	let uv0 = (vec2f(pix) + 0.5) / fDims;
	let p0 = eyeRelPos(uv0, z0);
	let v = normalize(-p0);

	// Edge-preserving face normal from minimum-gradient neighbors prevents silhouette halos.
	let zL = loadHalfZ(pix + vec2i(-1, 0), dims);
	let zR = loadHalfZ(pix + vec2i(1, 0), dims);
	let zU = loadHalfZ(pix + vec2i(0, -1), dims);
	let zD = loadHalfZ(pix + vec2i(0, 1), dims);
	let pL = eyeRelPos((vec2f(pix + vec2i(-1, 0)) + 0.5) / fDims, zL);
	let pR = eyeRelPos((vec2f(pix + vec2i(1, 0)) + 0.5) / fDims, zR);
	let pU = eyeRelPos((vec2f(pix + vec2i(0, -1)) + 0.5) / fDims, zU);
	let pD = eyeRelPos((vec2f(pix + vec2i(0, 1)) + 0.5) / fDims, zD);
	let dX = select(p0 - pL, pR - p0, abs(zR - z0) < abs(z0 - zL));
	let dY = select(p0 - pU, pD - p0, abs(zD - z0) < abs(z0 - zU));
	var n = normalize(cross(dY, dX) + vec3f(0., 1e-6, 0.));
	if (dot(n, v) < 0.) { n = -n; }

	// World-space contact radius scales gently with distance; screen radius clamped for L1 cache speed.
	let worldR = clamp(0.82 + z0 * 0.026, 0.82, 2.35);
	let projScale = fDims.y * 0.5 / max(0.2, length(frame.invVP[1].xyz));
	let screenR = clamp(worldR * projScale / max(0.35, z0), 3.0, 26.0);

	let ign = fract(52.9829189 * fract(dot(pos.xy, vec2f(0.06711056, 0.00583715))));
	let phi0 = ign * 1.5707963;
	let jitter = fract(ign * 7.31);

	var occ = 0.;
	for (var s = 0; s < 2; s++) {
		let ang = phi0 + f32(s) * 1.5707963;
		let dir = vec2f(cos(ang), sin(ang));
		var hPos = 0.;
		var hNeg = 0.;
		for (var step = 0; step < 3; step++) {
			let frac = (f32(step) + 0.35 + jitter * 0.55) / 3.0;
			let rPx = max(1.25, frac * frac * screenR);
			let off = dir * rPx;

			let c1 = pix + vec2i(round(off));
			let z1 = loadHalfZ(c1, dims);
			let d1 = eyeRelPos((vec2f(c1) + 0.5) / fDims, z1) - p0;
			let l1 = length(d1);
			if (l1 > 0.03 && l1 < worldR * 1.65) {
				let fall1 = max(0., 1. - (l1 / worldR) * (l1 / worldR));
				let horizon1 = dot(d1 / l1, n);
				hPos = max(hPos, max(0., horizon1 - 0.14) * fall1);
			}

			let c2 = pix - vec2i(round(off));
			let z2 = loadHalfZ(c2, dims);
			let d2 = eyeRelPos((vec2f(c2) + 0.5) / fDims, z2) - p0;
			let l2 = length(d2);
			if (l2 > 0.03 && l2 < worldR * 1.65) {
				let fall2 = max(0., 1. - (l2 / worldR) * (l2 / worldR));
				let horizon2 = dot(d2 / l2, n);
				hNeg = max(hNeg, max(0., horizon2 - 0.14) * fall2);
			}
		}
		occ += 0.5 * (hPos + hNeg);
	}

	let distFade = 1. - smoothstep(48., 130., z0);
	let rawAo = clamp(1. - occ * 0.68 * pal.dark.w * distFade, 0.24, 1.);
	return vec4f(rawAo, 0., 0., 1.);
}

// Pass 3: Half-resolution 3x3 depth-aware bilateral blur (keeps silhouettes & steps crisp).
@fragment fn gtaoBlur(@builtin(position) pos: vec4f) -> @location(0) vec4f {
	let dims = vec2i(textureDimensions(halfDepthTex));
	let pix = vec2i(pos.xy);
	let z0 = loadHalfZ(pix, dims);
	if (z0 > 135.) { return vec4f(1., 0., 0., 1.); }
	let invSigma = 1. / (0.045 * z0 + 0.06);

	var sum = 0.;
	var wSum = 0.;
	for (var dy = -1; dy <= 1; dy++) {
		for (var dx = -1; dx <= 1; dx++) {
			let c = clamp(pix + vec2i(dx, dy), vec2i(0), dims - vec2i(1));
			let z = textureLoad(halfDepthTex, c, 0).r;
			let spatial = select(select(0.55, 0.78, dx == 0 || dy == 0), 1.0, dx == 0 && dy == 0);
			let w = spatial * exp(-abs(z - z0) * invSigma);
			sum += textureLoad(aoTex, c, 0).r * w;
			wSum += w;
		}
	}
	return vec4f(sum / max(wSum, 1e-4), 0., 0., 1.);
}

// Pass 4: Full-resolution depth-aware bilateral upsample & painterly hue-shifted contact AO composite.
@fragment fn aoComposite(@builtin(position) pos: vec4f) -> @location(0) vec4f {
	let fullDims = vec2i(textureDimensions(sceneColor));
	let pix = clamp(vec2i(pos.xy), vec2i(0), fullDims - vec2i(1));
	let base = textureLoad(sceneColor, pix, 0);
	let zNdc = textureLoad(sceneDepth, pix, 0);
	if (zNdc >= 0.99996) { return vec4f(base.rgb, 1.); }

	let z0 = linearZ(zNdc);
	if (z0 > 135.) { return vec4f(base.rgb, 1.); }

	let halfDims = vec2i(textureDimensions(halfDepthTex));
	let fCoord = (pos.xy - 0.5) * 0.5;
	let baseC = vec2i(floor(fCoord));
	let frac = clamp(fCoord - vec2f(baseC), vec2f(0.), vec2f(1.));
	let invSigma = 1. / (0.05 * z0 + 0.06);

	var sum = 0.;
	var wSum = 0.;
	for (var dy = 0; dy <= 1; dy++) {
		for (var dx = 0; dx <= 1; dx++) {
			let c = clamp(baseC + vec2i(dx, dy), vec2i(0), halfDims - vec2i(1));
			let wx = select(1. - frac.x, frac.x, dx == 1);
			let wy = select(1. - frac.y, frac.y, dy == 1);
			let z = textureLoad(halfDepthTex, c, 0).r;
			let w = wx * wy * exp(-abs(z - z0) * invSigma);
			sum += textureLoad(aoTex, c, 0).r * w;
			wSum += w;
		}
	}
	let ao = select(1., clamp(sum / wSum, 0.24, 1.), wSum > 1e-4);

	// Respect ink-world critical hit mode: keep crisp dark ink creases without tinting paper grey.
	let paintShare = clamp(frame.mode.x, 0., 1.);
	let creviceTint = mix(vec3f(0.16, 0.14, 0.20), pal.dark.rgb * 0.85 + vec3f(0.06, 0.04, 0.10), paintShare);
	let aoFactor = mix(creviceTint, vec3f(1.), ao);
	// Preserve bright emissive lanterns and highlights so glow stays vivid while grounded crevices deepen.
	let lum = dot(base.rgb, vec3f(0.30, 0.56, 0.14));
	let keepBright = smoothstep(0.88, 1.08, lum);
	let applied = mix(base.rgb * aoFactor, base.rgb, keepBright * 0.65);
	return vec4f(applied, 1.);
}
