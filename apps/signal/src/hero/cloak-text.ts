// The cloak on the graphics chip, as shader text: a smooth sheet through the 56 knots, then how it is sewn to the shoulders and how it hangs.
// cloth: across 0..1, down 0..1, lift off the sheet in metres, tail 0..3. fold: slope of the lift across and down.
// oxlint-disable-next-line @deslop/lint/no-restricted-syntax -- `vec4 d` is a name in a shader, not days.
export const CLOAK_SHEET = `
	attribute vec4 cloth;attribute vec2 fold;uniform vec3 wool[56];uniform vec2 woolWave;
	vec3 woolAt(int c,int r){return wool[r*8+c];}
	void woolDown(int c,int r,vec4 w,vec4 d,out vec3 p,out vec3 t){vec3 b=woolAt(c,r),e=woolAt(c,r+1),a=r>0?woolAt(c,r-1):2.*b-e,f=r<5?woolAt(c,r+2):2.*e-b;p=w.x*a+w.y*b+w.z*e+w.w*f;t=d.x*a+d.y*b+d.z*e+d.w*f;}
	vec4 woolW(float t){float q=t*t,k=q*t;return .5*vec4(-k+2.*q-t,3.*k-5.*q+2.,-3.*k+4.*q+t,k-q);}
	vec4 woolD(float t){float q=t*t;return .5*vec4(-3.*q+4.*t-1.,9.*q-10.*t,-9.*q+8.*t+1.,3.*q-2.*t);}
	void cloakAt(vec4 m,out vec3 P,out vec3 N){
		float rv=clamp(m.y,0.,1.)*6.,cu=m.x*7.;int r=int(min(rv,5.));vec4 rw=woolW(rv-float(r)),rd=woolD(rv-float(r));float own=smoothstep(.5,.66,m.y);
		vec3 p=vec3(0.),pu=vec3(0.),pv=vec3(0.),a,b,c,d,ta,tb,tc,td;
		if(own<1.){int k=int(clamp(floor(cu),0.,6.));float t=cu-float(k);vec4 w=woolW(t),e=woolD(t);
			woolDown(k,r,rw,rd,b,tb);woolDown(k+1,r,rw,rd,c,tc);
			if(k>0)woolDown(k-1,r,rw,rd,a,ta);else{a=2.*b-c;ta=2.*tb-tc;}if(k<6)woolDown(k+2,r,rw,rd,d,td);else{d=2.*c-b;td=2.*tc-tb;}
			p=w.x*a+w.y*b+w.z*c+w.w*d;pu=e.x*a+e.y*b+e.z*c+e.w*d;pv=w.x*ta+w.y*tb+w.z*tc+w.w*td;}
		if(own>0.){int k=2*int(m.w+.5);float t=cu-float(k);woolDown(k,r,rw,rd,b,tb);woolDown(k+1,r,rw,rd,c,tc);
			p=mix(p,mix(b,c,t),own);pu=mix(pu,c-b,own);pv=mix(pv,mix(tb,tc,t),own);}
		vec3 n=normalize(cross(pu,pv)+vec3(0.,1e-5,0.));
		// ripples: they start at the collar, run to the hem and grow on the way; below the tears every tail has its own time
		float g=m.y*m.y*(1.5-.5*m.y),f=woolWave.x*1.9-15.*m.y+cu*.55+own*m.w*2.1,h=sin(f),k2=cos(f),f2=woolWave.x*3.1-24.*m.y-cu*1.3,am=woolWave.y;
		float lift=m.z+am*g*(h+.45*sin(f2)),hu=am*g*(k2*.55-.585*cos(f2)),hv=am*(g*(-2.5*k2-1.8*cos(f2))+(3.*m.y-1.5*m.y*m.y)/6.*(h+.45*sin(f2)));
		P=p+n*lift;N=normalize(cross(pu+n*(fold.x/7.+hu),pv+n*(fold.y/6.+hv))+vec3(0.,1e-5,0.));
	}

	vec3 cloakP,cloakN;
	#define position cloakP
	#define normal cloakN
`

