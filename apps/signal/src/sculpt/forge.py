import bpy,math,random,os,struct,json,zlib
from mathutils import Vector as V,Matrix as M,Quaternion as Q
from math import sin,cos,pi,radians as d,sqrt
random.seed(43)
R=random.random
bpy.ops.wm.read_factory_settings(use_empty=True)
O=V((0,0,0));X=V((1,0,0));Y=V((0,1,0));Z=V((0,0,1))
def rot(a,axis='Z'):return M.Rotation(d(a),4,axis)
def tr(p):return M.Translation(p)
def frame(p,v,ref=Y):
 z=v.normalized();x=ref.cross(z).normalized();y=z.cross(x)
 return tr(p)@M((x,y,z)).transposed().to_4x4()
pal=dict(ink='070611 100b1b 201227 402039 68354d 99516a be7486',sea='060916 0a1520 102633 1d3d47 345860 587777 96a098',rock='170e19 38232b 563134 885344 b37856 e1aa77 ffe0a2',gold='30151b 74341e a95629 e68c39 ffc262 ffe09b fff8d8',bone='22151e 563634 885542 ba825e e9b47d ffdda0 fff6ce',ice='083c51 058cab 12e8ff 92ffff ffffff ffffff ffffff',blade='1a1122 462937 805058 af7869 d4987f ffc899 fff2cc')
def color(c):
 if isinstance(c,str):return bytes.fromhex(c)
 a,b=c;return bytes.fromhex(pal[a].split()[max(0,min(6,int(b)))])
parts={};bone='body'
def face(ps,c,b=None):
 ps=list(map(V,ps));bs=b or [bone]*len(ps)
 for i in range(2,len(ps)):
  for j in (0,i-1,i):
   weights=bs[j] if type(bs[j])==list else [(bs[j],1.)]
   for tag,w in weights:parts.setdefault(tag,[])
   verts.append((ps[j],color(c),weights))
verts=[];liquid=set()
def line(ps,w,c,axis=X):
 for i,(p,q) in enumerate(zip(ps,ps[1:])):
  a=w*(1-i/len(ps));e=w*(1-(i+1)/len(ps))
  face([V(p)-axis*a,V(p)+axis*a,V(q)+axis*e,V(q)-axis*e],c)
def panel(a,b,e,f,c,s=0):
 a,b,e,f=map(V,(a,b,e,f));m,k=c
 face([a,b,e,f],c)
 if s:
  n=(b-a).cross(f-a).normalized()*.00075
  def pt(u,v):return a.lerp(b,u).lerp(f.lerp(e,u),v)+n
  for i in range(s):
   u=R()*.83;v=R()*.65
   face([pt(u,v),pt(u+R()*.17,v+R()*.1),pt(u+R()*.16,v+.34*R())],(m,k+random.choice([-1,1])))
def paint(ps,cs,bs=None):
 for i in range(2,len(ps)):
  for k in (0,i-1,i):
   weights=bs[k] if bs else [(bone,1.)]
   for tag,w in weights:parts.setdefault(tag,[])
   verts.append((V(ps[k]),cs[k],weights))
def tint(m,k):
 k=max(.001,min(5.999,k));u=k-int(k)
 return bytes(round(a+(b-a)*u) for a,b in zip(color((m,k)),color((m,k+1))))
def loft(rows,m='ink',n=12,base=0,T=M.Identity(4),detail=0):
 n=max(n,16 if detail else 12)
 rings=[]
 for row in rows:
  z,w,h,*off=row;x,y,tilt=(off+[0]*3)[:3]
  rings.append([T@V((x+w*sin(t),y-h*cos(t),z+tilt*cos(t))) for t in [(i-.5)*2*pi/n for i in range(n)]])
 for j,(a,b) in enumerate(zip(rings,rings[1:])):
  def light(i,v):
   t=(i-.5)*2*pi/n
   level=base+1.6+1.52*cos(t+.91)+.48*cos(3*t-.2)+.55*v+.2*sin(t*5+j*.7)
   return tint(m,level+(.56 if rows[j+1][1]<rows[j][1] else 0))
  for i in range(n):
   ps=[a[i-1],a[i],b[i],b[i-1]]
   paint(ps,[light(i-1,0),light(i,0),light(i,1),light(i-1,1)])
   if detail:
    A,B,C,D=ps;normal=(B-A).cross(D-A).normalized()*.001
    def at(u,v):return A.lerp(B,u).lerp(D.lerp(C,u),v)+normal
    for _ in range(2):
     x=R()*.7;y=R()*.6
     face([at(x,y),at(x+.14,y+.05),at(x+.32,y+.4)],light(i,1.8 if R()<.6 else -1).hex())
 for a in (rings[0],rings[-1]):face(a,(m,base+2))
def spiral(T,w,h,c):
 line([T@V((x*w,0,z*h)) for x,z in [(-1,-1),(-1,1),(1,1),(1,-.48),(-.32,-.48),(-.32,.36),(.45,.36)]],w*.17,c,T.to_3x3()@X)
 for a,b,z in [(-1,1,1),(-.32,1,-.48),(-.32,.45,.36)]:face([T@V((x*w,0,(z+i)*h)) for x,i in [(a,-.1),(b,-.1),(b,.1),(a,.1)]],c)
loft([(-.105,.171,.132),(.08,.19,.15),(.22,.172,.143),(.38,.268,.166),(.47,.315,.161),(.538,.289,.147),(.594,.156,.105)],n=22,base=-1.52)
def wisp(path,width,side=X):
 first=len(verts)
 # ink in successive pooling, body and dry brush strokes
 for j,(widthScale,key) in enumerate([(1,1.5),(.8,2.4),(.42,3.8),(.11,4.7)]):
  edges=[]
  for i,p in enumerate(path):
   t=i/(len(path)-1);w=width*widthScale*(.14+.92*sin(pi*t)**.64)*(1+.3*sin(t*13))
   a=V(p)+side*(j*.004)-Y*(j*.0018)
   edges.append((a-side*w,a+side*w))
  for i,(l,r) in enumerate(zip(edges,edges[1:])):
   c0=tint('ink',key+.54*sin(i*.36))
   paint([l[0],l[1],r[1],r[0]],[c0,tint('ink',key-.9),tint('ink',key-.86),c0])
 liquid.update(range(first,len(verts)))
