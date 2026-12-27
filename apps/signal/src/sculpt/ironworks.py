"""blender -b -t 4 --python apps/signal/src/sculpt/ironworks.py
Author in metres, Blender Z up. Bake hard light and compress face vertices at export."""
import bpy, math, gzip, struct, random
from math import sin, cos, pi, atan2, hypot, exp
from pathlib import Path
from mathutils import Vector, Euler
from PIL import Image,ImageDraw
import numpy as np
out=Path(__file__).resolve().parents[1]/'foundry'
bpy.ops.wm.read_factory_settings(use_empty=True)
random.seed(89)
rnd=random.random
iron=0x2d2936
stone=0x504657
ash=0x38313f
gold=0xffac49
meshes=[]
points=[]
faces=[]
paint=[]
def face(v,c=iron,mode=0,uv=None):
    k=len(points)
    points.extend((x,-z,y) for x,y,z in v)
    faces.append(tuple(range(k,k+len(v))))
    paint.append((c,mode,uv or [(0,0),(1,0),(1,1),(0,1)]))
def finish(name,instances=[]):
    mesh=bpy.data.meshes.new(name)
    mesh.from_pydata(points,[],faces)
    mesh.update()
    obj=bpy.data.objects.new(name,mesh)
    bpy.context.collection.objects.link(obj)
    meshes.append((obj,paint.copy(),instances))
    points.clear();faces.clear();paint.clear()
def box(x,y,z,w,h,d,c=iron,rx=0,ry=0,rz=0,m=0):
    R=Euler((rx,ry,rz),'XZY').to_matrix()
    v=[R@Vector((i*w/2,j*h/2,k*d/2))+Vector((x,y,z)) for k in (-1,1) for j in (-1,1) for i in (-1,1)]
    for corners in [(4,5,7,6),(1,0,2,3),(6,7,3,2),(0,1,5,4),(0,4,6,2),(5,1,3,7)]:
        face([v[i] for i in corners],c,m)
def ring(x,y,z,r,w,d,c=iron,segments=40,arc=2*pi,m=0,rot=0):
    def row(t):
        return [(x+cos(t)*u,y+sin(t)*u*cos(rot)-v*sin(rot),z+sin(t)*u*sin(rot)+v*cos(rot)) for u,v in [(r-w/2,d/2),(r+w/2,d/2),(r+w/2,-d/2),(r-w/2,-d/2)]]
    for j in range(segments):
        a,b=row(arc*j/segments),row(arc*(j+1)/segments)
        for k in range(4): face([a[k-1],a[k],b[k],b[k-1]],c,m)
def drum(x,y,z,r,h,c=iron,tilt=0,m=0):
    R=Euler((0,0,tilt)).to_matrix()
    def p(i,v):return R@Vector((r*cos(i*pi/16),v,r*sin(i*pi/16)))+Vector((x,y,z))
    for j in range(32):
        face([p(j,-h/2),p(j,h/2),p(j+1,h/2),p(j+1,-h/2)],c,m,[(j/32,0),(j/32,1),((j+1)/32,1),((j+1)/32,0)])
        for k in [-1,1]:face([(x-sin(tilt)*h*k/2,y+cos(tilt)*h*k/2,z),p(j,h*k/2),p(j+1,h*k/2)],c,m,[(.5,.5)]+[(.5+.5*cos(i*pi/16),.5+.5*sin(i*pi/16)) for i in (j,j+1)])
def bend(s):return 0 if s<8 else 5 if s>39 else 2.5-2.5*cos((s-8)*pi/31)
def level(s):return min(2.07,max(0,s-11)*.09)
def width(s):return 4+2*max(0,min(1,(18-s)/4,(s+6)/4))+2*max(0,min(1,(s-30)/6))
def at(s,l):return (bend(s)+width(s)*l,level(s),-s)
posts=[]
for s in range(-8,53):
    u=-1
    while u<1:
        v=min(1,u+.31+rnd()*.44)
        face([at(s,u),at(s,v),at(s+1,v),at(s+1,u)],0x514753+int(rnd()*12)*0x10101,1,[(u,0),(v,0),(v,1),(u,1)])
        u=v
    for side in (-1,1):
        x,y,z=at(s,side); X,Y,_=at(s+1,side)
        a=atan2(x-X,1);length=hypot(X-x,1);b=atan2(Y-y,length)
        def rail(dy,w,h,c):box((x+X)/2,(y+Y)/2+dy,z-.5,w,h,length+.06,c,b,a)
        rail(-.77,.51,1.66,stone)
        rail(.81,.23,.22,iron)
        rail(.909,.252,.038,0x514453)
        if s%2==0:posts.append((x,y,z,a))
        if s%7==0:box(x,y-6,z,.82,11.3,.96,ash)
def shard(x,y,z,r):
    n=5
    rim=[(x+cos(i*pi*2/n)*r,y,z+sin(i*pi*2/n)*r*.64) for i in range(n)]
    for i in range(n):face([rim[i-1],rim[i],(x+r*.27,y+.5*r,z)],random.choice([0x332732,0x514352,0x726052]))
for j in range(176):
    s=rnd()*51
    x,y,z=at(s,random.choice([-1,1])*(.78+.18*rnd()))
    for i in range(3):
        shard(x+rnd()*.28,y+.014,z+rnd()*.09,.03+.155*rnd()**2)
finish('Causeway')
box(0,.43,0,.24,.89,.26,iron)
box(0,.82,0,.31,.29,.19,stone)
box(0,.17,0,.36,.33,.41,iron)
box(0,.805,0,.35,.085,.081,0x6e5144)
finish('Rivet',posts)
# Older imperial gate, recessed doors, voussoirs and twin torn banners.
box(5,-3,-56,16,27,6,ash)
box(5,4,-52.92,8,7.7,.26,0x251d29)
for j in range(14):
    u=(j-6.5)*.51
    top=6+math.sqrt(3.64**2-u*u)
    box(5+u,(top+2)/2,-52.65,.508,top-2,.3,0x513534+int(10*rnd())*0x10101)
    for h in [3.35,5.63]:box(5+u,h,-52.4,.08,.08,.18,0xb2764c)
