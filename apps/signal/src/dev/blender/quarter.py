"""Splitwater. Metres W x H x D, Y up, bottom centre, +Z to street.

2.8 x 3.4 x .5 bays: wall_a, wall_b (blind), window_a (.9 x 1.5
at 1, mullion), window_b (paired lancets), door (1.7 x 2.6 clear),
arcade (2.2 x 2.9 clear), loft_a (glazed), loft_b, ruin_a/b (1.2–3.4).
quoin .62 x 3.4 x .62; gable 8.4 x 4.2 x .5; roof, roof_broken
2.8 x 4.2 x 4.7 (+Z eave); hip 6 x 5.5 x 6; dormer 1.8 x 2 x 1.8;
chimney .9 x 2.6 x .9; parapet 2.8 x 1 x .42; rail 2.8 x 1.05 x .14.
slab 2.8 x .34 x 2.8; flight 2.4 x 1.7 x 3.2 and steps 1.3 x 1.7 x 2.8
rise to -Z in ten; rampart, rampart_b 2.8 x 3.4 x 1.2; span 8.4 x 4.2
x 3.2 (7.2 wide arch); pier 1.7 x 4.2 x 3.2; crown 5.6 x 7.5 x 5.6
(floor .4, 1.7 x 2.8 clear); wheel 1.1 x 5.2 x 5.2; hoist .5 x 1.7
x 2.8; awning 2.8 x 1 x 2.2. hearth 1.8 x 2.6 x .8; millstone 1.9 x
1.3 x 1.9; table 2.2 x .85 x 1; shelf 2 x 2.1 x .45; barrels 1.5 x
1.2 x 1.2; loom 1.8 x 2 x 1.2; bed 2.1 x .9 x 1.1; anvil 1.4 x 1.1
x .9; sacks 1.3 x .9 x 1; basin 2.4 x 1.1 x 2.4; statue 1.2 x 3.1 x 1.2.
"""
import sys
from math import cos, sin, pi, tau
from pathlib import Path
from random import Random

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parent))
from mathutils import Vector
from architecture import _poly, plain_box, relief_block, stone_tag
from parcel import Part, pack

parts = []
rng = Random(534)


def begin(name, w=2.8, h=3.4, d=.5, step=.17):
    global p
    p = Part(name, step=step)
    p.norm_scale = (w, h, d)
    parts.append(p)


def face(tag, *points, tint=.93):
    _poly(p, list(map(Vector, points)), tag, tint=tint)


def box(tag, x, y, z, w, h, d, **kw):
    plain_box(p, x, y, z, w, h, d, tag, **kw)


def strip(tag, a, b, width, depth=None):
    a, b = Vector(a), Vector(b)
    axis = (b-a).normalized()
    side = axis.cross(Vector((0, 0, 1)))
    if side.length < .01:
        side = Vector((1, 0, 0))
    u = side.normalized() * (width/2)
    v = axis.cross(u).normalized() * ((depth or width)/2)
    sweep(tag, [a-u-v, a+u-v, a+u+v, a-u+v], b-a)


def sweep(tag, points, delta, skip=()):
    """Extrude a convex face, CCW seen from the advancing end."""
    a = list(map(Vector, points))
    b = [v + Vector(delta) for v in a]
    if 'back' not in skip:
        face(tag, *reversed(a))
    if 'front' not in skip:
        face(tag, *b)
    for i in range(len(a)):
        if i not in skip:
            j = (i+1) % len(a)
            face(tag, a[i], a[j], b[j], b[i])


def panel(tag, path, back, front, skip=()):
    sweep(tag, [(x, y, back) for x, y in path], (0, 0, front-back), skip)


def turn(tag, x, z, profile, n=8, phase=0):
    """Ring profile in (height, radius), bottom to top, then inward."""
    def ring(y, r):
        return [(x+r*cos(tau*i/n+phase), y, z-r*sin(tau*i/n+phase)) for i in range(n)]
    rows = [ring(*point) for point in profile]
    for a, b in zip(rows, rows[1:]):
        for i in range(n):
            face(tag, a[i-1], a[i], b[i], b[i-1])
    face(tag, *rows[-1])


def dress(x, y, z, w, h, depth, tag=None):
    relief_block(p, x, y, z, w, h, depth, tag or stone_tag(rng), .045, rng, .018)


