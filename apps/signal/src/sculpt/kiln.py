# blender -b -t 4 --python kiln.py
import bpy as b,json,math,os
from math import sin,cos,pi
from mathutils import Vector,Matrix,Euler
b.ops.wm.read_factory_settings(use_empty=True)
sc=b.context.scene; sc.render.fps=30
out=os.path.dirname(__file__)
def empty(name,parent=None):
 o=b.data.objects.new(name,None);sc.collection.objects.link(o);o.parent=parent;o.empty_display_size=.08;return o
root=empty('Kiln • world Y up');root.rotation_euler.x=pi/2
bones=[empty(n,root) for n in ('Apron','Fire chest','Mask','Shear','Mantle','Tabard','L thigh','L shin','L shoe','L shoulder','L wrist','L fist','R thigh','R shin','R shoe','R shoulder','R wrist','R fist')]
colors=['1a1424','563844','ba6137','eeb265','ff6d11','ffe4ae','74303c','d0c0ab','ffce65']
mats=[]
for i,c in enumerate(colors):
 m=b.data.materials.new(str(i));m.diffuse_color=tuple(int(c[j:j+2],16)/255 for j in (0,2,4))+(1,);mats.append(m)
parts=[]
def piece(k,c,v,f,name='plate'):
 mesh=b.data.meshes.new(name);mesh.from_pydata(v,[],f);mesh.update()
 ob=b.data.objects.new(name,mesh);sc.collection.objects.link(ob);ob.parent=bones[k];mesh.materials.append(mats[c])
 parts.append((k,c,ob))
def loft(k,c,rings,n=10,x=0,z=0):
 v=[];f=[]
 for j,r in enumerate(rings):
  y,w,d,*p=r
  for i in range(n):
   a=2*pi*(i+.5)/n;v.append((x+w*sin(a),y,z+d*cos(a)+(p[0] if p else 0)))
   if j:
    a=(j-1)*n+i;u=(j-1)*n+(i+1)%n;f.append([a,u,u+n,a+n])
 f.extend([list(reversed(range(n))),list(range(len(v)-n,len(v)))])
 piece(k,c,v,f)
def strip(k,c,xy,z,d,name='fillet'):
 n=len(xy);v=[(x,y,h) for h in (z-d,z+d) for x,y in xy];f=[list(range(n)),list(reversed(range(n,2*n)))]
 for i in range(n):
  a=(i+1)%n;f.append([i,a,n+a,n+i])
 piece(k,c,v,f,name)
def band(k,c,y,w,d,h=.04,x=0,z=0,n=12):loft(k,c,[(y,w,d),(y+h,w,d)],n,x,z)
# The marrow collector. An emaciated rib cage carrying a broken wheel
# of shell, one long naked arm, and a hooked jaw taken from the wheel.
loft(0,0,[(-.29,.44,.33),(.04,.37,.31),(.26,.26,.23)])
band(0,2,.02,.395,.338,.065)
for i in range(13):
 a=i*2*pi/13; h=.34+.32*(.5+.5*sin(i*12.61+1.1))
 x=sin(a)*.38;z=cos(a)*.31
 strip(0,[6,1,0,6][i%4],[(x-.13,.055),(x+.124,.01),(x+.09+sin(a)*.12,-h*.78),(x-.03+sin(a)*.19,-h)],z,.05,'shredded hide')
loft(1,0,[(-.11,.28,.249),(.24,.286,.22),(.54,.51,.363),(.85,.646,.44,-.06),(1.08,.46,.398,-.134),(1.2,.18,.27,-.23)],13)
for i in range(6):
 y=.115+i*.148
 loft(1,1,[(y,.074,.108),(y+.105,.121,.133),(y+.137,.052,.084)],7,0,-.268-.06*i)
for s in [-1,1]:
 for j in range(5):
  y=.12+j*.132;w=.33+.059*j
  strip(1,7,[(s*.038,y+.01),(s*.23,y+.067),(s*w,y+.26),(s*w,y+.351),(s*.217,y+.139)],.236+.024*j,.041,'rib')
  strip(1,6,[(s*.011,y-.026),(s*.163,y+.025),(s*.101,y+.061)],.309+.022*j,.025)
