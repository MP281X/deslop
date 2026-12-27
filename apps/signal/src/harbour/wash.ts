// What every shader of the harbour begins with: its two pigments, and the haze that turns distance into bare paper.
export const WASH = `
	uniform sampler2D pier,stores,tide,stroke,horizon,hand,lee,uBody;
	uniform vec3 uHero,uFoe;
	uniform mat4 uBodyM;
	uniform float uTwelve,uDuel;
	const vec3 paper=vec3(.997,.929,.828),ink=vec3(.055,.108,.122);
	float ss(float a,float b,float x){
		return smoothstep(a,b,x);
	}
	float brush(vec2 p){
		return texture(tide,p).g;
	}
	float edge(vec2 p){
		return ss(0.,.042,min(min(p.x,p.y),min(1.-p.x,1.-p.y)));
	}
	vec3 wash(vec3 c,vec3 p,float g){
		float d=distance(cameraPosition,p);
		float cloud=(1.-ss(-2.74,-.88,p.y-1.6*g))*ss(13.,29.,d);
		float far=ss(9.,54.,d)*.71+ss(42.,86.,d)*.36;
		float duel=uDuel*ss(6.,14.,distance(uHero,p))*.19;
		return mix(c,paper,clamp(far+cloud*.59+duel,0.,.965));
	}
`
