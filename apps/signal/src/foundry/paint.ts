// Directional brush strokes in surface space, not a projected picture.
export const vertex = `attribute vec3 pigment;attribute float mode;
varying vec3 p,c; varying float m; varying vec2 tex;
void main(){
 vec4 world=modelMatrix*vec4(position,1.);
 p=world.xyz;c=pigment;m=mode;tex=uv;
 gl_Position=projectionMatrix*viewMatrix*world;
}`
export const fragment = `varying vec3 p,c; varying float m;varying vec2 tex;
 uniform sampler2D strokes,paving,uBody;uniform highp sampler2DShadow smap;uniform vec3 fire[3];uniform mat4 uBodyM,sun;uniform float uTwelve,kind;const float overview=0.;uniform vec3 uHero,haze;
 void main(){
 vec3 n=normalize(cross(dFdx(p),dFdy(p)));
 vec3 ray=p-cameraPosition;float d=length(ray);ray/=d;
 if(d<4.2&&m<.5&&p.y>uHero.y+1.12){
 vec3 along=uHero+vec3(0.,1.24,0.)-cameraPosition;
 float f=clamp(dot(p-cameraPosition,along)/dot(along,along),0.,1.);
 if(length((p-cameraPosition)-f*along)<1.02&&p.y>uHero.y+1.12)discard;
 }
 vec2 v=abs(n.y)>.62?p.xz:vec2(abs(n.z)>.61?p.x:p.z,p.y);
 float br=texture2D(strokes,v*.154).r-.54;
 float sc=texture2D(strokes,v*vec2(.042,.061)).r-.54;
 vec3 a=c;
 vec3 q=(sun*vec4(p,1.)).xyz*.5+.5;
 float key=.65;
 if(max(abs(q.x-.5),abs(q.y-.5))<.49){
 key=0.;
 q.z-=.00024;
 for(int u=-1;u<=1;u+=2)for(int w=-1;w<=1;w+=2)
 key+=texture(smap,q+vec3(float(u),float(w),0.)*.000342)*.25;

 key=mix(key,.65,smoothstep(.38,.49,max(abs(q.x-.5),abs(q.y-.5))));
 }
 float day=max(0.,dot(n,normalize(vec3(-.72,.76,-.41))))*key;
 if(m>.5&&m<1.5){
 vec3 tile=texture2D(paving,vec2(.5+v.x*.061,v.y*.019)).rgb;
 float lane=1.-smoothstep(.76,1.,abs(tex.x*2.-1.));
 a=mix(vec3(.18,.15,.23),vec3(.62,.54,.53),tile.r)*(.64+.36*lane);
 a=mix(a,vec3(.6,.65,.76)+br,tile.g*.84);
 }
 if(m>1.5&&m<2.5){
 float band=fract((p.y+.13*p.x+.045*p.z)*.31+br*.4+sc*.51);
 float broken=texture2D(strokes,v*.086+sc*.15).r;
 a*=.69+.22*smoothstep(.03,.14,band)+.16*step(.91,band)+.25*broken;
 a+=vec3(.12,.1,.079)*smoothstep(.59,.83,broken+br*.45)*smoothstep(.37,.91,n.y+sc);
 a=mix(a,kind==1.?vec3(.48,.64,.31):vec3(.17,.34,.31),smoothstep(.64,.99,n.y+br*.26)*smoothstep(.08,.63,tex.x+sc*.7)*.8);
 a+=vec3(.13,.09,.05)*smoothstep(.62,.85,n.y+sc*.63);
 }
 if(kind>0.5&&m>.5&&m<1.5){
 float edge=smoothstep(.57,.98,abs(tex.x*2.-1.)+sc*.63);
 if(kind<1.5)a=mix(a*vec3(1.,1.16,.96),vec3(.21,.36,.23)+br*.33,edge*.76);
 else a=mix(a*vec3(.77,.96,1.13),vec3(.21,.27,.39)+br*.39,edge*.69);
 }
 a*=.96+br*.54+sc*.48;
 a*=vec3(.39,.425,.615)+.11*n.y+day*vec3(1.22,1.04,.69);
 a+=vec3(.126,.109,.089)*step(.18,br)*(.21+day);
 if(m>2.5&&m<3.5){
 float curl=texture2D(strokes,v*vec2(.035,.23)-vec2(0.,uTwelve*.019)).r;
 a=mix(vec3(.022,.18,.26),vec3(.42,.91,.92),curl*.68+step(.72,curl)*.4)+key*.14;
 }
 if(m>3.5&&m<5.5)a=c*vec3(1.33,.92,.62);
 if(m>5.5&&m<6.5){
 float leaf=texture2D(strokes,p.xz*.78+p.y*.63).r;
 a=c*(.29+tex.x*.51+key*.31+br*.56+sc*.31+.24*leaf)+vec3(.27,.18,.094)*step(.65,leaf)*tex.x;
 }
 if(m>6.5){
 vec2 panel=m>8.5?v*vec2(.72,1.1):m>7.5?v*vec2(1.7,.64):vec2(tex.x,tex.y*3.);
 panel+=.013*br;
 float join=1.-smoothstep(.0,.046,min(fract(panel).x,fract(panel).y));
 if(m<7.5)join=1.-smoothstep(.0,.068,fract(panel.y));
 vec3 base=m>8.5?vec3(.51,.42,.31):m>7.5?vec3(.4,.4,.46):vec3(.41,.285,.23);
 if(kind<.5)base*=vec3(.65,.68,.78);
 if(kind==1.&&m>8.5)base=vec3(.47,.52,.33);
 // One tint per panel. The snapped UV has zero derivatives inside it, which can
 // make implicit anisotropic sampling return NaN on llvmpipe.
 float variation=textureLod(strokes,floor(panel)*.135,0.).r;
 a=base*(.53+.47*variation+br*.5+sc*.33)*(.52+day*1.41)*(1.-.56*join);
 a+=vec3(.14,.126,.094)*step(.69,variation)*step(.1,br);

 }
 if(m>4.5&&m<5.5)a=vec3(1.,.28,.05)+vec3(.69,.7,.41)*smoothstep(.21,.62,texture2D(strokes,v*.6-vec2(0.,uTwelve*.08)).x);
 if(m>.5&&m<1.5||m>6.5){
 vec2 wear=p.xz*vec2(.085,.041)+tex.y*.003;
 vec3 oil=texture2D(paving,wear).rgb;
 float grit=texture2D(strokes,p.xz*.5).r;
 float copper=.5+.5*step(.75,grit);
 a*=.8+.52*oil.r;a+=vec3(.058,.05,.072)*(.64+.46*grit);
 a=mix(a,vec3(.62,.67,.83)*(.52+grit*.88),oil.g*.69);
 a+=vec3(.16,.075,.018)*copper*smoothstep(.71,.96,grit+sc*.34);
}
 float beam=sin(.22*p.z-.13*p.x+.32*p.y)+sc*.5;
 if(overview<.5&&d<105.){
 a+=vec3(.157,.118,.074)*smoothstep(.61,.86,beam)*max(0.,n.y)*key;
 a+=vec3(.17,.14,.12)*smoothstep(.8,.98,beam)*smoothstep(6.,46.,d)*(1.-smoothstep(56.,104.,d));}

 if(d<14.){
 vec3 b=(uBodyM*vec4(p,1.)).xyz;
 vec2 contact=texture2D(uBody,b.xy).rg;
 a*=1.-.68*contact.x*step(contact.y+.002*contact.x,b.z*contact.x)*(1.-smoothstep(.43,.49,max(abs(b.x-.5),abs(b.y-.5))));
 a*=1.-.66*exp(-dot(p-uHero,p-uHero)*3.);
 }
 float fog=(1.-exp(-max(0.,d-8.)*(kind==1.?.0068:.009)))*(1.-overview);
 fog*=1.-.63*smoothstep(52.,130.,p.y-uHero.y);
 {
 if(kind<.5)a*=vec3(.66,.735,.91);
 for(int slot=0;slot<3;slot++){
 vec3 F=fire[slot];
 vec3 df=F-uHero;
 if(dot(df,df)>625.)continue;
 float gain=1.-smoothstep(130.,625.,dot(df,df));
 a+=gain*vec3(.74,.28,.031)*min(1.,9./(dot(p-F,p-F)+.22))*(.46+.47*max(0.,dot(n,normalize(F-p))));
 vec3 offset=ray*clamp(dot(F-cameraPosition,ray),0.,d)-(F-cameraPosition);
 a+=smoothstep(1.,4.,length(F-cameraPosition))*gain*vec3(.39,.15,.02)*exp(-dot(offset,offset)*.42);}
 }
 vec3 air=mix(vec3(.83,.43,.21),vec3(.57,.69,.87),smoothstep(-35.,1.,p.y-uHero.y+br*3.));
 if(kind>0.)air=mix(vec3(.59,.85,.82),haze,smoothstep(-17.,18.,p.y-uHero.y));
 if(kind==1.)air=mix(vec3(.39,.66,.69),vec3(1.,.79,.66),smoothstep(-15.,34.,p.y-uHero.y));
 if(kind==2.)air=mix(vec3(.33,.64,.76),vec3(.8,.87,1.),smoothstep(-16.,29.,p.y-uHero.y));
 if(kind<.5&&p.y>uHero.y+6.)air=mix(air,vec3(.72,.79,.91),.47);
 a=mix(a,air,fog);
 if(d<80.&&kind<.5){
 float spill=exp(-abs(p.y-uHero.y)*.31)*smoothstep(.097,.7,beam);
 a+=vec3(.084,.025,.004)*spill*(1.-smoothstep(38.,80.,d));
 }
gl_FragColor=vec4(a,1.);}`