for r,w,z,col in [(4.18,.79,-52.66,stone),(3.68,.17,-52.31,0xb58150),(4.62,.16,-52.42,ash),(3.54,.045,-52.41,gold)]:
    ring(5,6,z,r,w,.74,col,28,pi,2 if col==gold else 0)
    for l in [-1,1]:box(5+l*r,4,z,w,4,.74,col,m=2 if col==gold else 0)
for i in range(13):
    a=pi*(i+.5)/13
    box(5+4.22*cos(a),6+4.22*sin(a),-52.13,.77,1.13 if i==6 else .82,.28,0x675766 if i%2 else stone,rz=a-pi/2)
box(5,5.85,-52.41,.031,7.64,.11,gold,m=2)
for l in (-1,1):
    x=5+l*3.62
    box(x,3.8,-52.16,.52,3.8,.74,stone)
    drum(x,5.87,-51.99,.53,.42)
    drum(x,6.11,-51.99,.57,.11,gold,m=2)
    for a in [1.32,2.92]:
        box(5+l*a,4.27,-52.37,.23,4.54,.28,iron)
        box(5+l*a,6.52,-52.37,.35,.38,.35,0x985230)
    ring(5+l*1.04,4.78,-52.18,.37,.09,.16,0xd18c52,20)
    box(5+l*1.04,5.19,-52.31,.24,.31,.52,0xa67449)
    for y in [3.35,5.63]:box(5+l*1.83,y,-52.43,3.52,.16,.12,iron)
    X=5+l*6.92
    h=13+2*l
    box(X,h/2-5,-54,4.6,h+10,6,ash)
    for i in [-1,1]:
        box(X+i*1.91,h/2-3,-50.76,.66,h+6,.86,iron)
        box(X+i*1.91,h,-50.76,.84,1.21,1.13,stone)
    for v in [h,h-1.11]:box(X,v,-54,5.4,.44,7.9)
    box(X,h-4.9,-50.83,1.68,6.89,.2,0xa4392e)
    for i in range(7):
        a=X-.84+i*.24
        face([(a,h-8.3,-50.72),(a+.24,h-8.3,-50.72),(a+.24,h-9-rnd(),-50.71),(a,h-9.2-rnd(),-50.72)],0x8f302d)
    for a in [-1,1]:box(X+.27*a,h-4,-50.65,.095,1.57,.14,0xe29a51,rz=.39*a)
    box(X,h-5.15,-50.62,.09,2.2,.12,0xe29a51)
for x in [-1.96,11.86]:
    for j in range(5):box(x,2.4+j*1.48,-50.35,4.27,.14,.33,ash)
    for j in range(4):
        box(x+1.57,2.15+j*1.86,-50.23,.54,1.79,.61,iron)
        box(x-1.57,2.15+j*1.86,-50.23,.54,1.79,.61,iron)
finish('Threshold')
# Hanging ladle; tunnel trusses.
for s in [1,22]:
    for l in [-1,1]:
        box(1+l*11,1,-s,1.9,30,2.1)
        box(1+l*7.1,8.9,-s,1,10,1.14,rz=.89*l)
        box(1+l*11,3,-s,2.55,.65,2.55)
    box(1,12,-s,23,1.4,1.6)
    box(1,11.36,-s,23,.21,2.06,stone)
    for j in range(-10,12,2):
        box(j,12,-s,.29,1.71,1.91)
        box(j,12,-s+1,.13,.14,.12,stone)
        box(j+1,12,-s,.14,2.07,1.72,rz=-.83)
box(-8.5,11.38,-23,1,.65,4)
for j in range(9):ring(-8.5,8+j*.51,-24,.325,.125,.11,iron,14,rot=.72*(j%2))
drum(-8.5,6.8,-24,1.96,3.45,stone,-1.69)
for d in [-1.4,1.54]:drum(-8.5+d,6.8-.12*d,-24,2.13,.28,iron,-1.69)
drum(-6.73,6.59,-24,1.84,.12,gold,-1.69,10)
drum(-6.57,-3.78,-24,.54,18,gold,0,5)
# A second, more distant runnel visible when turning back.
drum(-6,1.5,15,.47,21,gold,0,5)
drum(-6,12.61,15,1.71,2.12,iron)
drum(-6,11.55,15,1.81,.22,gold,m=2)
for j in range(24):ring(-6,13.7+j*.52,15,.327,.15,.13,iron,10,rot=.72*(j%2))
box(-6,26,15,28,1.21,2.14)
for i in [-1,1]:box(-6+13*i,8,15,1.34,36,2.17)
# Blackened arch knees and slag chutes frame the approach.
for s in [11,37]:
    mid=bend(s)
    for sign in [-1,1]:
        x=mid+sign*7.86
        box(x,3,-s,2.38,23,3.8,0x151420)
        for y in [-.5,2.85,9.97]:
            box(x,y,-s,2.87,.74,4.24,iron)
            box(x,y+.43,-s,3,.12,4.4,stone)
        box(x-sign*1.41,8.85,-s,1.66,8,2.5,0x211c29,rz=sign*.86)
        for t in [-1,1]:
            box(x-sign*1.37,8.86,-s+t*1.31,1.99,8,.25,0x171421,rz=sign*.86)
            for k in range(6):box(x+sign*(.87-k*.91),6.86+.79*k,-s+t*1.5,.18,.18,.25,stone)
    if s==37:
        for sign in [-1,1]:
            box(mid+sign*5.96,12.41,-s,5.75,1.88,3.52,0x171421)
            box(mid+sign*5.96,11.44,-s,5.96,.21,3.79,iron)
            for k in range(3):box(mid+sign*(3.45+k*2),12.41,-s,.29,2.31,3.91,iron)
            for j in range(6):ring(mid+sign*3.64,11.34-j*.475,-s,.305,.117,.13,iron,10,rot=.72*(j%2))
            drum(mid+sign*3.64,8.52,-s,.612,.66,iron)
            drum(mid+sign*3.64,8.16,-s,.57,.062,gold,m=2)
        continue
    box(mid,12.41,-s,18,1.88,3.52,0x171421)
    box(mid,11.44,-s,18,.24,3.81,iron)
    for j in range(7):box(mid-6+j*2,12.41,-s,.29,2.31,3.91,iron)
