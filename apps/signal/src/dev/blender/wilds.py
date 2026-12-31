"""Signal: Splitwater fragments, the Black Comb and the Rootvault.
Nominal metres in begin(), Y up, bottom centre, +Z front. The giant pairs
share one transform each. Both leave x = [-1.25, 1.25] through all Z
clear to 3 m. Root arch: [-2, 2] clear to 3 m, landing at 4.6.
"""

import sys
from math import cos, sin, tau, pi
from pathlib import Path
from random import Random

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parent))

from mathutils import Vector
from architecture import _poly, plain_box, add_ivy_strand
from crowns import crown_mesh
from parcel import Part, pack

parts = []
rng = Random(9307)
signs = (-1, 1)


def begin(name, w, h, d, step=.19, leaf=False):
    global p
    p = Part(name, alpha=leaf, step=step)
    p.norm_scale = (w, h, d)
    parts.append(p)


def box(tag, x, y, z, w, h, d, **kw):
    plain_box(p, x, y, z, w, h, d, tag, **kw)


def loft(tag, rows, caps=True):
    rows = [list(map(Vector, row)) for row in rows]
    if caps:
        _poly(p, rows[0][::-1], tag)
        _poly(p, rows[-1], tag)
    for a, b in zip(rows, rows[1:]):
        for i in range(len(a)):
            _poly(p, [a[i-1], a[i], b[i], b[i-1]], tag, tint=.94)


def panel(tag, path, back, front):
    loft(tag, [[(x, y, z) for x, y in path] for z in (back, front)])


def beam(tag, start, end, width, depth=None):
    a, b = Vector(start), Vector(end)
    axis = (b-a).normalized()
    side = axis.cross(Vector((0, 0, 1)))
    u = (side.normalized() if side.length else Vector((1, 0, 0))) * (width/2)
    v = axis.cross(u).normalized() * ((depth or width)/2)
    loft(tag, [[c-u-v, c+u-v, c+u+v, c-u+v] for c in (a, b)])


def lathe(tag, x, z, profile, n=8, caps=True):
    loft(tag, [[(x + r*cos(tau*i/n), y, z - r*sin(tau*i/n)) for i in range(n)]
               for y, r in profile], caps)


def limb(path, n=7, tag=6):
    pts = [Vector(a[:3]) for a in path]
    start = len(p.verts)
    p.tube(pts, [a[3] for a in path], sides=n, sway_tip=0, tag=tag, tint=.97)
    if pts[0].y == 0:
        for i in range(start,start+n+1):
            x,b,_ = p.verts[i]
            p.verts[i] = (x,b,0)


def leaves(x, y, z, w, h, d, n=6):
    points, normals, faces = crown_mesh(Vector((x, y, z)), Vector((w, h, d)), rng.random()*tau, n)
    start = len(p.verts)
    for v, normal in zip(points, normals):
        p.add_vert(v, 4, .5, .5, normal=normal, sway=.34, tint=.71+.21*normal.y, tag=9)
    p.faces.extend(tuple(start+i for i in face) for face in faces)


def arcade(gate=False):
    r, spring, rise, half, h, depth = (1.504, 4.21, 1.38, 2.8, 6.8, .9) if gate else (1.004, 3.21, .64, 1.4, 4.2, .35)
    for s in signs:
        x = s*(half+r)/2
        box(3, x, h/2, 0, half-r, h, depth*2)
        for y, dy in [(.29,.58), (spring-.19,.28), (h-.15,.3)]:
            box(2, x, y, depth+.065, half-r, dy, .13)
        if gate:
            box(4, s*2.35, 2.64, .89, .78, 5.28, .34, taper_top=.7)
            box(6, s*1.72, 2.1, .93, .26, 4.2, .23)
    def arc(i, extra):
        a = i*pi/9
        return (-(r+extra)*cos(a), spring+(rise+extra)*sin(a))
    for i in range(9):
        a, b = arc(i,0), arc(i+1,0)
        panel(2, [a,b,(b[0],h),(a[0],h)], -depth,depth)
        t = (.43 if gate else .21)*(1.3 if i==4 else rng.uniform(.87,1))
        panel(3 if i%3 else 1, [a,b,arc(i+1,t),arc(i,t)], depth,depth+rng.uniform(.09,.17))