def opening(width, spring, rise, sill=0, half=1.4, height=3.4, depth=.25,
            centre=0, stops=None, pointed=False, rim=.18, n=8):
    """Arch cut through the entire bay. Spandrel strips meet at radial joints."""
    r = width/2
    back = -depth if stops is None else stops
    if stops is not None:
        box(3, centre, height/2, (back-depth)/2, half*2, height, depth+back)
    for s in (-1, 1):
        a, b = sorted((centre+s*r, centre+s*half))
        panel(2, [(a, 0), (b, 0), (b, height), (a, height)], back, depth,
              (0, 2, 1 if s == 1 else 3))
        dress(centre+s*(r+rim/2), spring-.075, depth, rim, .15, .12, 3)
    if sill:
        panel(2, [(centre-r, 0), (centre+r, 0), (centre+r, sill), (centre-r, sill)], back, depth, (0, 1, 3))
    def point(i, offset):
        a = i*pi/n
        return centre-(r+offset)*cos(a), spring+(rise+offset)*sin(a)**(1.7 if pointed else 1)
    for i in range(n):
        a, b = point(i, 0), point(i+1, 0)
        panel(1, [a, b, (b[0], height), (a[0], height)], back, depth, (1, 2, 3))
        t = rim * (1.23 if i == n//2 else rng.uniform(.86, 1))
        panel(stone_tag(rng), [a, b, point(i+1, t), point(i, t)], depth,
              depth+rng.uniform(.065, .135), ('back',))


def wall():
    begin('wall_a')
    box(2, 0, 1.7, 0, 2.8, 3.4, .5)
    for y, h, cuts in [(.21, .42, [-1.4, -.59, .66, 1.4]), (.57, .3, [-1.4, .16, 1.4]),
                       (2.93, .26, [-1.4, -.85, .57, 1.4])]:
        for a, b in zip(cuts, cuts[1:]):
            dress((a+b)/2, y, .25, b-a, h, rng.uniform(.05, .115))
    begin('wall_b')
    opening(1.46, 1.89, .78, .43, stops=-.12)
    dress(0, .34, .25, 1.96, .18, .16)
    begin('door')
    opening(1.704, 2.604, .55, n=9)
    begin('arcade')
    opening(2.204, 2.904, .31, rim=.14, n=9)
    begin('window_a')
    opening(.9, 2.05, .45, 1)
    box(3, 0, 1.75, .1, .105, 1.5, .26)
    dress(0, .91, .25, 1.41, .18, .17)
    panel(7, [(.55, 1.06), (1.03, .97), (1.18, 2.27), (.7, 2.33)], .26, .344)
    for y in (1.19, 2.06):
        strip(14, (.48, y, .36), (1.05, y-.07, .36), .07, .04)
    begin('window_b')
    for s in (-1, 1):
        opening(.49, 2.03, .77, .87, .7, centre=.7*s, pointed=True, n=6, rim=.14)
        dress(.7*s, .79, .25, .92, .16, .14)
    for glazed in (True, False):
        begin('loft_a' if glazed else 'loft_b')
        if glazed:
            for s in (-1, 1):
                box(21, s*.995, 1.7, 0, .81, 3.4, .5)
            for y, h in ((.52, 1.04), (3, .8)):
                box(21, 0, y, 0, 1.18, h, .5)
            box(22, 0, 1.82, -.07, 1.18, 1.56, .04)
            for x in (-.59, -.19, .19, .59):
                box(7, x, 1.82, .13, .08, 1.56, .36)
            box(6, 0, 2.09, .12, 1.18, .085, .33)
        else:
            box(21, 0, 1.7, 0, 2.8, 3.4, .5)
        for y in (.16, 1.01, 2.65, 3.29):
            box(6, 0, y, .3, 2.8, .2, .12)
        for s in (-1, 1):
            box(6, 1.28*s, 1.7, .31, .19, 3.4, .14)
            dress(s*1.22, .29, .25, .36, .58, .17)
            strip(7, (s*1.22, 1.09, .29), (s*(.65 if glazed else .06), 2.61, .29), .14, .09)
    for name, tops in [('ruin_a', [3.4, 3.4, 2.61, 2.47, 1.52, 1.73, 1.2]),
                       ('ruin_b', [1.32, 1.2, 1.87, 2.5, 2.32, 3.4, 3.26])]:
        begin(name)
        for i, (a, b) in enumerate(zip(tops, tops[1:])):
            x = -1.4+i*2.8/6
            panel(stone_tag(rng), [(x, 0), (x+2.8/6, 0), (x+2.8/6, b), (x, a)], -.25, .25, (0, 1, 3))
            dress(x+.23, min(a,b)-.2, .25, .46, .38, rng.uniform(.06, .16))


def pier(name, w, h, d, count):
    begin(name, w, h, d)
    for i in range(count):
        y = h*i/count
        r = w/2
        z = d/2
        b = rng.uniform(.04, .11)
        sweep(stone_tag(rng), [(x, y, v) for x,v in [(-r+b,z),(r-b,z),(r,z-b),(r,-z+b),
              (r-b,-z),(-r+b,-z),(-r,-z+b),(-r,z-b)]], (0,h/count,0),
              ('back',) if i == count-1 else ('front','back'))


wall()
pier('quoin', .62, 3.4, .62, 8)
pier('pier', 1.7, 4.2, 3.2, 7)
begin('span', 8.4, 4.2, 3.2, .28)
opening(7.2, .61, 2.87, half=4.2, height=4.2, depth=1.6, rim=.45, n=15)
box(3, 0, 4.08, 0, 8.4, .24, 3.2)
begin('rampart_b', 2.8, 3.4, 1.2)
opening(1.95, 1.94, .94, .22, depth=.6, stops=-.4)
box(4, 0, 1.69, .1, .38, .31, 1)
box(16, 0, 1.69, .61, .21, .18, .03)
for name, h, d, count in [('rampart', 3.4, 1.2, 5), ('parapet', 1, .42, 2)]:
    begin(name, 2.8, h, d)
    box(2, 0, h/2, 0, 2.8, h, d)
    for i in range(count):
        k = rng.uniform(-.75, .75)
        for a,b in [(-1.4,k), (k,1.4)]:
            dress((a+b)/2, (i+.5)*(h-.22)/count, d/2, b-a, (h-.22)/count, .13-.016*i)
    dress(0, h-.11, d/2, 2.8, .22, .17)
begin('rail', 2.8, 1.05, .14, .09)
for y in (.19,.99):
    box(14, 0, y, 0, 2.8, .12, .14)
for i in range(9):
    box(14, (i-4)*.337, .48, 0, .08 if i%4==0 else .045, .96, .08)
begin('slab', 2.8, .34, 2.8)
for x in (-1.12,0,1.12):
    box(6, x, .085, 0, .22, .17, 2.8)
for i in range(3):
    key = rng.uniform(-.63, .63)
    for a,b in [(-1.4,key), (key,1.4)]:
        box(stone_tag(rng), (a+b)/2, .255, (i-1)*2.8/3, b-a, .17, 2.8/3)
for name,w,d in [('flight',2.4,3.2), ('steps',1.3,2.8)]:
    begin(name,w,1.7,d,.12)
    for i in range(10):
        y = (i+1)*.17
        z = d*(.5-i/10)
        sweep(2 if name=='flight' else 7, [(-w/2,a,b) for a,b in
              [(0,z),(0,z-d/10),(y,z-d/10),(y,z-.039),(y-.026,z)]], (w,0,0), (0,))

begin('gable', 8.4, 4.2, .5)
for s in (-1, 1):
    a,b = sorted((s*.78, s*4.2))
    panel(21, [(a,0), (b,0), (s*.78,3.42)], -.25,.25, (0,))
    strip(6, (s*4, .075, .31), (0,4.04,.31), .19, .12)
    strip(7, (s*2.35,.04,.3), (s*2.35,1.71,.3), .16, .1)
panel(21, [(-.78,0), (.78,0), (.78,1.04), (-.78,1.04)], -.25,.25,(0,1,2,3))
panel(21, [(-.78,2.6), (.78,2.6), (.78,3.42), (0,4.2), (-.78,3.42)], -.25,.25,(0,1,4))
for i in range(12):
    def eye(k, r):
        a = (k+.5)*tau/12
        scale = r or .78/max(abs(cos(a)),abs(sin(a)))
        return scale*cos(a), 1.82+scale*sin(a)
    for r,t,z,tag in [(.42,None,.25,21),(.42,.61,.38,3)]:
        panel(tag, [eye(i,r),eye(i,t),eye(i+1,t),eye(i+1,r)], -.25 if not t else .25,z,
              (0,1,2) if not t else (0,2,'back'))
for name in ('roof', 'roof_broken'):
    begin(name, 2.8, 4.2, 4.7, .23)
    def slope(a,b,u,v,tag,low,high):
        def pt(t,h):
            return a, t*3.86-.12*sin(pi*t)+h, 2.35-4.7*t
        sweep(tag, [pt(u,low),pt(u,high),pt(v,high),pt(v,low)], (b-a,0,0))
    for i in range(6):
        u,v = i/6,(i+1)/6
        if name=='roof_broken' and i in (2,3,4):
            slope(-1.4,-.66+.09*i,u,v,20,.12,.34)
            slope(1.09-.12*i,1.4,u,v,20,.12,.34)
        else:
            slope(-1.4,1.4,u,v,20,.12,.34)
        for x in (-1.13,-.25,.67):
            slope(x-.08,x+.08,u,v,6,0,.12)
    box(7, 0, .1, 2.28, 2.8,.2,.14)


def spire(width, base, height):
    r = width/2
    rings = []
    for h,k,dx in [(0,1,0),(.07,.82,0),(.58,.34,.1),(.89,.042,.28)]:
        rings.append([(x*r*k+dx,base+h*height,z*r*k) for x,z in [(-1,1),(1,1),(1,-1),(-1,-1)]])
    for a,b in zip(rings,rings[1:]):
        for i in range(4):
            face(20,a[i-1],a[i],b[i],b[i-1])
    face(6,*reversed(rings[0]))
    turn(14,.28,0,[(base+height*h,k) for h,k in [(.88,.16),(.92,.09),(.94,.15),(1,.013)]])


begin('hip',6,5.5,6)
spire(6,0,5.5)
begin('crown',5.6,7.5,5.6,.24)
box(3,0,.2,0,5.6,.4,5.6)
for s in (-1,1):
    for t in (-1,1):
        for y,h,w in [(.56,.32,1.95),(1.96,2.48,1.57),(3.36,.32,1.95)]:
            box(2,s*1.825,y,t*1.825,w,h,w)
box(6,0,3.62,0,5.4,.2,5.4)
spire(5.6,3.72,3.78)
begin('dormer',1.8,2,1.8)
box(21,0,.56,-.1,1.56,1.12,1.6)
panel(21,[(-.78,1.12),(.78,1.12),(0,1.88)],-.9,.7)
for s in (-1,1):
    strip(20,(s*.84,1.09,0),(0,1.94,0),.16,1.8)
    box(6,s*.56,.6,.77,.13,1.2,.14)
box(22,0,.62,.72,1,.95,.04)
box(7,0,.62,.8,.08,1,.14)
begin('chimney',.9,2.6,.9)
for y,h,w in [(1.08,2.16,.69),(2.21,.1,.84),(2.34,.16,.74),(2.51,.18,.9)]:
    box(2,0,y,0,w,h,w)
begin('wheel',1.1,5.2,5.2,.19)
for i in range(16):
    def radial(r,angle):
        return 2.6+r*sin(angle),r*cos(angle)
    a = tau*i/16
    for x,w,r,R,b in [(-.55,1.1,2.04,2.6,.023),(-.42,.14,1.91,2.23,pi/16),(.28,.14,1.91,2.23,pi/16)]:
        sweep(7 if w>1 else 6,[(x,*radial(k,t)) for k,t in [(r,a-b),(r,a+b),(R,a+b),(R,a-b)]],(w,0,0))
    if i%2==0:
        sweep(6,[(-.32,*radial(k,a+s*b)) for k,b,s in [(.12,.32,-1),(.12,.32,1),(2,.04,1),(2,.04,-1)]],(.64,0,0))
box(14,0,2.6,0,1.1,.48,.48)
begin('hoist',.5,1.7,2.8)
box(6,0,1.55,0,.32,.3,2.8)
strip(7,(0,.57,-1.3),(0,1.49,.47),.24)
for z in (-1.18,.44,1.17):
    box(14,0,1.5,z,.4,.4,.12)
for a,b in zip([(1.17,1.42),(1.17,.29),(1,.05),(.78,.16)],[(1.17,.29),(1,.05),(.78,.16),(.77,.33)]):
    strip(14,(0,a[1],a[0]),(0,b[1],b[0]),.084)
begin('awning',2.8,1,2.2)
for i in range(12):
    x = -1.4+i*2.8/12
    a = [(x,y,z) for y,z in [(1,-1.1),(.58,-.16),(.41,1.04),(rng.uniform(0,.29),1.1)]]
    for u,v in zip(a,a[1:]):
        face(11 if i%4==0 else 12,u,v,(x+2.8/12,*v[1:]),(x+2.8/12,*u[1:]))
for x in (-1.31,1.31):
    strip(6,(x,.87,-1.03),(x,.33,1.02),.09)
box(6,0,.34,1,2.8,.11,.11)
begin('hearth',1.8,2.6,.8)
opening(1.14,.86,.46,half=.9,height=1.6,depth=.4,stops=-.24,n=7)
box(16,0,.45,-.22,1.14,.9,.04)
box(3,0,1.66,0,1.8,.12,.8)
box(2,0,2.16,-.1,1,.88,.6,taper_top=.68)
for x in (-.29,0,.29):
    turn(23,x,0,[(0,.16),(.15,.12),(.25,.03)],5)
begin('millstone',1.9,1.3,1.9)
for y in (0,.48):
    turn(2,0,0,[(y,.89),(y+.04,.95),(y+.38,.95),(y+.43,.9)],12)
turn(6,0,0,[(.43,.16),(1.3,.16)])
box(14,.36,1.15,0,1,.1,.12)
begin('table',2.2,.85,1)
for x in (-.83,.83):
    for z in (-.34,.34):
        box(6,x,.37,z,.15,.74,.15)
    box(7,x,.29,0,.13,.14,.93)
box(6,0,.29,0,1.7,.1,.14)
for i in range(3):
    box(7,0,.795,(i-1)/3,2.2,.11,.33)
begin('shelf',2,2.1,.45)
for s in (-1,1):
    box(6,s*.94,1.05,0,.12,2.1,.45)
for i in range(5):
    box(7,0,.06+.5*i,0,1.76,.08,.44)
for x,y in [(-.62,.1),(-.24,.1),(.52,1.1),(.21,1.1),(-.63,1.6)]:
    turn(3,x,0,[(y,.1),(y+.21,.16),(y+.3,.07),(y+.36,.08)],6)
begin('barrels',1.5,1.2,1.2)
for x,z,h,r in [(-.35,-.18,1.2,.4),(.38,.2,.92,.35)]:
    turn(7,x,z,[(0,r*.8),(h*.5,r),(h,r*.8)],10)
    for a in (.16,.8):
        turn(14,x,z,[(h*a,r*.93),(h*a+.06,r*.93)],10)
begin('loom',1.8,2,1.2)
for s in (-1,1):
    box(6,s*.79,1,0,.15,2,.17)
    box(6,s*.79,.09,0,.22,.18,1.2)
for y in (.39,1.9):
    box(7,0,y,0,1.8,.15,.19)
for i in range(10):
    box(11,(i-4.5)*.13,1.48,0,.018,.82,.02)
box(12,0,.73,0,1.3,.75,.06)
box(7,0,1.08,.06,1.54,.08,.1)
begin('bed',2.1,.9,1.1)
for s in (-1,1):
    box(6,s*.98,.3,0,.14,.6,1.1)
box(6,0,.34,0,1.82,.16,1.03)
box(11,0,.51,0,1.82,.18,1)
box(12,.3,.6,0,1.2,.13,1.08)
box(21,-.64,.75,0,.47,.3,.8,taper_top=.74)
begin('anvil',1.4,1.1,.9)
turn(6,0,0,[(0,.45),(.61,.39)],9)
box(14,0,.74,0,.76,.26,.45,taper_top=.52)
panel(14,[(-.67,.88),(-.25,.86),(.25,.86),(.7,1.06),(.7,1.1),(-.7,1.1)],-.21,.21)
begin('sacks',1.3,.9,1)
for x,z,h in [(-.32,-.13,.9),(.32,.14,.68)]:
    turn(11,x,z,[(0,.22),(.19,.33),(h*.64,.31),(h*.86,.068),(h,.13)],8)
begin('basin',2.4,1.1,2.4)
turn(3,0,0,[(0,.81),(.16,.86),(.31,.58),(.52,.58),(.91,1.2),(1.1,1.2),(1.1,1),(.7,.57)],12)
begin('statue',1.2,3.1,1.2)
turn(4,0,0,[(0,.6),(.37,.6),(.48,.51)],8)
turn(2,0,0,[(.48,.5),(1.65,.31),(2.22,.47),(2.47,.22)],9)
turn(3,0,0,[(2.4,.25),(2.91,.32),(3.1,.13)],7)
for s in (-1,1):
    strip(2,(s*.41,2.27,0),(s*.39,1.83,.22),.29)
    strip(3,(s*.39,1.83,.22),(s*.07,1.94,.44),.23)
box(3,0,1.28,.47,.14,1.6,.14)
box(3,0,1.77,.47,.65,.1,.14)

pack('quarter', parts)
