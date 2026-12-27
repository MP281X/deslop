enable f16; diagnostic(off, derivative_uniformity);
struct Frame {
 viewProj:mat4x4f, lightVP:mat4x4f, invVP:mat4x4f,
 eye:vec4f,screen:vec4f,mode:vec4f,sun:vec4f,key:vec4f,shade:vec4f,deep:vec4f,fog:vec4f,me:vec4f,
 lamps:array<vec4f,8>,lampRGB:array<vec4f,8>,edition:vec4f,shift:vec4f,focal:vec4f,dye:array<vec4f,12>,open:array<vec4f,8>,foe:vec4f
}
@group(0) @binding(0) var<uniform> frame:Frame;

struct Palette{
  s0:vec4f,s1:vec4f,s2:vec4f,c0:vec4f,c1:vec4f,line:vec4f,
}

@group(0) @binding(1) var coreNoise:texture_2d<f32>;
@group(0) @binding(2) var coreRepeat:sampler;
@group(0) @binding(3) var coreStatic:texture_depth_2d;

@group(0) @binding(5) var corePCF:sampler_comparison;

fn noise4(p:vec2f)->vec4f{return textureSampleLevel(coreNoise,coreRepeat,p/256.,0.);}

// The same plane in world space cuts the ink, the moving cast and the
// reflected figures. Keep the matrix still until the torn sheet is gone.
@group(0) @binding(8) var<uniform> strike:mat4x4f;
const bladeEnabled=true;
fn cutMine(q0:vec2f)->f32{
 let s=1.-frame.mode.x;let q=mat2x2f(.825,.565,-.565,.825)*(q0+vec2f(.01,1.));let r=abs(q.y);let d=q.x;
 let run=smoothstep(.04,1.,(s*44.-r)/(.72+s*8.));
 let w=s*(2.44+4.18*s*s+32.*pow(s,18.))*mix(.91,1.09,smoothstep(-.075,.075,d))*run;
 let play=min(.64+.07*r,w*.60);var g=w-abs(d)-.018-(1.-run)*1.84;
 if(g>play+.82){return 3.;}if(g<-play-.32){return -3.;}
 let track=vec2f(q.y*.91,log(r+.6)*2.1)+select(9.7,0.,d>0.)+17.3;
 g+=play*(noise4(track).r-.5)*1.35;
 if(g>play*.5+.82){return 3.;}if(g<-play*.5-.32){return -3.;}
 let mid=noise4(track*3.7);g+=play*((mid.g-.5)*.9+(noise4(track*13.+d*.02).b-.5)*.45);
 if(g>.82){return 3.;}if(g<-.32){return -3.;}
 return g+((noise4(q*vec2f(3.1,.34)+7.).r-.5)*.49+(mid.b-.5)*.22)*smoothstep(0.,.087,s);
}
fn cutField(q0:vec2f)->f32{
 if(strike[3].w<0.){return cutMine(q0);}
 let style=select(frame.mode.x,1.-frame.mode.x,strike[3].w<0.);
 let q=mat2x2f(.825,.565,-.565,.825)*(q0+vec2f(.01,1.));
 let r=abs(q.y);
 let run=smoothstep(.04,1.,(style*44.-r)/(.72+style*8.));
 let d=q.x;
 let track=vec2f(q.y*.91,log(r+.6)*2.1)+select(9.7,0.,d>0.)+17.3;
 let big=noise4(track).r-.5;
 let mid=noise4(track*3.7).g-.5;
 let fine=noise4(track*13.+d*.02).b-.5;
 var width=style*(2.44+4.18*style*style+32.*pow(style,18.));
 width*=mix(.91,1.09,smoothstep(-.075,.075,d))*run;
 width+=min(.64+.07*r,width*.60)*(big*1.35+mid*.9+fine*.45);
 let g=width-abs(d)-.018-(1.-run)*1.84;
 let fleck=noise4(q*7.5+90.).b;
 let pinch=(noise4(q*vec2f(3.1,.34)+7.).r-.5)*.49+(noise4(q*3.+40.).g-.5)*.22;
 return g+(pinch+select(.37,0.,strike[3].w<0.)*(smoothstep(.76,.94,fleck)-1.+smoothstep(.06,.21,fleck)))*smoothstep(0.,.087,style);
}
fn cutCoords(world:vec3f)->vec2f{
 let ray=strike*vec4f(world,1.);
 return ray.xy*7./max(.7,-ray.z);
}
fn coreWipe(w:vec3f)->f32{
 if(!bladeEnabled||frame.mode.x==0.||frame.mode.x==1.){return frame.mode.x;}
 return smoothstep(-.08,.08,strike[3].w*cutField(cutCoords(w)));
}
fn tornBy(w:vec3f)->f32{
 if(frame.mode.x>=1.){return 9.;}if(!bladeEnabled||frame.mode.x<=0.){return -9.;}
 return cutField(cutCoords(w))*strike[3].w;
}
fn stitch(colour:vec3f,ink:vec3f,world:vec3f)->vec3f{
 if(frame.mode.x>=1.){return colour;}
 if(!bladeEnabled||frame.mode.x<=0.){return ink;}
 return stitchAt(colour,ink,world,tornBy(world));
}
fn stitchAt(colour:vec3f,ink:vec3f,world:vec3f,g:f32)->vec3f{
 let q=cutCoords(world);
 let aa=clamp(fwidth(g)*.61,.002,.023);if(strike[3].w<0.&&g>aa){return colour;}if(abs(g)>.6){if(g<0.){return ink;}if(g>.6){return colour;}}
 let lip=(.037+.22*pow(noise4(q*1.93+31.).b,2.))*smoothstep(0.,.09,select(frame.mode.x,1.-frame.mode.x,strike[3].w<0.));
 if(g < -lip-.22){return ink;}
 let grit=noise4(q*vec2f(16.,21.)+72.).g;
 let rim=lip+max(0.,grit-.69)*.86;
 let drawing=mix(ink,vec3f(.015,.011,.028),smoothstep(-rim-aa,-rim+aa,g));
 let peel=smoothstep(.04,.16,g)*(1.-smoothstep(.19,.34,g));
 let lifted=mix(colour,vec3f(1.,.945,.84),peel*smoothstep(.77,.91,grit)*select(1.,0.,strike[3].w<0.));
 let paper=mix(vec3f(1.,.959,.86),lifted,smoothstep(.018-aa,.018+aa,g));
 return mix(drawing,paper,smoothstep(-aa,aa,g));
}

