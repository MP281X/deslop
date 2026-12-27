import {Array, Number, Predicate, Struct, pipe} from 'effect'

import {
	BackSide,
	MirroredRepeatWrapping,
	TextureLoader,
	BufferAttribute,
	BufferGeometry,
	DoubleSide,
	InstancedMesh,
	Matrix4,
	Mesh,
	ShaderMaterial,
	SphereGeometry,
	Vector3,
	Vector4
} from 'three'

import streaks from './bristle.webp?url'
import {districts, causeway} from './districts.ts'
import vault from './flue.webp?url'
import pavement from './paving.webp?url'
import rake from './rake.webp?url'
import {field, tide} from './tide.ts'
import {spirit, spray} from './wraith.ts'

import type {Causeway} from '#places/foundry.ts'
import {smiths} from '#places/foundry.ts'
import {forRange} from '#rules/math.ts'
import type {WorldUniforms} from '#worlds/light.ts'

export const furnace = new Vector3(-6.57, 3.8, -24)
function tile(path: string) {
	const texture = new TextureLoader().load(path)
	texture.wrapS = MirroredRepeatWrapping
	texture.wrapT = MirroredRepeatWrapping
	texture.anisotropy = 2
	return {value: texture}
}
export function bridge(light: WorldUniforms, file: ArrayBuffer, land: Causeway) {
	const uniforms = {
		...light,
		...tide,
		paving: tile(pavement),
		rake: tile(rake),
		smith: {value: Array.map(smiths, s => new Vector4(s.x, s.y, s.z, s.side))},
		strokes: tile(streaks),
		uFurnace: {value: furnace},
		vault: tile(vault)
	}
	const mat = new ShaderMaterial({
		fragmentShader: `
 ${field}
 uniform float slabs[12]; uniform sampler2D rake; varying vec3 p,n,c;varying vec2 tex;varying float m;
 uniform sampler2D paving,strokes,vault,uBody;
 uniform mat4 uBodyM;
 uniform float uTwelve;uniform vec4 smith[3];
 uniform vec3 uHero,uFurnace; uniform sampler2D uProbe; uniform vec4 uProbeAt;
 void main(){
 float d=distance(cameraPosition,p);
 vec3 a=c;
 float fire=clamp(135./dot(p-uFurnace,p-uFurnace),0.,1.);
 if(m>9.5){
 float r=length(tex-.5);
 a=mix(vec3(1.,.51,.125),vec3(.18,.115,.15),smoothstep(.24,.5,r+texture2D(strokes,tex).r*.12));
 a+=vec3(.51,.43,.14)*(1.-smoothstep(.0,.32,r));
 }else if(m>5.5){
float pool=texture2D(strokes,p.xz*vec2(.072,.019)+vec2(0.,uTwelve*.0014)).r;
a=mix(vec3(.161,.066,.095),vec3(.98,.291,.051),smoothstep(.41,.761,pool));
}else if(m>4.5){
 float fireline=texture2D(strokes,vec2(tex.x*4.,tex.y*.58+uTwelve*.041)).r;
 a=vec3(1.,.37,.05)+vec3(.54,.55,.42)*smoothstep(.36,.79,fireline);
 }else if(m>3.5){
 a=vec3(1.,.32,.08)+texture2D(strokes,p.xz*.08).rgb*vec3(.65,.39,.08);
 }else if(m>1.5){
 a=c;
 }else{
 vec2 v=abs(n.y)>.6?p.xz:vec2(abs(n.z)>.6?p.x:p.z,p.y);
 float br=texture2D(strokes,v*.139).r-.6;
 float sc=texture2D(strokes,v*vec2(.061,.035)).r-.6;
 if(m>.5){

 vec3 tile=texture2D(paving,vec2(.5+tex.x*.5,1.-(8.-p.z)/61.)).rgb;
 float beam=texture2D(uProbe,(p.xz-uProbeAt.xy+vec2(.0,br*.25+sc*.18))*uProbeAt.zw).r;
 float lane=1.-smoothstep(.59,.98,abs(tex.x));
 float arena=smoothstep(35.,40.,-p.z)*lane;
 float light=beam*(1.-arena*.67);
 if(p.z>8.){
 float edge=sin(p.z*.21+p.x*.47)+.4*sin(.61*p.z-.36*p.x);
 light=mix(light,.09+.86*smoothstep(-.05,.24,edge+br*.21),smoothstep(8.,15.,p.z));
 }
 #ifdef SLABS
if(abs(p.x)<2.76&&abs(p.z)<3.4){
 vec2 cell=vec2(p.x/1.84+1.5,p.z/1.7+2.);
 float age=slabs[int(cell.x)+3*int(cell.y)];
 if(age>54.)discard;
 vec2 local=fract(cell)-.5;
 float split=abs(local.y-.32*sin(local.x*8.)+br*.09);
 if(age!=0.&&split<.047) {gl_FragColor=vec4(1.,age>0.?.63:.22,.03,1.);return;}
 }
 #endif
vec3 slate=mix(vec3(.085,.069,.112),vec3(.39,.367,.414),tile.r);
 a=slate*(.62+lane*.4)+br*.071+sc*.092;
 a+=vec3(.49,.393,.266)*light*(.34+tile.r*.82+br*.45);
 float ore=clamp(1.48-abs(p.z+21.)*.119,0.,1.)*(1.-smoothstep(-.86,.52,tex.x));
 a+=vec3(.49,.143,.024)*ore*(.17+.59*light+.28*tile.r);
 vec3 reflection=mix(vec3(.44,.49,.59),vec3(1.,.51,.116),smoothstep(.13,.74,ore));
 float glint=texture2D(strokes,p.xz*vec2(.055,.185)).r;
 a=mix(a,reflection*(.36+glint*.79+step(.68,glint)*.61),tile.g);
 a=mix(a,vec3(.276,.268,.318)+.15*tile.r+br*.06,.51*arena);
 a*=.54+.46*lane;
 if(p.z>8.) {
 float district=sin(floor(p.z/256.)*2.7);
 a+=vec3(.11,.033,.004)*smoothstep(.72,.93,abs(tex.x)+br*.16)*smoothstep(8.,14.,p.z);
 a*=vec3(1.+.13*district,1.,1.-.09*district);
 }
 for(int i=0;i<3;i++){
 vec2 rel=p.xz-smith[i].xz;
 a*=1.-.72*(1.-smoothstep(.15,.83,length(rel*vec2(.84,1.))));
 a*=1.-.72*(1.-smoothstep(.28,.65,length(rel-vec2(smith[i].w,0.))));
 }

 vec3 projected=(uBodyM*vec4(p,1.)).xyz;
vec2 depth=texture2D(uBody,projected.xy).rg;
float shade=depth.x*step(depth.y+.002*depth.x,projected.z*depth.x)*(1.-smoothstep(.44,.49,max(abs(projected.x-.5),abs(projected.y-.5))));
a*=mix(vec3(1.),vec3(.32,.33,.48),shade);
 a*=1.-.53*exp(-dot(p-uHero,p-uHero)*3.1);
 }else{
 float up=max(n.y,0.);
 a*=vec3(.61,.65,.79)+.18*up+.079*max(n.x,0.)+br*.44+sc*.23;
 float forge=exp(-abs(p.z+24.)*.21)*exp(-abs(p.x+5.)*.18);
 a+=vec3(1.,.39,.071)*forge*(.21+.53*max(0.,dot(n,normalize(uFurnace-p)))+.55*up);
 float scratch=smoothstep(.72,.79,br+.6);
 a+=scratch*vec3(.12,.107,.094)*(.25+.75*up);
 a+=vec3(.145,.116,.087)*pow(up,5.)*(.46+br);
 a+=vec3(.33,.096,.024)*(fire+.03)*(.085+max(0.,dot(n,normalize(uFurnace-p)))*.55);
 }
 }
 if(m<5.5||m>7.5){
 if(m<.5){
 float mid=smoothstep(12.,37.,d);
 a=mix(max(vec3(.033,.032,.064),a*vec3(.84,.89,1.)-.035),a,mid);
 float kiln=exp(-abs(p.x-14.)*.8-abs(p.y-1.6)*.52)*smoothstep(16.,21.,-p.z)*(1.-smoothstep(34.,39.,-p.z));
 a+=vec3(.83,.19,.018)*kiln;
 }
 float haze=smoothstep(10.,97.,d);
 vec3 fog=mix(vec3(1.,.42,.155),vec3(.72,.79,.92),smoothstep(-12.,10.,p.y));
 a=mix(a,fog,haze*(m>2.5?.46:.73));
 if(m==2.)a=mix(a,c,.71);
 float beamPos=-p.z+.64*p.x-1.42*p.y;
 float shaft=smoothstep(11.,12.,beamPos)*(1.-smoothstep(15.,17.,beamPos))+smoothstep(32.,33.,beamPos)*(1.-smoothstep(38.,39.,beamPos));
 a+=vec3(.17,.18,.23)*shaft*smoothstep(8.,45.,d);
 vec3 hub=vec3(9.,39.,-121.);
 if(d>70.){
 float gap=length((p-hub)*vec3(1.,1.,.52));
 a+=vec3(1.,.45,.12)*exp(-gap*.195);
 a=mix(a,vec3(.71,.79,.9),.29*smoothstep(29.,53.,p.y));
 }
 float hot=(1.-smoothstep(-12.,2.,p.y))*smoothstep(4.,22.,d);
 a=mix(a,vec3(1.,.59,.23),hot*.71);
 if(d>11.&&p.y<14.){
 float hazeStroke=texture2D(strokes,p.xz*.013+p.y*vec2(.007,.009)).r;
 float smoke=smoothstep(.22,.83,hazeStroke)*.28*smoothstep(13.,38.,d)*(1.-smoothstep(-2.,14.,p.y));
 a=mix(a,mix(vec3(1.,.56,.26),vec3(.72,.67,.73),smoothstep(-7.,6.,p.y)),smoke);
 }
 }
 vec3 ray=normalize(p-cameraPosition);
vec3 rear=vec3(-6.,4.,15.)-cameraPosition;
 vec3 cold=ray*clamp(dot(rear,ray),0.,d)-rear;
 a+=vec3(.99,.33,.041)*exp(-dot(cold*vec3(1.,.51,1.),cold*vec3(1.,.51,1.))*.033);
 if(ray.x>.08)for(int j=0;j<3;j++){
 vec3 heat=vec3(14.57,1.59,-22.-6.*float(j))-cameraPosition;
 vec3 offset=ray*clamp(dot(heat,ray),0.,d)-heat;
 a+=vec3(.51,.17,.036)*exp(-dot(offset,offset)*.22);
 }
 vec3 toFire=uFurnace-cameraPosition;
 vec3 near=cameraPosition+ray*clamp(dot(toFire,ray),0.,d);
 vec3 sep=(near-vec3(uFurnace.x,clamp(near.y,-5.,5.2),uFurnace.z))*vec3(1.,1.16,1.);
 a+=vec3(1.,.36,.06)*(.31*exp(-dot(sep,sep)*.082)+.49*exp(-dot(sep,sep)*.74));
 if(ray.z<.1)for(int i=0;i<2;i++){
 vec3 toLamp=vec3(i==0?1.38:8.62,6.08,-52.43)-cameraPosition;
 vec3 diff=ray*clamp(dot(toLamp,ray),0.,d)-toLamp;
 a+=vec3(.61,.235,.034)*exp(-dot(diff,diff)*.71);
 }
 if(d<23.&&p.y<5.){
 for(int i=0;i<3;i++){
 vec4 q=smith[i];vec3 offset=p-q.xyz-vec3(q.w,.91,0.);
 a+=vec3(1.,.42,.09)*exp(-dot(offset,offset)*2.1)*(.48+.39*(1.-step(2.,mod(uTwelve+float(i)*5.,18.))));
 }
 }

 if(p.z>8.){
 float band=sin(p.z*.21+p.x*.47-p.y*.48)+.4*sin(.61*p.z-.36*p.x);
 float glow=max(0.,1.-abs(mod(p.z,16.)-8.)*.14)*exp(-abs(p.y-uHero.y)*.27);
 a+=(vec3(1.,.34,.066)*glow*.23+vec3(.19,.17,.13)*smoothstep(.78,.89,band)*smoothstep(3.,21.,d))*smoothstep(8.,14.,p.z);
 vec3 air=mix(vec3(.92,.44,.23),vec3(.57,.706,.865),smoothstep(-15.,12.,p.y-uHero.y));
 a=mix(a,air,smoothstep(29.,105.,d));
 }
 float border=reach(p);
 if(border>-4.){
 vec2 uvw=p.xz+vec2(.45,-.66)*p.y;
 vec2 v=uvw*.071;
 float hair=texture2D(rake,v).r;
 float split=texture2D(strokes,v*1.7).r;
 float drag=texture2D(rake,v*vec2(.45,.32)+.13).r;
 float wet=border+hair*1.46+drag*1.82+split*.69-1.6;
 if(m<.5)wet+=3.*hair+1.6*drag-1.9;
 if(p.z<-48.&&p.y<8.) wet-=8.*(1.-smoothstep(13.,24.,flood));
 float cut=border>0.&&m<1.5?slice(p.xz+vec2(.23*hair,.27*split)):-10.;
 wet=min(wet,-cut+.19*(split-.6)+.28*(hair-.5));
 vec3 soot=vec3(.058,.055,.086), paper=vec3(1.,.945,.84);
 float grain=(split-.55)*.32;
 float tone=dot(a,vec3(.35,.47,.18));
 float base=.04+smoothstep(.22,.91,tone+grain)*.54;
 if(m>.5&&m<1.5){
 float pool=hair*.5+drag*.42+.21*split;
 base=.94-.89*smoothstep(.43,.58,pool)+grain;
 base*=smoothstep(.045,.26,tone);
 }else{
 base+=.39*smoothstep(14.,65.,d);
 float veil=smoothstep(2.,11.,p.y+hair*3.+grain)*smoothstep(18.,30.,-p.z);
 base=mix(base,1.03-.35*hair*drag-.22*hair+.14*grain,veil);
 if(p.z<-55.)base*=.74;
 base+=(.36*drag+.32*hair)*(1.-smoothstep(3.,6.,p.y))*smoothstep(46.,50.,-p.z);
 if(m>3.5&&m<5.5)base=step(.73,split);
 }
 vec3 ink=mix(soot,paper,clamp(base,0.,1.));
 ink=mix(soot,ink,smoothstep(.04,.42+hair*.5,wet));
 if(cut>-.12&&cut<.09)ink=paper;
 if(cut>0.) a+=vec3(.87,.41,.035)*(.22+exp(-cut*8.)*.99)*split*1.7;
 if(clock>19.4)a+=vec3(1.,.52,.09)*exp(-abs(wet)*2.1)*(.24+hair);
 a=mix(a,ink,smoothstep(-.26,.26,wet));
 }
 gl_FragColor=vec4(a,1.);
 }`,
		side: DoubleSide,
		uniforms,
		vertexShader: `
 attribute vec3 pigment;attribute float mode;
 varying vec3 p,n,c;varying vec2 tex; varying float m;
 uniform float uTwelve;uniform vec4 smith[3];
 void main(){p=position;n=normal;c=pigment;m=mode;tex=uv;
 if(m>11.5){
 int id=int(m)-12;
 vec4 base=vec4(0.,0.,0.,-1.);
if(id<3)base=smith[id];
 vec2 pivot=base.xy+vec2(.34*base.w,1.16);
 float t=mod(uTwelve+float(id)*5.,18.);
 float angle=base.w*1.41*smoothstep(1.,11.,t)*(1.-smoothstep(12.,17.,t));
 mat2 turn=mat2(cos(angle),sin(angle),-sin(angle),cos(angle));
 p.xy=pivot+turn*(p.xy-pivot);n.xy=turn*n.xy;m=0.;
 }
 if(m>4.5&&m<5.5){
 float flick=sin(uTwelve*.67+p.y*2.)+.5*sin(uTwelve*1.6+p.y*3.48);
 p.xz+=vec2(.055*flick,.051*cos(p.y+uTwelve*.6));
 }
 #ifdef USE_INSTANCING
 p=(instanceMatrix*vec4(p,1.)).xyz;n=mat3(instanceMatrix)*normal;
 #endif
 gl_Position=projectionMatrix*viewMatrix*vec4(p,1.);}
 `
	})

	const view = new DataView(file)
	const cursor = {offset: 0}
	function count() {
		const n = view.getUint32(cursor.offset, true)
		cursor.offset += 4
		return n
	}
	const kit = Array.makeBy(17, () => {
		const verts = count()
		const indices = count()
		const instances = count()
		const geom = new BufferGeometry()
		const xyz = new Float32Array(verts * 3)
		const norm = new Int8Array(verts * 3)
		const color = new Uint8Array(verts * 3)
		const uv = new Int16Array(verts * 2)
		const mode = new Uint8Array(verts)
		forRange(0, verts, i => {
			forRange(0, 3, j => {
				xyz[i * 3 + j] = view.getInt16(cursor.offset + 2 * j, true) / 180
				norm[i * 3 + j] = view.getInt8(cursor.offset + 6 + j)
				color[i * 3 + j] = view.getUint8(cursor.offset + 9 + j)
			})
			mode[i] = view.getUint8(cursor.offset + 12)
			uv[2 * i] = view.getInt16(cursor.offset + 13, true)
			uv[Number.increment(2 * i)] = view.getInt16(cursor.offset + 15, true)
			cursor.offset += 18
		})
		geom.setAttribute('position', new BufferAttribute(xyz, 3))
		geom.setAttribute('normal', new BufferAttribute(norm, 3, true))
		geom.setAttribute('pigment', new BufferAttribute(color, 3, true))
		geom.setAttribute('uv', new BufferAttribute(uv, 2, true))
		geom.setAttribute('mode', new BufferAttribute(mode, 1))
		const faces = new Uint32Array(indices)
		forRange(0, indices, i => {
			faces[i] = view.getUint32(cursor.offset + 4 * i, true)
		})
		geom.setIndex(new BufferAttribute(faces, 1))
		cursor.offset += indices * 4

		if (instances > 0) {
			const posts = new InstancedMesh(geom, mat, instances)
			forRange(0, instances, i => {
				const [x = 0, y = 0, z = 0, angle = 0] = new Float32Array(file, cursor.offset, 4)
				posts.setMatrixAt(i, new Matrix4().makeRotationY(angle).setPosition(x, y, z))
				cursor.offset += 16
			})
			return {faces, geom, mesh: posts, xyz}
		}
		return {faces, geom, mesh: new Mesh(geom, mat), xyz}
	})
	// Only the two stationary architectural sets can get between a fighter and the lens.
	const walls = pipe(kit, Array.drop(2), Array.take(2))
	const position = new Float32Array(
		pipe(
			walls,
			Array.map(wall => wall.xyz.length),
			Number.sumAll
		)
	)
	const index = new Uint32Array(
		pipe(
			walls,
			Array.map(wall => wall.faces.length),
			Number.sumAll
		)
	)
	const offset = {indices: 0, vertices: 0}
	for (const wall of walls) {
		position.set(wall.xyz, offset.vertices)
		index.set(
			wall.faces.map(point => point + offset.vertices / 3),
			offset.indices
		)
		offset.vertices += wall.xyz.length
		offset.indices += wall.faces.length
	}
	const meshes = pipe(kit, Array.take(7), Array.map(Struct.get('mesh')))
	// Keep discard off the walls and the distant terrain: the GPU can reject hidden fragments before shading.
	const cracked = new ShaderMaterial({
		defines: {SLABS: 1},
		fragmentShader: mat.fragmentShader,
		side: DoubleSide,
		uniforms,
		vertexShader: mat.vertexShader
	})
	const first = meshes[0]
	if (Predicate.isNotUndefined(first)) first.material = cracked
	const deck = new Mesh(causeway(land), mat)
	const spans = districts(land, Array.map(kit, Struct.get('geom')), mat)
	const sky = new ShaderMaterial({
		depthWrite: false,
		fragmentShader: `${field} uniform sampler2D rake,vault;varying vec3 dir; void main(){
 vec3 ray=normalize(dir);
 vec3 col=texture2D(vault,vec2(.5+ray.x*.54+.16*ray.z,.28+ray.y*.76+.22*ray.z)).rgb;
 float cut=ray.x-.58*ray.y;
 col+=vec3(.41,.4,.32)*exp(-abs(cut+.19)*5.);
 col=mix(col,vec3(.79,.88,1.),.29)+.046;
 float brush=texture2D(rake,ray.xy*1.6).r;
 col=mix(col,vec3(1.,.945,.84)-.14*brush,smoothstep(2.,5.,flood-7.+ray.x*10.+brush*4.));
 gl_FragColor=vec4(col,1.);}`,
		side: BackSide,
		uniforms,
		vertexShader: `varying vec3 dir; void main(){dir=position; gl_Position=(projectionMatrix*viewMatrix*vec4(cameraPosition+position,1.)).xyww;}`
	})
	const dome = new Mesh(new SphereGeometry(340, 32, 16), sky)
	dome.renderOrder = 5
	dome.frustumCulled = false
	// The foreground masks most of the factories. Draw it before the vista.
	for (const mesh of meshes) mesh.renderOrder = mesh === meshes[4] || mesh === meshes[5] ? 3 : 1
	deck.renderOrder = 1
	const spectres = [spirit({hand: false}), spirit({hand: true}), spray()]
	const scene = [dome, deck, ...meshes, ...spectres, ...Array.flatMap(spans.sections, Struct.get('meshes'))]
	mat.addEventListener('dispose', () => {
		cracked.dispose()
		Array.forEach(kit, part => {
			part.geom.dispose()
		})
		Array.forEach(spans.sections, section => {
			Array.forEach(section.meshes, mesh => {
				mesh.dispose()
			})
		})
		Array.forEach(spectres, mesh => {
			mesh.geometry.dispose()
			mesh.material.dispose()
		})
		sky.dispose()
		dome.geometry.dispose()
		deck.geometry.dispose()
		uniforms.strokes.value.dispose()
		uniforms.paving.value.dispose()
		uniforms.vault.value.dispose()
		uniforms.rake.value.dispose()
	})
	return {
		material: mat,
		meshes: scene,

		show: (z: number) => {
			for (const mesh of meshes) mesh.visible = z < 114
			for (const mesh of spectres) mesh.visible = tide.flood.value > -3
			for (const section of spans.sections) {
				const isVisible = Math.abs(z - section.z - 32) < 136
				for (const mesh of section.meshes) mesh.visible = isVisible
			}
		},
		solids: {index, position}
	}
}