for s in [-1,1]:
 for j in range(3):
  wisp([(s*(.058*j+.036+.056*sin(i*.33+j+s*.84)+.028*sin(i*.52+j+s)), -.181+.009*j, .531-i*.025) for i in range(26+2*j)],.031)
 wisp([(s*.11*cos(i*.165+s*.64),-.184-.01*sin(i*.25),.444-.009*i+.046*sin(i*.26)) for i in range(45)],.029)
 for j in range(2):
  wisp([(s*(.178+.05*j+.032*sin(i*.42+j)), -.093+.039*sin(i*.21), .444-i*.027) for i in range(26)],.021)
# cowl: folded V-shaped layers, raised beak
for j in range(4):
 n=36
 def rim(i,r):
  t=i*2*pi/n;v=abs(cos(t));w=.393-.055*j-.036*r
  return V((w*sin(t),-(.246-.019*j-.016*r)*cos(t),.505+.033*j+.058*r-(.111-.018*j)*v**5+.015*sin(3*t+j)))
 for i in range(n):
  a,b,e,f=rim(i,0),rim(i+1,0),rim(i+1,1),rim(i,1)
  panel(a,b,e,f,('sea',1+R()+j*.44+cos(i*.18+1)),3)
  face([a,b,b.lerp(e,.21),a.lerp(f,.13)],('sea',3+R()*2))
for s in [-1,1]:
 # thick swept carved mantle, inlaid key
 def cap(u,v,height=0):
  t=u*2.35;return V((s*(.108+v*.326-.046*(1-cos(t))),(.213+.033*v)*sin(t),.599-.094*v*v-.121*(1-cos(t))+.052*sin(v*pi)+height))
 def value(u,v):
  return tint('sea',2.94-.52*s+1.18*cos(u*3.4+.34)+.5*sin(6*v+u*5)-.68*v)
 for j in range(12):
  for i in range(-18,18):
   u=i/18;v=j/12;U=u+1/18;W=v+1/12
   ps=[cap(u,v),cap(U,v),cap(U,W),cap(u,W)]
   paint(ps,[value(u,v),value(U,v),value(U,W),value(u,W)])
   if j==11:
    face([cap(u,1),cap(U,1),cap(U,1,-.027),cap(u,1,-.027)],('rock',2.6+cos(u*3)))
    face([cap(u,.947,.003),cap(U,.947,.003),cap(U,1,.003),cap(u,1,.003)],('gold',4.6-.41*s+cos(u*4)))
 for front in [-1,1]:
  def at(u,v):return cap(front*(.53+.205*u),.553+.247*v,.011)
  path=[(-1,-1),(-1,1),(1,1),(1,-1),(-.32,-1),(-.32,.37),(.34,.37),(.34,-.32)]
  for (x,y),(a,b) in zip(path,path[1:]):
   for q in range(7):
    u=x+(a-x)*q/7;v=y+(b-y)*q/7
    U=x+(a-x)*(q+1)/7;W=y+(b-y)*(q+1)/7
    for w,k in [(.121,4)]:
     dx=w if a==x else 0;dy=w if b==y else 0
     face([at(u-dx,v-dy),at(u+dx,v+dy),at(U+dx,W+dy),at(U-dx,W-dy)],('gold',k+.5*R()-.37*s))
# weight of the gathered shawl
for s in (-1,1):
 def fold(u,v):
  return V((s*u*(.321-.103*v),.325-.178*u*u-.17*v**4+.018*cos(v*22+u),.169+.454*v+(.29-.319*v)*u**1.25))
 def shade_fold(u,v):
  return tint('sea',2.24+.92*sin(22*v+u+.8)+.53*cos(9*u+3*v)-s*.46+.27*v)
 for j in range(24):
  for i in range(18):
   u=i/18;v=j/24;U=u+1/18;W=v+1/24
   xy=[(u,v),(U,v),(U,W),(u,W)]
   paint([fold(*t) for t in xy],[shade_fold(*t) for t in xy])
   if j in (0,7,14,21):
    a,b,e,f=[fold(*t)+Y*.002 for t in xy]
    face([a,b,b.lerp(e,.44),a.lerp(f,.71)],('gold' if j==0 and i<3 else 'sea',4.2-.45*s+.56*sin(u*8)))
bone='head'
loft([(-.132,.102,.069,0,-.013),(.008,.096,.073,0,-.025),(.084,.047,.046,0,-.035),(.09,.014,.017,0,-.025)],base=-2)
# tailored hood built around dark opening
outline=[(0,.105,-.155),(.053,.081,-.15),(.092,.04,-.134),(.105,-.009,-.116),(.091,-.08,-.107),(.054,-.138,-.123),(0,-.165,-.148)]
for s in [-1,1]:
 def hood_point(i,j):
  x,z,y=outline[i];a,b,c=[(1,1,0),(1.15,1.14,-.005),(1.38,1.32,.037),(1.49,1.35,.116),(1.34,1.2,.212),(.99,.96,.29),(0,0,.335)][j]
  return V((x*s*a,y+c-.036*(1-j/6),z*b+.014*sin(j*.8)-.035*j/6+.04*sin(pi*j/6)*max(0,1-i*.32)))
 def hood(i,j):
  x=hood_point(i,j)
  return x if j==0 or i in (0,6) else x.lerp((hood_point(i-1,j)+hood_point(i+1,j))*.5,.34)
 for i in range(6):
  for j in range(6):
   a,b,e,f=hood(i,j),hood(i+1,j),hood(i+1,j+1),hood(i,j+1)
   def shade(i,j):return tint('sea',max(1,4.6-i*.77)-s*.6-.85*sin(j*2.2))
   paint([a,b,e,f],[shade(i,j),shade(i+1,j),shade(i+1,j+1),shade(i,j+1)])
   if j==0:face([a,b,b.lerp(e,.24),a.lerp(f,.32)],('gold',4-i*.6))
  face([hood(i,0),hood(i+1,0),(0,-.124,-.026)],'050511')
 def mask(x,y,z):return V((s*x*.79,y-.001,z))
 a,b,c,e,f,g,h=[mask(*p) for p in [(0,-.179,.042),(.077,-.151,.039),(.074,-.155,.017),(0,-.187,-.01),(.073,-.155,.003),(.043,-.156,-.077),(0,-.166,-.135)]]
 face([a,b,c,e],('bone',2-s));face([a,b,e],('bone',1))
 l=mask(.031,-.171,-.061);p=mask(0,-.185,-.025)
 face([p,f,g,l],('bone',2.6-s));face([p,l,h],('bone',3.3-s));face([l,g,h],('bone',2-s))
 face([p,f,c,e],'060815')
 face([e-Y*.003,c-Y*.002,f+Z*.009-Y*.002,p+Z*.008-Y*.003],('ice',2))
 line([e-Y*.004,c-Y*.003],.0018,'d0ffff',Z)
 line([f*.99-Y*.006,l-Y*.002,h],.0023,'4a2322')
