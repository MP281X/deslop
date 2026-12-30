struct Sign {
	@builtin(position) position: vec4f,
	@location(0) uv: vec2f,
	@location(1) @interpolate(flat) mark: vec4f
}
@group(0) @binding(0) var<uniform> glass: vec4f;
@group(0) @binding(1) var art: texture_2d<f32>;
@group(0) @binding(2) var brush: sampler;

// Centre and half-axis in points; drawing, opacity and the visible interval.
@vertex fn line(@builtin(vertex_index) i: u32, @location(0) axis: vec4f, @location(1) mark: vec4f) -> Sign {
	let corner = vec2f(select(-1.,1.,(i&1)==1),select(-1.,1.,i>1));
	let r = corner*vec2f(1.,212./296.);
	let at = axis.xy+vec2f(r.x*axis.z-r.y*axis.w,r.x*axis.w+r.y*axis.z);
	let uv = vec2f(corner.x*.5+.5,(corner.y*.5+.5+mark.x)/4.);
	return Sign(vec4f(at.x/glass.x*2.-1.,1.-at.y/glass.y*2.,0.,1.),uv,mark);
}

@fragment fn ink(sign: Sign) -> @location(0) vec4f {
	// Its chalk is in the player's own colour, its ink stays.
	let sheet = textureSample(art,brush,sign.uv);
	if (sign.mark.x == 3.) { return sheet; }
	let c = vec4f(sheet.rgb*mix(vec3f(1.),unpack4x8unorm(u32(glass.w)).zyx,smoothstep(.2,.7,sheet.g)),sheet.a);
	let u = sign.uv.x+.06*sin(sign.uv.y*90.);
	return c*(sign.mark.y*select(0.,1.,u>=sign.mark.z && u<=sign.mark.w));
}
