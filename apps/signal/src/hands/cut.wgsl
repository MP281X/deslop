// A half-dry red cut with a torn paper edge.
struct V{@builtin(position) p:vec4f,@location(0) at:vec2f,@location(1) @interpolate(flat) a:vec4f,@location(2) @interpolate(flat) b:vec4f}
@group(0) @binding(0) var<uniform> glass:vec4f;
fn chance(n:f32)->f32{return fract(sin(n*127.1+3.3)*43758.547);}
fn wave(x:f32)->f32{let i=floor(x);let u=x-i;return mix(chance(i),chance(i+1),u*u*(3-2*u));}
@vertex fn line(@builtin(vertex_index) i:u32,@location(0) q:vec4f,@location(1) a:vec4f,@location(2) b:vec4f)->V{
	let r=vec2f(a.x*.5+7,a.y*.5+9);let s=vec2f(select(-r.x,r.x,(i&1)==1),select(-r.y,r.y,i>1));let at=q.xy+vec2f(s.x*q.z-s.y*q.w,s.x*q.w+s.y*q.z);
	return V(vec4f(at.x/glass.x*2-1,1-at.y/glass.y*2,0,1),s,a,b);}
// how far outside the hairs of one stroke: they run together where the brush is pressed down and part where it leaves
fn hairs(u:f32,v0:f32,long:f32,half:f32,q:f32,j:f32)->f32{
	let t=u/long;let v=v0-(chance(q+.1)-.5)*4.4*t*(1-t)*2-.5*(wave(u*.13+q*7)-.5);
	let press=.2+.85*smoothstep(-.06,.3,t)-.5*smoothstep(.4,1.05,t)*(.5+chance(q+.2));var d=99.;
	let split=.25+.5*chance(q+.3);let gone=.08+.26*chance(q+.4);
	for(var i=0;i<7;i++){let n=f32(i);let c=(n-3)/3;let r=chance(q*3.1+n*1.7);let m=chance(q*5.3+n*2.9+j*.013);
		let part=smoothstep(split,1.1,t);let on=c*half*(.74*press+part*(.35+.5*r));
		let begin=long*(.03+.13*select(1-(c+1)*.5,(c+1)*.5,chance(q+.15)<.5)*(.6+.8*r))*step(.17,abs(c));let to=long*(1-gone*(.1+1.2*r)*(.5+.5*abs(c)))-1.2*m;
		let w=(half*(.17+.2*r)*press*(1-.35*part)+.16*(wave(u*.6+n*9+j)-.5))*min(1,.12+(u-begin)*.45)*min(1,.1+(to-u)*.3);
		d=min(d,max(abs(v-on)-max(w,0.),max(begin-u,u-to)));}
	// half dry: the paper shows through in long streaks, more towards its end
	let streak=wave(v*2.1+q*31)*.62+.38*wave(u*.22+v*1.3+q*13+j*.6);
	return max(d,(streak-.98+.42*smoothstep(.12,.85,t))*2.4);}
// the whole stroke without its hairs: long, pressed at the start, thin where it leaves
fn edge(u:f32,v:f32,long:f32,half:f32,q:f32)->f32{let t=u/long;let w=half*(1.05*smoothstep(-.09,.2,t)-.85*smoothstep(.5,1.08,t))+.75*(wave(u*.42+q*11+select(0.,40.,v>0))-.5)*smoothstep(-.06,.1,t);return max(abs(v+.3*(wave(u*.16+q*5)-.5))-w,max(-u-1.2,u-long-1.5));}
@fragment fn ink(o:V)->@location(0) vec4f{
	let long=o.a.x;let half=o.a.y*.5;let q=o.a.z;let j=o.a.w;let u=o.at.x+long*.5;let t=clamp(u/long,0.,1.);let k=glass.z;
	// under the thumb it splits along the brush: the one edge stays, the other is drawn off it, widest near where the blade went in
	let gap=o.b.x*3.7*sqrt(clamp(t*1.25-.12,0.,1.))*clamp(1.04-t,0.,1.)*(.9+.2*wave(u*.22+q));
	var y=o.at.y;let torn=o.b.z;if(torn>0){y+=select(-1.3,1.6,t>.5)*torn;}
	let v=select(y,max(y-gap,0.),y>0);
	var red=hairs(u,v,long,half,q,j);
	var ink=hairs(u-.5,v-.55,long+.7,half*1.04,q,j)-(-.7+2.1*wave(u*.2+q*17+sign(y)*4+j*.5));
	let main=min(red,ink);
	// now and then a thinner scratch beside it
	if(chance(q+.6)<.55){let g=select(-1.,1.,chance(q+.7)<.5);let a=.12+.3*chance(q+.8);let e=a+.4+.2*chance(q+.9);let on=g*(half+max(g,0.)*gap+1.5+.7*chance(q+.5))+(t-.5)*2.2*(chance(q+.55)-.5);
		let w=(.24+.42*wave(u*.5+q*3+j))*smoothstep(a-.02,a+.12,t)*(1-smoothstep(e-.25,e,t));let s=select(9.,abs(y-on)-w,w>.05);red=min(red,s);ink=min(ink,s-.55*wave(u*.3+q));}
	// struck on from its start; torn off with the middle first
	let rag=1.6*(wave(y*1.3+q*3)-.5);var off=u-o.b.y*(long+8)+4+rag*2;if(o.b.y>=1){off=-9.;}
	if(torn>0){let h=.16+.2*torn;off=max(off,(h-abs(t-.46+.04*rag))*long);if(torn>.9){off=max(off,(.62-t)*long+rag*2);}}
	if(gap>.05){red=max(red,min(y+.25*wave(u*.4+q*5),gap-y));}
	red=max(red,off);ink=max(ink,off);
	let hole=max(max(-y-.1,y-gap-.1),max(max(.05-gap,off),max(1.-u,u-long*.93)));ink=min(ink,hole);
	// round it all a torn edge of the paper, as the slash has it: red and ink stay readable before a red tree, a lantern, a dark wall
	var paper=min(edge(u,y-gap*.5,long,half*1.12+gap*.6+.9,q),main-.4);if(torn>0||o.b.y<1){paper=max(paper,off);}
	let R=clamp(.5-red*k,0.,1.);let I=max(R,clamp(.5-ink*k,0.,1.));let A=max(I,clamp(.5-paper*k,0.,1.));return vec4f(mix(vec3f(.96,.9,.8),mix(vec3f(.045,.035,.06),vec3f(.95,.2,.09),R),I)*A,A);}