# legs & arms local +Z from proximal to distal
for s in (-1,1):
 for limb,L,r in [('thigh',.48,.105),('shin',.46,.09),('upper',.32,.098),('fore',.305,.088)]:
  bone=limb+str(s)
  loft([(-.04,r*.65,r*.74),(.035,r,r),(.42*L,r*.89,r*.91),(.81*L,r*.62,r*.71),(L+.034,.045,.045)],base=-1)
  first=len(verts)
  for j in range(4):
   T=rot(90*j)
   for k in range(3):
    ps=[T@V((r*(.43*sin(i*.42+j)+k*.11),-r*(1.02-.026*i)-.002*k,i*L/16)) for i in range(17 if limb in ['thigh','upper'] else 3)]
    line(ps,r*[.32,.19,.075][k],('ink',[2,4,5][k]),T.to_3x3()@X)
  liquid.update(range(first,len(verts)))
  if limb in ['shin','fore']:
   a=.025 if limb=='shin' else .032;b=L-.042
   loft([(a-.012,r*1.17,r*1.25,0,0,.055),(a,r*1.27,r*1.33,0,0,.055),(a+.055,r*1.24,r*1.24),(b-.054,r*.79,r*.89),(b,r*.93,r*.97,0,0,-.023)],'rock',9,.52,detail=5)
   loft([(a-.018,r*1.22,r*1.25,0,0,.055),(a-.009,r*1.32,r*1.38,0,0,.055),(a+.007,r*1.31,r*1.36,0,0,.049)],'rock',14,.55)
   loft([(b-.028,r*.93,r*.97,0,0,-.023),(b-.021,r*.98,r*1.02,0,0,-.023),(b-.004,r*.98,r*.99,0,0,-.023)],'rock',14,.51)
   # engrave along the tapered stone wall
   path=[(-1,-1),(-1,1),(1,1),(1,-1),(-.32,-1),(-.32,.37),(.34,.37),(.34,-.32)]
   def carve(x,y):
    height=a+.114+y*.057
    depth=r*(1.24-.35*(height-a-.055)/(b-.109-a))
    return V((sin(.63*x)*depth,-cos(.63*x)*depth-.002,height))
   for (x,y),(xx,yy) in zip(path,path[1:]):
    for step in range(8):
     u=x+(xx-x)*step/8;v=y+(yy-y)*step/8
     U=x+(xx-x)*(step+1)/8;W=y+(yy-y)*(step+1)/8
     dx=.115 if x==xx else 0;dy=.115 if y==yy else 0
     cut=[carve(u-dx,v-dy),carve(u+dx,v+dy),carve(U+dx,W+dy),carve(U-dx,W-dy)]
     face(cut,'3d2025')
     if limb=='fore':
      for turn in (120,240):face([rot(turn)@point for point in cut],'492329')
     face([carve(u+dx,v+dy),carve(u+dx*1.5,v+dy*1.5),carve(U+dx*1.5,W+dy*1.5),carve(U+dx,W+dy)],'fcd9a0')
   for side in (-1,1):
    for j in range(6):
     t=.17*j
     line([carve(side*1.32,t-.6),carve(side*1.17,t-.75),carve(side*1.15,t-.83)],.0026,'794539')
   if limb=='shin':
    loft([(-.052,.07,.07,0,-.025),(-.026,.091,.09,0,-.033),(.038,.063,.078,0,-.034,.037)],'rock',7,.35,detail=4)
   else:loft([(b+.009,.064,.066),(b+.033,.067,.067)],'gold',10)
 bone='boot'+str(s)
 loft([(-.102,.117,.19,0,-.076),(-.08,.122,.192,0,-.078),(-.044,.118,.185,0,-.076),(-.011,.104,.162,0,-.056),(.028,.095,.12),(.085,.079,.081)],'rock',10,.48,detail=4)
 for j in range(2):loft([(.001+j*.054,.084,.114-.025*j,0,-.019,.025),(.03+j*.054,.083,.101-.025*j,0,-.016,.025)],'rock',10,1)
 # Stone toe plates and an engraved ridge across the vamp
 for j in range(3):
  def toe(t,h):
   y=-.231+.047*j+.04*h
   return V((.105*t,y-.013*(1-t*t),-.046+.031*j+.019*h+.026*(1-abs(t))-.019*t*t))
  for i in range(-7,7):
   t=i/7;u=(i+1)/7
   a,b,e,f=toe(t,0),toe(u,0),toe(u,1),toe(t,1)
   paint([a,b,e,f],[tint('rock',4.01-1.6*x-.81*abs(x)) for x in (t,u,u,t)])
   face([a,b,b-Z*.009,a-Z*.009],('rock',1.66-t))
   face([a,b,b.lerp(e,.16),a.lerp(f,.076)],('rock',4.46-t))
 bone='hand'+str(s)
 loft([(-.065,.054,.045),(-.04,.083,.074),(.054,.082,.068),(.074,.05,.043)],'rock',8,1,detail=3)
 for i in range(4):
  loft([(-.017,.048,.04),(.009,.05,.04),(.016,.033,.026)],'rock',7,1,tr((.022*s,-.035,i*.036-.051)),2)
 loft([(-.055,.024,.024),(.031,.033,.031),(.052,.019,.02)],'rock',7,1,tr((-.037*s,-.05,.026))@rot(49*s,'Y'))