# Slotted gantry above the two main shafts. Sides follow the painted light field.
for low,high in [(11.5,15.2),(33,38.8)]:
    for edge in [low,high]:
        box(-8,20,-edge-28.4-5.12,18,.48,.44,iron,ry=-atan2(.64,1))
        box(-8,19.71,-edge-28.4-5.12,18,.12,.59,ash,ry=-atan2(.64,1))
# Kiln gallery along the east quay.
for z in [-22,-28,-34]:
    box(16,0,z,2.3,14,5.97,ash)
    box(14.78,1.32,z,.32,3.24,3.32,0xc6471b,m=2)
    for i in range(6):box(14.48,1.27,z-1.6+i*.64,.23,3.5,.17,iron)
    for sign in [-1,1]:
        box(14.4,1.68,z+sign*2.15,1.53,7.36,.91,iron)
        box(14.2,3.13,z+sign*1.82,1.84,1.45,.63,stone,rx=sign*.84)
    box(14.3,3.84,z,1.81,.59,6,iron)
    box(14.3,4.78,z,2.31,.27,6,iron)
    box(14.1,5.89,z,2.84,.36,6.12,stone)
finish('Iron')
# Streets step down to the pool. Recessed arcades live in solid blocks.
# Paired cliff quays. No flat facade: galleries stand proud of the cut rock.
def cliff(x,y,z,r,h,lean=0):
    n=9
    start=rnd()*2*pi
    base=[(cos(start+i*2*pi/n)*(.71+.51*rnd()),sin(start+i*2*pi/n)*(.71+.51*rnd()),rnd()-.5) for i in range(n)]
    old=None
    for v,w in [(0,1.3),(.28,1.12),(.42,1.04),(.8,.87),(.94,.71),(1,.46)]:
        row=[(x+r*(a*w+.16*c+lean*v),y+h*v+c*r*.62,z+r*(b*w+v*.32)) for a,b,c in base]
        if old:
            for i in range(n):
                stoneHue=random.choice([0x343448,0x414059,0x4c4658,0x292b40])
                face([old[i-1],row[i-1],row[i],old[i]],stoneHue)
        old=row
    for i in range(n):face([row[i-1],row[i],(x+lean*r,y+h,z)],stone)
def beam(a,b,w,col=iron):
    v=Vector(b)-Vector(a)
    mid=(Vector(a)+Vector(b))*.5
    R=v.to_track_quat('Y','Z').to_matrix()
    parts=[R@Vector((i*w/2,j*v.length/2,k*w/2))+mid for k in (-1,1) for j in (-1,1) for i in (-1,1)]
    for q in [(4,5,7,6),(1,0,2,3),(6,7,3,2),(0,1,5,4),(0,4,6,2),(5,1,3,7)]:face([parts[i] for i in q],col)
def gallery(x,z,rot,w,h,near):
    co,si=cos(rot),sin(rot)
    def p(u,v,f=0):return (x+u*co+f*si,v,z-u*si+f*co)
    def block(u,v,f,l,t,d,c=iron,m=0):
        box(*p(u,v,f),l,t,d,c,ry=rot,m=m)
    n=max(2,round(w/3.3))
    span=w/n
    for j in range(n):
        u=(j+.5)*span-w/2
        y=h-3.15
        r=span*.365
        block(u,y-1.6,.01,2*r,3.21,.16,0x130f20)
        block(u+r+.18,y-1.5,.38,.42,3.41,.84,0x322d3b)
        block(u+r+.18,y,.4,.7,.42,1.07,0x564350)
        if rnd()<.5:
            block(u-.09,y-2.56,.18,r*.55,1.14,.08,0xff9838,m=2)
            block(u-.25,y-2.6,.27,.12,1.51,.21,iron)
        for k in range(9):
            def arc(a,f,r):return p(u+cos(a)*r,y+sin(a)*r,f)
            a,b=k*pi/9,(k+1)*pi/9
            face([arc(a,.79,r),arc(a,.79,r+.37),arc(b,.79,r+.37),arc(b,.79,r)],stone if k%3 else ash)
            face([arc(a,.0,r),arc(a,.79,r),arc(b,.79,r),arc(b,.0,r)],iron)
            face([p(u,y,.1),arc(a,.1,r),arc(b,.1,r)],0x16131e)
        if near:
            beam(p(u-1,y-6,.41),p(u-.9,y-3.54,2.4),.33,iron)
            block(u,y-2.7,2.25,.126,1.29,.12)
    block(0,h-6.56,.91,w+.42,.41,3.41)
    block(0,h-6.33,2.54,w+.16,.13,.15,0x855645)
    block(0,h-5.3,2.25,w,.14,.12)
    block(0,h-.68,.71,w+.86,.47,1.82,ash)
    block(0,h-.44,1.61,w+.9,.09,.16,0x99715b)
    if near:
        # Loose red cloth shades outside the furnace level.
        for j in range(7):
            a,b=(j/7-.5)*w,((j+1)/7-.5)*w
            v=h-.61
            f=3.12
            low=v-1.28-.3*sin(j*.44)
            tone=0x8e372d if j%2 else 0x6a2a27
            face([p(a,v,1.24),p(b,v,1.24),p(b,low,f),p(a,low,f)],tone)
            face([p(a,low,f),p(b,low,f),p(b,low-.18-.62*rnd(),f),p(a,low-.51,f)],tone)
        beam(p(-w*.45,h-4,2.21),p(-w*.45,h-1.66,3.13),.13)
        beam(p(w*.45,h-4,2.21),p(w*.45,h-1.66,3.13),.13)
        # Angled stair with corbels stepping along the cliff face
        for j in range(20):
            u=(j/20-.5)*w
            y=h-11.18+j*.246
            block(u,y,1.53,w/20+.025,.35,1.99,ash if j%4 else stone)
            if j%4==0:block(u,y+.45,2.43,.13,1.05,.17)
        beam(p(-w/2,h-10.2,2.43),p(w/2,h-5.32,2.43),.126,stone)
        beam(p(-w/2,h-11.54,2.43),p(w/2,h-6.64,2.43),.37,iron)

