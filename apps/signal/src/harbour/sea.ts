import {WASH} from './wash.ts'

export const SEA_VERTEX = `
	out vec3 place;
	void main(){
		place=position;
		gl_Position=projectionMatrix*viewMatrix*vec4(position,1.);
	}
`

export const SEA_FRAGMENT = `${WASH}
	in vec3 place;
	out vec4 paint;
	void main(){
		float t=uTwelve/12.,d=distance(place,cameraPosition);
		vec2 uv=place.xz;
		// Long diagonals of pigment interrupted by the dry ends of the brush.
		// Keep the large marks anchored to the harbour; only the edges creep.
		vec2 wave=vec2(.5+.024*uv.x,.39-.018*uv.y)+vec2(.012*sin(t*.4),t*.0026);
		vec3 a=texture(tide,wave).rgb;
		float g=brush(uv*vec2(.067,.093)-vec2(t*.012,0.));
		vec2 grain=vec2(dot(uv,vec2(.92,.39)),dot(uv,vec2(-.39,.92)));
		float hair=brush(grain*vec2(.101,.295)+vec2(t*.013,.13));
		float r=texture(stroke,vec2(uv.x*.022+.37+.003*(g-.2),.11+.079*sin(uv.y*.137+.12)+.011*(hair-.2))).g;
		float k=.51*a.g+.134*g+.31*r+.132*sin(dot(uv,vec2(.163,.342))+.63)-.12*ss(5.,10.,-uv.y);
		// Unlike a value cut on the wave field, the contour inherits actual
		// bristles, splits and gaps from the painted stroke. At the ragged
		// fringe the paper shows through both dabs of receding pigment.
		float bristle=texture(stroke,vec2(grain.x*.053+.45,.103+.099*sin(grain.y*.81+.29*sin(uv.x*.62+uv.y*.144)+g*.27+t*.12))).g;
		float edge=k+.188*(hair-.228)+.102*(bristle-.63);
		float dry=ss(.365,.449,edge);
		float tip=ss(.33,.51,edge+.09*(bristle-.58));
		vec3 wet=mix(ink,vec3(.078,.336,.333),ss(.042,.41,a.g))+.11*(g-.15);
		vec3 c=mix(wet,paper,.77*dry+.23*tip);
		c=mix(c,paper,ss(17.,44.,d+9.*g+3.1*hair));
		paint=vec4(c,1.-ss(23.,49.,d+11.*g));
	}
`
