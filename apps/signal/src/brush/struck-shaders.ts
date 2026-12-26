// What the bodies' own shaders get to say about a blow.

// Five uneven pieces, broad where the blow fell, black, hot only in the middle. p is in the bone's own units (a limb is about 100 long), c its middle, d its way, L half its length, W half its width.
export const FOE_SKIN = `uniform vec4 uStruck; varying vec3 vBody; varying float vBone; 
float knot(float i, float k) { return fract(sin(i * 12.99 + k * 78.23) * 43758.5) * 2. - 1.; }
vec2 crack(vec2 p, vec2 c, vec2 way, float L, float W, float open) {
	float o = clamp(open, 0., 1.);
	if (o <= 0.) return vec2(0.);
	vec2 q = p - c;
	float u = dot(q, way), w = dot(q, vec2(-way.y, way.x)), s = u / L * 2.5 + 2.5, i = floor(s), k = c.x + c.y;
	w += mix(knot(i, k), knot(i + 1., k), s - i) * W * 1.7;
	float t = 1. - abs(u) / (L * (.45 + .55 * o)), h = 1.85 * W * (.45 + .55 * o) * pow(max(t, 0.), .7) * (1. + .35 * knot(i + 9., k));
	if (t <= 0.) return vec2(0.);
	return vec2(1. - smoothstep(h + .4, h + 1.6, abs(w)), (1. - smoothstep(h * .56 - .6, h * .56 + .4, abs(w))) * step(.08, t));
}
void main() {
	painted();
	const vec3 paper = vec3(1.,.975,.90), pen = vec3(.055,.022,.070);
	vec3 c = gl_FragColor.rgb;
	float l = max(c.r, max(c.g, c.b)), h = uStruck.y;
	int k = int(uStruck.x + .5), b = int(vBone + .5);
	vec2 p = vBody.xy, r = vec2(0.);
	if (b == 1) r = max(crack(p, vec2(2., 40.), vec2(.60, .80), 52., 9., h * 5.), crack(p, vec2(4., 34.), vec2(-.86, .51), 34., 7., (h - .55) * 4.));
	else if (b == 2) r = crack(p, vec2(62., -34.), vec2(-.30, -.954), 46., 7.5, (h - .14) * 4.);
	else if (b == 0) r = crack(p, vec2(0., 58.), vec2(.50, .866), 46., 9., h * 5.);
	else if (b == 12 || b == 6) r = crack(p, vec2(b == 6 ? -3. : 3., 42.), vec2(.34, .94), 38., 7., (h - (b == 12 ? .28 : .60)) * 4.);
	else if (b == 9 || b == 15) r = crack(p, vec2(0., 34.), vec2(-.42, .907), 32., 6.5, (h - (b == 15 ? .40 : .72)) * 4.);
	// its bronze goes dark in two steps as it weakens, and what is inside glows through the cracks
	float burnt = .40 * step(.25, h) + .34 * step(.60, h);
	if (b != 3 && b != 18) c = mix(c, vec3(.20, .11, .16) * (.35 + 1.5 * l), burnt);
	if (k == 0 || k > 3) {
		c = mix(c, pen, r.x);
		c = mix(c, mix(vec3(1., .74, .20), vec3(1., .88, .42), smoothstep(.30, .70, h)), r.y);
	}
	// hurt: bare paper and the pen lines
	if (k == 1) c = mix(pen, paper, smoothstep(.075, .125, l) * (1. - r.x));
	// going back: only what faces the light is paper
	else if (k == 2) c = mix(mix(pen, mix(c, vec3(1., .80, .52), .62), smoothstep(.07, .12, l)), paper, smoothstep(.42, .50, l) * (1. - r.x));
	// fallen: one black shape
	else if (k == 3) c = mix(vec3(.030, .012, .040), vec3(1., .45, .10), r.y);
	// blocked: only its blade
	else if (k == 4 && b == 3) c = mix(pen, vec3(.86, .97, 1.), smoothstep(.06, .11, l));
	gl_FragColor = vec4(c, gl_FragColor.a);
}`

export const FOE_LINE = `uniform vec4 uStruck; varying vec3 vBody; varying float vBone;
void main() {
	painted();
	if (int(uStruck.x + .5) == 3) gl_FragColor.rgb = vec3(1.,.975,.90);
}`

export const KNIGHT_SKIN = `uniform vec4 uStruck;
void main() {
	painted();
	int k = int(uStruck.x + .5);
	vec3 c = gl_FragColor.rgb;
	float l = max(c.r, max(c.g, c.b));
	vec3 red = mix(vec3(.10, .0, .025), mix(vec3(.90, .055, .045), vec3(1., .66, .50), smoothstep(.72, .80, l)), smoothstep(.17, .24, l));
	if (k > 0) gl_FragColor.rgb = k == 1 ? red : mix(c * vec3(.75, .42, .48), red, smoothstep(.34, .42, l));
}`

// The line of the people's vertex shader after which the enemy bends along the blow, the more the higher.
export const FOE_WORLD = 'vec4 world=modelMatrix*vec4(origin.xyz+yaw*pn*detail.z,1.);'
export const FOE_BEND = `${FOE_WORLD} vBody=position; vBone=joints.x; float up_=max(0.,world.y-origin.y); world.xz+=uJolt.xy*up_*up_; world.y-=dot(uJolt.xy,uJolt.xy)*up_*.9;`