def tower(x,z,w,h,d):
    near=abs(x)<38 and z>-65
    col=random.choice([0x514655,0x393747,0x343440,0x645462])
    for j in range(4 if near else 2):
        cliff(x+(rnd()-.5)*w,-16,z+(rnd()-.5)*d,w*.48,h+14+rnd()*3,.37)
    box(x,h-3.8,z,w,6.64,d,col)
    if near:
        for i in range(4):
            u=x-w/2+w*i/3
            box(u,h-7,z,.79,15.2,d+.6,ash)
            box(u,h-3,z,.97,.56,d+.87,stone)
    box(x,h-.41,z,w+.49,.36,d+.64,iron)
    for rot in ([math.copysign(pi/2,-x),0 if z<-20 else pi] if near else [atan2(-x,-20-z)]):
        if not near:rot=math.floor(rot/(pi*.5)+.5)*pi*.5
        a,b=sin(rot)*w*.5,cos(rot)*d*.5
        gallery(x+a,z+b,rot,d if abs(a)>1 else w,h,near)
    # Slate gables, stepped shoulders, monitor roofs and flues.
    pitch=rnd()*2.9+.3
    x0=x+(rnd()-.5)*w*.58
    a,b=x-w*.53,x+w*.53
    for k in [-1,1]:
        t=z+k*d*.53
        face([(a,h,t),(b,h,t),(x0,h+pitch,t)],col)
        X=b if k>0 else a
        face([(X,h,z+d*.54),(X,h,z-d*.54),(x0,h+pitch,z-d*.54),(x0,h+pitch,z+d*.54)],iron if k<0 else 0x413442)
    for j in range(random.randint(1,3)):
        u=x+(rnd()-.5)*w*.83
        high=h+pitch+1+rnd()*8
        wide=.61+.73*rnd()
        box(u,(high+h)/2-2,z,wide,high-h+5,wide,ash)
        box(u,high,z,wide+.29,.45,wide+.29,iron)
        box(u,high-.65,z,wide+.14,.12,wide+.14,stone)
        if rnd()<.3:box(u,high+.28,z,wide*.61,.18,wide*.61,gold,m=2)
for i in range(11):
    tower((-1 if i%2 else 1)*(24+rnd()*6),12-i*5.7,11,7+rnd()*14,12)

for side in [-1,1]:
    for j in range(4):tower(5+side*(20+j*8),-61+10*rnd(),9,9+rnd()*16,11)
for j in range(3):tower(-16,-11-j*9,6.4,6+rnd()*5,9)
for j in range(25):
    a=j*pi*2/25;r=63+rnd()*16
    if 2<=j<=23 and cos(a)>-.48:tower(-r*sin(a),-20-r*cos(a),13+rnd()*6,14+rnd()*28,14)

for side in [-1,1]:
    for j in range(27):
        t=rnd()*156-123
        cliff(side*(55+30*rnd()),-20,t,6+10*rnd(),44+rnd()*61,.71*side)
    for j in range(10):
        cliff(side*(16+5*rnd()),-26,15-7*j,4+rnd()*4,21+rnd()*6,.24)
for j in range(15):
    cliff((1 if j%2 else -1)*(59+6*j),-24,52+rnd()*28,10,57+rnd()*44,.58)
# A lower service walk visible between the balusters.
for l in [-1,1]:
    x=l*11
    box(x,-4.5,-21,4,.72,68,ash)
    for i in range(12):
        z=i*6-54
        box(x,-8,z,2,7,1.43)
        box(x,-4.02,z,4.23,.14,4.5,stone)
        beam((x,-8,z),(x,-4.5,z+3.46),.61)
        beam((x,-8,z),(x,-4.5,z-3.46),.61)
        if i%3==0:box(x,-3.78,z,1.9,.27,2.16,gold,m=2)
for z in [-69,-94]:
    y=6 if z!=-94 else 19
    box(0,y,z,96,1.2,3)
    box(0,y+.73,z,96,.31,3.78,stone)
    for j in range(-5,6):
        box(j*10,y-13,z,1.4,25,2.6)
        ring(j*10+5,y-5.14,z,5,.78,2.48,ash,15,pi)
face([(-142,-12,110),(142,-12,110),(142,-12,-166),(-142,-12,-166)],gold,4)
for x,h,z,side in [(-15,9,-33,1),(-14,12,-47,1),(24,17,-39,-1),(27,12,-8,-1),(-17,11,8,1)]:
    box(x,h,z,.48,10,.64,iron)
    box(x+side*3,h+4,z,10,.35,.48,iron,rz=side*.19)
    box(x+side*2,h+2,z,7,.28,.46,iron,rz=side*.82)
    box(x+side*7.61,h+1.98,z,.067,5.63,.081,iron)
    drum(x+side*7.61,h-.84,z,.77,.96)
    drum(x+side*7.61,h-1.31,z,.78,.1,gold,m=2)
    for j in range(13):
        ring(x+side*7.61,h-.21+j*.38,z,.245,.097,.083,iron,9,rot=.61*(j%2))
    beam((x-1.22*side,h+6.48,z),(x+side*7.61,h+4.9,z),.067)
    beam((x-1.22*side,h+6.48,z),(x-1.22*side,h+3.51,z),.14)
for z in [-6,-33]:
    for i in range(16):
        def wire(u):return (u,15+u*.14-2.6*cos(u*.125),z+.29*u)
        beam(wire(i*2-15),wire(i*2-13),.054)
        if rnd()<.35 and abs(i*2-15)>5:
            u=i*2-15
            a,b,c=wire(u);d,e,f=wire(u+1.6)
            face([(a,b,c),(d,e,f),(d,e-2*rnd(),f),(a,b-1.4,c)],0x7d3228)
finish('Terraces')
# Crown wheel, fins, hub, hanging rails and stream of light in the cleft.
x,y,z=9,39,-121
for r,w,d,col in [(21,2.2,3.4,ash),(19.45,.49,3,iron),(22.23,.29,3.9,0x796c63),(5,1.65,5,iron),(3,.54,6,gold)]:
    ring(x,y,z,r,w,d,col,96,m=2 if col==gold else 0)
