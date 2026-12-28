// One moving ground. Behind it stands the renderer's common.wgsl: light, shadow, haze and noise are the same as everywhere.
struct Field { now:vec4f, wind:vec4f, bodies:array<vec4f,12>, flash:vec4f }
struct Cell { at:f32, how:u32 } // when it was laid; eighths: way, how far, how far it was before, bare
@group(1) @binding(0) var<uniform> F:Field;
@group(1) @binding(1) var<storage,read> trod:array<Cell>;
const N=1024; const CELL=.15;
fn rnd(p:vec2f)->vec4f{var q=fract(vec4f(p.xyxy)*vec4f(.1031,.1030,.0973,.1099));q+=dot(q,q.wzxy+33.33);return fract((q.xxyz+q.yzzw)*q.zywx);}
// a gust: how hard it leans the wheat, and the light it carries over the ears: three bands of different width, then a shade behind them. All of it soft
struct Gust { lean:f32, shine:f32, shade:f32 }
fn band(s:f32,at:f32,wide:f32)->f32{let q=(s-at)/wide;return exp(-q*q);}
// what changes slowly from place to place: where in its run the gust is here, how strong, how torn each band
struct Run { at:f32, force:f32, torn:vec3f }
fn running(p:vec2f,t:f32)->Run{
 let a=dot(p,F.wind.xy);let b=dot(p,vec2f(-F.wind.y,F.wind.x));
 let warp=noise4(vec2f(b*.075,a*.02)).r*.95+noise4(vec2f(b*.31+40.,a*.08)).g*.13;
 let at=(t*F.wind.z-a)/F.wind.w+warp;let k=floor(at);
 return Run(at,.30+.95*noise4(vec2f(b*.052+k*7.3,k*3.1+a*.006)).b,noise4(vec2f(b*.16+k*5.1,a*.05)).rgb);
}
fn gustOf(r:Run)->Gust{
 let s=fract(r.at);let end=1.-smoothstep(.86,1.,s);
 return Gust(smoothstep(0.,.17,s)*exp(-2.4*s)*1.45*r.force*end,(.35+r.force)*(band(s,.12,.050)*smoothstep(.15,.6,r.torn.r)+.80*band(s,.255,.080)*smoothstep(.10,.6,r.torn.g)+.50*band(s,.40,.034)*smoothstep(.25,.65,r.torn.b)),(.35+r.force)*band(s,.56,.10));
}
fn gust(p:vec2f,t:f32)->Gust{return gustOf(running(p,t));}
struct Laid { way:vec2f, k:f32, bare:f32, age:f32 }
fn cellAt(p:vec2f)->i32{let i=vec2i(floor(p/CELL))+N/2;if(any(i<vec2i(0))||any(i>=vec2i(N))){return -1;}return i.y*N+i.x;}
fn laidAt(p:vec2f,r:f32)->Laid{
 let i=cellAt(p);if(i<0){return Laid(vec2f(0.),0.,0.,1e6);}
 let c=trod[i];if(c.how==0u){return Laid(vec2f(0.),0.,0.,1e6);}
 let u=unpack4x8unorm(c.how);let age=F.now.x-c.at;let a=u.x*6.2831853;let way=vec2f(sin(a),cos(a));
 if(age<0.){return Laid(way,u.z,0.,age);}
 let life=mix(60.,900.,max(u.w*3.,smoothstep(.55,.9,u.y)));
 let back=1.-smoothstep(.6,1.,age/life+(r-.5)*.3);
 let fall=1.-exp(-age*13.)*cos(age*17.);
 return Laid(way,mix(u.z,u.y,fall)*back,u.w*back*smoothstep(0.,.08,age),age);
}
fn arc(y:f32,th:f32,nk:f32)->vec2f{let nod=nk*smoothstep(.62,1.,y);return vec2f((1.-cos(th*y))/th+nod*.11,sin(th*y)/th-nod*.045);}
// air() of common.wgsl for a whole stalk, the coloured side only: that one reads what a corner may not
fn hazed(colour:vec3f,w:vec3f)->vec3f{
 let d=distance(frame.eye.xyz,w);if(d<=7.&&frame.mode.y==0.){return murky(colour*1.076-.045,d,1.);}let base=1.-smoothstep(0.,3.8,foundation(w));let rain=frame.mode.y;let night=frame.mode.z;
 let mist=smoothstep(8.,32.,d)*(.06+.16*base+.29*rain*base)+smoothstep(24.,93.,d)*.81+smoothstep(70.,360.,d)*.69;let tint=frame.fog.rgb*(.91+.14*base)+night*(.038+.13*base)*frame.key.rgb;
 var c=mix(colour,tint,min(.92-.44*smoothstep(500.,3000.,d),mist*.32));let light=(.016+.020*base+.0425*mix(smoothstep(2.6,4.,w.x-frame.me.x),.5,smoothstep(16.,40.,d)))*smoothstep(7.,10.,d)*(1.-.86*rain)*(1.-.46*night);
 c+=frame.key.rgb*light*(1.-c*.74);return murky(c*1.076-.045,d,1.);
}
// rain light is orange already: wet straw gives up its own, so that the only strong red is his
fn wet_(al:vec3f)->vec3f{let k=dot(al,vec3f(.35,.5,.15));return mix(al,vec3f(k)*vec3f(.96,1.01,.74),.72*frame.mode.y);}
fn paint(own:vec3f,light:f32,w:vec3f)->vec3f{let al=wet_(own);let c=al*mix(frame.shade.rgb*1.28+vec3f(.02,.0,.03),frame.key.rgb*1.24+vec3f(.02,.05,.06),light)+al*vec3f(.62,.70,1.)*F.flash.x*.55;let k=dot(c,vec3f(.35,.5,.15));let n=smoothstep(.55,.95,frame.mode.z); // straw keeps its paleness at dusk and gives its gold away at night
 return hazed(mix(mix(c,vec3f(k)*vec3f(1.18,.97,.80),.16),k*vec3f(.80,.92,1.42),n*.72),w);}
