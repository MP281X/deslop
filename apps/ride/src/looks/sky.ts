// The sky: a flat sun in dots, two bands of heaped clouds, mist at the foot. And the rain.
import {Array} from 'effect'

import {WORDS} from './words.ts'
import {WORLD_GLSL} from './world.ts'

import {Chance} from '#shape/chance.ts'

const DROPS = 1500

export const SKY_VS = `${WORLD_GLSL}
layout(location=0) in vec2 position;
out vec3 vD;
void main(){
  vec4 p=uUnview*vec4(position,1.,1.);
  vD=p.xyz/p.w-uEye;
  gl_Position=vec4(position,.999999,1.);
}`

// The sun stands low in the north west, over the edge of the town.
// oxlint-disable-next-line @deslop/lint/no-restricted-syntax -- GLSL source: its figures are shader code, not interface text.
export const SKY_FS = `${WORDS}
in vec3 vD;
uniform sampler2D t_clouds;
out vec4 o;
const float AZ=-.12;
void main(){
  vec3 d=normalize(vD);
  float az=atan(d.x,-d.z);
  vec2 p=vec2(az*1.5,d.y*3.2);
  vec3 c=mix(uS1,uS0,smoothstep(.02,.62,d.y+(N4(p*16.).r-.5)*.10));
  vec2 sp=vec2(atan(sin(az-AZ),cos(az-AZ)),(d.y-mix(.20,.27,uNight))*1.1);
  float sr=length(sp)*(1.+1.3*uNight),rag=(N4(vec2(atan(sp.y,sp.x)*9.,3.)).r-.5)*.012;
  c=mix(c,uS2,smoothstep(.175,.170,sr+rag));
  float hd=length(fract(gl_FragCoord.xy/(6.*uDpr))-.5);
  c=mix(c,uS2,step(hd,.42*smoothstep(.42,.17,sr))*step(.176,sr)*.55);
  for(int L=0;L<2;L++){
    bool near=L==1;
    vec2 q=vec2(az*(near?.31831:.47746)+uT*(near?.0014:.0006)+float(L)*.31,(d.y-(near?.10:.03))/(near?.66:.40));
    vec4 k=textureGrad(t_clouds,vec2(q.x,(near?.5:.0)+clamp(q.y,.004,.996)*.5),vec2(.0004,0.),vec2(0.,.0004));
    if(q.y<=.004||q.y>=.996) continue;
    vec3 cl=mix(mix(uC1,uShade,.30),uC1,smoothstep(.32,.42,k.r));
    cl=mix(cl,uC0,smoothstep(.70,.82,k.r));
    cl=mix(cl,uInkC,k.g*.8*(near?.9:.45));
    if(!near) cl=mix(cl,uFog,.35);
    c=mix(c,cl,k.a*(1.-uRain*.25));
  }
  c=mix(c,fogAt(d),smoothstep(.20,-.02,d.y)*.80*min(1.,.8+.3*uFogK));
  field(uEye+d*700.);
  o=vec4(style(c,uEye+d*700.),0.);
}`

// oxlint-disable-next-line @deslop/lint/no-restricted-syntax -- GLSL source: its figures are shader code, not interface text.
export const RAIN_VS = `${WORLD_GLSL}
layout(location=0) in vec2 position;
layout(location=1) in vec4 a;
out float k,y;
void main(){
  vec3 p;
  if(a.w>.72){
    p=vec3(uMe.x+a.x*14.-7.,uMe.y+.02,uMe.z+a.y*16.-8.);
    float t=fract(uT*2.2+a.z)*.99,e=a.w>.86?1.:-1.;
    vec3 s=normalize(vec3(uEye.z-p.z,0.,p.x-uEye.x));
    p+=s*(e*(.02+t*.07)+position.x*.005)+vec3(0.,position.y*.05*(1.-t)+sin(t*3.14)*.05,0.);
    k=(1.-t)*.8;
  }else{
    float sp=9.+a.z*4.;
    vec3 f=normalize(vec3(.10,-1.,.02));
    p=vec3(uEye.x+a.x*16.-8.,uEye.y+6.-mod(uT*sp+a.w*37.,11.),uEye.z+a.y*16.-8.);
    p-=f*position.y*(.30+.35*a.z);
    p+=normalize(cross(f,uEye-p))*position.x*.0035;
    k=.10+.32*a.z;
  }
  y=position.y;
  gl_Position=uView*vec4(p,1.);
}`

export const RAIN_FS = `${WORLD_GLSL}
in float k,y;
out vec4 o;
void main(){ o=vec4(uSunC*1.05,k*(1.-abs(y-.4))); }`

export class Rain {
	private readonly gl: WebGL2RenderingContext
	private readonly vao: WebGLVertexArrayObject
	private readonly buffers: readonly [WebGLBuffer, WebGLBuffer]

	constructor(gl: WebGL2RenderingContext) {
		const chance = new Chance(3)
		this.gl = gl
		this.vao = gl.createVertexArray()
		this.buffers = [gl.createBuffer(), gl.createBuffer()]
		gl.bindVertexArray(this.vao)
		gl.bindBuffer(gl.ARRAY_BUFFER, this.buffers[0])
		gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, 0, 1, 0, -1, 1, 1, 1]), gl.STATIC_DRAW)
		gl.enableVertexAttribArray(0)
		gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0)
		gl.bindBuffer(gl.ARRAY_BUFFER, this.buffers[1])
		gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(Array.makeBy(DROPS * 4, () => chance.r())), gl.STATIC_DRAW)
		gl.enableVertexAttribArray(1)
		gl.vertexAttribPointer(1, 4, gl.FLOAT, false, 0, 0)
		gl.vertexAttribDivisor(1, 1)
	}

	draw() {
		this.gl.bindVertexArray(this.vao)
		this.gl.drawArraysInstanced(this.gl.TRIANGLE_STRIP, 0, 4, DROPS)
	}

	dispose() {
		this.gl.deleteVertexArray(this.vao)
		Array.forEach(this.buffers, buffer => {
			this.gl.deleteBuffer(buffer)
		})
	}
}
