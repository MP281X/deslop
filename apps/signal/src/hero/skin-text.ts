// How the knight's stone, cloth and leather are drawn, as shader text.

// What the bodies' and the cloak's vertices tell their pixels.
export const VARYINGS = `
	varying vec3 vPlace,vNorm,vHem;
	varying vec2 vPaint;
	varying float vKind;
`

// oxlint-disable-next-line @deslop/lint/no-restricted-syntax -- `vec3 h` is a name in a shader, not hours.
export const SKIN_VERTEX = `
	attribute vec2 pair;
	attribute vec3 nib;
	uniform mat4 poses3D[21];
	uniform float fist;
	uniform bool outline;
	// Another mask on the same knight. crest: how high the brow rises, how far from the middle, how wide, how far it leans out.
	// cut: how the eyes slant, how wide they open, how much longer the chin is.
	uniform vec4 crest;
	uniform vec3 cut;
	vec3 masked(vec3 p){
		float x=abs(p.x),front=smoothstep(.02,.055,p.z);
		float brow=smoothstep(.138,.158,p.y)*(1.-smoothstep(.163,.175,p.y));
		float horn=brow*front*exp(-pow((x-crest.y)/crest.z,2.));
		float eye=(p.y-.127)/.02,slit=front*exp(-eye*eye);
		float chin=front*(1.-smoothstep(.004,.075,p.y));
		p.y+=horn*crest.x+slit*(cut.x*(x-.017)+cut.y*(p.y-.127))-chin*cut.z;
		p.z+=horn*crest.w;
		return p;
	}
	void main(){
		mat4 m=poses3D[int(pair.x)];
		vec3 p=position;
		if(pair.x==0.&&pair.y!=1.)p=masked(p);
		if(pair.x==9. && pair.y==3.)p.x*=1.28;
		if(pair.x==8.){
			float uncurl=1.-fist;
			float distal=smoothstep(.021,.055,p.z);
			p.x+=uncurl*distal*.049;
			p.z+=uncurl*distal*.009;
		}
		vec3 h=(m*vec4(p,1.)).xyz;
		vPlace=h;vKind=pair.y;vPaint=uv;vNorm=mat3(m)*normal;vHem=vec3(pair.x==8.?.8:1.,1.,1.);
		if(outline){
			vec3 stroke=mat3(m)*nib;
			vec3 eye=normalize(cameraPosition-h);
			float dark=1.-smoothstep(-.0038,.0038,dot(stroke,vec3(-.72,.59,.317)));
			h+=stroke*mix(.77,1.31,dark)-eye*.014;
		}
		gl_Position=projectionMatrix*viewMatrix*vec4(h,1.);
	}
`