@group(0) @binding(4) var stock:texture_2d_array<f32>;
@group(0) @binding(7) var clouds:texture_2d<f32>;
@group(0) @binding(9) var glass:texture_2d<f32>;
@group(0) @binding(10) var<uniform> pal:Palette;
@group(0) @binding(11) var coreRoom:texture_3d<f32>;
@group(0) @binding(12) var occlusion:texture_depth_2d;
@group(0) @binding(13) var edgeSampler:sampler;
@group(0) @binding(15) var nearestDepth:sampler;
@group(0) @binding(14) var mineral:texture_2d_array<f32>;
@group(0) @binding(21) var cubeAtlas:texture_depth_2d;
fn foundation(w:vec3f)->f32{return dot(frame.focal,vec4f(w,1.))/max(.5,frame.focal.y);}
fn coreLightUV(p:vec3f)->vec3f{
 return (frame.lightVP*vec4f(p,1.)).xyz*vec3f(.5,-.5,1.)+vec3f(.5,.5,-.000066);
}
@group(0) @binding(16) var mobile:texture_depth_2d;
fn openSky(w:vec3f,n:vec3f)->f32{
 let p=coreLightUV(w+n*.019);
 if(any(abs(p.xy-.5)>vec2f(.5))){return 1.;}
 return textureSampleCompareLevel(mobile,corePCF,p.xy,p.z-.00004);
}
fn sunlight(w:vec3f,n:vec3f)->f32{
 let p=coreLightUV(w+n*.013);
 if(any(abs(p.xy-.5)>vec2f(.5))){return 1.;}
 let staticLight=textureSampleCompareLevel(coreStatic,corePCF,p.xy,p.z);
 if(staticLight==0.){return 0.;}
 return min(openSky(w,n),staticLight);
}
fn coreProbe(uv:vec3f,face:f32)->vec3f{
 return textureSampleLevel(coreRoom,coreRepeat,vec3f(uv.xy,(uv.z+face)/6.),0.).rgb*3.;
}
fn lampGain(w:vec3f)->f32{
 let rise=.20+.40*smoothstep(-5.3,3.8,w.x-frame.me.x)+.051*smoothstep(-5.,.3,w.z-frame.me.z);
 return smoothstep(rise,rise+.22,frame.mode.z)+.52*frame.mode.y;
}
fn coreLamp(w:vec3f,n:vec3f,al:vec3f)->vec3f{
 if(frame.shift.x==0.||frame.mode.y+frame.mode.z<=0.){return vec3f(0.);}
 let p=(w-frame.dye[11].xyz+n*.13+vec3f(16.,8.,16.))/vec3f(32.,16.,32.);
 if(any(abs(p-.5)>vec3f(.5))){return vec3f(0.);}
 let uv=clamp(p,vec3f(.008,.011,.008),vec3f(.992,.989,.992));
 let k=n*n;
 var local=vec3f(0.);
 if(k.x>.016){local+=coreProbe(uv,select(0.,1.,n.x<0.))*k.x;}
 if(k.y>.016){local+=coreProbe(uv,select(2.,3.,n.y<0.))*k.y;}
 if(k.z>.016){local+=coreProbe(uv,select(4.,5.,n.z<0.))*k.z;}
 return local*(al*.95+.078)*(mix(1.,.84,frame.mode.z)*lampGain(w));
}
fn air(colour:vec3f,world:vec3f)->vec3f{
 if(frame.edition.x>0.){return colour;}
 let d=distance(frame.eye.xyz,world);
 if(d<=7.&&(frame.mode.x==1.||frame.mode.y==0.)){return colour*1.076-.045;}
 let base=1.-smoothstep(.0,3.8,foundation(world));
 let rain=frame.mode.y;
 let night=frame.mode.z;
 let mist=smoothstep(8.,14.,d)*(.05+.18*base+.18*rain*base)+smoothstep(10.,34.,d)*.65;
 let tint=frame.fog.rgb*(.94+.23*base)+night*(.14+.26*base)*frame.key.rgb;
 let fog=mix(mix(vec3f(.91-.08*rain),vec3f(.30,.305,.335),night),tint,frame.mode.x);
 var result=mix(colour,fog,min(.92-.44*smoothstep(500.,3000.,d),mist*.32));
 let weight=smoothstep(7.,10.,d);
 let light=(.016+.020*base+.0425*mix(smoothstep(2.6,4.,world.x-frame.me.x),.5,smoothstep(16.,40.,d)))*weight*(1.-.86*rain)*(1.-.46*night);
 result+=mix(vec3f(.46),frame.key.rgb,frame.mode.x)*light*(1.-result*.74);
 let wash=(1.-frame.mode.x)*(1.-.65*night)*rain;
 result=mix(result*(1.-wash*.137),vec3f(.95),wash*weight*(.11+.28*base));
 result=result*1.076-.045;
 return result;
}

