// The living ink between the pieces of armour, as shader text.
export const SPIRIT_VERTEX = `
	attribute vec2 part;
	attribute vec3 brush;
	uniform mat4 poses3D[21];
	uniform float exposure,empty;
	varying vec2 art;
	varying vec2 dry;
	varying float fringe;
	varying float weight;
	void main(){
		mat4 bone=poses3D[int(part.x)];
		vec3 base=position;
		float t=exposure;
		float f=sin(t*.415+uv.y*.026+brush.x*1.3+part.y*3.);
		float d=sin(t*.276-uv.y*.043+brush.x*1.4);
		art=uv+vec2(f*6.+4.*d,d*3.)*brush.z;
		base.x+=f*.009*abs(brush.x);
		base.z+=.007*d;
		float drain=smoothstep(.03,1.,empty);
		base.xz*=1.-.88*drain;
		vec3 p=(bone*vec4(base,1.)).xyz;
		dry=vec2(brush.y,brush.x);
		float x=uv.x-320., y=uv.y;
		weight=.72;
		if(part.y==0.){
			float stream=22.+y*.023+43.*sin(.022*y+2.);
			float eddy=-73.+33.*sin(y*.036-2.);
			float shoulder=1.-smoothstep(138.,169.,y);
			weight=.14+.75*(1.-smoothstep(27.,77.,abs(x-stream)))*(1.-smoothstep(330.,410.,y))+.71*(1.-smoothstep(22.,59.,abs(x-eddy)))*smoothstep(268.,390.,y)+.17*shoulder;
		}else if(part.y==1.)weight=.18+.58*(1.-smoothstep(.15,.83,abs(brush.x-sin(.038*uv.y)*.45)))*smoothstep(137.,235.,uv.y);
		else if(part.y==2.)weight=.18+((part.x==19.)?.78:.41)*smoothstep(462.,562.,uv.y);
		fringe=part.y;
		if(part.y>2.5){
			p=(bone*vec4(position,1.)).xyz;
			vec3 toView=normalize(cameraPosition-p);
			vec3 dir=cross(bone[1].xyz,toView);
			p+=(brush.x*dir+brush.y*toView)*(1.-drain);
			int k=int(mod(t+brush.z,8.));
			vec4 ink[8];ink[0]=vec4(42.,795.,115.,186.);ink[1]=vec4(205.,795.,133.,186.);
			ink[2]=vec4(380.,795.,183.,186.);ink[3]=vec4(581.,795.,218.,186.);
			ink[4]=vec4(799.,795.,187.,186.);ink[5]=vec4(1000.,795.,153.,186.);
			ink[6]=vec4(1190.,795.,127.,186.);ink[7]=vec4(1363.,795.,131.,186.);
			art=ink[k].xy+uv*ink[k].zw+vec2(0.,90.);
		}
		if(part.x>=17.&&part.x<19.){
			// The sleeve starts *inside* the armhole, even when the arm rises.
			// Upper strands are also attached below the gold binding.
			mat4 chest=poses3D[1];
			vec3 w=p-chest[3].xyz;
			vec3 r=vec3(dot(w,chest[0].xyz),dot(w,chest[1].xyz),dot(w,chest[2].xyz));
			float k=1.-smoothstep(.043,.249,-position.y);
			float h=.101-.028*smoothstep(.211,.308,abs(r.x))+.048*smoothstep(.085,.163,abs(r.z));
			float thick=mix(.073,.104,smoothstep(.14,.28,-r.y));
			r.x=mix(r.x,clamp(r.x,-.32,.32),k);
			r.z=mix(r.z,clamp(r.z,-thick,thick),k);
			r.y=mix(r.y,min(r.y,-h),k);
			p=(chest*vec4(r,1.)).xyz;
		}
		gl_Position=projectionMatrix*viewMatrix*vec4(p,1.);
	}
`

export const SPIRIT_COLOUR = `
	varying vec2 art,dry;
	varying float fringe;
	varying float weight;
	uniform sampler2D pigment;
	uniform float empty;
	void main(){
		vec3 a=texture2D(pigment,(art+vec2(0.,960.))/2048.,-.44).rgb;
		if(fringe>2.5&&a.r<.048)discard;
		if(empty>0.){float last=a.r+.24*a.b+.10*sin(.127*art.y+.064*art.x);if(empty>.992||last<empty*1.01-.137)discard;}
		if(a.r>.68)a=vec3(.066,.047,.083);
		float strength=fringe>2.5?.66:mix(.65,weight,smoothstep(.03,.81,dry.x));
		a=mix(vec3(.055,.041,.078),a*vec3(.92,.84,1.),strength);
		gl_FragColor=vec4(a,1.);
	}
`