for j in range(12):
    a=(j+.38)*pi/6
    box(x+11*cos(a),y+11*sin(a),z,17.4,1.72,1.85,iron,rz=a)
    box(x+19*cos(a),y+19*sin(a),z,2.34,2.56,2.4,stone,rz=a)
    for k in [0,.16,.32]:box(x+21*cos(a+k),y+21*sin(a+k),z,2.96,.28,4,iron,rz=a+k)
for r,w,d,col in [(3.3,1.3,7,stone),(2.1,1.2,7.3,0xfb872d),(1.2,1.2,7.4,0xffbd3d),(.55,1.1,7.5,0xfff3c2)]:
    ring(x,y,z,r,w,d,col,24,m=0 if col==stone else 2)
for i in range(13):
    a=2*pi*i/13
    box(x+3.4*cos(a),y+3.4*sin(a),z+3.54,.81,.56,.63,iron,rz=a)

for i in range(7):
    tower(-26+i*10,-108,11,24+6*sin(i*.61),10)
for l in [-1,1]:
    for j in range(3):
        h=20+9*j
        x=l*(26+11*j)
        box(x,h,-99,36,1.31,4,iron,rz=-l*.08)
        for k in range(5):box(x-14+k*7,h-17,-99,1,37,2,ash)
    for i in range(14):
        cliff(l*(49+rnd()*31),-12,-113+rnd()*32,5+rnd()*11,43+rnd()*62,-l*.47)
finish('Crown')
# The smiths wear scorched leather over rolled indigo sleeves. One moving group per hammer.
def smith(x,y,z,side,index):
    def at(u,v,w):return Vector((x+side*u,y+v,z+w))
    def lathe(a,b,rows,color,mode=0,flat=1):
        a,b=at(*a),at(*b)
        axis=(b-a).normalized()
        right=axis.cross(Vector((0,0,1)))
        if right.length<.05:right=axis.cross(Vector((1,0,0)))
        right.normalize()
        tangent=axis.cross(right)
        last=None
        for t,r in rows:
            rim=[a.lerp(b,t)+r*(right*flat*cos(i*pi/6)+tangent*sin(i*pi/6)) for i in range(12)]
            if last:
                for i in range(12):face([last[i-1],last[i],rim[i],rim[i-1]],color,mode)
            last=rim
    def limb(a,b,r,t,col,mode=0):
        lathe(a,b,[(0,.001),(.05,r*.87),(.21,r),(.74,t*1.1),(.98,t),(1,.001)],col,mode)
    skin=0xc78054;cloth=0x5c5762;hide=0x653a2a;boot=0x241d29
    for s in [-1,1]:
        ankle=(.13*s,.12,.23*s)
        knee=(.13*s+.07,.52,.21*s)
        limb(ankle,knee,.092,.124,0x423547)
        limb(knee,(0,.92,.13*s),.126,.165,0x342938)
        limb((.13*s,.055,.23*s),(.13*s,.39,.23*s),.127,.113,boot)
        limb((.13*s-.08,.093,.23*s),(.13*s+.23,.07,.23*s),.115,.083,boot)
    lathe((0,.84,0),(.21,1.52,0),[(0,.1),(.09,.24),(.37,.23),(.77,.325),(.93,.31),(1,.135)],cloth,flat=.78)
    lathe((.04,.59,0),(.21,1.42,0),[(0,.32),(.28,.296),(.6,.24),(.95,.29),(1,.26)],hide,flat=.83)
    limb((.09,.94,0),(.111,1.02,0),.26,.26,boot)
    limb((.23,1.4,0),(.31,1.61,0),.124,.126,skin)
    lathe((.38,1.49,0),(.29,1.81,0),[(0,.065),(.29,.139),(.69,.157),(1,.04)],skin)
    lathe((.33,1.56,0),(.29,1.84,0),[(0,.158),(.45,.17),(.84,.131),(1,.003)],boot)
    limb((.32,1.641,0),(.31,1.69,0),.176,.176,0x97452e)
    limb((.453,1.538,0),(.467,1.625,0),.082,.071,0x291e27)
    for s in [-1,1]:
        shoulder=(.19,1.397,s*.263);elbow=(.34,1.16,s*.358)
        limb(shoulder,elbow,.128,.109,cloth)
        limb((.26,1.26,s*.32),(.307,1.216,s*.343),.133,.129,0xa69178)
        m=index if s==1 else 0
        wrist=(.64,1.098,s*.208)
        limb(elbow,wrist,.106,.066,skin,m)
        limb((.528,1.123,s*.256),(.69,1.092,s*.182),.09,.084,hide,m)
        if s==1:
            limb((.545,1.09,.24),(1.01,1.066,.066),.031,.033,0x985434,m)
            box(*at(.976,1.083,.076),.18,.29,.16,0x413744,m=m)
            box(*at(.976,.953,.076),.184,.054,.167,0x8e7b6a,m=m)
        else:
            limb((.60,1.087,-.22),(1.04,.901,-.066),.022,.026,iron)
    X,Y,Z=at(.994,0,0)
    drum(X,Y+.285,Z,.341,.57,0x482d25)
    for h in [.1,.49]:drum(X,Y+h,Z,.355,.072,iron)
    box(X,Y+.67,Z,.35,.29,.43,iron)
    box(X,Y+.805,Z,.45,.124,.83,stone)
    box(X,Y+.893,Z,.191,.047,.55,gold,m=2)
    for i in range(3):box(X+side*.36,Y+.03,Z-.54+i*.19,.39,.075,.09,iron,ry=.14*i)
for j,(s,l) in enumerate([(14,1),(24,-1),(34,1)]):
    smith(bend(s)+l*(width(s)-1.6),level(s),-s,l,j+12)
finish('Hammerers')