begin('stump', 2.6, 9.4, 3.2)
box(4, 0,.65,0,2.4,1.3,3.2,taper_top=.83)
box(3, 0,3.96,0,1.74,5.48,2.87,taper_top=.81)
box(2, 0,6.63,0,1.97,.39,3.14)
panel(2,[(-.74,6.8),(.74,6.8),(1.3,8.67),(-1.3,8.67)],-1.42,1.42)
for s in signs:
    beam(3,(s*.75,6.84,1.39),(s*1.15,8.19,1.39),.31,.38)
    for i,height in enumerate([8.98,9.4,9.16,9.28] if s>0 else [9.4,9.07,8.8,9.13]):
        box(3, (i-1.5)*.64,(8.62+height)/2,s*1.31,.64,height-8.62,.44)
box(14,0,8.59,1.52,.24,.31,.39)
loft(14,[[(cos(a)*(.43+.09*cos(b)),8.2+sin(a)*(.43+.09*cos(b)),1.68-.09*sin(b))
          for b in (j*tau/6 for j in range(6))] for a in (i*tau/14 for i in range(15))], False)

begin('gable_b',8.4,4.2,.5)
for i in range(7):
    w = 8.4-i*1.2
    box(2,0,i*.6+.24,0,w,.48,.5)
    box(3,0,i*.6+.54,.05,w,.12,.6)
begin('gable_c',8.4,4.2,.5)
panel(2,[(-4.2,0),(.62,0),(-.86,1.91),(-1.43,2.77)],-.25,.25)
for x in (-1.36,0,1.36,2.72):
    h = 4.07-abs(x)
    box(6,x,h/2,.08,.2,h,.32)
for s in signs:
    beam(6,(0,4.1,0),(s*4.1,.1,0),.24,.5)
beam(7,(-1.31,.18,.27),(1.28,2.56,.27),.16,.18)
begin('oriel',2.8,3.4,1.3)
for x in (-1,0,1):
    beam(3,(x,.096,-.55),(x,1.09,.5),.23,.26)
box(7,0,1.21,0,2.72,.44,1.3)
box(22,0,2.19,-.08,2.46,1.52,1.14)
for x in (-1.24,-.42,.42,1.24):
    box(6,x,2.19,.51,.14,1.52,.28)
box(7,0,2.47,.53,2.58,.1,.18)
box(20,0,3.175,0,2.8,.45,1.3,taper_top=.77)
begin('gate',5.6,6.8,1.8)
arcade(True)
box(3,0,6.56,.07,5.6,.36,1.94)
begin('stall',2.8,2.6,2)
for x in (-1.24,1.24):
    for z in (-.81,.81):
        h = 2.46 if z<0 else 2.07
        box(6,x,h/2,z,.116,h,.116)
box(7,0,.91,.53,2.8,.15,.93)
for i in range(7):
    x = (i-3)*.4
    tag = 11 if i%3==0 else 12
    beam(tag,(x,2.56,-.98),(x,2.09,.98),.4,.052)
    h = rng.uniform(.14,.32)
    panel(tag,[(x-.2,2-h),(x+.2,2.07-h),(x+.2,2.1),(x-.2,2.1)],.95,1)


def slate(left, right, bottom, top, count):
    box(16,(right+left)/2,(top+bottom)/2,-.024,right-left,top-bottom,.552)
    for i in range(count):
        y = bottom+(top-bottom)*i/count
        cuts = [left,right]
        if right-left>1.3:
            cuts.insert(1,rng.uniform(left+.42,right-.42))
        for a,b in zip(cuts,cuts[1:]):
            h = (top-bottom)/count
            panel(3 if rng.random()<.39 else 4,[(a,y),(b,y+.018),(b,y+h-.024),(a,y+h)],.23,rng.uniform(.304,.414))


for name,r,sill,lintel in [('comb_wall',0,0,0),('comb_window',.452,1.03,2.435),('comb_door',.853,0,2.605)]:
    begin(name,2.8,3.4,.6)
    if r:
        for s in signs:
            slate(*sorted((s*1.4,s*r)),0,lintel,7)
        if sill:
            slate(-r,r,0,sill,3)
            box(6,0,sill-.08,.075,1.48,.16,.71)
        box(6,0,lintel+.14,.053,2.8,.28,.7)
        slate(-1.4,1.4,lintel+.28,3.4,2)
    else:
        slate(-1.4,1.4,0,3.4,10)

begin('comb_roof',2.8,6.2,4.7)
for i in range(10):
    y,z = .6*i,2.35-.45*i
    loft(20,[[(x,y,z-.19),(x,y+.17,z),(x,y+.77,z-.45),(x,y+.6,z-.65)] for x in (-1.4,1.4)])