export const CLOAK_VERTEX = `
	attribute vec3 crease;
	attribute vec4 seams;
	uniform mat4 yoke;
	uniform float flight;
	uniform vec2 hang;
	void main(){cloakAt(cloth,cloakP,cloakN);
		vPlace=position;vKind=7.;vNorm=normal;vPaint=uv;vHem=crease;
		if(abs(seams.x)>.5){
			float s=seams.x,u=seams.y,t=seams.z,fl=seams.w;
			float d=smoothstep(.03,.44,t);
			float bell=smoothstep(.31,.98,t);
			float crest=(1.-smoothstep(.0,.45,t));
			float x=.197+.112*u+.031*d+.061*bell+.053*sin(3.14159*u);
			float z=.167+.01*crest-.138*d-.009*bell-.21*pow(u,1.35);
			float y=-.052-1.56*t;
			x-=.053*crest+.003*crest*u;
			z-=.092*crest;
			x+=.006*sin(3.14159*u)*crest;
			z+=.012*sin(3.14159*u)*crest;
			z+=fl*.49;
			x+=fl*.31;
			vec3 rise=(yoke*vec4(x*s,y,z,1.)).xyz;
			vec3 sn=mat3(yoke)*normalize(vec3(s*(.32+u*.88+sin(7.5*u-1.23*t)*.81),.03,1.-u));
			float w=clamp(.05+.95*flight+smoothstep(.47,.98,u)+(.47-.36*bell)*d,0.,1.);
			w*=smoothstep(.005,.28,t);
			vPlace=mix(rise,position,w);
			vHem.z=-1.;
			vNorm=normalize(mix(sn,normal,w));
		}
		// The exposed part of the neck seam is sewn against the back
		// of the ribs. It turns onto the simulated sheet at the first row.
		if(abs(seams.x)<.5&&cloth.y<.185){
			vec3 w=vPlace-yoke[3].xyz;
			float u=abs(dot(w,yoke[0].xyz)),z=dot(w,yoke[2].xyz);
			float bind=1.-smoothstep(.102,.185,cloth.y);
			float depth=.167-.121*smoothstep(.062,.295,u);
			vPlace-=yoke[2].xyz*(bind*max(0.,z+depth)*smoothstep(.0,.072,cloth.y));
		}
		float loose=smoothstep(.21,.76,cloth.y);
		// The return of the bell is deepest between the two side seams.
		float back=(1.-flight)*smoothstep(.06,.55,min(cloth.x,1.-cloth.x));
		vPlace-=yoke[2].xyz*back*smoothstep(.115,.93,cloth.y)*.037;
		float swing=smoothstep(-.68,.04,wool[51].y-yoke[3].y)*flight*loose;
		float channel=(cloth.w-1.6);
		vPlace.y+=swing*(channel*.141+.071*sin(cloth.y*12.+cloth.w*1.7));
		// As the cloth comes to rest the valley between the two inner
		// flukes falls to ankle height. Leave the openings over the heels.
		if(hang.x>0.001){
			float v=cloth.y, t=abs(cloth.x-.5);
			float close=hang.x*smoothstep(.19,.62,v);
			vec3 axis=normalize(vec3(yoke[0].x,0.,yoke[0].z));
			float side=dot(vPlace-yoke[3].xyz,axis);
			float taper=.11*(1.-smoothstep(.41,.78,v))+.018;
			vPlace-=axis*((side*taper+.049*smoothstep(.43,.88,v))*close);
			vec3 ahead=vec3(-axis.z,0.,axis.x);
			float rear=-dot(vPlace-yoke[3].xyz,ahead);
			vPlace+=ahead*(.080*smoothstep(.254,.53,rear)*close);
			float center=1.-smoothstep(.06,.206,t);
			float drop=(center*.115+.012)*smoothstep(.41,.938,v);
			vPlace.y=mix(vPlace.y,max(vPlace.y-drop,hang.y+.030),close);
		}
		gl_Position=projectionMatrix*viewMatrix*vec4(vPlace,1.);
	}
`