bone='edge'
loft([(-.286,.029,.03),(.17,.032,.031)],'rock',9)
for i in range(12):loft([(-.286+i*.037,.033,.033),(-.275+i*.037,.033,.033)],'ink',8)
loft([(-.36,.018,.02),(-.321,.061,.061),(-.28,.032,.032)],'gold',9,1)
loft([(-.218,.024,.027),(-.19,.041,.042),(0,.035,.038),(.19,.041,.042),(.218,.024,.027)],'gold',8,1,tr((0,0,.166))@rot(90,'Y'),3)
for s in [-1,1]:
 for t in [-1,1]:
  # chipped edge and fuller
  def edge(u,v):
   chip={4:.035,5:.009,16:.021,23:.024,28:.04,29:.007} if s<0 else {6:.016,11:.028,22:.037,26:.014}
   w=.139-.024*v-.025*v**6-chip.get(round(v*32),0)*u**4
   return V((s*u*w,t*((1-u**2)*.042+.009*(1-u)),.191+v*1.27))
  for j in range(32):
   v=j/32
   for a,b in [(0,.12),(.12,.79),(.79,1)]:
    k=(5.4 if b==1 else 2.45 if a==0 else 3.75)-s*.57+.38*sin(v*11)
    ps=[edge(a,v),edge(b,v),edge(b,v+1/32),edge(a,v+1/32)]
    paint(ps,[tint('blade',k+r) for r in [-.27,.33,.32,-.25]])
    if b==.79:
     p,q,r,l=ps
     for _ in range(2):
      U=R()*.73
      face([p.lerp(q,U)+Y*t*.002,p.lerp(q,U+.09)+Y*t*.002,l.lerp(r,U+.23)+Y*t*.002],('blade',k+1))
  for a,b in [(0,.12),(.12,.79),(.79,1)]:
   face([edge(a,1),edge(b,1),(0,0,1.68)],('blade',5-s if b==1 else 4-s))
  for i in range(7):
   z=.28+i*.164
   line([(s*.002,t*.053,z),(s*.076,t*.032,z+.076),(s*.076,t*.032,z+.143)],.005,'5c3130')

# tailored split train
N=12;H=8
def cape(i,j):return 'train.%02d.%02d'%(i,j)
for i in range(N):
 for j in range(H):
  for m in range(3):
   for n in range(3):
    u=m/3;v=n/3
    if j==H-1 and v>.25 and i*3+m in (4,17,28):continue
    ps=[(i+u,j+v),(i+u+1/3,j+v),(i+u+1/3,j+v+1/3),(i+u,j+v+1/3)]
    def raw(a,b):
     x=a/N*2-1;h=b/H
     tear=.032*sin(a*7)+.035*sin(a*3.9)-.24*max(0,1-abs(a-5.67)*1.25)-.18*max(0,1-abs(a-9.33)*1.7)
     return V((x*(.305+.364*h+.025*sin(8*h+2*x)),.184+.102*cos(a*1.34+.64*sin(4*h))+.17*h+.045*sin(x*9+h*6),1.582-h*(1.34+.067*cos(a*1.61)+.055*sin(x*9))+(-tear)*h**6-.12*x*x*(1-h)))
    pts=[raw(*p) for p in ps];bs=[[(cape(i,j),(1-a+i)*(1-b+j)),(cape(i+1,j),(a-i)*(1-b+j)),(cape(i+1,j+1),(a-i)*(b-j)),(cape(i,j+1),(1-a+i)*(b-j))] for a,b in ps]
    def cloth(a,b):
     h=b/H
     return tint('sea',2.58+1.62*cos(a*1.34+.5+.64*sin(4*h))+.53*cos(a*.46)-.42*h+.37*sin(6*h+a))
    paint(pts,[cloth(*p) for p in ps],bs)
    a,b,e,f=pts
    if j==7 and n==2 and R()<.74:
     face([f+Y*.003,e+Y*.003,b+Y*.003],('gold',2.8+R()),[bs[3],bs[2],bs[1]])
     face([f-Y*.003,e-Y*.003,a-Y*.003],('gold',2.6+R()),[bs[3],bs[2],bs[0]])
    if R()<.11:
     mid=[(t,w*.8+g*.2) for (t,w),(_,g) in zip(bs[0],bs[1])]
     face([a+Y*.002,a.lerp(b,.2)+Y*.002,e+Y*.002],('sea',3.2+R()),[bs[0],mid,bs[2]])
# key frames: pelvis, pitch, twist, bank, grip, sword bearing and elevation, wrists
idle=(0,0,1.016,6,-13,0,.264,-.46,1.396,-23,145,74)
guard=(-.033,.038,.947,15,-26,-4,.193,-.515,1.137,38,27,15)
keys={}
def key(f,*p):keys[f]=p
key(0,*idle);key(23,.012,0,1.029,4,-16,1,.28,-.45,1.41,-24,145,76);key(47,*idle)
key(55,.055,.036,.913,23,-23,6,.275,-.587,1.31,-34,137,69)
run=(0,0,.986,26,-18,0,.277,-.574,1.17,67,13,16)
def stride(f):
 for i,x,z,tilt,tw,h,a in [(0,-.033,.981,18,-19,1.254,152),(2,-.048,.929,23,-15,1.175,148),(4,-.014,1.009,20,-11,1.246,154),(5,.006,1.055,16,-11,1.304,157),(7,.029,.982,18,-9,1.27,153),(9,.046,.928,22,-12,1.172,150),(11,.018,1.012,19,-18,1.241,153),(12,-.002,1.048,17,-20,1.299,155)]:
  key(f+i,x,0,z,tilt,tw,x*91,.256+x,-.571,h+.136,-33+x*42,a-14,62+x*62)
