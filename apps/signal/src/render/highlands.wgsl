struct Plot { @location(0) p:vec4f, @location(1) a:vec4f, @location(2) b:vec4f }
struct CountryVertex {
 @invariant @builtin(position) pos:vec4f,@location(0) w:vec3f,@location(1) n:vec3f,
 @location(2) climate:vec4f,@location(3) @interpolate(flat) kind:f32
}
fn breeze(w:vec2f,delay:f32)->f32{
 return gust(w-frame.wind.xy*run.motion.w,delay);
}
fn highPoint(i:Plot,isWater:bool)->CountryVertex{
 let dist=abs(i.p.xz-frame.eye.xz);
 let morph=smoothstep(2.65,3.3,max(dist.x,dist.y)/i.p.w)*smoothstep(20.,40.,max(abs(i.p.x),abs(i.p.z)));
 let bed=mix(i.p.y,i.b.x,morph);
 let water=mix(i.b.z,i.b.y,morph);
 let w=vec3f(i.p.x,select(bed,water,isWater),i.p.z);
 let n=normalize(vec3f(i.a.x,1.,i.a.y));
 return CountryVertex(frame.viewProj*vec4f(w,1.),w,n,vec4f(i.a.zw,water-bed,i.b.w),0.);
}
@vertex fn earth(i:Plot)->CountryVertex{return highPoint(i,false);}
@vertex fn river(i:Plot)->CountryVertex{return highPoint(i,true);}
@vertex fn hillShade(i:Plot)->@builtin(position) vec4f{return frame.lightVP*vec4f(i.p.xyz,1.);}
fn airTint(value:vec3f,w:vec3f)->vec3f{
 let d=distance(w,frame.eye.xyz);
 let distant=mix(vec3f(.43,.69,.8),vec3f(.95,.965,.96),smoothstep(230.,706.,d));
 let sky=mix(PAPER,distant*frame.key.rgb+vec3f(.02,.031,.083),frame.mode.x);
 return mix(value,sky,min(1.,.52*(1.-exp(-d*.009))+.48*smoothstep(138.,713.,d)));
}
fn glaze(i:CountryVertex,n:vec3f,pigment:vec3f,stain:f32)->Sheet{
 let w=i.w;
 let d=distance(frame.eye.xyz,w);
 let cloud=noise4((w.xz-frame.wind.xy*frame.eye.w*.9)*.026).g;
 let direct=mix(.13,1.,smoothstep(-.16,.83,dot(n,frame.sun.xyz)));
 var light=direct*(.74+.26*smoothstep(.22,.62,cloud));
 if(d<44.){light*=.29+.71*sunlight(w,n);}
 var colour=pigment*mix(frame.shade.rgb,frame.key.rgb,light)+vec3f(.018,.035,.063)*(1.-light);
 if(d<15.){colour+=cageLight(w,n);colour*=1.-.48*bootContact(w);}
 if(i.kind==6.){colour=vec3f(1.,.82,.38);}
 let q=w.xz+w.y*vec2f(.36,.84);
 let dark=clamp(.65-light*.41+stain*.44,0.,1.);
 var value=colour;
 if(!whole()){value=drawing(colour,w,q,dark,0.);}
 var page=finishPaint(airTint(value,w),w,n);
 page.colour.a=mix(.27,.025,smoothstep(6.,49.,d));
 return page;
}
fn fieldTint(grove:f32,snow:f32,depth:f32,tex:vec3f)->vec3f{
 let marsh=smoothstep(-1.75,-.16,depth);
 let leaf=mix(vec3f(1.1,1.02,.92),vec3f(.62,.87,.85),smoothstep(-.46,.69,grove+marsh*.37));
 let ground=tex*leaf;
 let frost=vec3f(.77,.85,.96)+tex.g*.2;
 return mix(ground,frost,snow);
}
@fragment fn hillside(i:CountryVertex)->Sheet{
 let w=i.w;
 let d=distance(frame.eye.xyz,w);
 let n=normalize(i.n);
 let cliff=1.-smoothstep(.48,.84,n.y);
 let wash=noise4(w.xz*.19);
 let turn=w.xz+vec2f(.3,-.6)*w.y;
 let q=turn+wash.rg*.54;
 let mid=swatch(MEADOW,(q+sin(q.yx*1.6)*.22)*vec2f(.32,.43));
 let broad=swatch(MEADOW,(turn+wash.gb*2.9+sin(turn.yx*.21)*1.5)*vec2f(.061,.084));
 let meadow=mix(mid,broad,.21+.61*smoothstep(5.,40.,d));
 let snow=smoothstep(.03,.93,i.climate.y+.3*(wash.g-.5));
 let depth=i.climate.z;
 let grass=fieldTint(i.climate.x+.23*(wash.b-.5),snow,depth,meadow);
 let wall=swatch(GRANITE,vec2f(w.x+.78*w.z,-w.y)*.19);
 let stone=mix(wall,swatch(MOSS,q*.44),.27*smoothstep(.35,.76,n.y));
 let shingle=wall*vec3f(1.43,1.18,.83);
 let bank=mix(grass,shingle,smoothstep(-.56,.04,depth+wash.g*.2));
 let base=mix(bank,stone,cliff);
 return glaze(i,n,base*(.88+.22*wash.r),cliff);
}
@fragment fn rapids(i:CountryVertex)->Sheet{
 let w=i.w;
 let depth=i.climate.z;
 let n=normalize(cross(dpdy(w),dpdx(w)));
 let falls=1.-smoothstep(.64,.99,abs(n.y));
 let t=frame.eye.w;
 let wave=w.xz+frame.wind.xy*(.14*t+.03*breeze(w.xz,0.));
 let paintWater=swatch(LAGOON,wave*vec2f(.24,.57));
 let white=swatch(FALL,vec2f(w.x+w.z,-w.y-t*2.)*.37);
 let ribbon=noise4(wave*vec2f(1.4,4.7));
 let foam=(1.-smoothstep(.035,.23,depth))*(.2+.67*ribbon.g);
 let water=mix(paintWater*vec3f(.66,.93,1.06),vec3f(.72,.94,.87),foam);
 var colour=mix(water,white,falls);
 if(distance(w,frame.eye.xyz)<12.){
 for(var k=0;k<8;k++){
 let heel=run.heels[k].at;
 let age=t-heel.w;
 let gap=abs(length(w.xz-heel.xy)-age*.87);
 if(abs(heel.z-w.y)<.8 && age<1.2){colour+=.31*(1.-smoothstep(.014,.087,gap))*(1.-age*.83);}
 }
 }
 return glaze(i,vec3f(0.,1.,0.),colour,.04);
}
// Six faces with a broken shoulder, then six closing triangles at each pole.
fn form(i:Plot,id:u32)->vec3f{
 let kind=i.p.w;
 let crown=kind>=3.&&kind<=5.;
 let trunk=kind>=8.;let box=!crown&&!trunk&&i.b.w==0.;
 let sides=select(6u,4u,box);
 let face=id/12u;
 let corner=id%12u;
 let turn=(face+select(0u,1u,corner==2u||corner==5u||corner==7u||corner==8u||corner==11u))%sides;
 let angle=f32(turn)*6.283185/f32(sides)+select(i.a.w*4.,.785398,box);
 let rim=vec2f(cos(angle),sin(angle));
 let r=select(1.+.16*sin(f32(turn)*5.+i.a.w*19.),1.414214,box);
 let v=select(-1.,1.,corner==4u||corner==5u||corner==7u||corner>=9u);
 var scale=select(1.,.84,v>.5);
 if(box){scale=1.;}
 if(kind==2.&&i.b.w>0.){scale=select(1.47,.74+.21*cos(angle*9.),v>.5);}
 if(trunk){scale=select(1.05,.42,v>.5);}
 if(kind==4.){scale=1.-.43*(v+1.);}
 if(corner==0u||corner==9u||face>=sides){scale=0.;}
 let skew=select(.17*v,0.,box);
 let p=(rim*r*scale+vec2f(skew,-skew))*i.a.xz;
 let xz=mat2x2f(i.b.xy,vec2f(-i.b.y,i.b.x))*p;
 let d=distance(frame.eye.xz,i.p.xz);
 let shrink=1.-smoothstep(124.,169.,d);
 let irregular=sin(angle*13.+i.a.w*19.);
 let cap=corner==0u||corner==9u;
 let rounded=select(.4*v+.27*irregular,v,cap);
 let crag=kind==2.&&i.b.w>0.;
 let rise=select(select(v,rounded,crown&&kind!=4.),.64+.24*irregular,crag&&!cap&&v>0.);
 var w=i.p.xyz+vec3f(xz.x,i.a.y*rise,xz.y);
 if(kind==9.){w+=vec3f(i.b.x,0.,i.b.y)*i.b.w*v;}
 w.y-=17.*(1.-shrink);
 if(crown){let lean=frame.wind.xy*(.09*breeze(i.p.xz,.22)*(.6+.4*v));w+=vec3f(lean.x,0.,lean.y);}
 return w;
}
@vertex fn trunkShade(i:Plot,@builtin(vertex_index) id:u32)->@builtin(position) vec4f{
 return frame.lightVP*vec4f(form(i,id),1.);
}
@vertex fn stand(i:Plot,@builtin(vertex_index) id:u32)->CountryVertex{
 let w=form(i,id);
 return CountryVertex(frame.viewProj*vec4f(w,1.),w,(w-i.p.xyz)/i.a.xyz,vec4f(i.a.w,i.b.z,i.b.w,0.),i.p.w);
}
@fragment fn fitting(i:CountryVertex)->Sheet{
 let w=i.w;
 // Cut a sight line through near branches and masonry. Keep the footing
 // and silhouette intact, even when the camera backs into a trunk.
 let sight=frame.me.xyz+vec3f(0.,.86,0.)-frame.eye.xyz;
 let delta=w-frame.eye.xyz;
 let along=dot(delta,sight)/max(.001,dot(sight,sight));
 let radius=length(delta-sight*along);
 if(along<.96&&radius<.31+1.23*along&&w.y>frame.me.y+.06){discard;}
 let planar=normalize(cross(dpdy(w),dpdx(w)));
 let side=planar*sign(dot(planar,frame.eye.xyz-w));
 let leafy=i.kind>2.&&i.kind<6.;
 let n=select(side,normalize(mix(side,normalize(i.n),.65)),leafy);
 let q=vec2f(w.x+.55*w.z,-w.y+.41*w.z);
 let a=i.climate.x;
 let stone=swatch(GRANITE,q*.42);
 let cedar=swatch(CEDAR,select(q,q.yx,i.kind>=8.)*vec2f(.52,.92));
 let moss=swatch(MOSS,q*.74);
 let blue=swatch(CROWN,q*.32);
 let blush=swatch(PETALS,q*.45);
 var pigment=select(cedar*vec3f(.69,.64,.74),stone,i32(i.kind)==2);
 if(leafy){
 let bite=noise4(q*9.).r+.36*noise4(q*27.).r;
 if(length(i.n)>.73+bite*.45&&distance(w,frame.eye.xyz)<52.){discard;}
 pigment=mix(blue,moss,.37+.39*i.n.y)*(.91+.25*i.n.y);
 if(i.kind==4.){pigment*=vec3f(.64,.78,.89);}
 if(i.kind==5.){pigment=mix(pigment,blush,.69);}
 }
 pigment=mix(pigment,vec3f(.86,.91,1.),i.climate.y*smoothstep(.1,.78,n.y));
 return glaze(i,n,pigment*(.81+.27*a),.47);
}
@vertex fn blade(i:Plot,@builtin(vertex_index) id:u32,@builtin(instance_index) index:u32)->CountryVertex{
 // Leave each shared edge to its neighbour.
 if(index%26u==25u||index>=650u){return CountryVertex(vec4f(0.),vec3f(0.),vec3f(0.),vec4f(0.),7.);}
 let k=f32(id/3u);
 let a=fract(i.b.w*(3.74+k)+k*.618);
 let b=fract(i.b.w*(29.31-k)+k*.376);
 let tip=select(0.,1.,id%3u==2u);
 let root=i.p.xyz+vec3f(a-.5,-dot(i.a.xy,vec2f(a-.5,b-.5))-.055,b-.5)*.8;
 let fade=(1.-smoothstep(12.,22.,distance(frame.eye.xyz,root)))*(1.-i.a.w)*smoothstep(.06,.71,root.y-i.b.z)*(1.-smoothstep(.35,.93,length(i.a.xy)));
 let h=(.11+.23*b)*fade*(.73+.67*i.b.w);
 let dir=vec2f(cos(k*2.4+i.b.w*5.),sin(k*2.4+i.b.w*5.));
 let lean=frame.wind.xy*(.53+breeze(root.xz,.046)*.76)+bend(root,.37)+dir*.37;
 let push=(tip*lean+(1.-tip)*dir*select(.126,-.126,id%3u==0u))*h;
 let w=root+vec3f(push.x,tip*h,push.y);
 return CountryVertex(frame.viewProj*vec4f(w,1.),w,normalize(vec3f(i.a.x,1.,i.a.y)),vec4f(i.a.z,a,b,tip),7.);
}
@fragment fn tuft(i:CountryVertex)->Sheet{
 let tone=mix(vec3f(.64,.74,.33),vec3f(.98,.95,.62),i.climate.y*.62+i.climate.w*.38);
 let c=fieldTint(i.climate.x,0.,-1.,tone);
 let flower=smoothstep(.954,.984,i.climate.y)*smoothstep(.72,.86,i.climate.w);
 var sheet=glaze(i,i.n,mix(c*(.79+.32*i.climate.w),vec3f(.99,.74,.69),flower),.12);
 sheet.colour.a=.025;
 return sheet;
}

// The cove's cloud plane is viewed from below. At mountain height the
// grazing rays run parallel to that plane: fade them into the same air as
// the last ridges instead of stretching a cloud down the entire valley.
@fragment fn skyline(i:Horizon)->Sheet{
 let r=frame.invVP*vec4f(i.uv*vec2f(2.,-2.)+vec2f(-1.,1.),.5,1.);
 let direction=normalize(r.xyz-frame.eye.xyz*r.w);
 
 let w=frame.eye.xyz+direction*63.;
 dome=smoothstep(.02,.67,direction.y);
 let cloud=swatch(GRANITE,direction.xz/max(.13,direction.y)*.15).r-.5;
 let blue=mix(vec3f(.995,.972,.92),vec3f(.59,.79,.91),smoothstep(.12,.67,dome+cloud*2.7));
 let far=mix(vec3f(.95,.965,.96),vec3f(.65,.84,.945),smoothstep(-.05,.17,direction.y));
 let value=mix(far,blue,smoothstep(.13,.24,direction.y));
 if(direction.y>.24){discard;}
 return finishPaint(stitch(value*frame.key.rgb+vec3f(.02,.031,.083),PAPER,w),w,vec3f(0.));
}
