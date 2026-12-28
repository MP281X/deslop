struct Bolt{foot:vec4f,life:vec4f,kind:vec4f}       // foot xyz, height | age, shine, seed, radius | great, size, grown, left
struct Bolts{head:vec4f,all:array<Bolt,4>}
@group(1) @binding(0) var<uniform> bolts:Bolts;
struct Thread{@builtin(position) clip:vec4f,@location(0) w:vec3f,@location(1) at:vec4f,@location(2) @interpolate(flat) tone:vec4f}
fn boltBend(h:f32,s:f32)->f32{let a=h*9.+s;let c=floor(a);let f=fract(a);return mix(fract(sin(c*12.9+s)*438.5),fract(sin((c+1.)*12.9+s)*438.5),f)-.5;}
// 0 the glow round it, 1 to 6 strands behind the core, 7 the core, 8 to 13 the same strands where they pass in front, 14 the burst at its foot
@vertex fn boltThread(@builtin(vertex_index) v:u32,@builtin(instance_index) i:u32)->Thread{
 let b=bolts.all[i/15u];let part=i%15u;let h0=f32(v/2u)/56.;let side=f32(v&1u)*2.-1.;
 let shine=b.life.y;let left=b.kind.w;let great=b.kind.x;var h=1.-(1.-h0)*b.kind.z;
 let to=b.foot.xyz-frame.eye.xyz;let far=length(to);let across=normalize(vec3f(-to.z,0.,to.x));
 let R=b.life.w;let s=b.life.z;let pixel=far*2./(frame.viewProj[1].y*frame.screen.y);
 var x=boltBend(h,s)*R*mix(1.8,.30,great)*smoothstep(0.,.1,h);var wide=0.;var tone=vec4f(1.,.995,.965,1.);
 let strand=smoothstep(0.,.36,h)*(.80+.24*sin(h*7.+s))*(1.+.35*(1.-left));
 if(part==0u){wide=R*mix(.9,.95,great)*(.40+.60*smoothstep(0.,.3,h))*(.35+.65*shine);tone=vec4f(.80,.82,1.,.34);}
 else if(part==7u){wide=R*mix(.30,.34,great)*(.80+.20*sin(h*23.+s)*sin(h*9.1+s*2.))*(.42+.58*smoothstep(0.,.10,h))*(.34+.80*shine);wide=max(wide,pixel*.9)*left;}
 else if(part==14u){let up=h0;h=0.;x=0.;wide=R*mix(2.,3.4,great)*(.45+.55*shine)*step(.001,shine);tone=vec4f(1.,.95,.90,up);}
 else{
  let front=part>7u;let n=f32(select(part-1u,part-8u,front));let way=select(1.,-1.,n>=3.);
  let turn=n*1.0472+h*mix(9.,13.+2.*sin(n*2.+s),great)*way+b.life.x*2.6*bolts.head.y*way+s;
  let near=cos(turn);x+=sin(turn)*R*strand*(.92+.26*sin(n*4.1+s));
  wide=max(R*.082*(.55+.45*sin(h*31.*(1.+.07*n)+n*2.+s)+.25),pixel*.7)*smoothstep(-.02,.16,select(-near,near,front))*left*step(n,mix(2.5,9.,great));
  tone=vec4f(select(vec3f(.20,.90,.95),vec3f(1.,.36,.56),u32(n)%2u==1u),select(.85,1.,front));
 }
 var w=b.foot.xyz+vec3f(0.,h*b.foot.w,0.)+across*(x+side*wide);
 if(part==14u){w.y+=(h0*1.35-.35)*wide;}
 var o:Thread;o.w=w;o.clip=frame.viewProj*vec4f(w,1.);o.at=vec4f(select(h,h0*1.35-.35,part==14u),side,f32(part),s);o.tone=tone;return o;
}
@fragment fn boltLight(i:Thread)->@location(0) vec4f{
 let h=i.at.x;let part=i.at.z;var a=i.tone.a;var tone=i.tone.rgb;var ink=vec3f(.99);
 if(part>13.5){ // short torn rays over the ground it hits, two flat tones
  let q=vec2f(i.at.y,h);let r=length(q*vec2f(1.,1.25));let ray=noise4(vec2f(atan2(q.y,q.x)*9.+i.at.w*7.,3.)).r;
  let v=r-(.30+.62*smoothstep(.35,.8,ray));a=.42*(1.-smoothstep(-.03,.03,v))+.58*(1.-smoothstep(-.02,.02,r-.24-.16*ray));
  tone=mix(vec3f(1.,.74,.76),vec3f(1.,.99,.95),1.-smoothstep(-.02,.02,r-.24-.16*ray));
 }else{
  let b=noise4(vec2f(h*70.+i.at.w*3.,part*9.));
  a*=1.-smoothstep(.74,1.,h+.12*(b.r-.5));
  if(part<.5){let e=abs(i.at.y)+.25*(b.g-.5);a*=.42*(1.-smoothstep(.88,.96,e))+.58*(1.-smoothstep(.56,.64,e));ink=vec3f(.10);}
  else if(part!=7.){a*=smoothstep(.13,.19,b.b+.12);ink=vec3f(.04);}
 }
 return vec4f(stitch(tone,ink,i.w)*a,a);
}