for f in range(60,186,14):stride(f)
key(186,-.042,0,.946,22,-24,-4,.26,-.53,1.356,-33,138,63)
key(191,.045,.138,.825,-4,-34,6,.32,-.388,1.457,-23,136,54)
key(199,.04,.081,.929,5,-25,4,.26,-.447,1.259,39,48,13)
key(212,*guard)
def combo(f):
 for i,p in [
 (0,guard),(7,(.086,.096,.867,19,49,12,.532,-.298,1.39,124,39,21)),
 (10,(.093,.098,.854,20,58,14,.552,-.241,1.415,139,28,12)),
 (13,(-.041,-.044,.922,25,-8,-6,.392,-.63,1.351,77,18,14)),
 (15,(-.095,-.117,.897,29,-57,-13,-.077,-.741,1.128,-4,4,0)),
 (16,(-.095,-.117,.897,29,-57,-13,-.077,-.741,1.128,-4,4,0)),
 (19,(-.119,-.121,.844,33,-81,-16,-.564,-.419,.852,-99,-12,-12)),
 (24,(-.087,-.058,.861,29,-74,-8,-.522,-.289,.879,-126,-8,-6)),
 (28,(-.044,-.029,.882,24,-52,0,-.448,-.468,.908,-91,-15,2)),
 (31,(.069,-.111,.932,21,32,12,.066,-.737,1.249,1,7,9)),
 (32,(.069,-.111,.932,21,32,12,.066,-.737,1.249,1,7,9)),
 (36,(.108,-.07,.976,12,72,17,.541,-.314,1.561,117,43,24)),
 (42,(.071,.012,.997,5,49,10,.342,-.291,1.826,162,61,44)),
 (47,(.048,.069,1.01,-7,22,6,.164,-.23,1.913,178,38,68)),
 (51,(-.008,-.064,.95,23,-14,-5,.083,-.597,1.721,180,118,73)),
 (53,(-.044,-.118,.836,41,-29,-9,-.08,-.801,1.056,181,189,87)),
 (54,(-.044,-.118,.836,41,-29,-9,-.08,-.801,1.056,181,189,87)),
 (57,(-.071,-.149,.776,48,-34,-10,-.124,-.792,.739,185,203,90)),
 (64,(-.068,-.137,.798,43,-31,-10,-.124,-.779,.774,185,201,90)),
 (76,(-.033,.038,.947,15,-26,-4,.193,-.515,1.137,218,153,15))]:key(f+i,*p)
combo(220)
# normalize equivalent blade direction beyond vertical
for f in list(keys):
 if 262<=f<=296:
  p=list(keys[f]);p[9]-=180;p[10]=180-p[10];keys[f]=p
# dodge right
key(306,-.121,.069,.807,36,-42,-23,.153,-.59,.897,66,8,2)
key(311,.16,0,.728,47,19,44,.512,-.502,.717,111,12,19)
key(315,.104,0,.791,42,38,51,.554,-.377,.802,148,16,24)
key(320,.15,.011,.704,37,48,29,.511,-.347,.895,137,19,28)
key(328,.103,.022,.861,22,13,11,.321,-.491,1.103,72,25,18)
key(343,*guard)
key(350,.081,.048,.883,17,28,9,.402,-.329,1.427,118,57,38)
key(364,.094,.1,.845,10,49,15,.436,-.206,1.673,159,27,42)
key(379,.091,.11,.843,6,54,14,.457,-.174,1.701,168,18,42)
key(385,.046,.023,.975,-8,24,7,.263,-.223,1.927,176,35,68)
key(389,-.024,-.085,.99,20,-7,-5,.112,-.643,1.812,183,113,80)
key(392,-.102,-.151,.807,47,-46,-18,-.225,-.801,.921,192,192,85)
key(394,*keys[392]);key(397,-.098,-.144,.72,55,-48,-19,-.254,-.732,.694,194,201,87)
key(410,-.095,-.131,.756,48,-43,-15,-.218,-.74,.721,191,201,87)
key(422,-.046,-.057,.922,31,-32,-4,.072,-.707,.991,162,184,76)
for f in (385,389,392,394,397,410,422):
 p=list(keys[f]);p[9]-=180;p[10]=180-p[10];keys[f]=p
key(434,*guard)
key(440,-.065,.024,.923,14,-38,-9,-.211,-.534,1.34,81,61,13)
key(444,-.092,.087,.842,21,-45,-13,-.213,-.459,1.261,85,51,9)
key(447,*keys[444]);key(454,-.052,.008,.94,12,-31,-7,-.171,-.597,1.412,74,68,18)
key(466,*guard)
key(470,.056,.117,.952,-17,28,13,.434,-.278,1.249,94,14,22)
key(475,.096,.149,.878,-21,42,17,.424,-.131,1.079,116,7,28)
key(484,.061,.033,.771,39,19,11,.312,-.521,.794,59,-12,19)
key(501,*guard)
# Losing balance, knees folding under the pelvis, then levering the body off the planted steel.
key(505,*guard)
key(510,.045,.112,.933,-18,21,11,.33,-.286,1.27,88,26,18)
key(516,.05,.024,.693,23,11,8,.235,-.604,.88,82,6,40)
key(521,.015,.086,.455,42,8,7,.235,-.652,.473,78,-6,57)
key(528,.03,.109,.347,75,12,10,.149,-.753,.19,76,0,85)
key(533,.026,.098,.365,68,10,9,.151,-.744,.207,77,1,86)
key(541,*keys[533])
key(553,.012,.09,.478,48,-10,-6,.152,-.647,.491,83,-8,44)
key(564,-.05,-.09,.679,29,-18,-9,.19,-.663,.849,85,11,29)
key(575,-.07,-.04,.927,18,-19,-7,.127,-.651,1.195,65,58,18)
key(581,*guard)
key(599,*idle)
def sample(K,f):
 times=sorted(K)
 if f<=times[0]:return K[times[0]]
 if f>=times[-1]:return K[times[-1]]
 i=next(i for i,t in enumerate(times) if t>f)
 a,b,c,e=[times[min(len(times)-1,max(0,i+j))] for j in [-2,-1,0,1]]
 u=(f-b)/(c-b)
 def curve(p,q,r,s):
  l=(r-p)/(c-a)*(c-b) if (r-q)*(q-p)>0 else 0
  h=(s-q)/(e-b)*(c-b) if (s-r)*(r-q)>0 else 0
  return q+(r-q)*u*u*(3-2*u)+u*(1-u)*((1-u)*l-u*h)
 return tuple(curve(*ps) for ps in zip(K[a],K[b],K[c],K[e]))