begin('comb_gable',8.4,6.2,.6)
panel(6,[(-4.2,0),(4.2,0),(0,6.2)],-.3,.3)
for x in range(-3,4):
    h = (4.2-abs(x)-.1)*6.2/4.2
    box(7,x,h/2,.34,.19,h,.21)
begin('shelter',5.6,3.6,4.4)
for x in (-2.46,2.46):
    box(4,x,1.58,1.79,.65,3.16,.7)
loft(3,[[(x,0,-2.2),(x,0,2.2),(x,3.35,2.2)] for x in (-2.8,-2.21)])
loft(4,[[(x,0,-2.2),(x,0,-1.19),(x,.77,-1.19)] for x in (-2.8,2.8)])
loft(3,[[(x,0,-2.2),(x,3.26,2.2),(x,3.6,2.2),(x,.34,-2.2)] for x in (-2.8,2.8)])
begin('mast',1.4,11,1.4,.13)
lathe(4,0,0,[(0,.7),(.82,.56),(1.04,.38)])
limb([(0,.87,0,.28),(-.42,4,0,.18),(-.36,7,0,.16),(-.53,10.96,.21,.093)])
for y in (1.32,6.7,9.42):
    lathe(14,-.38 if y>2 else -.09,0,[(y,.26),(y+.12,.26)])
for i in range(3):
    x = i*.29-.32
    panel(12,[(x,7.88-i*.44),(x+.29,7.17-i*.43),(x+.29,10.36-i*.23),(x,10.66-i*.23)],.06,.14)
begin('cistern',4.2,5,4.2)
lathe(4,0,0,[(0,2.1),(.48,2.1),(.69,1.84),(3.91,1.78),(4.29,2.05),(5,2.05),(5,1.68),(3.87,1.55)],12)
for y in (1.19,3.68):
    lathe(14,0,0,[(y,1.91),(y+.158,1.91)],12,False)


begin('bent_pine_wood',4,9,4,.16)
spine = [(-1.41,0,0,.32),(-1.22,2.52,.23,.23),(.22,4.84,0,.19),(.35,6.12,-.15,.135),(1.28,8.12,.08,.08),(1.34,8.94,.11,.027)]
limb(spine)
sprays = []
for i in range(16):
    t = i/16
    y = 2.94+5.69*t
    a,b = next((a,b) for a,b in zip(spine,spine[1:]) if b[1]>=y)
    base = Vector(a[:3]).lerp(Vector(b[:3]),(y-a[1])/(b[1]-a[1]))
    end = base+Vector((cos(i*2.39),-.33,sin(i*2.39)))*(1.26-t)
    end.x = max(-1.61,min(1.59,end.x+.24))
    limb([(*base,.083),(*end,.031)],5)
    if i%5:
        sprays.append((end.lerp(base,.28),t))
begin('bent_pine_leaf',4,9,4,.18,True)
for v,t in sprays:
    leaves(*v,.54-.31*t,.44,.54-.3*t,5)
leaves(1.34,8.42,.08,.33,.51,.36)


def giant(second):
    name = 'giant_b' if second else 'giant'
    begin(name,16,34,16,.47)
    p.ao_distance = 2.6
    for s in signs:
        for i,z in enumerate((-5.7,0,5.4)):
            x = s*(4.1 if i!=1 else 6.34)
            limb([(x,0,z,1.08),(x*.89,1.62,z*.91,.94),(s*3.13,3.98,z*.72,1.03),
                  (s*1.53,5.27,z*.42,1.16),(0,7.63,0,1.24)],9)
    spine = ([(0,5.18,0,1.95),(.65,8.7,0,1.78),(2.56,13.4,-1,1.62),
              (2,18,-1,1.32),(-1,23,1,1.19),(-3,27,2,.82),(-2,32,1,.2)]
             if second else [(0,5.38,0,2.18),(-1,9.3,.52,1.87),(-3,17,.4,1.6),
                             (-1.6,20.5,0,1.45),(2.4,26,-1,1.22),(3,31,-1,.3)])
    limb(spine,15)
    tips = [spine[-1][:3]]
    for i in range(7):
        a = i*2.38+second*2.14
        x,y,z,r = spine[2+i%3]
        end = (5*cos(a),21+1.47*i,5*sin(a))
        mid = ((x+end[0])*.5,y+1.45,(z+end[2])*.5)
        limb([(x,y,z,r*.71),(*mid,.73),(end[0],end[1]-1,end[2],.54),(*end,.26)],9)
        tips.append(end)
    begin(name+'_crown',16,34,16,.58,True)
    for x,y,z in tips:
        leaves(x,y,z,2.43,1.63,2.34,9)
        for i in range(4):
            a = i*1.57+rng.random()
            leaves(x*.89+1.74*cos(a),y+rng.uniform(-1.22,1),z*.89+1.74*sin(a),1.4,.85,1.26)


