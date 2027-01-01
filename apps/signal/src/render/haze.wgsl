// All that hangs in the air over the finished paint, one billboard each.
struct Haze {
 @builtin(position) pos:vec4f, @location(0) uv:vec2f, @location(1) opacity:f32, @location(2) w:vec3f,
 @location(3) @interpolate(flat) kind:u32
}
const WISP=0u;const FAN=1u;const FLICK=2u;const LAMP=3u;const MOTE=4u;const CLOUD=5u;const DROP=6u;
@vertex fn haze(@location(0) emitter:vec4f,@builtin(vertex_index) j:u32,@builtin(instance_index) index:u32)->Haze{
 if(index>=u32(DROPS)){return thrown(j,index-u32(DROPS));}
 if(index>=u32(SPRAY)){return cloud(emitter,j,index-u32(SPRAY));}
 if(index>=u32(POLLEN)){return pollen(j,index);}
 return plume(j,index);
}
fn pollen(j:u32,index:u32)->Haze{
 let k=f32(index);
 let uv=quadUV(j);
 // Windborne pollen and torn leaves share the spray draw, not the
 // combat particle budget. Fade out at the ends of each short flight.
 let seed=fract(vec3f(k*.618034,k*.754878,k*.56984));
 let time=frame.time*run.moves;
 let age=fract(k*.4142+time*(.064+.053*seed.z));
 // Wrap in a moving window, but anchor each trajectory in metres.
 let cell=vec2f(26.,29.);
 let root=(seed.xy+round(frame.hero.xz/cell-seed.xy))*cell;
 let force=gust(root,.12);
 let xz=root+frame.wind*((age-.5)*4.+.39*force);
 let y=frame.hero.y+.46+4.68*seed.z+.27*sin(k+age*8.)+.16*force;
 let centre=vec3f(xz.x,y,xz.y);
 let angle=time*(1.+seed.y)+k;
 let axis=vec2f(cos(angle),sin(angle));
 let right=billboardRight(centre);
 let offset=axis*uv.x*.012+vec2f(-axis.y,axis.x)*uv.y*.034;
 let w=centre+right*offset.x+vec3f(0.,offset.y,0.);
 let fade=run.moves*smoothstep(.08,.27,age)*(1.-smoothstep(.65,.94,age))*(1.-smoothstep(8.,13.,distance(root,frame.hero.xz)));
 return Haze(frame.viewProj*vec4f(w,1.),uv,fade,w,MOTE);
}
fn plume(j:u32,index:u32)->Haze{
 let k=f32(index);
 let uv=quadUV(j);
 let lamp=index>=24u;
 let source=select(select(lampA,lampB,index==25u),lampC,index==26u);
 // Six impact fans, six drifting wisps and twelve ballistic drops.
 let flow=index%3u;
 let bed=landings[flow]+vec2f(.19,.49);
 let fan=index<6u;
 let drop=index>=12u;
 let speed=select(select(.29,.64,fan),1.04,drop);
 let a=fract(frame.time*run.moves*(speed+.027*sin(k*2.7))+k*.618);
 let spread=vec2f(sin(17.*k+2.),cos(7.*k));
 let drift=gust(bed,.13+.37*a)*select(select(1.48,.46,fan),.29,drop);
 let outflow=spread*select(1.11,1.58,drop);
 let wind=frame.wind*drift;
 let xz=bed+.13*spread+a*outflow+wind*a*a;
 let height=select(select(.63,.77,flow==2u),1.,flow==1u);
 let arc=5.9;
 let rise=select(select(.18+1.48*a,.15+.39*a,fan)*height,.15+arc*a*(1.-a),drop);
 let centre=vec3f(xz.x,rise,xz.y);
 let p=select(centre,source+normalize(frame.eye-source)*.28,lamp);
 let reach=distance(frame.eye,centre);
 let extent=select(select(vec2f(1.47,.85),vec2f(.94,.53),fan),vec2f(.063,.134)*smoothstep(.0,11.,reach),drop);
 let size=select(extent*select((1.+.45*a)*height,1.,drop),vec2f(.92),lamp);
 let right=billboardRight(p);
 let dx=dot(outflow+wind*2.*a,right.xz);
 let dy=arc*(1.-2.*a);
 let tangent=normalize(vec2f(dx,dy)+vec2f(.01));
 let point=select(uv*size,vec2f(tangent.y,-tangent.x)*uv.x*size.x+tangent*uv.y*size.y,drop && !lamp);
 let w=p+right*point.x+vec3f(0.,point.y,0.);
 let fade=smoothstep(0.,.18,a)*(1.-smoothstep(.59,1.,a));
 // Let the camera pass through the plume without veiling the fight.
 let thin=mix(.37,1.,smoothstep(1.9,6.8,reach));
 let strength=select(select(.61,.91,fan)*thin,run.moves,drop);
 return Haze(frame.viewProj*vec4f(w,1.),uv,fade*strength,w,select(select(select(WISP,FAN,fan),FLICK,drop),LAMP,lamp));
}
// One short ballistic fan per wet contact, shared by rivers and the pool.
fn thrown(j:u32,index:u32)->Haze{
 let k=index/32u;
 let hit=run.heels[k];
 let water=run.surface[k/4u][k%4u];
 let age=frame.time-hit.at.w;
 let inactive=Haze(vec4f(0.),vec2f(0.),0.,vec3f(0.),0u);
 if(hit.at.w<=0.||water<=hit.at.z||age<0.||age>1.||run.moves==0.){return inactive;}
 let seed=hash22(vec2f(f32(index%32u),fract(hit.at.w)*7.));
 let power=hit.push.z;
 let up=(1.5+power*1.5)*(.48+.52*seed.x);
 let y=age*(up-7.5*age);
 if(y<=0.){return inactive;}
 let angle=(seed.y-.5)*4.8;
 let dir=hit.push.xy;
 let side=vec2f(dir.y,-dir.x);
 let fan=dir*cos(angle)+side*sin(angle);
 let p=hit.at.xy+fan*(.08+age*(.77+power*.69))+.46*age*dir;
 let centre=vec3f(p.x,water+y,p.y);
 let uv=quadUV(j);
 let right=billboardRight(centre);
 let size=(.022+.016*power)*(.54+.83*seed.y);
 // Longer the faster it flies, but never more than a fleck.
 let flight=vec3f(fan.x,up-15.*age,fan.y);
 let axis=flight*min(1.,1.9/length(flight));
 let w=centre+(right*uv.x+axis*uv.y*1.12)*size;
 return Haze(frame.viewProj*vec4f(w,1.),uv,smoothstep(.0,.052,y),w,DROP);
}
// Thin mist at the foot of a waterfall, never over the curtain.
fn cloud(emitter:vec4f,j:u32,idx:u32)->Haze{
 let uv=quadUV(j);
 let seed=emitter.w;
 let t=frame.time*run.moves;
 let age=fract(t*(.38+.14*seed)+seed*3.7+f32(idx)*.23);
 let spread=vec2f(sin(seed*41.+f32(idx)*2.1),cos(seed*29.-f32(idx)*1.7));
 let wind=frame.wind*breeze(emitter.xz,.12)*1.1;
 let centre=emitter.xyz+vec3f(spread.x*age*1.21+wind.x*age*age*.4,.04+age*(1.-age)*3.9,spread.y*age*1.21+wind.y*age*age*.4);
 let size=vec2f(.87,.64)*(1.+.35*age);
 let right=billboardRight(centre);
 let w=centre+right*(uv.x*size.x)+vec3f(0.,uv.y*size.y,0.);
 let fade=smoothstep(0.,.22,age)*(1.-smoothstep(.52,1.,age))*smoothstep(2.5,7.,distance(frame.eye,centre));
 return Haze(frame.viewProj*vec4f(w,1.),uv,fade,w,CLOUD);
}
// What white spray looks like at this hour: half in the sun, half under the sky.
fn daylit()->vec3f{return min(vec3f(1.),.55*frame.mood.sun+.75*frame.mood.above);}
// Composite the pencil over the wash before fading the whole wisp. Using
// its coverage for both colour and alpha would square away the fine ends.
fn sprayEdge(wash:vec3f,body:f32,mark:f32,fade:f32)->vec4f{
 let alpha=mix(body,1.,mark);
 return vec4f(mix(wash,GRAPHITE,mark/max(.001,alpha)),alpha*fade);
}
@fragment fn vapour(i:Haze)->@location(0) vec4f{
 let r=dot(i.uv,i.uv);
 let pigment=coreWipe(i.w);
 if(i.kind==DROP){
  // One dab, round ahead and drawn out behind, with the line of the pen round it.
  let across=abs(i.uv.x)/max(.01,sqrt(1.-i.uv.y*i.uv.y)*(.62+.38*i.uv.y));
  return vec4f(mix(stitchAt(vec3f(1.,1.01,.97)*daylit(),PAPER),GRAPHITE,smoothstep(.62,.74,across)),i.opacity*(1.-smoothstep(.9,1.,across)));
 }
 if(i.kind==CLOUD){
  let p=noise4(i.uv*3.2+i.w.xz*.65).rgb-.5;
  // Torn paper, not fog: it goes by wearing away from its edge, and its foot is in the shade.
  let density=smoothstep(.40,.47,1.-r+p.r*.95+p.g*.6-.9*(1.-i.opacity))*(1.-smoothstep(.86,.95,r));
  let lit=smoothstep(-.07,.0,i.uv.y+.3+p.b);
  let col=stitchAt(mix(frame.mood.shadow,vec3f(.98,.98,.95)*daylit(),lit),PAPER*(.96+.10*p.b));
  return vec4f(col,density*mix(.50,1.,pigment));
 }
 if(i.kind==LAMP){
  return vec4f(.95,.48,.12,(.17*exp(-r*13.)+.044*exp(-r*4.))*pigment);
 }
 if(i.kind==MOTE){
  let tint=mix(vec3f(.67,.689,.215),vec3f(1.,.831,.349),noise4(i.w.xz*.73).r);
  return vec4f(tint,i.opacity*pigment*(1.-smoothstep(.19,.97,r)));
 }
 if(i.kind==FAN){
  // The crest of each fan lifts in an open, tapering arc.
  let x=i.uv.x;
  let gap=i.uv.y-.32+1.46*x*x-.26*x+.33*(noise4(i.uv*5.7+i.w.xz).g-.5);
  let crest=pencil(x*62.,gap/max(.001,fwidth(gap)),8.,.61,1.58-.72*x)*(1.-smoothstep(.42,.79,abs(x)));
  let body=(1.-smoothstep(-.24,.0,gap))*(1.-smoothstep(.46,1.,r));
  // A soft graphite underside separates white spray from white water.
  let shade=.31*smoothstep(.04,.35,-gap)*(1.-smoothstep(.35,.68,-gap));
  let froth=stitchAt(vec3f(1.02,1.06,1.11)*daylit(),PAPER*(1.-shade));
  return sprayEdge(froth,body,crest*(1.-pigment),i.opacity*smoothstep(0.,.11,i.w.y));
 }
 if(i.kind==FLICK){
  // A hard, tapered white flick follows the arc, not a blurred mist sprite.
  let edge=abs(i.uv.x)+.54*abs(i.uv.y)+.27*i.uv.y;
  let coverage=1.-smoothstep(.63,.98,edge);
  let tip=mix(stitchAt(vec3f(1.81,1.67,1.42)*daylit(),vec3f(1.)),GRAPHITE,(1.-pigment)*smoothstep(.14,.55,edge));
  return vec4f(tip,i.opacity*coverage);
 }
 let plume=(noise4(i.uv*3.7+i.w.xz*.87).rgb-.5)*.49+(noise4(i.uv*10.4).rgb-.5)*.19;
 let density=smoothstep(.03,.78,1.-r+plume.r*1.34+plume.g*.88)*(1.-smoothstep(.71,1.,r));
 let foam=stitchAt((vec3f(1.04,1.04,1.01)+plume.b*.25)*daylit(),PAPER*(.975+.23*plume.b));

 let curl=pencil(i.uv.x*72.,(r-.54-plume.r*.66)/max(.005,fwidth(r)),8.,.27,1.1);
 let edge=saturate(1.48*curl*smoothstep(-.09,.49,i.uv.y)*smoothstep(-.12,.15,plume.g));
 return sprayEdge(foam,density*.8,edge*(1.-pigment),i.opacity*smoothstep(.0,.21,i.w.y));
}
