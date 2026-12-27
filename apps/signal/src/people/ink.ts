// The paint of the people and the pen line round them. The line is a second skin of the same body, pushed out along welded normals: black-violet, thicker in shadow, gone far away.
import {DoubleSide, ShaderMaterial} from 'three'

import type {Light, Uniforms} from '#stage/drawing.ts'

const VERTEX = `
attribute vec3 joints,pen;
vec4 penPosition(vec4 world,vec3 nibNormal,float weight){
	float dark=1.-smoothstep(-.493,.71,dot(nibNormal,vec3(-.72,.59,.317)));
	float spread=mix(.0058,.0167,dark)*weight;
	float dist=length(world.xyz-cameraPosition);
	spread*=mix(.42,1.,smoothstep(.21,3.8,dist))*(1.-smoothstep(8.,21.,dist));
	vec4 eye=viewMatrix*world;
	vec3 direction=mat3(viewMatrix)*nibNormal;
	eye.xy+=direction.xy*spread;
	eye.z-=spread*1.72+.012;
	return projectionMatrix*eye;
}
attribute vec4 tile,origin,detail;
uniform highp sampler2D poses;
varying vec3 vn,wp;
varying vec4 slot;
varying float uniformStyle,signal;
void main(){
	float dress=detail.y;
	#ifdef OUTLINE
	vec3 nib=pen;
#else
	vec3 nib=normal;
#endif
	int off=3*int(joints.x+.5),row=int(detail.x+.5);
vec4 a=texelFetch(poses,ivec2(off,row),0),b=texelFetch(poses,ivec2(off+1,row),0),c=texelFetch(poses,ivec2(off+2,row),0);
vec4 v=vec4(position,1.);
vec3 pn=vec3(dot(a,v),dot(b,v),dot(c,v));
vec3 nn=vec3(dot(a.xyz,nib),dot(b.xyz,nib),dot(c.xyz,nib));
float co=cos(origin.w),si=sin(origin.w);
	mat3 yaw=mat3(co,0.,-si,0.,1.,0.,si,0.,co);
	if(dress==4.||dress==6.)pn.y=max(.001,pn.y);
	vec4 world=modelMatrix*vec4(origin.xyz+yaw*pn*detail.z,1.);
	vn=mat3(modelMatrix)*yaw*nn;
	wp=world.xyz;slot=tile;uniformStyle=dress;signal=detail.w;
#ifdef OUTLINE
	// A welded pen follows the skin, never a screen-space filter. Leave the
	// lit shoulder nearly bare; press down twice as hard in the occluded turn.
	float spread=detail.z*.869;
vn/=max(.0001,length(vn));
gl_Position=penPosition(world,vn,spread);
#else
	gl_Position=projectionMatrix*viewMatrix*world;
#endif
}`