// Behind the light of the world, which brings `lit`.
export const SKIN_COLOUR = `
	uniform bool outline;
	uniform sampler2D vellum;
	// A friend's cloth in a colour of their own: the painter's folds stay, dark in the ink of the lines and light in more of the same paint.
	uniform vec4 robe;
	vec3 dyed(vec3 a){
		float v=dot(a,vec3(.25,.6,.15));
		vec3 c=mix(vec3(.055,.035,.075),robe.rgb,smoothstep(.02,.3,v));
		return mix(a,min(c+(c*.35+.04)*smoothstep(.3,.62,v),1.),robe.a);
	}
	void main(){
		if(outline){
			vec3 k=normalize(vNorm);
			float sun=dot(k,normalize(vec3(-.72,.84,.38)));
			float weight=smoothstep(.43,.64,sun)*smoothstep(.37,.75,k.y);
			if(vKind>4.5)weight*=.05;
			gl_FragColor=vec4(mix(vec3(.051,.031,.067),vec3(1.,.693,.236),weight),1.);return;
		}
		vec3 e=normalize(cameraPosition-vPlace),n=normalize(vNorm);
		if(dot(e,n)<0.)n=-n;
		float m=dot(n,normalize(vec3(-.73,.54,.27)));
		float key=smoothstep(.05,.17,m);
		float edge=1.-smoothstep(.055,.242,abs(dot(n,e)));
		vec3 a=texture2D(vellum,vPaint,-.47).rgb;
		float kind=floor(vKind+.5);
		if(kind==10.){
			// The broken edge of the hide is lighter. Two cuts on the heel
			// and three chevrons on the ball read even as the heel turns away.
			vec2 print=(vPaint*2048.-vec2(1877.,1560.))/vec2(144.,154.);
			float x=(print.x-.5)*186.18,z=(print.y-.03125)*341.33-124.;
			float d=abs(x),w=clamp(fwidth(z)*.42,1.,9.);
			vec3 grain=a;
			float ridge=abs(z+13.)-31.+d*.058;
			float worn=smoothstep(-7.,11.,ridge);
			vec3 hide=vec3(.113,.066,.094)+grain*vec3(.43,.39,.39);
			float toe=length(vec2(x*.85,z-111.))-57.,heel=length(vec2(x*.96,z+70.))-43.;
			float edge=max(d-48.-14.*smoothstep(-6.,72.,z),max(toe*step(111.,z),heel*step(z,-70.)));
			float pad=1.-smoothstep(-13.-w,-5.+w,min(toe,heel));
			hide+=pad*vec3(.098,.071,.047);
			float h=z>0.?z+d*.29-54.:z-d*.16+92.;
			float groove=abs(h-37.*clamp(floor(h/37.+.5),0.,z>0.?2.:1.));
			float split=1.-smoothstep(3.-w,5.+w,groove);
			hide=mix(hide,vec3(.105,.066,.086),.92*split);
			hide+=vec3(.117,.079,.047)*smoothstep(5.-w,6.+w,groove)*(1.-smoothstep(7.,10.+w,groove));
			hide+=vec3(.145,.116,.075)*smoothstep(.2,8.,edge);
			hide=mix(vec3(.109,.065,.09)+.15*grain,hide,worn);
			float seam=1.-smoothstep(1.-w,4.+w,abs(ridge-5.));
			a=mix(hide,vec3(.082,.045,.072),seam)*mix(.91,1.11,key);
		}
		else if(kind==11.) a=a*vec3(.565,.55,.56)*mix(.91,1.08,key)+vec3(.031,.017,.041);
		else if(kind==6.) a=mix(vec3(.032,.59,.78),vec3(.41,.999,1.),smoothstep(0.,.39,1.-abs(vPaint.y*4.55-1.)));
		else if(kind==5.) a=vec3(.047,.031,.065);
		else if(kind==9.)a=mix(vec3(.047,.031,.072),vec3(.101,.08,.134),clamp(.24+.54*n.y-.19*n.x,0.,1.));
		else {
			bool blue=vKind<1.5||kind==7.;
			if(blue){
				float cloth=1.-smoothstep(.02,.12,a.r-a.b);
				vec3 dye=kind==7.?a*vec3(1.09,1.27,1.27)+vec3(.007,.026,.021):a*vec3(.78,1.19,1.18)+vec3(0.,.016,.005);
				a=mix(a,dye,cloth);
				// Paper between the painted folds is no cloth.
				if(kind==7.&&a.r>.76&&a.g>.7&&a.b>.6)a=vec3(.071,.064,.109);
				else a=mix(a,dyed(a),cloth);
				if(kind==7.){
					a*=1.-max(vHem.z,0.)*.35;
					a*=gl_FrontFacing?1.:.91;
					if(vHem.y>.46&&vHem.z<.5){
						float flame=smoothstep(.2,.8,vHem.y)*(.63+.25*sin(433.*vPaint.x));
						a=mix(a,vec3(.95,.517,.258),flame);
					}
					a=mix(a,vec3(.05,.035,.065),1.-smoothstep(.04,.04+min(1.16,fwidth(vHem.x)*1.23),vHem.x));
				}
			}
			vec3 local=lit(vPlace,n,a);
			a=mix(a,local,blue?.18:.245);
			if(kind==2.||kind==8.)a=mix(vec3(.084,.049,.107),a,clamp(smoothstep(.16,.76,a.r)+.19,0.,1.));
			a*=mix(vec3( .86,.78,.91),vec3(1.01,1.01,1.015),key);
			float rim=(.27+.79*smoothstep(-.09,.49,m))*edge;
			if(kind==2.||kind==8.)rim*=.32; if(kind==8.)a*=vHem.x;
			if(kind==1.)rim+=smoothstep(.48,.83,n.y)*smoothstep(.2,.6,m)*.126;
			if(kind==7.)rim*=.19;
			a=mix(a,vec3(1.,.756,.388),rim*.92);
			if(kind==7.&&vHem.z<.5)a+=vec3(.044,.045,.037);
			if(kind==7.&&vHem.z<.5){
				float hot=(1.-smoothstep(.0,.68,vHem.x))*smoothstep(-.63,.19,m);
				a=mix(a,vec3(1.,.638,.228),hot*.85);
			}
		}
		gl_FragColor=vec4(a,1.);
	}
`