# The back has a spine of bright exposed joints; its rotation reads even
# from behind, where the hunting eye disappears entirely.
for j in range(7):
 y=.161+.132*j
 loft(1,7,[(y,.067,.05),(y+.072,.136,.123),(y+.11,.099,.063)],7,0,-.268-.051*j)
 for side in (-1,1):
  x=side*(.21+.047*j)
  strip(1,2,[(0,y),(x,y+.068),(x*1.08,y+.175),(x*.77,y+.109)],-.231-.041*j,.048)
# A single scalloped fossil growing through one shoulder
for i in range(11):
 a=-.89+i*.239
 x=.49+.47*sin(a);y=.77+.41*cos(a)
 dx=sin(a)*(.44+.26*sin(2.2*a+1)+.138*cos(i*3));dy=cos(a)*(.41+.47*cos(a)+.21*cos(i*2.7))
 strip(1,1 if i%2 else 0,[(x-.25,y-.34),(x+.206,y-.39),(x+.167+dx*.61,y+dy*.45),(x+dx,y+dy),(x-.16+dx*.56,y+dy*.47)],-.335+i*.023,.115,'charred fan')
 strip(1,7,[(x,y-.19),(x+.057+dx*.53,y+dy*.35),(x+dx,y+dy),(x-.032+dx*.42,y+dy*.38)],-.195+i*.023,.026,'splinter')
loft(1,1,[(.45,.29,.26),(.76,.44,.405),(1.01,.341,.375),(1.19,.166,.22)],11,.624)
for i in range(6):
 x=.372+i*.084
 strip(1,2,[(x-.04,.88),(x+.045,.923),(x+.067,.567),(x-.025,.341-.125*sin(i))],.36-.018*abs(i-3),.038)
# Bone-white avian skull suspended below its shoulders. A black hollow and a single ember eye.
loft(2,7,[(-.599,.026,.067,.31),(-.28,.151,.22,.189),(-.081,.256,.256,.106),(.111,.299,.289),(.307,.205,.28,-.091),(.4,.046,.09,-.26)],11)
for s in [-1,1]:
 strip(2,0,[(s*.017,.011),(s*.256,.13),(s*.223,-.09),(s*.086,-.191)],.315,.039,'empty socket')
 strip(2,7,[(s*.025,.026),(s*.31,.219),(s*.201,.031)],.352,.027)
 strip(2,1,[(s*.056,-.231),(s*.127,-.12),(s*.025,-.436)],.391,.012)
 for i in range(3):
  x=s*(.157+.052*i)
  strip(2,7,[(x,-.069),(x+s*.084,-.014),(x+s*.082,-.47+i*.081)],.183,.03)
strip(2,4,[(.091,-.063),(.186,.013),(.148,-.078),(.091,-.11)],.368,.018,'ember')
# Hollow reaping hook, segments of a crescent with a honed inner lip.
loft(3,0,[(-.89,.044,.044),(-.59,.069,.069),(.83,.046,.046),(.96,.103,.071)],8)
for y in [-.91,-.77,-.44,-.357,.156,.52,.76,.841]:band(3,2,y,.078,.078,.042,n=8)
lip=[(.031,.64),(.147,.916),(.156,1.151),(.082,1.398),(-.067,1.624),(-.337,1.808),(-.633,1.866)]
for i,((x,y),(u,v)) in enumerate(zip(lip,lip[1:])):
 a=i*.26;d=.235+.083*sin(i*.86)
 l=x-cos(a)*d;m=y-sin(a)*d
 r=u-cos(a+.26)*d;q=v-sin(a+.26)*d
 if i==5:r=u;q=v
 strip(3,1,[(x,y),(u,v),(r,q),(l,m)],0,.064)
 strip(3,7,[(x,y),(u,v),(u*.73+r*.27,v*.73+q*.27),(x*.73+l*.27,y*.73+m*.27)],0,.068,'lip')
 if i<4:strip(3,2,[(l,m),(l-.17,m-.076),(r,q),(r+.053,q+.031)],0,.051)