# Modules have their pivot on the bank, facing across the water. Keep their footprints off the walking surface.
random.seed(384)
def pier():
    box(0,-9,0,9,17,13,ash)
    for y in [-7,-2,-.8]:box(0,y,0,10,.39,14,stone)
    for z in [-6,-2,2,6]:
        box(-4.52,-6,z,.9,12,.87)
        box(-4.52,-.17,z,1.22,.85,1.17,stone)
    for i in range(13):
        box(0,-.44,i-6,9.7,.32,.96,0x806252)
    for i in range(9):box(-3+rnd()*3,0,-5+rnd()*10,.74,.91,.74,0x8c633f,ry=rnd())
for n in range(3):
    pier()
    if n==0:
        # The old lift runs on a pair of linked flywheels.
        for z,r in [(-2,4.2),(3.8,1.8)]:
            for x in [-2,1.4]:
                box(x,2,z,.79,7,.8)
                for radius,w,c in [(r,.62,iron),(r-.4,.11,gold),(.74,.37,stone)]:
                    ring(0,0,0,radius,w,.55,c,32,m=2 if c==gold else 0)
                    for i in range(len(points)-32*16,len(points)):
                        a,b,h=points[i];points[i]=(x-b,-z-a,h+4.31)
                for j in range(8):
                    a=j*pi/8
                    box(x,4.31,z,.29,r*2,.21,stone,rx=a)
            for i in range(20):
                a=i*pi/10
                box(-.3,4.31+sin(a)*r,z+cos(a)*r,3.8,.65,.36,0x695450,rx=-a)
    if n==1:
        # Workers’ walk-ups; awnings and washing underneath deep eaves.
        for j in range(3):
            y=j*3.47
            box(1,y+1.6,0,6,3.4,11,0x987460)
            box(0,y+3.33,0,9,.36,12,iron)
            for k in range(-4,5,2):
                box(-2.01,y+1.9,k,.2,1.59,1.1,gold if rnd()<.5 else iron,m=2)
                box(-2.19,y+1.9,k,.19,1.65,.094)
                box(-2.19,y+1.9,k,.19,.089,1.2)
                box(-3.2,y+1.62,k+1,.19,3.58,.22)
        for t in [-1,1]:box(1+t*1.98,11.31,0,5.24,.51,12.95,0x623746,rz=-t*.46)
        for i in range(9):box(-3.45,5.42+rnd(),i-4,.08,1.61,.87,random.choice([0xaa4834,0xa9aea5,0x527489]),rz=rnd()*.41)
    if n==2:
        for i in [-1,1]:
            z=3*i
            drum(0,5,z,2.7,10,stone)
            for h in [1,6,9,10]:drum(0,h,z,2.9,.37,iron)
            for h in [1.32,1.6,5.6]:drum(0,h,z,2.73,.14,gold,m=2)
            drum(0,15,z,1.1,10,ash)
            for h in [12,16,19,20]:drum(0,h,z,1.37,.46,iron)
            for j in range(8):box(-2.86,3.51,z-1.6+j*.4,.47,3.4,.21,iron)
            box(-2.69,3.51,z,.13,3.24,2.9,0xff6318,m=2)
    finish(['Mill','Housing','Stacks'][n])
# Carved strata, scree, signal poles and the ochre quartz vein.
for v in range(3):
    for j in range(11):
        x,z=4+12*rnd(),(rnd()-.5)*18
        height=6+8*rnd()+v*6
        radius=3.5+rnd()*3
        ring0=[]
        for k in range(9):
            y=-16+k*(height+16)/8
            radius*=.84+rnd()*.23
            ring1=[(x+radius*cos(a*.7854),y+rnd()*.65,z+radius*sin(a*.7854)) for a in range(8)]
            if k:
                for a in range(8):
                    face([ring0[a-1],ring0[a],ring1[a],ring1[a-1]],random.choice([0x725266,0x826173,0x483e53,0x504956]))
            ring0=ring1;x+=rnd()*.85
        for a in range(8):face([ring1[a-1],ring1[a],(x,y+.8,z)],0x937267)
    for j in range(26):
        box(rnd()*3,-4+rnd()*6,rnd()*17-8,2,5*rnd(),2,ash,rx=rnd(),rz=rnd())
    finish('Basalt'+str(v))
# Lattice crane and the abandoned casting it was carrying.
for i in [-1,1]:
    box(i*1.65,0,0,.68,29,1.46,iron)
    for j in range(7):box(0,j*2.93-5,0,.35,4.31,1,stone,rz=i*.85)
box(-4,14,0,21,1.5,2.2,iron)
for i in range(14):box(-14+i*1.5,14,0,.13,1.98,2.38,stone,rz=(-1)**i*.73)
for i in [-1,1]:
    box(-11,10,i*.63,.11,8,.11)
    box(-5,15.81,i*.73,.15,11,.16,0x544350,rz=1.28)
drum(-11,6.52,0,1.51,1.72,stone)
drum(-11,6,0,1.64,.13,gold,m=2)
finish('Crane')
# A gallery in the distance; the arches carry water back uphill.
for i in [-1,1]:
    box(i*11,0,0,3.2,71,7,stone)
    box(i*11,29,0,4,.86,8,iron)
for y in [0,20]:
    ring(0,y,0,9.94,1.54,5.2,stone,24,pi)
    box(0,y+10,0,24,1,7,iron)
    box(0,y+11,0,24,.47,7.23,0xba7b52)
finish('Aqueduct')
# A beating station suspended off the causeway. Blank billets on the
# infeed, finished bars under the guard, live coals beneath the arch.
box(0,-.31,0,4,.58,5,ash)
for j in (-1,1):
    box(.47,-3,j*2.08,.38,6,.47,iron)
    beam((.53,-3,j*2.08),(-1.85,-.35,j*2.08),.26)
    for i in range(3):box(.32,.08+i*.136,j*1.54,2.13,.14,.21,0x885042,ry=.035*i)
box(.26,-.013,.32,1.8,.11,.93,0xff5418,m=4)
smith(0,0,0,-1,15)
finish('Billet works')
# Hot channel below the trestles, with poured seams and clinker.
face([(-124,-12.1,-40),(124,-12.1,-40),(124,-12.1,100),(-124,-12.1,100)],iron,6)
for i in range(23):
    x=115*(2*rnd()-1)
    box(x,-12,rnd()*70,1+rnd()*5,.89,2+14*rnd(),ash,ry=.33*rnd())
