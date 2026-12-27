// The paint of the people and the pen line round them. The line is a second skin of the same body, pushed out along welded normals: black-violet, thicker in shadow, gone far away.
import {DoubleSide, ShaderMaterial} from 'three'

import {TINTS} from './tints.ts'

import type {WorldId} from '#places/list.ts'
import type {Light, Uniforms} from '#stage/drawing.ts'

const VERTEX = `
attribute vec3 other,joints,pen;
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
	vec3 p=position,q=other;
	float bone=joints.x,k=tile.z;
	bool cover=false;
	if(dress<4.&&bone<18.&&bone!=3.){
		cover=(bone==5.&&dress!=0.&&dress!=3.)||(k==20.&&dress!=2.)||(k==21.&&dress!=3.)||(k==22.&&dress!=1.);
		if(cover){p=vec3(0.);q=p;}
	}
#ifdef OUTLINE
	vec3 nib=pen;
#else
	vec3 nib=normal;
#endif
	vec3 pn=vec3(0.),nn=vec3(0.);
	for(int i=0;i<2;i++){
		if(i==1&&joints.z==0.)break;
		int off=3*int((i==0?joints.x:joints.y)+.5),row=int(detail.x+.5);
		vec4 a=texelFetch(poses,ivec2(off,row),0),b=texelFetch(poses,ivec2(off+1,row),0),c=texelFetch(poses,ivec2(off+2,row),0);
		vec4 v=vec4(i==0?p:q,1.);
		float w=i==0?1.-joints.z:joints.z;
		pn+=w*vec3(dot(a,v),dot(b,v),dot(c,v));
		nn+=w*vec3(dot(a.xyz,nib),dot(b.xyz,nib),dot(c.xyz,nib));
	}
	float co=cos(origin.w),si=sin(origin.w);
	mat3 yaw=mat3(co,0.,-si,0.,1.,0.,si,0.,co);
	if(dress==4.||dress==6.)pn.y=max(.001,pn.y);
	vec4 world=modelMatrix*vec4(origin.xyz+yaw*pn*detail.z,1.);
	vn=mat3(modelMatrix)*yaw*nn;
	wp=world.xyz;slot=tile;uniformStyle=dress;signal=detail.w;
#ifdef OUTLINE
	// A welded pen follows the skin, never a screen-space filter. Leave the
	// lit shoulder nearly bare; press down twice as hard in the occluded turn.
	float spread=(cover?0.:detail.z)*(k==11.?.23:k==0.?.74:1.);
	if(dress==4.||dress==6.){vn/=max(.0001,length(vn));spread*=.869;}
	gl_Position=penPosition(world,vn,spread);
#else
	gl_Position=projectionMatrix*viewMatrix*world;
#endif
}`

export function paintMaterial(uniforms: Uniforms, light: Light, world: WorldId) {
	const tint = TINTS[world]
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
 }else if(dress==4.){
     vec2 p=slot.xy;
					c=texture2D(peoplePlate,vec2((1920.+512.*p.x)/2432.,p.y),-.51).rgb*slot.w;
					float key=step(.032,dot(n,vec3(-.599,.683,.499)));
					c*=mix(vec3(.958,.851,.839),vec3(1.194,1.121,1.043),key);
					${tint.bronze}
					if(k==24.)c+=vec3(.081,.046,.017)*smoothstep(.225,.633,c.r);
					if(k==26.)c=${tint.knuckle};
					if(k==25.)c=mix(vec3(.254,.111,.093),vec3(.973,.742,.547),key);
					if(k==29.)c=vec3(.067,.029,.074);
					if(k==31.){c=${tint.ember};glow=.94;}
					if(k==32.)c=vec3(.981,.816,.568);
					if(k==33.)c=signal>.5?(signal>1.5?vec3(.879,.031,.023):vec3(1.,.844,.476)):vec3(.082,.037,.074);
					if(signal>.5&&(k==30.||k==32.)){
						c=signal<1.5?vec3(1.48,1.411,1.207):mix(vec3(1.,.041,.029),vec3(1.,.943,.716),step(.811,c.r));
						glow=1.;
					}
				}else{
					float tile=k;
					if(k==0.)tile=dress;
					if(k==20.)tile=5.;
					if(k==21.)tile=4.;
					if(k==22.)tile=6.;
					if(k==12.)tile=dress==1.?7.:6.;
					if(k==13.)tile=6.;
					if(k==14.)tile=5.;
					if(k==15.)tile=5.;
					vec3 paint=sampleColour(tile,slot.xy)*slot.w;
					if(dress<4.){
						if(k==4.)paint*=dress==0.?vec3(.944,.932,.927):dress==1.?vec3(.946,.919,.902):dress==2.?vec3(.906,.866,.951):vec3(.802,.711,.742);
						if(k==5.||k==15.)paint*=dress==3.?vec3(.813,.964,1.214):dress==1.?vec3(.933,1.006,1.157):vec3(1.143,1.172,1.208);
						if(k==15.&&dress==2.)paint+=vec3(.097,.107,.144);
						if(k==12.&&dress==1.)paint=mix(paint,vec3(.473,.397,.376),.513);
						if(k==12.&&dress==3.)paint*=vec3(.586,.814,1.194);
						if(k==14.)paint*=.684;
						if(k==20.)paint*=vec3(1.46,1.086,.837);
						if(k==21.)paint*=vec3(.373,.411,.816);
						if(k==22.)paint=mix(paint,vec3(.862,.761,.699),.674);
					}
					float key=dot(n,normalize(vec3(-.571,.716,.494)));
					float light=smoothstep(.031,.094,key);
					float back=dot(n,normalize(vec3(-.819,.416,-.47)));
					c=paint*mix(vec3(.449,.413,.531),vec3(1.127,1.006,.907),light);
					float tooth=1.-smoothstep(.079,.189,max(max(paint.r,paint.g),paint.b));
					vec3 violet=vec3(.063,.028,.082);
					c=mix(c,violet,tooth*.63);
					float glowEdge=pow(clamp(1.-dot(eye,n),0.,1.),1.81)*smoothstep(.083,.723,back);
					c+=vec3(.801,.437,.145)*smoothstep(.257,.618,glowEdge)*(1.-tooth*.73)+vec3(.147,.061,.018)*smoothstep(.761,.863,back);
					c+=vec3(.079,.029,.013)*max(0.,-.68*n.x-.42*n.y);
					if(dress==5.){
						if(k==11.){glow=1.;c=paint*vec3(1.257,1.083,.915);}
						else{
							vec3 dull=vec3(.21,.173,.206)*(.39+paint.r);
							vec3 material=k==10.?paint*vec3(1.34,1.227,1.081):dull;
							c=material*mix(vec3(.647,.649,.837),vec3(1.063,1.009,.993),light);
							c+=vec3(.172,.069,.021)*smoothstep(.341,.664,glowEdge);
						}
					}
				}
				${tint.finish(light)}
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
				if(signal>.5&&slot.z>29.9&&slot.z<33.1&&slot.z!=31.)stroke=signal>1.5?vec3(1.,.052,.035):vec3(1.,.927,.662);
				gl_FragColor=vec4(stroke,1.);
			}`,
		side: DoubleSide,
		uniforms,
		vertexShader: `#define OUTLINE 1
${VERTEX}`
	})
}