export function paintMaterial(uniforms: Uniforms, light: Light) {
	return new ShaderMaterial({
		fragmentShader: `
			varying vec3 vn,wp;
			varying vec4 slot;
			varying float uniformStyle,signal;
			uniform sampler2D peoplePlate;
			${light.prelude}
			vec3 sampleColour(float k,vec2 uv){
				float set=floor(k*.25);
				vec2 section=vec2(mod(k,2.),1.-floor(mod(k,4.)*.5));
				vec2 p=vec2(set/3.,0.)+(section+.026+.948*uv)/vec2(6.,2.);
				return texture2D(peoplePlate,vec2(p.x*1920./2432.,p.y),-.33).rgb;
			}
			void main(){
				vec3 world=wp,n=normalize(vn),eye=normalize(cameraPosition-world);
				if(dot(eye,n)<0.)n=-n;
				float dress=floor(uniformStyle+.5),alpha=1.,glow=0.,k=floor(slot.z+.5);
				vec3 c;
				if(dress==6.){
 // Iron bruised blue where the fire misses it. Broken bevels, lamp-black scoring, scratches in the lacquer.
 vec2 p=slot.xy;
 vec3 chip=sampleColour(8.,p), soot=sampleColour(10.,p.yx);
 float tooth=chip.r*.76+soot.g*.37;
 float key=step(.02,dot(n,vec3(-.69,.67,.29)));
 float raking=pow(1.-clamp(dot(n,eye),0.,1.),2.);
 float rim=smoothstep(.24,.51,raking+.13*tooth)*smoothstep(-.4,.21,-n.x+n.y*.5);
 vec3 steel=mix(vec3(.144,.106,.227),vec3(.63,.565,.683),tooth);
 vec3 bronze=mix(vec3(.31,.142,.098),vec3(1.05,.831,.52),tooth);
 vec3 red=mix(vec3(.235,.083,.1),vec3(.986,.446,.223),tooth);
 c=k==35.?bronze:k==36.?red:k==40.?steel*.52:steel;
 vec2 edge=min(p,1.-p);
 float lip=min(edge.x,edge.y);
 float wear=step(lip,.016+.044*tooth);
 c*=slot.w*(.77+.29*key);
 c=mix(c,vec3(.065,.022,.081),.72*step(tooth,.185));
 c+=vec3(.265,.175,.094)*wear*step(.22,tooth)+rim*vec3(.61,.32,.11);
 if(k==36.)c*=.75+.48*chip.r;
 if(k==38.)c=vec3(.047,.017,.065);
 if(k==37.||k==39.){
 c=k==37.?vec3(1.59,.48,.072):vec3(1.54,.92,.35);
 if(k==39.&&signal>.5)c=signal<1.5?vec3(2.4,2.4,2.4):vec3(2.,.028,.012);
 glow=1.;
 }
 }else{
     float facing=dot(n,normalize(vec3(-.69,.67,.29)));
					float edge=1.-abs(dot(n,eye));
					vec2 scuff=slot.xy*vec2(40.,124.);
					float grit=fract(sin(dot(floor(scuff),vec2(23.237,43.214)))*1414.);
					float nick=step(.93,grit)*step(.32,edge);
					float sh=.53+.27*step(-.25,facing)+.33*step(.38,facing)+.13*grit-.27*step(grit,.09);
					float hem=min(min(slot.x,1.-slot.x),min(slot.y,1.-slot.y));
					float bevel=1.-smoothstep(.004,.033,hem);
					vec3 base=k==41.?vec3(.118,.082,.14):k==42.?vec3(.345,.231,.254):k==43.?vec3(.76,.349,.144):k==44.?vec3(1.,.693,.353):k==47.?vec3(.58,.13,.117):vec3(.93,.869,.741);
					c=base*sh+vec3(.154,.122,.103)*step(.66,edge)*step(-.4,facing);
					c+=vec3(.6,.445,.243)*(nick*.54+bevel*.56)*step(-.2,facing);
					c=mix(c,vec3(.082,.043,.097),.39*bevel*step(facing,-.21));
					if(k==45.||k==46.||k==49.){
					  c=k==45.?vec3(1.42,.26,.025):vec3(1.38,.912,.52);
					  glow=1.;
					}
				}
${light.finish}
if(dress==4.&&k==48.&&signal>.5)c=signal<1.5?vec3(1.):vec3(1.,.026,.018);
				if(dress==4.){if(k<45.)c+=vec3(.073,.061,.099)*(1.-c.r);if(k==48.&&signal<.5)c=max(c,vec3(.6,.524,.468));if(k==43.)c=max(c,vec3(.432,.212,.14));if(k==45.)c=vec3(1.,.24,.037);}
 if(dress==6.&&glow>.5)c=max(c,k==39.&&signal>.5?(signal<1.5?vec3(1.):vec3(1.,.04,.01)):vec3(1.,.48,.08));
 gl_FragColor=vec4(c,alpha);
			}`,
		side: DoubleSide,
		uniforms,
		vertexShader: VERTEX
	})
}

export function lineMaterial(uniforms: Uniforms) {
	return new ShaderMaterial({
		fragmentShader: `
#define OUTLINE 1
			varying float signal;varying vec4 slot;
			void main(){
				vec3 stroke=vec3(.053,.027,.077);
				if(signal>.5&&(slot.z==48.||slot.z==39.))stroke=signal>1.5?vec3(1.,.052,.035):vec3(1.,.927,.662);
				gl_FragColor=vec4(stroke,1.);
			}`,
		side: DoubleSide,
		uniforms,
		vertexShader: `#define OUTLINE 1
${VERTEX}`
	})
}
