// Everything that stands in the garden, in one paint. The last number of `paint` says what a face is: below 21 and from 27 on a panel of a sheet, 21 plain colour, 22 sunbeams, 23 a shadow on the floor, 24 spray, 25 swallows, 26 drops and petals.
export const ORCHARD_VERTEX = `
	in vec4 paint;
	out vec3 vP;
	out vec2 q;
	out vec4 dye;
	uniform float uTwelve;
	void main(){
		vec3 p=position;
		float t=uTwelve/12.,k=paint.w;
		if((k>=12. && k<20.)||k==27.)p.xz+=vec2(.036,.014)*sin(p.x*1.71+p.z*.91+t*1.13)*(1.-uv.y);
		if(k==25.){
			p.x+=6.3*sin(t*.4+uv.y);
			p.z+=2.68*cos(t*.4+uv.y);
			p.y+=.74*sin(t*.82+uv.y)+.173*uv.x*sin(t*12.+uv.y);
		}
		if(k==26.){
			float a=fract(t*.176+position.z);
			p.y-=a*4.;
			p.x+=a+.24*sin(t*3.+position.x*5.);
		}
		vP=p;
		q=uv;
		dye=paint;
		gl_Position=projectionMatrix*viewMatrix*vec4(p,1.);
	}
`

// oxlint-disable-next-line @deslop/lint/no-restricted-syntax -- `vec3 d` and `vec4 h` are names in a shader, not days and hours.
export const ORCHARD_FRAGMENT = `
	precision highp sampler2DArray;
	uniform sampler2DArray uSkin;
	uniform vec3 uHero;
	uniform sampler2D uBody;
	uniform mat4 uBodyM;
	uniform float uTwelve;
	in vec3 vP;
	in vec2 q;
	in vec4 dye;
	out vec4 o;
	float body(vec3 p) {
		vec3 s = (uBodyM * vec4(p, 1.)).xyz;
		if (any(greaterThan(abs(s - .5), vec3(.49)))) return 1.;
		const vec3 o = vec3(1.25, .5, -1.25) / 640.;
		vec2 t = textureLod(uBody, s.xy + o.xy, 0.).rg + textureLod(uBody, s.xy + o.yz, 0.).rg + textureLod(uBody, s.xy - o.xy, 0.).rg + textureLod(uBody, s.xy - o.yz, 0.).rg;
		return 1. - smoothstep(1., 3., t.r) * step(t.g + .009 * t.r, s.z * t.r);
	}
	void main(){
		float k=floor(dye.w+.5),t=uTwelve/12.;
		float d=distance(vP,cameraPosition);
		if(k==21.&&d<.42)discard;
		vec2 p=q;
		vec3 c=dye.rgb;
		float a=1.;
		if(k<21.||k>=27.){
			if(k==6.)p.y+=.018*sin(p.x*34.+t*1.1)*p.y-.047*(.5+.5*sin(p.x*9.+t*.73))*p.y;
			if(k==10.||k==11.)p+=vec2(.008*sin(p.y*40.+t*3.),.012*sin(p.x*21.+t*6.));
			vec2 uv=clamp(p,.008,.992);
			if(k>=12.&&k<20.){
				if(min(min(q.x,q.y),min(1.-q.x,1.-q.y))<.013)discard;
				uv=.015+.97*uv;
				if(k==16.)uv.y*=.89;
			}
			float layer=k==27.?16.:k>=28.?k-4.:k;
			float subpanel=(k==20.||k==32.||k==36.)?1.:.5;
			if(subpanel==.5)uv=(uv+vec2(mod(layer,2.),mod(floor(layer*.5),2.)))*.5;
			vec3 b=sqrt(max(vec3(.001),textureGrad(uSkin,vec3(uv,floor(layer*.25)),dFdx(q)*subpanel*.665,dFdy(q)*subpanel*.665).rgb));
			if((k>=12.&&k<20.)||k==27.){
				vec3 eye=uHero+vec3(0.,1.16,0.)-cameraPosition;
				float r=dot(vP-cameraPosition,eye)/dot(eye,eye);
				if(d<1.17||(r>.0&&r<.96&&length(vP-cameraPosition-eye*r)<.62+r*.39))discard;
			}
			if(k>=12.&&k<20.){
				float mask=min(b.r,b.b)-b.g;
				if(mask>.21)discard;
				b.rb-=max(mask,0.)*.83;
				if(k==19.)b=mix(b,vec3(.21,.32,.315),.27);
			}
			if(k==27.){
				if(min(b.r,b.b)-b.g>.16)b=vec3(.22,.31,.16);
			}
			if(k==4.){
				vec2 border=min(uv,vec2(.5)-uv);
				b*=mix(vec3(.69,.33,.41),vec3(1.),smoothstep(0.,.043,min(border.x,border.y)));
			}
			if(k==6.)b=mix(b,vec3(1.),smoothstep(.85,1.,q.y));
			if(k==11.){
				a=smoothstep(.08,.84,b.b)*(.86+.14*sin(t*8.+q.x*30.+q.y*13.))*smoothstep(0.,.20,min(q.x,1.-q.x));
				c=vec3(1.,1.,.98);
			} else c*=b;
			if(k==20.||k==32.||k==36.||k==0.||k==3.||k==10.){
				c*=mix(vec3(.29,.375,.57),vec3(1.),body(vP));
			}
		} else if(k==22.){
			float x=q.x;
			float rays=.68+.24*sin(x*22.+t*.58)+.08*sin(x*64.-t*.56);
			a=smoothstep(.0,.13,x)*smoothstep(0.,.35,1.-x)*pow(abs(1.-q.y),.86)*rays*.77;
		} else if(k==23.)a=.64*pow(max(0.,1.-dot(q*2.-1.,q*2.-1.)),2.);
		else if(k==24.)a=.61*pow(max(0.,1.-dot(q*2.-1.,q*2.-1.)),1.9);
		else if(k==26.)a=smoothstep(0.,.5,vP.y);
		vec3 P=vP;
		float g=sin(P.x*5.+sin(P.z*2.))+sin(P.z*5.-P.y*4.);
		float cool=smoothstep(.12,1.07,(-P.x-1.87)+P.z*.35+.57*P.y+.18*g)*smoothstep(-6.,-1.8,P.z);
		float wet=smoothstep(1.6,2.32,P.x+.114*P.z+g*.165)*smoothstep(-13.,-4.,P.z);
		if(k==12.||k==16.||k==27.)cool*=.33;
		if(k!=6.&&k!=22.&&k!=11.&&k!=26.)c=mix(c,c*vec3(.113,.17,.29)+vec3(.023,.05,.106),max(cool,.66*wet));
		if(k==3.)c*=vec3(.88,.77,.71)*(.87+.16*sin(.77*P.x-.71*P.z));
		if(k==1.)c*=vec3(.88,.943,.974)*(.86+.14*sin(P.x+P.z+g*.13));
		if(k==6.)c=mix(c,vec3(1.),smoothstep(.63,.99,q.y));
		if(k==18.)c+=vec3(.245,.063,.098);
		if(k==12.||k==16.||k==27.)c+=max(0.,cool)*vec3(.11,.094,.041);
		if(k==21.&&P.z>-.35)c=mix(c,vec3(.086,.113,.19),.38);
		float dust=smoothstep(.43,1.3,1.1-abs(P.x+P.y*.89-.91)+g*.139)*smoothstep(-7.,-4.,P.z)*(1.-smoothstep(-1.2,.3,P.z));
		if(k!=22.)c+=vec3(.169,.146,.094)*dust;
		if(k!=6.&&k!=22.&&k!=11.) c=mix(c,c*vec3(.19,.254,.359)+vec3(.013,.029,.061),smoothstep(.72,2.64,P.z+g*.19)*.87);
		float air=.49*smoothstep(9.,53.,d)+.53*smoothstep(14.,27.,d)*(1.-smoothstep(3.,7.,P.y))+.34*smoothstep(44.,110.,d);
		vec3 mist=mix(vec3(1.,.99,.984),vec3(.69,.75,.81),smoothstep(1.,18.,vP.y));
		c=mix(c,mist,min(air,.96));
		c=mix(c,vec3(1.),smoothstep(.0,6.,-vP.y)*.95);
		o=vec4(c,a);
	}
`