finish('Race')

# Blender holds a reusable module per layer. Store packed color, normal and UV per split vertex.
def clamp(x):return min(255,max(0,int(x)))
with gzip.GzipFile(str(out/'ironworks.bin'),'wb',mtime=0) as f:
    for obj,tags,instances in meshes:
        mesh=obj.data
        buf=bytearray()
        index=[]
        for poly,(col,m,uv) in zip(mesh.polygons,tags):
            n=poly.normal; nx,ny,nz=n.x,n.z,-n.y
            centre=poly.center
            x,y,z=centre.x,centre.z,-centre.y
            rgb=[col>>16,(col>>8)&255,col&255]
            if m==0 or m>=12:
                sun=max(0,-nx*.72+ny*.56-nz*.41)
                intensity=.46+.27*sun+.4*max(0,ny)+.115*rnd()
                bounce=82/max(82,(x+6.57)**2+(y-4)**2+(z+24)**2)
                rgb=[clamp(a*intensity+bounce*b+max(0,ny)*c) for a,b,c in zip(rgb,[17,7,2],[36,28,21])]
            i=len(buf)//18
            for j,vi in enumerate(poly.vertices):
                q=mesh.vertices[vi].co
                buf.extend(struct.pack('<hhhbbbBBBBhhx',round(q.x*180),round(q.z*180),round(-q.y*180),round(nx*127),round(ny*127),round(nz*127),*rgb,m,round(uv[j][0]*32767),round(uv[j][1]*32767)))
            index.extend((i,i+1,i+2))
            if len(poly.vertices)==4:index.extend((i,i+2,i+3))
        print(obj.name,len(buf)//18,len(index)//3,len(instances))
        f.write(struct.pack('<III',len(buf)//18,len(index),len(instances)))
        f.write(buf);f.write(np.array(index,dtype='<u4').tobytes());f.write(np.array(instances,dtype='<f4').tobytes())
# Dry-brushed monochrome pigment; a broad pass, scumbling and individual bristles.
random.seed(72)
im=Image.new('L',(1024,1024),144)
draw=ImageDraw.Draw(im)
for size,count in [(141,860),(65,1920),(18,4100)]:
    for i in range(count):
        x=rnd()*1090-42;y=rnd()*1090-42
        l=size*(.35+rnd());w=l*(.11+.45*rnd())
        v=clamp(151+random.gauss(0,30))
        draw.polygon([(x,y),(x+l*.55,y-l*.25),(x+l,y-l*.51),(x+l*.87,y-l*.42+w),(x+3,y+w)],v)
        for j in range(4):
            t=y+w*rnd()
            draw.line((x-2,t,x+l*(.69+rnd()*.41),t-l*.49),clamp(v+random.gauss(0,19)))
im.convert('RGB').save(out/'bristle.webp',quality=84)
# Blade of daylight through smoke. The crown and silhouettes are meshes, not in this sky.
im=Image.new('RGB',(1536,768))
d=ImageDraw.Draw(im)
for y in range(768):
    k=min(1,y/540)
    d.line((0,y,1536,y),(int(92+k*99),int(103+k*98),int(138+k*78)))
for i in range(24000):
    x=rnd()*1740-80;y=rnd()*950-60
    k=min(1,y/540)
    l=rnd()**3*94+6;w=l*(rnd()*.44+.024)
    a=1-.48*abs(x-830)/890+.095*sin(x*.023+y*.017)+random.gauss(0,.033)
    v=tuple(clamp(c*a) for c in (108+k*103,124+k*96,149+k*87))
    d.polygon([(x,y),(x+l*.83,y-l),(x+l*.68+w,y-l*.84),(x+w,y)],v)
im.save(out/'flue.webp',quality=86)
# Bake broad beams and radiant bounce for moving and static receivers.
im=Image.new('RGB',(128,512))
for i in range(128):
    for j in range(512):
        x=(i+.5)/4-14;z=(j+.5)/4-80
        beam=any(lo<-z+.64*x<hi for lo,hi in [(6.4,7.23),(11.5,15.2),(21.5,22.17),(22.55,24.8),(33,38.8),(39.1,39.58),(49,53)])
        im.putpixel((i,j),(255*beam,174,clamp(2040/hypot(x+6.57,z+24))))
im.save(out/'irradiance.webp',lossless=True)
# 8 exposed drawings each: fire, smoke, vapour, sparks, sword swathe.
atlas=Image.new('RGBA',(2048,1792))
def ink(color,*nodes):
    line=[nodes[0]]
    for seg in nodes[1:]:
        a=np.array(line[-1])
        if len(seg)==2:line.append(seg);continue
        b,c=map(np.array,(seg[:2],seg[2:4]))
        for t in np.arange(1,18)/17:
            v=(1-t)**2*a+2*t*(1-t)*b+t*t*c
            if len(seg)==6:v=(1-t)*v+t*((1-t)**2*b+2*t*(1-t)*c+t*t*np.array(seg[4:]))
            line.append(tuple(v))
    d.polygon(line,color)
for i in range(8):
    a=pi*i/4;s,c=sin(a),cos(a)
    cel=Image.new('RGBA',(256,256));d=ImageDraw.Draw(cel)
    # Rising tongues tear away into smaller flecks. Eight different silhouettes.
    for j in range(15):
        t=(j*.376+i/8)%1
        x=126+(63*sin(j*9)+28*sin(9*t+j))*(.4+t)
        y=248-191*t
        w=(1-t)*28+3
        h=24+71*(1-t)
        dx=27*sin(8*t+j)
        ink('#ff7426df' if j%2==0 else '#ffba3ee7',(x-w,y),(x-w*1.6,y-h*.51,x+dx,y-h),(x+dx*.17,y-h*.64,x+w*1.3,y-h*.41,x+w,y),(x+7,y-14,x-6,y-2))
        if t<.69:ink('#fff6a8',(x-w*.72,y),(x-w*.78,y-h*.29,x+dx*.63,y-h*.65),(x+w*.85,y-h*.3,x+w*.4,y))
    ink('#fff9ba',(89,252),(112,233,128,168+22*c),(135,196,147,233,175,252))
    atlas.paste(cel,(256*i,0))
    cel=Image.new('RGBA',(256,512));d=ImageDraw.Draw(cel)
    for j in range(5):
        t=(j+i/8)/5
        x=107+38*sin(t*7.9)+t*18;y=500-t*425
        k=.36+t*.69
        def cloud(col,*nodes):
            ink(col,*[tuple((x if a%2==0 else y)+k*v for a,v in enumerate(node)) for node in nodes])
        alpha=int(201*min(1,t*9,3*(1-t)))
        cloud((130,110,136,alpha),(-31,81),(-76,44,-75,4,-43,-15),(-85,-87,23,-98,38,-57),(103,-33,45,38,12,22),(49,-19,-42,-1,-31,81))
        cloud((205,175,169,alpha),(-36,62),(-83,12,-27,-34),(3,-77,46,-46),(-11,-68,-59,17,-36,62))
        cloud((255,204,153,int(alpha*.74)),(-62,22),(-72,-11,-27,-41),(-58,-12,-62,22))
        cloud((229,204,190,alpha),(-36,-47),(-12,-79,24,-65),(-12,-68,-36,-47))
    atlas.paste(cel,(256*i,256))
    cel=Image.new('RGBA',(256,256));d=ImageDraw.Draw(cel)
    ink('#d8b6a770',(2,161),(58,123+6*s,75,136),(113,146,139,121),(186,83+6*s,254,109),(203,101,193,141,134,144),(86,146,2,161))
    ink('#ebcfc03d',(25,168),(61,134,111,151),(192,158,243,111),(193,171,142,165))
    atlas.paste(cel,(256*i,768))
    cel=Image.new('RGBA',(256,256));d=ImageDraw.Draw(cel)
    for j in range(38):
        t=(j*.793+i/8)%1
        x=128+93*sin(25*j)+13*t;y=240-215*t
        ink('#ffdb79' if j%3 else '#ff9340',(x,y),(x+1,y-6),(x+4,y-10-j%8),(x+3,y-4))
    atlas.paste(cel,(256*i,1024))
    cel=Image.new('RGBA',(256,256));d=ImageDraw.Draw(cel)
    for j in range(14):
        y=36+j*10
        x=rnd()*91+11
        ink('#ffdd91' if j>3 else '#fff8ec',(x,y),(141,19+y,247,y-7),(161,y+28,x,y))
    atlas.paste(cel,(256*i,1280))
    cel=Image.new('RGBA',(256,256));d=ImageDraw.Draw(cel)
    for j in range(23):
        angle=j*2.399+.12*sin(j)
        u,v=cos(angle),sin(angle)
        r=(.35+.65*((j*.61)%1))*113
        start=r*(i/8)**.65
        end=r*(.48+i*.13) if i<4 else r
        w=(8-i)*(.35+1.21*((j*.83)%1))
        if i>3 and j%2:continue
        color=['#ff9132','#ffdc65','#fffce4'][j%3]
        ink(color,(128+u*start,128+v*start),(128+u*(start+5)-v*w,128+v*(start+5)+u*w),(128+u*end,128+v*end),(128+u*(start+4)+v*w*.33,128+v*(start+4)-u*w*.33))
    atlas.paste(cel,(i*256,1536))
atlas.save(out/'exposures.webp' ,quality=90)
# Full-scale road atlas, metres in the coordinate system of its module.
# Red: stone reflectance; green: open water; blue: soot and directional wear.
from PIL import ImageFilter
random.seed(748)
canvas=Image.new('RGB',(1024,4096),(38,0,5))
d=ImageDraw.Draw(canvas)
def slab(points,value):
    d.polygon(points,(value,0,80))
    for k in range(3):
        for i in range(len(points)):
            a,b=points[i-1],points[i]
            f=rnd()*.65
            g=f+.07+rnd()*.25
            d.line([(a[0]+(b[0]-a[0])*q,a[1]+(b[1]-a[1])*q) for q in (f,g)],(min(255,value+int(16+rnd()*40)),0,95),1+int(2*rnd()))
for j in range(62):
    y=j*4096/61;h=4096/61
    x=-round(rnd()*155)
    while x<1024:
        w=int(100+rnd()*142)
        corners=[(x+3,y+6),(x+8,y+2),(x+w-7,y+2),(x+w-1,y+4),(x+w-2,y+h-5),(x+w-8,y+h-1),(x+4,y+h-1),(x+1,y+h-5)]
        v=int(87+rnd()*54)
        slab(corners,v)
        for i in range(28):
            u=x+9+rnd()*(w-28);t=y+3+rnd()*(h-9)
            l=min(x+w-u-3,3+rnd()*47)
            d.polygon([(u,t),(u+l,t-1),(u+l*.62,t+2),(u-3,t+3)],(clamp(v+random.gauss(0,12)),0,75))
        x+=w
for i in range(220):
    x=rnd()*1024;y=rnd()*4096
    r=rnd()*164+13
    for j in range(22):
        u=x+random.gauss(0,r*.3);v=y+random.gauss(0,r*.15);w=r*rnd()*.4
        d.polygon([(u,v),(u+w,v-2),(u+w*.66,v+2),(u-3,v+4)],(45+int(rnd()*48),0,1))
for x,y,w,h in [(178,950,204,82),(258,1300,106,38),(720,1490,119,38),(126,1788,161,46),(316,1894,135,62),(240,2035,224,82),(341,2140,112,62),(662,2430,115,31),(216,2615,141,52),(155,2826,112,32),(842,3104,140,75),(76,3442,74,47)]:
    for j in range(100):
        t=rnd()*2-1;v=y+t*h;u=x+random.gauss(0,w*.21)+t*w*.28
        l=w*(1-t*t)*(.12+rnd()*.64)
        d.polygon([(u,v),(u+l,v-4),(u+l*.71,v+4),(u-l*.38,v+8)],(68,210+int(45*rnd()),10))
canvas=canvas.filter(ImageFilter.GaussianBlur(.52))
canvas.save(out/'paving.webp',quality=88)