giant(False)
giant(True)
begin('root_arch',9,4.6,2.4)
loft(6,[[(x-w,y0,z-.9),(x+w,y0,z-.9),(x+w,y0,z+.9),(x-w,y0,z+.9)]
        for x,w,y0,z in [(-3.64,.86,0,0),(-3.26,.73,2.46,.12),(-2.87,.82,3.32,0)]])
for s in signs:
    panel(6,[(s*x,y) for x,y in [(2.63,0),(4.5,0),(3.36,3.87),(1.41,4.6),(1.41,3.66),(2.31,3.11)]][::s],-1,1)
box(7,0,4.13,0,2.84,.94,2.4)
begin('root_step',3,1.7,3.2)
for i in range(10):
    h = (i+1)*.17
    box(6,0,h/2,1.44-i*.32,3,h,.32)
for name in ('cloister','cloister_ivy'):
    begin(name,2.8,4.2,.7)
    arcade()
    if name.endswith('ivy'):
        for x,h in [(-1.17,1.84),(-.91,.54)]:
            add_ivy_strand(p,Vector((x,4.14,.33)),(0,-1,0),(0,0,1),h,rng,.072,.126)
begin('vault_rib',6,6.5,.8)
box(4,-2.61,1.39,0,.78,2.78,.8)
for i in range(8):
    def curve(j,t):
        a = j*pi/16
        return 3-(5.27+t)*cos(a),2.72+(3.17+t)*sin(a)
    panel(2 if i%3 else 3,[curve(i,0),curve(i+1,0),curve(i+1,.61),curve(i,.61)],-.31,.31)
begin('fallen',5,1.6,1.6)
loft(3,[[(x,.8+r*cos(i*tau/10),r*sin(i*tau/10)) for i in range(10)]
        for x,r in [(-2.5,.8),(-2,.8),(-1.83,.56),(1.91,.48),(2.15,.76),(2.5,.76)]])

begin('horn_post',1.6,5.2,1.6,.14)
box(6,0,2.23,0,.44,4.46,.45)
lathe(4,0,0,[(0,.8),(.74,.59),(.95,.36)])
loft(14,[[(x,y+r*cos(i*tau/10),r*sin(i*tau/10)) for i in range(10)]
         for x,y,r in [(-.8,3.99,.083),(-.31,4.04,.12),(.39,4.36,.27),(.8,4.71,.49),(.8,4.71,.41),(.42,4.39,.19)]])
box(7,0,1.59,.34,.19,.15,.87)
lathe(14,0,.47,[(1.66,.14),(1.88,.32)])
lathe(23,0,.47,[(1.88,.29),(1.96,.21)])
begin('camp',3,1.2,3,.14)
for i in range(9):
    a = tau*i/9
    box(4,.54*sin(a),.13,.54*cos(a),.34,rng.uniform(.18,.26),.26,yaw=a,taper_top=.83)
for s in signs:
    box(6,1.18*s,.24,0,.59,.48,1.92)
    box(7,1.18*s,.79,s*.56,.53,.62,.48,taper_top=.83)
    box(11,1.18*s,1.08,s*.56,.6,.24,.31)
    beam(6,(-.29,.1,.11*s),(.28,.29,-.11*s),.16)
lathe(23,0,0,[(.06,.37),(.25,.26)])
for x in (-.18,.08,.21):
    limb([(x,.21,0,.13),(x-.08,rng.uniform(.53,.87),.05,.013)],5,25)


for part in parts:
    w,h,d = part.norm_scale
    print(part.name, len(part.verts), [(round(min(axis),3), round(max(axis),3)) for axis in zip(*[(x,y,-b) for x,b,y in part.verts])])
    for x,b,y in part.verts:
        assert (abs(x)<=w/2+.0001 and -.0001<=y<=h+.0001 and -d/2-.0001<=-b<=d/2+.18), (part.name,x,y,-b)

pack('wilds',parts)