for s,k in [(1,6),(-1,12)]:
 loft(k,0,[(0,.176,.187),(.49,.217,.177),(.79,.136,.152),(.94,.128,.145)],9)
 loft(k+1,1,[(0,.144,.158),(.16,.18,.148),(.6,.089,.092),(.92,.088,.091)],8)
 strip(k+1,7,[(-.113,.065),(0,-.14),(.123,.091),(.014,.696)],.132,.041)
 loft(k+2,0,[(.01,.18,.27,.11),(.14,.155,.254,.096),(.233,.117,.127)],8)
 for j in [-1,0,1]:
  x=j*.101;strip(k+2,7,[(x-.064,.124),(x+.057,.136),(x+.074,.013),(x-.035,.013)],.31-j*j*.05,.094)
 loft(k+3,0,[(0,.199,.18),(.4,.121,.123),(.79,.083,.086),(.91,.123,.114)],9)
 loft(k+4,1,[(0,.117,.119),(.2,.166,.17),(.57,.104,.096),(.904,.081,.083)],8)
 for j in range(3):
  x=(j-1)*.063;strip(k+4,7,[(x-.032,.11),(x+.038,.02),(x+.018,.72-j*.083)],.133,.021)
 band(k+4,2,.761,.116,.111,.091,n=8)
 loft(k+5,0,[(-.14,.083,.102),(-.047,.138,.136),(.131,.114,.111)],8)
 for i in range(3):band(k+5,7,-.101+i*.072,.143,.135,.034,n=7)
def control(name,parent=root,at=(0,0,0)):
 o=empty(name,parent);o.location=at;return o
def follow(k,start):
 c=bones[k].constraints.new('COPY_TRANSFORMS');c.target=start
def key(o,t,p,r=(0,0,0)):
 o.location=p;o.rotation_mode='YXZ';o.rotation_euler=r
 for field in ('location','rotation_euler'):o.keyframe_insert(field,frame=t)
hip=bones[0];body=bones[1];head=control('gaze',body,(0,1.136,.14));follow(2,head)
arc=control('blade path');blade=control('wrist',arc);follow(3,blade)
elbows=[];knees=[]
for s,k in [(1,6),(-1,12)]:
 knee=control('knee');knees.append(knee);foot=bones[k+2];foot.location=(s*.494,0,-s*.287);foot.rotation_euler.y=s*.28
 elbow=control('elbow');elbows.append(elbow)
 hand=control('grip',blade,(0,.014 if s==1 else -.263,0));follow(k+5,hand)
