// Painted horizons before and behind, and the drowned hand that drips into the sea ahead.
import {WASH} from './wash.ts'

export const SKY_VERTEX = `
	out vec3 dir;
	void main(){
		dir=position;
		vec4 p=projectionMatrix*mat4(mat3(viewMatrix))*vec4(position,1.);
		gl_Position=p.xyww;
	}
`

// oxlint-disable-next-line @deslop/lint/no-restricted-syntax -- `vec3 d` and `vec4 h` are names in a shader, not days and hours.
export const SKY_FRAGMENT = `${WASH}
	in vec3 dir;
	out vec4 paint;
	uniform mat4 projectionMatrix;
	void main(){
		vec3 d=normalize(dir);
		vec3 v=d*192.+cameraPosition-vec3(0.,2.,-17.);
		float a=atan(v.x,-v.z),h=atan(v.y,length(v.xz)),t=uTwelve/12.;
		float n=fract(52.982*fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715))));
		vec3 c=paper+vec3((n-.5)*.021);
		vec2 q=vec2(.5+(a+.041)/1.47,.77-h*mix(1.53,2.27,ss(1.04,1.74,projectionMatrix[0][0]/projectionMatrix[1][1])));
		vec3 far=texture(horizon,q).rgb;
		c-=edge(q)*max(vec3(0),paper-far)*1.01;
		q=vec2(fract((a-.688)/1.64),.8-h*1.76);
		vec3 other=texture(lee,q).rgb;
		c-=ss(.79,.99,abs(a))*edge(q)*max(vec3(0),paper-other)*.86;
		vec3 s=d*112.+cameraPosition-vec3(0.,2.,0.);
		float fold=ss(1.48,2.38,projectionMatrix[0][0]/projectionMatrix[1][1]*1.36);
		float handScale=mix(.82,.49,fold);
		q=vec2(.5+(s.x/abs(s.z)+mix(.382,.017,fold))/handScale,.794-s.y/abs(s.z)*mix(1.67,3.54,fold));
		if(s.z<0.&&q.x>0.&&q.x<1.&&q.y>0.&&q.y<1.){
			float f=ss(.636,.962,q.x)*(1.-ss(.33,.413,q.y));
			vec2 u=q+vec2(.008*sin(1.05*t+q.y*2.),.008*sin(t*.71)+f*.031*sin(q.x*19.-t*4.));
			vec3 tone=texture(hand,u).rgb;
			float a=edge(q)*(1.-ss(.76,.963,tone.g));
			c=mix(c,tone,a);
			for(int i=0;i<6;i++){
				float k=float(i),p=fract(t*.26+k*.395);
				float x=i==0?.44:i==1?.59:i==2?.728:i==3?.616:i==4?.787:.65;
				float y=i==0?.785:i==1?.66:i==2?.492:i==3?.538:i==4?.474:.529;
				float l=length((u-vec2(x,y+p*p*.35))*vec2(2.2,1.));
				c=mix(c,ink,(1.-ss(.002,.006,l))*(1.-p));
			}
		}
		paint=vec4(c,1.);
	}
`