fn cloud(p:vec2f)->f32{let q=(p-F.wind.xy*F.now.x*2.2);return .42+.58*smoothstep(.40,.56,noise4(q*.021+11.).r*.72+noise4(q*.067).g*.28);}
// A sheaf: broad ribbons of straw with a ragged top and full ears over them, each turned to the eye about its own stem. Its outline is its shape: nothing is thrown away, all of it is solid.
struct Leaf { @location(0) a:vec4f, @location(1) b:vec4f, @location(2) at:vec4f, @location(3) how:vec4f } // a: which ribbon, across, up, kind (0 straw, 1 ear, 2 stem); b: across and up on the plainer shape; at: x z, how high, which of the three shapes; how: seed, grown, wider, 0
struct Out { @builtin(position) at:vec4f, @location(0) lit:vec3f, @location(1) dim:vec3f, @location(2) uv:vec4f, @location(3) w:vec3f }
@vertex fn sheaf(i:Leaf)->Out{
 let p0=i.at.xy;let seed=rnd(p0*13.7+3.);let ribbon=rnd(p0*7.1+i.a.x*vec2f(1.37,2.71));let ear=i.a.w==1.;let stem=i.a.w==2.;
 let a=i.a.x*2.399963+seed.x*6.28;let out_=select(.07,.19*sqrt((i.a.x-1.)/7.)+.03,i.a.w>0.);let p=p0+vec2f(sin(a),cos(a))*out_;
 let root=vec3f(p.x+62.,i.how.w,p.y+147.);let e=root-frame.eye.xyz;let d=length(e);
 let m=select(smoothstep(11.,13.5,d),smoothstep(5.2,7.,d),i.at.w==0.)*step(i.at.w,1.);
 var x=mix(i.a.y,i.b.x,m);var y=mix(i.a.z,i.b.y,m);let v=y;
 let l=laidAt(p,ribbon.x);let g=gust(p,F.now.x);
 let h=i.at.z*mix(.86,1.12,select(ribbon.z,.5,i.a.w==0.))*mix(.90,1.08,noise4(p*.13).g)*i.how.y*step(l.bare,ribbon.y);
 if(ear){y=1.-(1.-v)*min(.52,.17/max(h,.1));}else if(stem){y=mix(.45,1.-min(.52,.17/max(h,.1)),v);}
 let shiver=noise4(p*.9-F.wind.xy*F.now.x*2.6).r-.5;
 var lean=F.wind.xy*(.08+1.0*g.lean+shiver*(.16+.5*g.lean))+(ribbon.xy-.5)*select(.20,.52,i.a.w>0.);
 for(var b=0u;b<u32(F.now.w);b++){let B=F.bodies[b];let q0=p-B.xy;let r=length(q0);if(r<B.z*2.1){let q=1.-smoothstep(B.z*.55,B.z*2.1,r);lean=mix(lean,q0/max(r,.05)*1.38,q);}}
 // what a blow has laid lies along the blow, thin, each straw a little its own way: the earth shows between
 let flat_=l.k*(.92+.12*ribbon.x);let dir2=l.way*flat_*2.6+lean*(1.-.95*l.k)+(ribbon.zw-.5)*.75*l.k;let dir=dir2/max(length(dir2),1e-4);
 let base=flat_*1.44;let th=max((1.-.9*min(1.,flat_))*min(length(lean),1.3),.02);let b2=arc(y,th,(.30+.7*ribbon.w)*(1.-.8*l.k)*select(0.,1.,i.a.w>0.));
 let bx=h*b2.x;let by=h*b2.y;let ux=bx*cos(base)+by*sin(base);let uy=by*cos(base)-bx*sin(base);
 let across=normalize(cross(vec3f(dir.x*sin(base+th*y),cos(base+th*y)+.02,dir.y*sin(base+th*y)),normalize(-e)));
 let w=root+vec3f(dir.x*ux,max(uy,0.)+.012+.07*l.k*ribbon.z,dir.y*ux)+across*x*i.how.z*mix(1.,select(1.1,.26,i.a.w==0.),l.k);
 var o:Out;o.at=frame.viewProj*vec4f(w,1.);o.w=w;o.uv=vec4f(select(x/.15,sign(x),i.a.w>0.),v,i.a.w,ribbon.x*17.+seed.y*31.);
 let deep=select(smoothstep(.02,.74,y+l.k*.8),1.,ear);let hue=noise4(p*.23).b;let sun=cloud(p);
 var al=mix(vec3f(.42,.25,.11),vec3f(.72,.475,.205),deep);
 if(ear){al=mix(vec3f(.80,.525,.225),vec3f(.93,.665,.315),smoothstep(.15,.9,ribbon.z*.6+v*.5));if(ribbon.w>.78){al=vec3f(.70,.42,.17);}}
 al=mix(al,mix(vec3f(.66,.46,.23),vec3f(.90,.72,.42),step(.45,ribbon.x)),l.k*.85);al*=mix(.90,1.08,hue);
 let run=(1.-l.k)*mix(.35,1.,deep);al=mix(al,vec3f(1.04,.865,.53),min(1.,g.shine)*.86*run);al*=1.-.25*min(1.,g.shade)*run;
 let light=sun*max(smoothstep(.30,.75,deep)*select(.72,1.,ear||l.k>.3),.12);
 let fade=smoothstep(5.5,11.,d);let field=mix(vec3f(.75,.51,.22),vec3f(1.,.88,.59),min(1.,g.shine)*.86)*mix(frame.shade.rgb,frame.key.rgb,.84);o.lit=mix(paint(al,light,w),field,fade);o.dim=mix(paint(al*.93,light*.14,w),field*.87,fade);return o;
}
@fragment fn wheat(i:Out)->@location(0) vec4f{
 let d=distance(i.w,frame.eye.xyz);var lit=1.;if(d<16.){lit=openSky(i.w,vec3f(0.,1.,0.));}
 var c=mix(i.dim,i.lit,lit);
 if(i.uv.z<.5){ // painted straw: three tones side by side, thin dark between
  let u=i.uv.x*4.6+i.uv.w;let px=fwidth(u);let t=noise4(vec2f(u*2.1,i.uv.y*1.3+i.uv.w)).rg;let clear=1.-smoothstep(.35,1.1,px);
  c*=mix(1.,mix(.74,1.16,smoothstep(.42,.50,t.r))*mix(.55,1.,smoothstep(.30,.36,t.g)),clear);
 }else if(i.uv.z<1.5){ // grains one over the other like a plait, light on one side, a dark line where they meet and round the ear
  let q=i.uv.y*6.+abs(i.uv.x)*.55;let px=fwidth(q);let s=fract(q);let clear=1.-smoothstep(.30,.75,px);
  c*=mix(1.,mix(1.10,.84,smoothstep(.45,.62,s+.35*i.uv.x)),clear);
  let ex=fwidth(i.uv.x);let line=max(smoothstep(.90,.90+px,s)*.62,smoothstep(1.-1.5*ex,1.-.5*ex,abs(i.uv.x))*.85);c=mix(c,pal.line.rgb*1.1,line*clear*(1.-smoothstep(5.5,10.,d)));
 }
 return vec4f(c,1.);
}
// The ground: earth and laid straw near him, and from 11 m on it lifts to the height of the wheat and is its painted top.