# frame, load, sink, lean, hip turn, rib turn, arc, hand height, reach, blade pitch, blade yaw
rest=(0,0,.05,0,0,.37,1.43,.864,.74,-.84)
clips={
'idle':[(0,*rest),(25,.054,.041,.107,.041,.09,.392,1.382,.816,.81,-.79),(50,*rest)],
'sweep':[(0,*rest),(11,.14,.139,-.04,.28,.64,1.13,1.71,.86,.776,.31),(23,.19,.195,.035,.43,.91,1.63,2.01,.92,1.01,.61),(27,.094,.084,.144,.22,.71,1.57,1.83,.98,1.22,.39),(30,.026,.076,.19,.072,.46,1.38,1.603,1,1.47,.24),(33,-.073,.125,.246,-.16,.084,.75,1.367,1.073,1.65,.084),(36,-.17,.179,.28,-.38,-.55,-.17,1.193,1.033,1.74,-.176),(40,-.18,.19,.218,-.57,-1.08,-1.44,1.03,.89,1.92,-.61),(43,-.151,.157,.17,-.41,-.92,-1.54,1.12,.875,1.872,-.75),(48,-.13,.14,.16,-.285,-.64,-.91,1.19,.94,1.586,-.79),(55,*rest)],
'red':[(0,*rest),(9,-.08,.23,.27,-.23,-.33,-.07,1.26,.89,1.17,-.41),(19,.085,.028,-.176,.3,.67,1.13,2.51,.624,.12,.19),(25,.183,-.038,-.18,.48,.98,1.56,2.67,.67,.38,.81),(30,.14,.105,.173,.18,.81,1.47,2.14,.873,1.51,.64),(33,.02,.218,.26,-.1,.12,.74,1.587,.956,1.89,.39),(36,-.149,.292,.41,-.36,-.59,-.06,.921,1.14,1.912,-.064),(41,-.208,.279,.39,-.61,-1.1,-1.564,.72,.916,1.891,-.71),(46,-.162,.24,.307,-.47,-.776,-1.04,.814,.95,1.918,-.64),(55,*rest)],
'reel':[(0,*rest),(5,-.145,.128,-.345,-.272,-.48,-.8,1.86,.951,.728,-.713),(12,-.14,.285,.23,-.28,-.474,-1.15,.948,.81,1.95,-.22),(23,-.026,.23,.32,-.04,-.23,-.84,.858,.851,2.01,-.28),(32,*rest)],
'fall':[(0,*rest),(6,-.13,.3,-.36,.15,.4,.89,1.38,1,1.85,.35),(16,-.19,.769,.441,-.07,-.45,-.76,.428,1.042,1.743,-.73),(22,-.23,1.06,1.235,-.34,-.53,-1.32,.196,1.04,1.61,-.67),(30,-.24,1.17,1.432,-.34,-.53,-1.39,.139,1.19,1.61,-.84)]}
clips['draw']=[(0,*rest),(8,-.091,.162,.13,-.165,-.329,-.164,1.27,.85,1.16,-.87),(18,.106,.017,-.057,.37,.756,1.18,2.24,.856,.43,.661),(24,.171,-.052,-.15,.42,.911,1.42,2.55,.677,.38,.77),(30,.158,.066,.059,.245,.78,1.34,2.061,.885,1.342,.624),(33,.023,.174,.26,-.006,.17,.685,1.56,1.03,1.82,.33),(36,-.09,.216,.33,-.33,-.52,-.126,1.201,1.116,1.889,-.106),(40,-.2,.309,.41,-.39,-.93,-1.082,.783,.931,1.88,-.92),(45,-.17,.239,.21,-.37,-.81,-1.21,.809,.855,1.791,-.96),(55,*rest)]
# The far return rakes the rear approach, with a second low shoulder behind the cut.
clips['red']=[*clips['red'][:4],(30,.13,.149,.12,.43,1.177,2.215,1.904,.978,1.64,.946),(33,.039,.192,.214,.118,.582,1.092,1.43,1.034,1.851,.357),(36,-.171,.244,.326,-.27,-.517,-.203,1.151,1.164,1.79,-.205),(39,-.22,.316,.301,-.65,-1.051,-1.44,.991,.993,1.813,-.77),(42,-.19,.281,.123,-.79,-1.421,-2.131,1.09,.899,1.557,-1.17),(48,-.173,.207,.071,-.492,-.914,-1.125,1.291,.874,1.198,-.82),(55,*rest)]
# The last cast: the collector draws the barb across its belly, then
# sails back, opens the ribs and rips upwards from its blind side.
clips['snatch']=[(0,*rest),(8,-.091,.204,.31,-.17,-.41,-.49,1.14,.91,1.23,-.81),(14,-.143,.161,.267,-.35,-.68,-1.024,1.12,.91,1.554,-.69),(19,-.18,.05,.22,-.46,-1.01,-1.67,1.24,.863,1.76,-.81),(24,-.161,.141,.184,-.47,-1.15,-1.83,1.061,.879,1.71,-.62),(30,-.063,.231,.26,-.22,-.68,-1.38,1.212,1.03,1.72,-.44),(33,.076,.187,.242,.112,-.16,-.71,1.216,1.053,1.711,-.25),(36,.127,.118,.15,.329,.51,.133,1.321,1.146,1.56,.177),(40,.163,.049,-.08,.54,.97,1.317,1.984,.967,1.19,.47),(44,.128,.09,-.154,.46,.88,1.53,2.284,.87,.96,.8),(49,.104,.052,.041,.19,.56,1.08,1.97,.78,.834,.315),(55,*rest)]
ranges={}
for i,(name,keys) in enumerate(clips.items()):
 start=i*70+1;ranges[name]=(start,keys[-1][0]);sc.timeline_markers.new(name,frame=start)
 for frame,load,sink,lean,pivot,turn,yaw,h,reach,pitch,twist in keys:
  t=start+frame
  key(hip,t,(load,1.45-sink,-.07+lean*.35),(lean*.45,pivot,load*.35))
  key(body,t,(load,1.47-sink,-.07+lean*.35),(lean,turn,-load*.62))
  key(head,t,(-.16,.956,.385),(.123-lean*.46,-turn*.61,load*.38))
  key(arc,t,(0,h,0),(0,yaw,0));key(blade,t,(0,0,reach),(pitch,twist,0))
  for j,side in enumerate([1,-1]):
   key(knees[j],t,(side*(.446+sink*.24)+load*.46,.796-sink*.48,-side*.126+.237+sink*.65))
   key(elbows[j],t,(side*.71*cos(turn)+.457*sin(yaw)+load,(1.86-sink+h)*.5-.22,.413*cos(yaw)-side*.416*sin(turn)+.13))
   foot=bones[8+6*j]
   leap=name in ('draw','red','sweep','snatch')
   tuck={18:.41,19:.47,23:.09,24:.028,25:0}.get(frame,0) if leap else 0
   key(foot,t,(side*.494,tuck*(1.15 if side>0 else .44),-side*.287+tuck*side*.48),(tuck*.65,side*.28,0))