key(220+39,.096,-.029,.998,8,66,14,.432,-.291,1.739,92,86,40)
# lead the weapon with pelvis and shoulder; hold the ground strike
start=220
for dt in (13,28,51):
  p=list(keys[start+dt]);p[4]-=13 if dt!=28 else -16
  if dt==13:p[9]=91
  if dt==28:p[9]=-105
  key(start+dt,*p)
key(start+20,*keys[start+19])
key(start+37,*keys[start+36])
key(start+60,*keys[start+57])
key(390,-.061,-.133,.914,36,-33,-8,.048,-.756,1.446,8,41,84)
key(392,-.104,-.158,.756,51,-48,-16,-.218,-.766,.747,9,-26.4,87)
key(394,*keys[392])
key(397,-.111,-.165,.708,54,-49,-17,-.223,-.748,.674,8,-23.7,88)
key(403,*keys[397])
key(382,.078,.073,.899,-2,38,12,.357,-.197,1.834,103,87,56)
def smooth(t):
 t=min(1,max(0,t));return t*t*(3-2*t)
def heading(f):return 72*smooth((f-98)/36)-41*smooth((f-148)/28)
def root(f):
 return roots[max(0,min(599,f))]
roots=[O]
for f in range(1,600):
 roots.append(roots[-1]+rot(heading(f-.5))@V((1.85*(smooth((f-307)/14)-smooth((f-308)/14)),-.214*smooth((f-53)/10)*smooth((194-f)/11),0)))
def foot(s,f):
 def lock(t,w=.189,y=None):
  return root(t)+rot(heading(t))@V((s*w,s*.146 if y is None else y,.103))
 def step(t):return root(t+2)+rot(heading(t+2))@V((s*.115,0,.103))
 ts=list(range(60 if s==-1 else 67,186,14))
 P={0:(*lock(0),0,0),51 if s==-1 else 56:(*lock(0),0,0)}
 for j,t in enumerate(ts):
  a=step(t);h=heading(t+2)
  if j==0:P[t-3]=(*((a+lock(0))*.5+Z*.13),h,24)
  P[t]=(*a,h,-14);P[t+1]=(*a,h,0);P[t+3]=(*a,h,0)
  if j<len(ts)-1:
   P[t+6]=(*(a+rot(h)@V((s*.04,-.095,.346))),h,62)
   P[t+8]=(*(a+rot(h)@V((s*.079,-.63,.468))),h,82)
   P[t+11]=(*(step(t+14)+rot(h)@V((s*.021,.672,.249))),heading(t+14),22)
 if s==-1:
  P[183]=(*(root(183)+rot(31)@V((-.14,.28,.36))),31,59)
  P[186]=(*(root(188)+rot(31)@V((-.21,-.08,.165))),31,-6)
  P[188]=(*lock(194,.249),31,0)
 else:
  P[186]=(*(root(186)+rot(31)@V((.15,.22,.262))),31,43)
  P[189]=(*(root(190)+rot(31)@V((.21,0,.171))),31,18)
 a=lock(194,.249)
 P[193 if s==1 else 198]=(*a,31,0)
 t=307 if s==1 else 311
 P[t]=(*a,31,0)
 P[t+5]=(*((a+lock(325,.249))*.5+Z*(.224 if s==1 else .291)),31,17)
 P[t+11]=(*lock(325,.249),31,0)
 for start,end,offset in [(220,296,194),(505,581,325),(343,434,325),(466,501,325)]:
  anchor=lock(offset,.249)
  steps=[(0,0,0,0,0,0)]
  if start==505:
   delay=4 if s==1 else 0
   steps+=[(5+delay,0,0,0,0,0),(14+delay,.04*s,.16,.09,7*s,46),(22+delay,.06*s,.295,.052,9*s,72),(40+delay,.06*s,.295,.052,9*s,72),(48+delay,.055*s,.21,.157,8*s,48),(57+delay,.02*s,.034,.033,4*s,12)]
  elif start==220:
   if s==-1:steps+=[(6,0,0,0,0,0),(10,-.038,-.078,.084,-17,9),(14,-.066,-.184,0,-24,0),(32,-.066,-.184,0,-24,0),(38,-.025,-.103,.061,-12,16),(42,0,0,0,0,0),(46,0,0,0,0,0),(49,-.019,-.103,.097,-9,-8),(52,-.035,-.229,0,-16,0),(65,-.035,-.229,0,-16,0),(71,0,-.071,.072,-3,14)]
   else:steps+=[(21,0,0,0,0,0),(26,.05,-.135,.121,15,-9),(30,.068,-.296,0,29,0),(38,.068,-.296,0,29,0),(43,.039,-.128,.074,18,19),(47,0,0,0,0,0)]
  elif start==343 and s==-1:steps+=[(28,0,0,0,0,0),(38,.056,.075,.117,-9,16),(44,-.015,-.143,.164,-20,-7),(47,-.058,-.249,0,-21,0),(70,-.058,-.249,0,-21,0),(81,-.014,-.085,.087,-7,11)]
  elif start==466 and s==1:steps+=[(3,.035,.092,.084,12,22),(8,.066,.235,0,17,0),(19,.066,.235,0,17,0),(28,.029,.113,.063,10,-7)]
  steps.append((end-start,0,0,0,0,0))
  for time,dx,dy,dz,angle,lean in steps:P[start+time]=(*(anchor+rot(31)@V((dx,dy,dz))),31+angle,lean)
 x,y,z,h,tilt=sample(P,f)
 p=V((x,y,z))-root(f)
 return p,tr(p)@rot(h+s*9)@rot(tilt,'X')
