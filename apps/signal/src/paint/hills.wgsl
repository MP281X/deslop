struct Far{now:vec4f,wind:vec4f,place:vec4f}
@group(1) @binding(0) var<uniform> F:Far;
@group(1) @binding(1) var trees:texture_2d<f32>;
@group(1) @binding(2) var fine:sampler;
// the front that runs through the wheat (globe/field/field.wgsl, the same sum)
fn gust(p:vec2f,t:f32)->f32{
 let a=dot(p,F.wind.xy);let b=dot(p,vec2f(-F.wind.y,F.wind.x));
 let warp=noise4(vec2f(b*.075,a*.02)).r*.95+noise4(vec2f(b*.31+40.,a*.08)).g*.16;
 let ph=(t*F.wind.z-a)/F.wind.w+warp;let s=fract(ph);let k=floor(ph);
 let force=.30+.95*noise4(vec2f(b*.052+k*7.3,k*3.1+a*.006)).b;
 return smoothstep(0.,.055,s)*exp(-2.7*s)*force;
}
fn paint(al:vec3f,light:f32)->vec3f{return al*mix(frame.shade.rgb*1.28+vec3f(.02,.0,.03),frame.key.rgb*1.24+vec3f(.02,.05,.06),light);}
// what the air does to it: the same horizon as the sky's, warm towards the sun, thicker at the foot
fn veil(c:vec3f,w:vec3f,much:f32)->vec3f{let d=normalize(w-frame.eye.xyz);let arc=exp(-length(d-frame.sun.xyz)*2.85);return murky(mix(c,frame.fog.rgb+frame.key.rgb*vec3f(.2,.25,.23)*arc,much),distance(w,frame.eye.xyz),1.);}
fn drawn(c:vec3f,tone:f32,w:vec3f)->vec4f{if(whole()){return vec4f(c,1.);}let n=frame.mode.z;return vec4f(stitch(c,mix(mix(vec3f(.50),vec3f(.20,.205,.235),n),mix(vec3f(.955),vec3f(.62,.625,.64),n),tone),w),1.);}
struct T{@builtin(position) at:vec4f,@location(0) uv:vec2f,@location(1) w:vec3f,@location(2) @interpolate(flat) sun:vec3f,@location(3) @interpolate(flat) leaf:vec4f,@location(4) @interpolate(flat) row:vec2f,@location(5) up:f32}
@vertex fn tree(@location(0) p:vec4f,@location(1) t:vec4f,@location(2) s:vec4f,@location(3) c:vec4f,@builtin(vertex_index) i:u32)->T{
 let u=vec2f(f32(i&1u),f32(i>>1u)*.25);let now=F.now.x;var q=vec3f(p.x,p.w-.15-.45*abs(p.z),p.y);let lean=(fract(c.w*37.)-.5)*.14;let e=normalize(vec3f(q.x-frame.eye.x,0.,q.z-frame.eye.z));let right=vec3f(-e.z,0.,e.x);
 let big=abs(p.z);let y=u.y*s.z*big;let g=gust(q.xz,now);
 // it leans with the front that passes, comes back slower, and stirs by itself at its own time; a low one moves less
 let own=sin(now*(.55+c.w*.8)+c.w*50.)*.011+sin(now*(1.5+c.w*1.1)+c.w*91.)*.005;
 let sway=(.075*g*dot(F.wind.xy,right.xz)+own*(.6+1.6*g))*y*u.y+lean*y;
 var x=(s.x+u.x*s.y)*p.z;var fade=0.;
 if(s.w>1.5){ // smoke: every puff rises, spreads, drifts with the wind and frays away
  let a=fract(c.w+now*.011);fade=smoothstep(.40,1.,a);let grow=(.45+2.5*a)*(1.-fade*fade);q+=vec3f(F.wind.x,0.,F.wind.y)*(64.*a*a)+vec3f(0.,2.+58.*pow(a,.8)+(u.y*s.z-3.)*grow,0.);x*=grow;
  let w=q+right*x;return T(frame.viewProj*vec4f(w,1.),vec2f(t.x+t.z*u.x,t.y+t.w*(1.-u.y)),w,vec3f(dot(frame.sun.xyz,right)*sign(p.z),frame.sun.y,-dot(frame.sun.xyz,e)),c,vec2f(s.w,fade),1.);}
 let w=q+right*(x+sway)+vec3f(0.,y,0.);
 return T(frame.viewProj*vec4f(w,1.),vec2f(t.x+t.z*u.x,t.y+t.w*(1.-u.y)),w,vec3f(dot(frame.sun.xyz,right)*sign(p.z),frame.sun.y,-dot(frame.sun.xyz,e)),c,vec2f(s.w,0.),y);
}
@fragment fn wood(i:T)->@location(0) vec4f{
 let s=textureSample(trees,fine,i.uv);let run=fwidth(s.a);if(s.a<.06){discard;}
 let grit=noise4(i.uv*vec2f(1024.)*.55).r-.5;
 let k=s.rgb/s.a;
 // an old puff shrinks, ragged at its rim, and stays one piece: worn stroke by stroke it lies in scraps before a light cloud
 var gone=0.;if(i.row.y>0.){gone=max(0.,i.row.y*(1.12+(.5-k.z)*.35+grit*.3)-textureSampleLevel(trees,fine,i.uv,4.).a);}
 let cover=clamp((s.a-.5-gone*2.)/max(run,.12)+.5,0.,1.);if(cover<=0.){discard;}let xy=k.xy*2.-1.;let n=vec3f(xy,sqrt(max(.04,1.-dot(xy,xy))));
 let l=dot(n,normalize(i.sun+vec3f(0.,.22,.10)))+grit*.16;
 // three tones, each with a hard ragged edge: cool shade, the middle, the warm lit side
 let mid=smoothstep(-.06,.06,l-.10);let high=smoothstep(-.06,.06,l-.52);
 let line=1.-smoothstep(.10,.20,k.z);let bark=(1.-line)*(1.-smoothstep(.44,.54,k.z));let hue=clamp((k.z-.6)*2.5,0.,1.);
 var al=i.leaf.rgb*mix(vec3f(.80,.86,1.0),vec3f(1.20,1.08,.82),hue);al=mix(al,vec3f(.30,.20,.155),bark);
 // at night the leaves lose their own colour to the blue, and only the side to the moon stands out
 let night=smoothstep(.55,.95,frame.mode.z);al=mix(al,(dot(al,vec3f(.35,.5,.15))*.75+.02)*vec3f(.50,.72,1.12),night*.82)*(1.-.46*night);
 var c=mix(paint(al*vec3f(.78,.82,.98),.05),paint(al,mix(.55,.16,night)),mid);c=mix(c,paint(al*vec3f(1.22,1.16,.98)*(1.+.5*night),1.),high);
 c*=mix(.72,1.,smoothstep(0.,3.2,i.up));
 if(i.row.x<.5){c=mix(c,pal.line.rgb,line*.88);}else{c=mix(c,paint(al*.62,.0),line);}
 c=veil(c,i.w,select(select(.34,.55,i.row.x>1.5),.10,i.row.x<.5)+.10*(1.-smoothstep(0.,4.,i.up)));
 var o=drawn(c,select(mix(.25,1.,mid)*(1.-line),mix(.7,1.,mid),i.row.x>.5),i.w);o.a=cover*F.now.y;return o;
}
struct L{@builtin(position) at:vec4f,@location(0) w:vec3f,@location(1) n:vec3f}
@vertex fn hill(@location(0) p:vec3f,@location(1) n:vec3f)->L{let w=p+F.place.xyz;return L(frame.viewProj*vec4f(w,1.),w,n);}
@fragment fn land(i:L)->@location(0) vec4f{
 let d=distance(i.w,frame.eye.xyz);let round_=atan2(i.w.x-F.place.x,i.w.z-F.place.z);let high_=i.w.y-F.place.y;let far=smoothstep(620.,1000.,d);
 // strokes run down the slopes; they grow with the distance, so they are as wide on the glass everywhere
 let q=vec2f(round_*900.,high_*mix(4.,1.5,far));let a=noise4(vec2f(q.x*.16+q.y*.05,q.y*.030)).rg-.5;let b=noise4(vec2f(q.x*.55-q.y*.11,q.y*.075)+31.).rg-.5;
 let flat_=normalize(i.n*vec3f(mix(2.6,1.9,far),1.,mix(2.6,1.9,far)));let s=normalize(frame.sun.xyz+vec3f(0.,.06,0.));
 let l=dot(flat_,s)+a.x*.20+b.x*.16;
 let lit=smoothstep(-.03,.03,l-mix(.36,.30,far));let high=smoothstep(-.03,.03,l-mix(.80,.66,far));
 // the hills: strips of fields, and groves as dark dabs; the mountains: rock, bare towards the top
 let plot=noise4(floor(vec2f(round_*34.+a.x*.25,d*.021+b.x*.12))*17.3+5.);
 var al=mix(vec3f(.42,.42,.19),vec3f(.74,.53,.23),step(.52,plot.r));al=mix(al,vec3f(.50,.30,.18),step(.74,plot.g));
 let grove=smoothstep(.10,.13,noise4(vec2f(round_*520.,d*.10+high_*.8)).r-.5+(noise4(vec2f(round_*90.,d*.03)).g-.5)*.9);al=mix(al,vec3f(.23,.28,.16),grove);
 al=mix(al,mix(vec3f(.40,.40,.36),vec3f(.74,.66,.62),smoothstep(60.,150.,high_+a.x*60.)),far);
 let night=smoothstep(.55,.95,frame.mode.z);al=mix(al,(dot(al,vec3f(.35,.5,.15))*.8+.02)*vec3f(.56,.74,1.10),night*.8)*(1.-.35*night);
 var c=mix(paint(al*vec3f(.80,.84,1.),.04),paint(al,.6),lit);c=mix(c,paint(al*vec3f(1.16,1.1,1.),1.),high);
 c*=1.+b.y*.10;
 let foot=1.-smoothstep(-1.,mix(14.,75.,far),high_);
 c=veil(c,i.w,min(.93,mix(.46,.70,far)+.08*smoothstep(1000.,1500.,d)+foot*mix(.10,.20,far)));
 return vec4f(drawn(c,mix(.82,1.,lit),i.w).rgb,F.now.y);
}