# Bake rigid links with a two-link solution at each Blender frame. The hand
# follows the shaft, the feet follow the take, the pole controls choose bends.
def links(i,origin,end,pole,length):
 d=end-origin
 axis=d.normalized()
 u=pole-origin; perp=(u-axis*u.dot(axis)).normalized()
 elbow=(origin+end)*.5+perp*math.sqrt(max(0,length**2-d.length_squared/4))
 if d.length>length*2+.002:raise ValueError((i,d.length))
 for j,a,z in [(i,origin,elbow),(i+1,elbow,end)]:
  o=bones[j];o.location=a;o.rotation_mode='QUATERNION'
  o.rotation_quaternion=(z-a).to_track_quat('Y','Z')
  for field in ('location','rotation_quaternion'):o.keyframe_insert(field,frame=t)
for name,(start,last) in ranges.items():
 for t in range(start,start+last+1):
  sc.frame_set(t);inv=root.matrix_world.inverted()
  def point(o,v=(0,0,0)):return (inv@o.matrix_world)@Vector(v)
  for j,(side,k) in enumerate([(1,6),(-1,12)]):
   links(k,point(hip,(side*.227,0,0)),point(bones[k+2],(0,.184,0)),point(knees[j]),.856)
   links(k+3,point(body,(side*.55,.715,0)),point(bones[k+5]),point(elbows[j]),.934)
sc.frame_end=476;sc.frame_set(1)
data={}
for name,(start,last) in ranges.items():
 frames=[]
 for t in range(start,start+last+1):
  sc.frame_set(t);inv=root.matrix_world.inverted()
  frames.append([round(v,5) for bone in bones for row in list(inv@bone.matrix_world)[:3] for v in row])
 data[name]=frames
faces=[]
for k,c,o in parts:
 for f in o.data.polygons:faces.append([k,c,[[round(q,4) for q in o.data.vertices[i].co] for i in f.vertices]])
print(len(faces),sum(len(f[2]) for f in faces))
# The Doorman. The gate and chain lengths are in the same frame used by the
# hands at runtime. The two masks turn separately as the lock comes apart.
root=empty('Doorman'); root.rotation_euler.x=pi/2
bones=[empty(n,root) for n in ('Pelvis','Yoke','Visor','Door','Apron','Kiln jaw','L thigh','L shin','L shoe','L shoulder','L wrist','L fist','R thigh','R shin','R shoe','R shoulder','R wrist','R fist')+tuple('Link '+str(i) for i in range(8))]
parts=[]
iron,brass,lacquer,hot,void,edge,cinder=range(7)
def plate(k,c,x,y,z,w,h,d):
 strip(k,c,[(x-w/2,y-h/2),(x+w/2,y-h/2),(x+w/2,y+h/2),(x-w/2,y+h/2)],z,d/2)
# Hammered gate with split-chevron inlay, copper corners and a burning seam.
plate(3,iron,0,0,0,1.66,2.4,.28)
for s in (-1,1):
 plate(3,brass,0,s*1.215,0,1.74,.117,.354)
 plate(3,brass,s*.78,0,0,.115,2.36,.41)
 plate(3,void,s*.366,0,.144,.643,2.31,.06)
 plate(3,lacquer,s*.366,0,.18,.566,2.22,.025)
 plate(3,brass,s*.46,0,-.335,.11,.73,.11)
 for y in (-.88,-.36,.16,.68):
  strip(3,brass,[(s*.055,y+.1),(s*.65,y+.42),(s*.65,y+.28),(s*.055,y-.08)],.207,.025)
  strip(3,edge,[(s*.064,y+.1),(s*.65,y+.42),(s*.65,y+.39),(s*.064,y+.05)],.239,.012)
  plate(3,hot,s*.78,y,.216,.063,.071,.047)
plate(3,hot,0,0,.205,.048,2.38,.05)
for r,c,z in [(.42,iron,.25),(.35,brass,.28),(.26,void,.31),(.14,hot,.34)]:
 strip(3,c,[(-r,0),(0,1.26*r),(r,0),(0,-1.26*r)],z,.026)
