// Everything that stands in the harbour, in one paint. The first number of `info` says what a face is: 0 planks, 1 timber, 2 rope, 3 stone, 4 cloth, 5 ink, 6 gilt, 7 lamplight, 8 net, 9 sail, 10 foam, 11 and 12 brush lines, 13 the light in the gate, 14 rock, 15 the ring of the fight.
import {WASH} from './wash.ts'

export const PIER_VERTEX = `
	in vec4 info;
	out vec2 st;
	out vec3 place;
	out vec2 label;
	uniform float uTwelve;
	void main(){
		vec3 p=position;
		float t=uTwelve/12.,a=sin(t*2.7+position.z+position.x*1.4);
		p+=info.z/254.*vec3(.08*a,.058*sin(t*3.1+position.x),.16*a);
		label=info.xy;
		place=p;
		st=uv;
		gl_Position=projectionMatrix*viewMatrix*vec4(p,1.);
	}
`

// oxlint-disable-next-line @deslop/lint/no-restricted-syntax -- `vec3 d` and `vec4 h` are names in a shader, not days and hours.
export const PIER_FRAGMENT = `${WASH}
	in vec3 place;
	in vec2 st,label;
	out vec4 paint;
	uniform vec4 uLamp[5];
	void main(){
		vec2 q=st;
		float k=floor(label.x+.5),gain=label.y/80.,t=uTwelve/12.;
		vec3 p=place;
		float d=distance(cameraPosition,p);
		vec3 n=normalize(cross(dFdx(p),dFdy(p)));
		float g=brush(p.xz*.381+p.y*.23);
		vec3 c;
		if(k==13.){
			float f=ss(4.7,9.,distance(p,uHero));
			if(f<.025||f<fract(52.982*fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715)))))discard;
			paint=vec4(vec3(1.,.945,.717)+.21*g,1.);
			return;
		}
		if(k==14.){
			vec3 a=texture(stores,vec2(.008,.509)+.481*st).rgb;
			float m=brush(st*vec2(1.7,.75)+vec2(.4,.1));
			float lit=ss(-.19,.24,dot(n,vec3(-.69,.67,-.39))+.29*m);
			float grey=ss(.06,.68,a.g*.77+a.r*.26+m*.22);
			vec3 c=mix(ink*.72,vec3(.39,.42,.395),grey*gain*(.53+.47*lit));
			c+=vec3(.51,.413,.321)*ss(.35,.91,a.r)*(.27+.73*lit);
			c=mix(c,ink,.87*(1.-ss(-2.87,-.57,p.y+g*1.12)));
			c=mix(c,paper,ss(.27,.53,g)*.26);
			paint=vec4(wash(c,p,g),1.);
			return;
		}
		if(k==15.){
			vec3 line=texture(stroke,vec2(.03+.946*st.x,.035+.228*st.y)).rgb;
			if(line.g>.49)discard;
			paint=vec4(wash(mix(vec3(.215,.154,.117),line,.33),p,g),1.);
			return;
		}
		if(k<.5)c=texture(pier,q,-.51).rgb;
		else if(k<4.5){
			vec2 quadrant=vec2(mod(k-1.,2.),floor((k-1.)/2.));
			c=texture(stores,quadrant*.5+.003+q*.494,-.46).rgb;
		} else if(k<5.5)c=ink;
		else if(k<6.5)c=mix(vec3(.24,.18,.112),vec3(1.,.809,.504),ss(.09,.29,g));
		else if(k<7.5)c=vec3(1.51,1.09,.73)*(.825+g*.75);
		else{
			vec2 u=vec2(.034+.934*q.x,k==8.?.506+q.y*.252:k==9.?.743+q.y*.242:k==10.?.267+.229*q.y:.008+.262*q.y);
			c=texture(stroke,u,-.74).rgb;
			if(c.g>(k==8.?.49:.735)||q.x<.006||q.x>.992)discard;
		}
		if(k<7.){
			float sun=dot(n,vec3(.501,.602,-.622));
			float l=ss(.165,.26,sun+g*.17);
			float occl=1.;
			if(k==0.){
				float brushLine=brush(p.xz*vec2(.033,.048)+vec2(.16,-.19));
				float band=ss(.228,.305,brushLine+.17*g);
				l*=.84+.16*band;
				vec3 S=(uBodyM*vec4(p,1.)).xyz;
				if(all(lessThan(abs(S-.5),vec3(.492)))){
					vec2 h=texture(uBody,S.xy).rg;
					occl=1.-ss(.18,.75,h.r)*step(h.g+.003,S.z*h.r)*.88;
				}
				occl*=.59+.41*ss(.015,.74,distance(p,uHero));
				float grain=brush(p.xz*vec2(.098,.23)+.37);
				float path=ss(-.4,.21,mix(p.x-.56*-p.z+.4*sin(.81*p.z),sin(.62*p.x+.47*p.z)*1.25,ss(13.,20.,-p.z))+grain*1.54-.68);
				vec3 core=mix(vec3(.39,.331,.288),vec3(.99,.835,.602),ss(.05,.42,c.r));
				vec3 original=c;
				c=mix(core,vec3(.914,.768,.588),.54)+vec3(.08,.071,.074)*band;
				c=mix(c,original,.35*(1.-ss(2.,11.,d)));
				float streak=ss(.45,.63,grain+c.r*.38+.29*path);
				c=mix(c,paper,streak*.67);
				float tooth=brush(p.xz*vec2(.068,.259)+vec2(0.,-.12));
				c*=.77+.22*path;
				c+=vec3(.183,.138,.101)*ss(.27,.341,tooth)*ss(.37,.84,original.r);
				c*=1.-.4*ss(.24,.31,grain*.4+.24*tooth+.18*path)*ss(.11,.79,1.-original.r);
				c*=mix(1.,.51,ss(.1,.45,.61+sin(dot(p.xz,vec2(-.83,1.19)))+.26*cos(p.x*3.1)+grain)*.6*(1.-path));
				gain=mix(1.,gain,.33);
				c=mix(c,ink,ss(.014,.054,.091-original.g)*.79);
				occl=mix(occl,1.,.06+g*.18);
				if(p.z< -24.7&&p.z> -40.7){
					float q=p.x+.724*p.z+g*.25;
					float edge=ss(3.41,6.3,abs(p.x-5.));
					float occlusion=ss(.61,.71,cos(q*1.26+sin(p.z*.71)));
					c*=1.-edge*(.23+occlusion*.46);
					c=mix(c,ink,.17*ss(.27,.44,grain+.1*g));
				}
			}
			c*=mix(vec3(.41,.47,.54),vec3(1.08,1.01,.944),l)*gain*occl;
			if(k>0.5&&k<4.)c=mix(c,vec3(dot(c,vec3(.222,.56,.218)))*vec3(.76,.966,1.05),.54);
			if(k==1.||k==3.){
				float hull=ss(.16,.88,c.g);
				float depth=1.-ss(-1.07,.42,p.y);
				c=mix(ink*.81,vec3(.267,.238,.218),ss(.044,.54,c.g));
				c+=hull*vec3(.67,.624,.487);
				c=mix(c,ink*.79,depth*.72);
			}
			if(k==2.)c=mix(c,vec3(.974,.792,.527),.61*ss(.99,1.49,gain));
			if(k==3.&&gain>1.3)c=vec3(1.,.789,.52)*(.22+.56*ss(.081,.28,c.g));
			c=max(ink*.73,c);
			if(d<27.){
				float light=0.;
				for(int i=0;i<5;i++){
					vec3 a=uLamp[i].xyz-p;
					light+=uLamp[i].w*max(.16,dot(n,normalize(a)))/(.73+dot(a,a));
				}
				c+=vec3(1.,.62,.231)*light*(.096+c.r*.31+g*.12);
				vec3 e=vec3(7.11,1.,-15.08)-p;
				if(k==0.)c=mix(c,vec3(1.,.887,.633),.84*(1.-ss(.8,2.13,abs(e.x-.345*e.z)+g*1.41))*(1.-ss(1.,7.14,abs(e.z))));
				else c+=vec3(1.,.503,.146)*.241/(.9+dot(e,e));
			}
		} else if(k==8.)c=mix(ink,vec3(.86,.694,.432),ss(.062,.389,c.g)*ss(.18,.27,g))*gain;
		else if(k==9.)c*=gain*.8;
		else if(k==11.)c=ink*(.76+g);
		else if(k==12.)c=vec3(1.,.821,.52);
		else c*=gain;
		if(p.y<-.55){
			float f=brush(p.xz*.08+p.xy*vec2(.28,.067));
			float edge=ss(-2.87,-1.84,p.y+g*1.8-f*1.6);
			if(edge<.05)discard;
			c=mix(ink+.2*g,c,edge);
			float bleed=ss(-.65,-.61,-p.y-2.59+g*.76+.24*f);
			c=mix(c,paper,bleed*ss(.24,.43,g+f*.23)*.26);
		}
		paint=vec4(wash(c,p,g),1.);
	}
`