def solve(D,name,s,a,b,pole,L,A):
 v=b-a;u=v.normalized();r=max(.001,v.length)
 mid=min(r*.65,max(.3*r,(L*L-A*A+r*r)/(2*r)))
 q=a+u*mid+(pole-pole.dot(u)*u).normalized()*sqrt(max(.001,L*L-mid*mid))
 for tag,p,e,l in [(name[0],a,q,L),(name[1],q,b,A)]:
  D[tag+str(s)]=frame(p,e-p,-pole)@M.Diagonal((1,1,(e-p).length/l,1))
def pose(f):
 x,y,z,pitch,yaw,roll,gx,gy,gz,az,el,bank=sample(keys,f)
 B=rot(heading(f));pel=B@V((x,y,z))
 body=tr(pel)@B@rot(yaw)@rot(pitch,'X')@rot(roll,'Y')
 head=tr(body@V((0,-.028,.715)))@B@rot(yaw*.27)@rot(pitch*.17-2,'X')@rot(roll*.42,'Y')
 sword=tr(B@V((gx,gy,gz)))@B@rot(az)@rot(90-el,'X')@rot(bank)
 for _ in range(4):
  for side in (-1,1):
   delta=sword@V((0,0,.054 if side==1 else -.161))-body@V((.276*side,0,.459))
   if delta.length>.647:sword.translation-=delta.normalized()*(delta.length-.647)
 D=dict(body=body,head=head,edge=sword)
 for s in (-1,1):
  p,D['boot'+str(s)]=foot(s,f)
  if p.z>.104 and (p-pel-B@rot(yaw*.32)@V((s*.109,0,0))).length>.975:
   hip=pel+B@rot(yaw*.32)@V((s*.109,0,0))
   p=hip+(p-hip).normalized()*.975
   D['boot'+str(s)].translation=p
  solve(D,('thigh','shin'),s,pel+B@rot(yaw*.32)@V((s*.109,0,0)),p,B@rot(s*18)@-Y,.48,.46)
  hand=sword@tr((0,0,.054 if s==1 else -.161))
  D['hand'+str(s)]=hand
  solve(D,('upper','fore'),s,body@V((.276*s,0,.459)),hand.translation,B@V((s*.79,.39,-1)),.32,.305)
 return D
# damped hanging strips: gravity, aerodynamic drag, tension, floor and leg exclusion
rest={};prev={};cur={};frames=[]
for f in range(600):
 D=pose(f);B=rot(heading(f));body=D['body'];world=root(f)
 for i in range(N+1):
  x=i/N*2-1
  for j in range(H+1):
   k=cape(i,j);h=j/H
   r=rest[k]=V((x*(.305+.364*h),.184+.082*cos(i*1.34+.44*sin(4*h))+.17*h+.045*sin(x*9+h*6),1.582-h*1.36-.12*x*x*(1-h)))
   anchor=body@V((x*.268,.146+.046*cos(i*pi),.536-.107*x*x))+world
   anchor=anchor.lerp(body@V((0,0,.489))+world+B@V((x*.26,.198+.046*cos(i*pi),.025-.07*x*x)),.34)
   target=anchor+B@V((x*.377*h,.19*h,-1.36*h))
   if not f:cur[k]=prev[k]=target
   old=cur[k]
   p=old+(old-prev[k])*.86-Z*.017+(target-old)*.046+B@V((.004*sin(f*.22+j*.58+i*.73),.013+.007*sin(f*.33+x*4-j*.92),0))*h
   if j==0:p=anchor
   else:
    top=cur[cape(i,j-1)];delta=p-top;p=top+delta.normalized()*min(.179,delta.length)
    local=B.inverted()@(p-world)
    wind=smooth((f-53)/10)*smooth((195-f)/10)
    local.y=max(local.y,(.19+.12*h+.024*cos(i*pi)+1.2*wind*h)*smooth(j/3)-.19*(1-smooth(j/3)))
    local.z=max(local.z,wind*(1.1-.18*h)*smooth(j/4))
    for side in (-1,1):
     heel=B.inverted()@D['boot'+str(side)].translation
     if heel.z<.18 and heel.y>.27:
      local.y=max(local.y,(heel.y+.215)*smooth((.98-local.z)/.49)*smooth((.48-abs(local.x-heel.x))/.20)*smooth((heel.y-.27)/.085))
    local.z=max(.133,min(local.z,anchor.z+.06-.035*j))
    p=world+B@local
    if i:
     left=cur[cape(i-1,j)]
     p=p.lerp(left+B@(r-rest[cape(i-1,j)]),.23)
   prev[k]=old;cur[k]=p
   D[k]=tr(p-world)@B@tr(-r)
 # Project drape out of limb capsules; solve at bind nodes after the inertial pass.
 inv=B.inverted()
 spheres=[]
 for side in (-1,1):
  for tag,L,radius in [('upper',.31,.119),('thigh',.48,.142),('shin',.46,.125),('boot',0,.159)]:
   seg=inv@D[tag+str(side)]
   for q in range(5 if L else 1):
    center=seg@V((0,0,L*q/4))
    spheres.append((center,radius))
 for i in range(N+1):
  for j in range(H+1):
   k=cape(i,j);p=inv@(cur[k]-world);y=p.y
   for c,radius in spheres:
    gap=(p.x-c.x)**2+(p.z-c.z)**2
    if gap<.1156:
     p.y=max(p.y,c.y+radius+.052-gap*1.65)
   D[k]=tr(B@p)@B@tr(-rest[k])
 frames.append(D)