# Iron gorget, bars of exposed furnace, and a second mouth inside the bell.
loft(0,void,[(-.29,.58,.379),(.32,.43,.34)])
loft(1,iron,[(-.06,.47,.38),(.63,.661,.519),(.91,.814,.47),(1.19,.343,.36)])
for j in range(4):
 y=.27+j*.192;band(1,brass,y,.636+.051*j,.512,.06)
loft(2,void,[(-.36,.27,.25),(.04,.44,.348),(.36,.34,.27),(.57,.08,.08)])
for s in (-1,1):
 strip(2,brass,[(0,.457),(.37*s,.33),(.44*s,.014),(.302*s,-.41),(.145*s,-.27),(.2*s,.1),(0,.2)],.255,.09)
 strip(2,hot,[(.041*s,.091),(.299*s,.17),(.131*s,.004)],.36,.022)
 strip(2,edge,[(.22*s,.25),(.45*s,.53),(.43*s,.07)],.21,.06)
 strip(5,cinder,[(s*.034,.14),(s*.39,.27),(s*.238,-.261),(s*.097,-.348)],.041,.16)
 for i in (1,2,3):plate(5,hot,s*i*.054,-.153,.214,.029,.16,.041)
 for j in range(3):
  x=s*(.11+.18*j)
  strip(4,[lacquer,cinder,iron][j],[(x-.13,.11),(x+.13,.11),(x+.186,-.58),(x,-.816+.11*j),(x-.159,-.52)],.37,.063)
for s,k in [(1,6),(-1,12)]:
 for j in (k,k+1,k+3,k+4):
  r=.252 if j in (k,k+3) else .21
  loft(j,iron,[(-.036,r,r),(.39,r*1.18,r*1.18),(.94,r*.82,r*.82),(1.08,r*.69,r*.69)],8)
  band(j,brass,.38,r*1.24,r*1.24,.081,n=8)
  band(j,cinder,.72,r*1.07,r*1.07,.181,n=8)
 loft(k+3,brass,[(-.26,.209,.191),(-.084,.385,.386),(.22,.359,.363),(.36,.326,.34)],9)
 plate(k+2,iron,0,.125,.095,.481,.26,.687)
 plate(k+2,brass,0,.2,.365,.476,.09,.16)
 plate(k+5,iron,0,0,0,.325,.351,.291)
 for i in (-1,0,1):plate(k+5,brass,.061*s,i*.096,.108,.201,.077,.102)
for k in range(18,26):
 plate(k,iron,0,.5,0,.123,.93,.12)
 plate(k,brass,0,.375,0,.149,.3,.144)
# Author the gate's attack endpoints here. The runtime retimes these keys
# against the warning and resolves elbows, toes and chain links after turning.
high=([-.25,3.54,1.19],[.1,1.31,1.19],-.23,0)
flat=([-.68,1.15,1.19],[.68,.94,1.21],1.55,1.58)
press=([-.19,1.73,1.12],[.03,1.51,1.46],.16,0)
takes=dict(arm=flat,crush=([.6,3.79,1.14],high[1],.82,0),drop=([0,2.4,1.18],high[1],0,0),
 hook=press,jab=press,late=(high[0],high[1],-.72,0),shove=press,slam=high,
 slide=([.36,1.51,1.12],[0,1.34,2.13],.16,0),sweep=flat)
door=bones[3]
scores={}
for i,(name,(lift,land,roll,turn)) in enumerate(takes.items()):
 keys=[]
 for j,(p,angle) in enumerate(((lift,roll),(land,turn))):
  t=i*40+j*16+1
  door.location=p;door.rotation_euler.z=angle
  for field in ('location','rotation_euler'):door.keyframe_insert(field,frame=t)
  sc.frame_set(t)
  keys.append([round(x,4) for x in (*door.location,door.rotation_euler.z)])
 scores[name]=keys
gate=[]
for k,c,o in parts:
 for f in o.data.polygons:gate.append([k,c,[[round(q,4) for q in o.data.vertices[i].co] for i in f.vertices]])
print(len(gate),sum(len(f[2]) for f in gate))
json.dump(dict(takes=data,faces=faces,gate=gate,scores=scores),open(os.path.join(out,'../people/kiln.json'),'w'),separators=(',',':'))
