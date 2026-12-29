// ---- grove: the country's trees, made from the settled maple (kept/61-style). Solid folded leaves of four triangles, nothing see-through.
// A kind's leaves are ordered so that any first n of them cover its crown. With distance fewer are drawn and each is somewhat larger, while the
// painted clumps behind them come forward in the same tones: nothing switches. All trees of all kinds share one draw a layer.
struct Tree{at:vec4f,turn:vec4f,more:vec4f,shape:vec4f,far:vec4f} // foot, scale | cos, sin, leaves, growth | 0 near 1 far, own number, share of the sun map, kind | stretch x y z, tint | leaves in the sun map, their growth, shadow's length, slope along a row
struct Kind{l0:vec4f,l1:vec4f,l2:vec4f,tip:vec4f,deep:vec4f,bark:vec4f,mid:vec4f,leaf:vec4f} // tones | crown's middle, radius | leaf length, width, fold, height of the fork; l0.w first clump, l1.w clumps, l2.w top
@group(1) @binding(9) var<storage,read> trees:array<Tree>;
@group(1) @binding(10) var<storage,read> treeKinds:array<Kind>;
@group(1) @binding(11) var<storage,read> treeLeaves:array<array<vec4f,3>>;
@group(1) @binding(12) var<storage,read> treeWood:array<vec4f>; // three a corner: place and tone, face, outward
@group(1) @binding(13) var<storage,read> treeClumps:array<vec4f>; // two a clump
@group(1) @binding(14) var<storage,read> treeGround:array<f32>;  // 5 x 5 heights under each tree's shadow
struct Leaf{@builtin(position) clip:vec4f,@location(0) w:vec3f,@location(1) n:vec3f,@location(2) p:vec4f,@location(3) lit:vec2f,@location(4) @interpolate(flat) tree:u32}
fn clipOf(w:vec3f,shade:bool)->vec4f{if(shade){return frame.lightVP*vec4f(w,1.);}return frame.viewProj*vec4f(w,1.);}
fn treeTurn(t:Tree,p:vec3f)->vec3f{return vec3f(p.x*t.turn.x+p.z*t.turn.y,p.y,p.z*t.turn.x-p.x*t.turn.y);}
fn treeWorld(t:Tree,p:vec3f)->vec3f{return treeTurn(t,p*t.shape.xyz+vec3f(0.,p.x*t.far.w,0.))*t.at.w+t.at.xyz;}
fn treeBack(t:Tree,d:vec3f)->vec3f{return vec3f(d.x*t.turn.x-d.z*t.turn.y,d.y,d.z*t.turn.x+d.x*t.turn.y)/t.shape.xyz;}
// How open to the sun a place of the crown lies, from the shape alone: the whole crown first, then its own clump. 0 deep, 1 out in the light.
fn treeOpen(t:Tree,k:Kind,side:vec3f,p:vec3f,seed:f32)->f32{
 let S=frame.sun.xyz;let whole=treeTurn(t,(p-k.mid.xyz)/k.mid.w);
 return smoothstep(-.02,.86,.44*dot(treeTurn(t,side),S)+.74*dot(whole,S)+(seed-.5)*.34);
}
fn treeLeaf(id:u32,i:u32,shade:bool)->Leaf{
 let ti=id>>20u;let t=trees[ti];let k=treeKinds[u32(t.more.w)];let row=treeLeaves[id&1048575u];let a=row[0];let b=row[1];let c=row[2];
 let time=frame.eye.w+t.more.y*3.7;let fall=b.y>2.;var p=a.xyz;
 let count=select(t.turn.z,t.far.x,shade);var size=a.w*select(t.turn.w,t.far.y,shade)*clamp((count-c.w)/max(1.,count*.16),0.,1.);
 var by=b.y;var spin=0.;
 if(fall){
  let u=fract(time*(.05+.03*b.w)+a.y*.17);size=a.w*(1.-smoothstep(.0,1.,t.more.x*6.))*smoothstep(0.,.04,u)*(1.-smoothstep(.97,1.,u));
  let f=time*(.35+.25*b.w);p=vec3f(p.x+u*.9+sin(f*2.+b.x)*.3,k.mid.y*(1.-u)+.02,p.z+cos(f*1.6+b.x)*.3);by=.2;spin=time*(2.+b.w*2.);
 }
 let gust=sin(time*1.1+p.x*.9+p.y*.6)*.5+sin(time*2.3+p.z*1.7)*.25;
 p+=vec3f(frame.wind.x,0.,frame.wind.y)*gust*.035*smoothstep(k.leaf.w,k.l2.w,p.y);
 let q=sqrt(max(0.,1.-by*by));let n0=normalize(vec3f(cos(b.x+spin)*q,by+.25+sin(spin*1.3)*select(0.,1.,fall),sin(b.x+spin)*q));
 let s=normalize(cross(vec3f(0.,1.,.01),n0));let bit=cross(n0,s);let phase=b.z+sin(time*2.+a.x*2.+b.w*6.)*.22;
 let X=s*cos(phase)+bit*sin(phase);let Y=bit*cos(phase)-s*sin(phase);
 var v=array<vec3f,6>(vec3f(-1,0,0),vec3f(-.3,.46,.1),vec3f(.35,.34,.06),vec3f(1.15,0,-.1),vec3f(.35,-.34,.06),vec3f(-.3,-.46,.1))[i];
 // the two corners a plain leaf does without have slid onto its sides before it is drawn plain
 let plain=smoothstep(7.,11.,distance(frame.eye.xyz,t.at.xyz+vec3f(0.,k.mid.y*t.at.w,0.)));
 if(i==2u){v=mix(v,vec3f(.35,.255,.01),plain);}if(i==5u){v=mix(v,vec3f(-.3,-.176,.031),plain);}
 // far off a narrow leaf stands for several and fills out
 let form=vec3f(k.leaf.x,mix(k.leaf.y,select(.85,k.leaf.y*2.2,k.leaf.y<.1),.7*t.more.x),k.leaf.z);
 let w0=treeWorld(t,p);if(!shade){size*=select(clearing(w0),1.,fall);}
 let w=w0+treeTurn(t,X*v.x*form.x+Y*v.y*form.y+n0*v.z*form.z)*size*t.at.w;
 let seed=fract(b.w+t.more.y*.381);
 return Leaf(clipOf(w,shade),w,treeTurn(t,n0),vec4f(v.xy,by,seed),vec2f(select(treeOpen(t,k,c.xyz,p,seed),1.,fall),select(length(c.xyz)*.6,1.,fall)),ti);
}
@vertex fn treeLeafy(@location(0) id:u32,@builtin(vertex_index) i:u32)->Leaf{return treeLeaf(id,i,false);}
// Four tones with unified 3-tier ramp + translucent backlit foliage (zero hardcoded region boxes).
fn treeTone(t:Tree,k:Kind,w:vec3f,n:vec3f,face:f32,s:f32,fw:f32,seed:f32,openCrown:f32)->vec3f{
 var c=mix(k.l0.rgb,k.l1.rgb,smoothstep(-.05-fw,-.05+fw,face));let open=smoothstep(.38,.68,s);
 c=mix(c,k.l2.rgb,smoothstep(.38-fw,.38+fw,face)*open);c=mix(c,k.tip.rgb,step(.885,seed)*smoothstep(.44-fw,.44+fw,face)*open);
 c*=1.+t.shape.w*vec3f(1.,.35,-.5);
 let hemi=smoothstep(-.08,.12,.55*n.y+.30*openCrown+.20*face);
 let darkT=shaded()*pal.dark.rgb*2.1;
 let midT=shaded()*pal.mid.rgb*1.65+pal.bounce.rgb*.22;
 let litT=sunlit()*pal.lit.rgb;
 c*=mix(mix(darkT,midT,hemi),litT,open);
 // Translucent backlit leaf transmission: warm subsurface scatter when looking toward the sun or through thin outer crown.
 let trans=foliageTranslucency(w,n,s,openCrown);
 let leafGlow=mix(k.l1.rgb,pal.foliage.rgb,.48)*sunlit();
 return c+leafGlow*trans;
}
// Dusk is calm: no blacks, no glare, a breath of violet, as measured on settled.jpg
fn treeCalm(c:vec3f)->vec3f{let k=smoothstep(.1,.5,hour())*(1.-smoothstep(.7,1.,hour()));return mix(c,c*vec3f(.74,.69,.74)+vec3f(.08,.025,.032),k);}
@fragment fn treeLeafPaint(a:Leaf)->@location(0) vec4f{
 takeSide(a.w);let t=trees[a.tree];let kd=treeKinds[u32(t.more.w)];let n=normalize(a.n);let p=a.p.xy;let seed=a.p.w;
 let k=dot(n,frame.sun.xyz)*.6+a.p.z*.35+(seed-.5)*.5;let fw=max(fwidth(k),.02);
 var s=a.lit.x;if(t.more.z>0.){let map=sunlight(a.w+n*.12,n);s=mix(s,max(a.lit.x*.62,min(map,.25+.75*smoothstep(0.,.3,a.lit.x))),t.more.z);}
 s=mix(s,.4,select(frame.mode.y,0.,clearSky));
 var c=treeTone(t,kd,a.w,n,k,s,fw,seed,a.lit.x)*mix(vec3f(.56,.52,.68),vec3f(1.),smoothstep(.0,.62,a.lit.x+.35*(a.lit.y-.6)));
 let mid=p.y+.065*sin(p.x*3.+seed*8.);let aa=max(.018,fwidth(mid)*.59);let width=clamp(.060-.046*(p.x+.5),.004,.07);
 let stem=(1.-smoothstep(width-aa,width+aa,abs(mid)))*smoothstep(.44,.77,seed)*(1.-smoothstep(.24,.84,p.x));
 let lit=smoothstep(.17,.61,lum(c));let facet=smoothstep(-aa,aa,mid);
 let notch=(1.-smoothstep(.042-aa,.042+aa,abs(p.x-.12-.96*abs(p.y))))*step(.82,seed);
 c*=.88+.18*facet;c=mix(c,mix(kd.l0.rgb*.5,mix(kd.tip.rgb,vec3f(1.,.95,.8),.35)*sunlit(),lit),max(stem,notch)*.70*(1.-.7*t.more.x));
 c=treeCalm(c);
 if(!paintOnly&&rent<.63){c=stitchAt(c,gardenInk(c,a.w,kd.l1.r>.7));}
 return vec4f(air(c,a.w),1.);
}
// The painted clumps behind the leaves: near only the dark deep inside, further off a mosaic of leaves in the crown's own tones.
fn treeCore(id:u32,i:u32)->Leaf{
 let ti=id>>20u;let t=trees[ti];let k=treeKinds[u32(t.more.w)];let at=(id&524287u)*2u;let c=treeClumps[at];let R=treeClumps[at+1u];
 let g=1.618034;var d:vec3f;
 if((id&524288u)!=0u){let j=array<u32,24>(0u,4u,2u,0u,2u,5u,0u,5u,3u,0u,3u,4u,1u,2u,4u,1u,5u,2u,1u,3u,5u,1u,4u,3u)[min(i,23u)];d=array<vec3f,6>(vec3f(0,1,0),vec3f(0,-1,0),vec3f(1,0,.3),vec3f(-1,0,-.3),vec3f(.3,0,-1),vec3f(-.3,0,1))[j]*1.16;if(i>=24u){d=vec3f(0.);}}
 else{let j=array<u32,60>(0u,11u,5u,0u,5u,1u,0u,1u,7u,0u,7u,10u,0u,10u,11u,1u,5u,9u,5u,11u,4u,11u,10u,2u,10u,7u,6u,7u,1u,8u,3u,9u,4u,3u,4u,2u,3u,2u,6u,3u,6u,8u,3u,8u,9u,4u,9u,5u,2u,4u,11u,6u,2u,10u,8u,6u,7u,9u,8u,1u)[i];
  d=normalize(array<vec3f,12>(vec3f(-1,g,0),vec3f(1,g,0),vec3f(-1,-g,0),vec3f(1,-g,0),vec3f(0,-1,g),vec3f(0,1,g),vec3f(0,-1,-g),vec3f(0,1,-g),vec3f(g,0,-1),vec3f(g,0,1),vec3f(-g,0,-1),vec3f(-g,0,1))[j]);}
 let own=fract(sin(dot(d,vec3f(12.9,78.2,37.7))+R.w*4.1+t.more.y)*437.5);
 let p=c.xyz+d*R.xyz*k.tip.w*mix(.74,.94,smoothstep(.1,.6,t.more.x))*(.90+.20*own);let w=treeWorld(t,p);
 return Leaf(frame.viewProj*vec4f(w,1.),w,treeTurn(t,normalize(d+vec3f(0.,1e-4,0.))),vec4f(p,d.y),vec2f(treeOpen(t,k,d*1.1,p,.5),1.),ti);
}
fn corePaint(a:Leaf)->vec4f{
 let t=trees[a.tree];let kd=treeKinds[u32(t.more.w)];let n=normalize(a.n);let p=a.p.xyz;
 // leaves as a mosaic: slanting lozenges, each with its own tone, as large as the drawn ones
 let q=turned(vec2f(p.x+.7*p.z,p.y-.35*p.z),.55+.5*sin(p.x*1.3+p.z))/(.15*(1.+1.3*t.more.x));
 let g=vec2f(q.x*.55+q.y,q.x*.55-q.y);let own=dice2(floor(g)+vec2f(37.*t.more.y,11.));
 let face=dot(n,frame.sun.xyz)*.6+n.y*.35+(own.r-.5)*.72;let s=mix(clamp(a.lit.x+(own.g-.5)*.34,0.,1.),.4,select(frame.mode.y,0.,clearSky));
 let tone=treeTone(t,kd,a.w,n,face,s,.04,own.b,a.lit.x)*mix(vec3f(.56,.52,.68),vec3f(1.),smoothstep(0.,.62,a.lit.x+.14));
 let deep=kd.deep.rgb*(.85+.4*own.r)*mix(shaded()*pal.dark.rgb*2.1,sunlit()*pal.lit.rgb,.25);
 var c=treeCalm(mix(deep,tone*.92,smoothstep(.06,.45,t.more.x)));
 if(!paintOnly&&rent<.63){c=stitchAt(c,gardenInk(c,a.w,kd.l1.r>.7));}
 return vec4f(air(c,a.w),1.);
}
struct Bark{@builtin(position) clip:vec4f,@location(0) w:vec3f,@location(1) n:vec3f,@location(2) p:vec4f,@location(3) @interpolate(flat) tree:u32}
fn treeBark(id:u32,i:u32)->Bark{let ti=id>>20u;let t=trees[ti];let at=((id&1048575u)*3u+i)*3u;let p=treeWood[at];let w=treeWorld(t,p.xyz);return Bark(frame.viewProj*vec4f(w,1.),w,treeTurn(t,treeWood[at+1u].xyz),p,ti);}
// One program each for what the sun's map and the picture hold of leaves or clumps and of wood: corners from WOOD on are the wood's.
const WOOD=100u;const WOODEN=0x80000000u;
@vertex fn treeShade(@location(0) id:u32,@builtin(vertex_index) i:u32)->@builtin(position) vec4f{
 if(i>=WOOD){return frame.lightVP*vec4f(treeBark(id,i-WOOD).w,1.);}return treeLeaf(id,i,true).clip;
}
@vertex fn treeSolid(@location(0) id:u32,@builtin(vertex_index) i:u32)->Leaf{
 if(i>=WOOD){let b=treeBark(id,i-WOOD);return Leaf(b.clip,b.w,b.n,b.p,vec2f(0.),b.tree|WOODEN);}return treeCore(id,i);
}
@fragment fn treeSolidPaint(a:Leaf)->@location(0) vec4f{
 takeSide(a.w);if((a.tree&WOODEN)!=0u){return trunkPaint(Bark(a.clip,a.w,a.n,a.p,a.tree&~WOODEN));}return corePaint(a);
}
fn trunkPaint(a:Bark)->vec4f{
 let t=trees[a.tree];let kd=treeKinds[u32(t.more.w)];let n=normalize(a.n);let q=vec2f(a.p.x*1.2+a.p.z,a.p.y);
 let g=noise4(q*vec2f(9.,1.6)).rg-.5;let cut=noise4(q*vec2f(24.,2.7)+7.).b;
 var s=smoothstep(.10,.18,dot(n,frame.sun.xyz)+g.r*.3)*(1.-.85*smoothstep(kd.leaf.w*.9,kd.mid.y,a.p.y));
 if(t.more.z>0.){s*=mix(1.,sunlight(a.w,n),t.more.z);}s*=1.-.8*select(frame.mode.y,0.,clearSky);
 // tone 1: cork taken off, bare red wood; in between: scales of red bark
 let bare=smoothstep(.45,.55,a.p.w+g.g*.25);let plates=smoothstep(.47,.53,noise4(q*vec2f(5.,2.1)+3.).r);
 var al=mix(kd.bark.rgb,mix(vec3f(.40,.165,.11),vec3f(.49,.23,.14),plates),bare*select(.0,1.,a.p.w>.8));al=mix(al,al*vec3f(1.42,1.12,1.),plates*step(.3,a.p.w)*step(a.p.w,.8));
 if(a.p.w>1.5){al=vec3f(.60,.29,.17)*(.92+.16*plates);}
 let laid=layPigment(al*(1.+g.g*.28),n,s,mix(.72,1.,smoothstep(.0,.5,a.p.y)),g.r*.4,0.,a.p.y,anyLamp(a.w,n,al),frame.sun.xyz,sunlit(),shaded(),deepest(),select(frame.mode.y,0.,clearSky),hour());
 var c=vec3f(laid.colour);
 let away=smoothstep(-.12,-.62,dot(n,frame.sun.xyz)+g.g*.55);let brink=mix(.64,.53,away);
 c=mix(c,pal.line.rgb,max(smoothstep(brink,brink+.06,cut)*mix(.58,.32,s)*(1.-t.more.x),away*.30));
 if(!paintOnly&&rent<.63){c=stitchAt(c,gardenInk(c,a.w,false));}
 return vec4f(air(c,a.w),1.);
}
@vertex fn treeInk(@location(0) id:u32,@builtin(vertex_index) i:u32)->Bark{
 let t=trees[id>>20u];var b=treeBark(id,i);let n=treeTurn(t,treeWood[((id&1048575u)*3u+i)*3u+2u].xyz);let P=b.clip;let d=distance(frame.eye.xyz,b.w);let Q=frame.viewProj*vec4f(b.w+n*.02,1.);
 let way=(Q.xy/Q.w-P.xy/P.w)*frame.screen.xy;
 let wide=way/max(length(way),.0001)*3.6*frame.screen.z*clamp(8.5*t.at.w/d,.38,1.5)*(.6+.8*noise4((b.p.xy+b.p.z)*10.24).r);
 b.clip=vec4f(P.xy+wide*2./frame.screen.xy*P.w,P.z+.0003*P.w,P.w);return b;
}
@fragment fn treeInkPaint(a:Bark)->@location(0) vec4f{takeSide(a.w);return vec4f(air(pal.line.rgb,a.w),1.);}
// The shadow beyond the sun map: a patch of ground on which each point looks up to the sun through the crown's clumps and past the trunk.
struct Cast{@builtin(position) clip:vec4f,@location(0) w:vec3f,@location(1) @interpolate(flat) tree:u32}
@vertex fn treeCast(@builtin(vertex_index) i:u32,@location(0) ti:u32)->Cast{
 let t=trees[ti];let k=treeKinds[u32(t.more.w)];let cell=vec2u((i/6u)%4u,i/24u);let c=cell+array<vec2u,6>(vec2u(0,0),vec2u(1,0),vec2u(1,1),vec2u(0,0),vec2u(1,1),vec2u(0,1))[i%6u];
 let S=frame.sun.xyz;let along=-normalize(S.xz+vec2f(1e-4,0.));let r=k.mid.w*t.at.w*1.3;let u=vec2f(c)/4.;
 let g=t.at.xz+along*mix(-r*.6,t.far.z+r,u.x)+vec2f(-along.y,along.x)*r*(u.y*2.-1.);
 var w=vec3f(g.x,treeGround[ti*25u+c.y*5u+c.x],g.y);let e=frame.eye.xyz-w;let d=length(e);w+=e/max(d,.1)*(.10+.010*d);
 return Cast(frame.viewProj*vec4f(w,1.),vec3f(g.x,treeGround[ti*25u+c.y*5u+c.x],g.y),ti);
}
@fragment fn treeCastPaint(a:Cast)->@location(0) vec4f{
 takeSide(a.w);let t=trees[a.tree];let k=treeKinds[u32(t.more.w)];let o=treeBack(t,(a.w-t.at.xyz)/t.at.w);let S=treeBack(t,frame.sun.xyz);
 let rag=noise4(o.xz*2.3+t.more.y*7.).rg-.5;var near=9.;let first=u32(k.l0.w);
 for(var j=0u;j<u32(k.l1.w);j++){let C=treeClumps[(first+j)*2u].xyz;let R=treeClumps[(first+j)*2u+1u].xyz*1.05;let q=(o-C)/R;let s=S/R;let b=dot(q,s);near=min(near,dot(q,q)-b*b/dot(s,s));}
 let flat_=max(length(S.xz),.05);let off=abs(o.x*S.z-o.z*S.x)/flat_;let high=-dot(o.xz,S.xz)/(flat_*flat_)*S.y;
 let aa=fwidth(near)+.02;let crown=1.-smoothstep(-aa,aa,near-1.+rag.x*.75);let bole=(1.-smoothstep(.10,.13+fwidth(off),off+rag.y*.05))*step(-.05,high)*step(high,k.mid.y);
 let rain=select(frame.mode.y,0.,clearSky);let d=distance(a.w,frame.eye.xyz);
 let dark=here*max(crown,bole)*(1.-t.more.z)*(1.-.75*rain)*(1.-.75*smoothstep(.6,1.,hour()))*(1.-smoothstep(60.,240.,d)*.8);
 return vec4f(mix(vec3f(1.),vec3f(.50,.44,.62),dark),1.);
}