names=list(parts)[:15]+[cape(i,j) for i in range(N+1) for j in range(H+1)]
print(names[:15])
print(len(verts)//3,'triangles',len(names),'bones',flush=True)
# compressed playback stream, column-major orthogonal basis + origin
clips={'idle':(0,47),'start':(47,60),'run':(74,88),'turn':(88,144),'stop':(186,212),'guard':(212,220),'cut1':(220,244),'cut2':(244,260),'cut3':(260,296),'dodge':(296,343),'charge':(343,379),'smash':(379,434),'parry':(434,466),'hurt':(466,501),'collapse':(505,533),'recover':(541,581)}
import gzip
from pathlib import Path
outdir=Path(__file__).resolve().parents[1]/'hero'
frameset=[i for a,b in clips.values() for i in range(a,b+1)]
bounds={}
for n,(a,b) in clips.items():
 start=sum(k[1]+1 for k in bounds.values())
 bounds[n]=(start,b-a)
(outdir/'moves.json').write_text(json.dumps(bounds,separators=(',',':')))
# Share a vertex across triangles only when every channel agrees.
unique={};indices=[]
for vi,(v,c,weights) in enumerate(verts):
 w=weights+[(names[0],0)]*(4-len(weights))
 key=(*[round(x*10000) for x in v],*c,*[names.index(t) for t,_ in w],*[round(g*252) for _,g in w],int(vi in liquid))
 indices.append(unique.setdefault(key,len(unique)))
with gzip.GzipFile(str(outdir/'knight.bin'),'wb',mtime=0) as out:
 out.write(struct.pack('<III',len(unique),len(indices),len(frameset)))
 for f in frameset:
  for k in names[:15]:
   A=rot(-heading(f))@frames[f][k]
   out.write(struct.pack('<12h',*[round(A[i][j]*8000) for j in range(4) for i in range(3)]))
 out.write(struct.pack('<%dH'%len(indices),*indices))
 for a,b,t in [(0,3,'h'),(3,6,'B'),(6,10,'B'),(10,14,'B'),(14,15,'B')]:
  for key in unique:out.write(struct.pack('<'+str(b-a)+t,*key[a:b]))

for s in [-1,1]:
 worst=0
 for f in range(599):
  a,b=[frames[i]['boot'+str(s)] for i in [f,f+1]]
  if max(a.translation.z,b.translation.z)<.10301 and abs(a[2][1])+abs(b[2][1])<.0001:
   worst=max(worst,(root(f)+a.translation-root(f+1)-b.translation).length)
 print('plant delta',s,worst)

if os.getenv('QUICK'):quit()
scene=bpy.context.scene
scene.frame_start=1;scene.frame_end=600;scene.render.fps=24
rig=bpy.data.armatures.new('Knotted thread')
arm=bpy.data.objects.new('Knight • performance',rig)
scene.collection.objects.link(arm);bpy.context.view_layer.objects.active=arm;arm.select_set(True)
bpy.ops.object.mode_set(mode='EDIT')
for name in names:
 b=rig.edit_bones.new(name);b.head=O;b.tail=Y*.08
bpy.ops.object.mode_set(mode='OBJECT');arm.show_in_front=False;rig.display_type='STICK'
mesh=bpy.data.meshes.new('Cut paper')
mesh.from_pydata([v for v,c,w in verts],[],[(i,i+1,i+2) for i in range(0,len(verts),3)])
obj=bpy.data.objects.new('Stone, ink and salt',mesh);scene.collection.objects.link(obj)
cols=mesh.color_attributes.new(name='Glaze',type='BYTE_COLOR',domain='POINT')
groups={n:obj.vertex_groups.new(name=n) for n in names}
for i,(v,c,w) in enumerate(verts):
 mesh.color_attributes["Glaze"].data[i].color_srgb=(*[x/255 for x in c],1)
 for n,g in w:
  if g>.0001:groups[n].add([i],g,'REPLACE')
mat=bpy.data.materials.new('Gouache');mat.use_nodes=True;nt=mat.node_tree
attr=nt.nodes.new('ShaderNodeVertexColor');attr.layer_name='Glaze'
em=nt.nodes.new('ShaderNodeEmission');nt.links.new(attr.outputs[0],em.inputs[0]);nt.links.new(em.outputs[0],nt.nodes.get('Material Output').inputs[0])
mesh.materials.append(mat);mod=obj.modifiers.new('Bind','ARMATURE');mod.object=arm
arm.animation_data_create();act=bpy.data.actions.new('The foundry guard');arm.animation_data.action=act
for n in names:
 p=arm.pose.bones[n];vals=[];last=None
 for f,D in enumerate(frames):
  t,q,s=D[n].decompose()
  if last:q.make_compatible(last)
  last=q;vals.append((*t,*q,*s))
 for j,vs in enumerate(zip(*vals)):
  if j>=7 and min(vs)>.99999 and max(vs)<1.00001:continue
  tag,index=('location',j) if j<3 else ('rotation_quaternion',j-3) if j<7 else ('scale',j-7)
  fc=act.fcurves.new(p.path_from_id(tag),index=index,action_group=n)
  pts=fc.keyframe_points;pts.add(len(vs));pts.foreach_set('co',[v for i,x in enumerate(vs) for v in (i+1,x)]);fc.update()
for label,(lo,hi) in clips.items():
 clip=bpy.data.actions.new(label)
 clip.use_fake_user=True
 for channel in act.fcurves:
  c=clip.fcurves.new(channel.data_path,index=channel.array_index,action_group=channel.group.name)
  points=c.keyframe_points
  points.add(hi-lo+1)
  points.foreach_set('co',[v for i in range(lo,hi+1) for v in (i-lo+1,channel.keyframe_points[i].co.y)])
  c.update()
for f,n in [(0,'Watch'),(51,'Launch'),(60,'Pursuit'),(98,'Turn'),(185,'Brake'),(220,'One'),(245,'Two'),(261,'Three'),(300,'Evade'),(343,'Charge'),(385,'Release'),(434,'Deflect'),(466,'Wound'),(505,'Collapse'),(541,'Recover')]:scene.timeline_markers.new(n,frame=f+1)
scene.view_settings.view_transform='Standard'
for area in bpy.context.screen.areas:
 if area.type=='VIEW_3D':
  space=area.spaces.active;space.overlay.show_overlays=False;space.shading.color_type='VERTEX';space.shading.light='FLAT'
  space.region_3d.view_distance=3.45;space.region_3d.view_location=(0,0,1.08);space.region_3d.view_rotation=rot(79,'X').to_quaternion()
scene.frame_set(2);scene.frame_set(1)
