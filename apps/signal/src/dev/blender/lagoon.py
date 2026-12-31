"""CC0 Sunlit Lagoon. Blender Z up, authored below in the game's Y-up metres."""
import random
import struct
import sys
import zlib
from math import atan2, cos, sin, tau, pi, exp, hypot
from pathlib import Path
from random import uniform as roll, choice

import bpy
import numpy as np
from mathutils import Vector

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).parent))
from gouache import atlas
from glb import container
from crowns import crown_mesh

folder = Path('.scratch/signal/lagoon')
folder.mkdir(exist_ok=True, parents=True)
random.seed(719)

bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
scene.render.engine = 'CYCLES'
scene.cycles.samples = 12
scene.cycles.use_denoising = False
colour = atlas(folder)
# Keep the prototype's measured walking profile independent of the art seed.
steps = [.5926,.6896,.7717,.8427,.9318,1.001,1.0621,1.1247,1.1872,1.2339,
         1.2866,1.334,1.3563,1.3901,1.4183,1.4557,1.4681,1.4903,1.4905,1.4987,
         1.4901,1.502,1.4935,1.4643,1.4485,1.4227,1.3917,1.3679,1.3379,1.273,
         1.2359,1.1771,1.1248,1.0512,1.0065,.916,.839,.76,.671,.5984]
posts, rails = [], []
random.seed(541)
detail = random.Random(23)
up = Vector((0, 1, 0))


class Brush:
    def __init__(self):
        self.vertices, self.faces, self.paint = [], [], []

    def dot(self, p, k, u, v, tint=1):
        self.vertices.append((p[0], -p[2], p[1]))
        self.paint.append(((k%4+.012+.976*u)/4, (k//4+.012+.976*v)/4, tint))
        return len(self.vertices)-1

    def join(self, a, b, c, d):
        self.faces.extend([(a,b,c),(a,c,d)])

    def quad(self, k, a, b, c, d, tint=1):
        i = self.dot(a,k,0,1,tint)
        self.dot(b,k,1,1,tint)
        self.dot(c,k,1,0,tint)
        self.dot(d,k,0,0,tint)
        self.join(i,i+1,i+2,i+3)

    def mesh(self, name):
        data = bpy.data.meshes.new(name)
        data.from_pydata(self.vertices, [], self.faces)
        data.update()
        obj = bpy.data.objects.new(name, data)
        scene.collection.objects.link(obj)
        uv = data.uv_layers.new()
        for loop in data.loops:
            u,v,_ = self.paint[loop.vertex_index]
            uv.data[loop.index].uv = (u,1-v)
        return obj


land, leaves, stream = Brush(), Brush(), Brush()
crown_normals = {}
bark_vertices = set()



def ground(x,z):
    ledge = max(0,min(1,(x+1)*.31))
    rim = max(z-5.22-ledge*2.42, -z-5.4-5*exp(-((x+7.6)/3.7)**2),
              abs(x)-9+.45*sin(z*1.1+x*.53))
    height = .51 + .052*sin(z*1.4+x) + .09*cos(.82*x-.66*z)
    height += .69*ledge*max(0,min(1,(z-6.2)*.49))
    shore = min(height, .61*rim+.09*sin(x+.6*z)+.045*cos(3*x)+.44*ledge*max(0,min(1,(z-7.5)*.8)))
    # A submerged bench gives room to turn in knee-deep water and
    # walk back up the broken stair before the basin drops away.
    shallows = -.24-.095*sin(.86*x+.3*z)-.66*max(0,3.8-abs(z),abs(x-2.9)-3.36)
    # Recess the earth under the shoulders rather than bending it up to the planks.
    approach = .16-.56*max(0,abs(x+1.85)-1.3)-.74*max(0,abs(abs(z)-6.1)-.6)
    return max(shore,approach,shallows)


for j in range(51):
    for i in range(51):
        x,z = (i-25)*.8,(j-25)*.8
        m = land.dot((x,ground(x,z),z),1,i/50,j/50)
        if i*j:
            land.join(m-52,m-1,m,m-51)
shore = len(land.faces)*3


def rock(x,y,z,r,h,depth,wall=False,turn=None):
    """Fracture along planar faults; knock an asymmetric bevel off each end."""
    turn = roll(-.54,.54) if turn is None else turn
    tint, lean, tilt = roll(.77,1.14),roll(-.34,.34),roll(-.21,.21)
    corners = [(-1,-.58),(-.56,-1),(.49,-1),(1,-.74),(1,.61),(.69,1),(-.72,1),(-1,.52)]
    rim = [(a*roll(.83,1.1),b*roll(.83,1.08),roll(-.08,.08)) for a,b in corners]
    start = len(land.vertices)
    # An inclined shelf, a thrust block or a cleft buttress. Each shares
    # a continuous bedding plane across the face; only the slip is sharp.
    profile = int(abs(x*11+z*17))%3
    seam,overhang,cap = [(.37,.18,.81),(.65,-.13,.97),(.53,.11,.73)][profile]
    # Broad, water-worn shoulders on the tall faces, small chips at the shore.
    bevel = detail.uniform(.06,.17)*min(h*.72,r)
    lip = bevel/h
    beds = [(0,.84),(.17,1),(1-lip,cap),(1,cap-bevel/r)]
    if h>2 and x*x+z*z<400:
        beds = [(0,.87),(seam-.054,.98),(seam,.96-overhang),
                (seam+lip,1.02),(1-lip,cap),(1,cap-bevel/r)]
    if x*x+z*z>=400:
        beds = [(0,1),(1,.81)]
    for j,(t,s) in enumerate(beds):
        split = len(beds)==6 and j==2
        for i,(a,b,chip) in enumerate(rim):
            # Warp whole bedding planes together. Pin the broken seam where
            # the normals split, and carry the tilt through the weathered cap.
            swell = sin(pi*t)
            wear = .12*sin(3*a+4*b+x)+.085*cos(z+4*t+a)
            taper = s*(1+wear*swell)/max(1,(a*a+b*b)**.34)
            u = (taper*a+lean*t+.11*sin(z)*swell)*r
            v = (taper*b+.12*cos(3*x)*t)*depth
            py = y+t*h+(chip*1.65+a*tilt+b*.12)*min(h,r*1.35)
            px,pz = x+u*cos(turn)-v*sin(turn),z+u*sin(turn)+v*cos(turn)
            if x == -8 and z == -11.8:
                pz = min(pz,-10.24)
            colour = .47 if split else (1.13 if j==len(beds)-1 else 1)
            m = land.dot((px,py,pz),0,i/8,1-t,tint*colour)
            if j:
                last = m-1 if i else m+7
                land.join(last-8,last,m,m-8)
        if split:
            # Duplicate the fault line, not the triangles of the broad planes.
            land.vertices.extend(land.vertices[-8:])
            land.paint.extend(land.paint[-8:])
    for i in range(1,7):
        land.faces.append((m,m-i,m-i-1))
        if y>0:
            land.faces.append((start,start+i+1,start+i))
    if wall:
        posts.append([x,z,y,y+h,min(r,depth)*.94])


def timber(x,y,z,w,h,d,slope=0,tint=1,tile=2):
    def corner(i,j,k):
        return (x+i*w,y+j*h+k*d*slope,z+k*d)
    a,b,c,e = [corner(i,-1,k) for i,k in [(-1,-1),(1,-1),(1,1),(-1,1)]]
    f,g,l,p = [corner(i,1,k) for i,k in [(-1,-1),(1,-1),(1,1),(-1,1)]]
    for face in [(a,b,c,e),(p,l,g,f),(a,f,g,b),(e,c,l,p),(c,b,g,l),(a,e,p,f)]:
        land.quad(tile,*face,tint)


# Distinguish uprights and rails from the deck for pencil accents.
fittings = {}


def fitting(start):
    for i in range(start,len(land.vertices)):
        fittings[i] = 1


def arch(z):
    return .54+.96*(1-(z/6)**2)


def cedar(x,y,z,r,length,vertical=False,slope=0):
    # Hew an irregular octagon, with a narrow worn bevel at each cut.
    start = len(land.vertices)
    for j,(t,scale) in enumerate([(-length,.82),(-length+.018,1),(0,.96),(length-.018,1),(length,.79)]):
        for i in range(8):
            angle = tau*(i+.33)/8
            radius = r*scale*(1+.06*sin(i*4+x+z))
            u,v = radius*cos(angle),radius*sin(angle)
            # A slight bow between the joints, never a change to the deck.
            bow = 1-(t/length)**2
            if vertical:
                point = (x+u+.021*sin(z*3+x)*t/length,y+t,z-v+.016*bow)
            else:
                point = (x+u+.032*bow*sin(z+x),y+v+t*slope+bow*(.022+.012*cos(z)),z+t)
            m = land.dot(point,2,i/8,j/4,.96+.11*cos(i*4+x))
            if j:
                last = m-1 if i else m+7
                land.join(last-8,last,m,m-8)
    for i in range(1,7):
        land.faces.append((start,start+i+1,start+i))
        land.faces.append((m,m-i-1,m-i))


def block(x,y,z,w,h,d,slope=0,tint=1):
    """A dressed stone: a worn arris all round, never two alike."""
    start = len(land.vertices)
    timber(x,y,z,w,h,d,slope,tint,0)
    for k in range(start,len(land.vertices)):
        u,v,q = land.vertices[k]
        land.vertices[k] = (u+.011*sin(31*z+17*v),v+.012*sin(23*z+9*u),q)


def vault(z):
    """The underside of the arch: water and swimmers pass below it."""
    return -1.42+2.46*(1-min(1,abs(z)/4.75)**2.3)**.5


# Treads of three courses each, their joints broken along the way.
for i,y in enumerate(steps):
    z = (i-19.5)*.3
    split = [-.46,.21,-.08][i%3]
    for u,w in [((-1.2+split)/2,(split+1.2)/2),((1.2+split)/2,(1.2-split)/2)]:
        block(-1.85+u,y-.07,z,w-.008,.07,.146,-z*.0533,[.97,1.06,.9,1.02,.94][(2*i+(u>0))%5]*roll(.95,1.04))
for x,side in [(-2.98,-1),(-.72,1)]:
    # Walls over the arch, and its ring of long stones standing proud of them.
    for k in range(24):
        a,c = (k-12)*.5,(k-11)*.5
        for row in range(5):
            low,high = [[vault(v)+(arch(v)-.08-vault(v))*(row+q)/5 for v in (a,c)] for q in (0,1)]
            if low[0]+low[1] > -2.8 or row:
                face = [(x,low[0],a),(x,low[1],c),(x,high[1],c),(x,high[0],a)]
                land.quad(0,*(face if side<0 else face[::-1]),[.92,1.04,.86,.98,1.08][(k*2+row*3)%5])
    for k in range(17):
        z = (k-8)*.56
        t = -atan2(vault(z+.05)-vault(z-.05),.1)
        rise = .3+.05*(k%2)
        corner = [(z+u*cos(t)+v*sin(t),vault(z)-u*sin(t)+v*cos(t)) for u,v in [(-.265,-.03),(.265,-.03),(.28,rise),(-.28,rise)]]
        o,m = x+side*.075,x-side*.16
        near = [(o,q,r) for r,q in corner]
        far = [(m,q,r) for r,q in corner]
        tint = [1.09,.95,1.03][k%3]
        land.quad(0,*(near if side<0 else near[::-1]),tint)
        for u in range(4):
            v = (u+1)%4
            face = near[u],near[v],far[v],far[u]
            land.quad(0,*(face[::-1] if side<0 else face),tint*.9)
# The vault itself, seen from the water.
for k in range(24):
    a,c = (k-12)*.4,(k-11)*.4
    land.quad(0,(-2.98,vault(a),a),(-.72,vault(a),a),(-.72,vault(c),c),(-2.98,vault(c),c),.62+.1*(k%2))
for x in (-2.88,-.82):
    for i in range(9):
        z = i*1.5-6
        y = arch(z)
        start = len(land.vertices)
        top = 2.77 if (x,z) in [(-2.88,0),(-.82,-1.5)] else .94
        block(x,y+.36,z,.155,.5,.155,tint=1.03+.05*(i%2))
        block(x,y+.9,z,.19,.055,.19,tint=1.1)
        fitting(start)
        posts.append([x,z,vault(z)+.2 if abs(z)<4.6 else -1.4,y+top,.097])
        if i:
            mid = z-.75
            a,b = arch(z-1.5),arch(z)
            start = len(land.vertices)
            # Two courses under a coping, the joints of one over the stones of the other.
            for u,w in [(-.42,.3),(.18,.29),(.6,.12)]:
                block(x,(a+b)*.5+.16+u*(b-a)/1.5,mid+u,.1,.17,w,(b-a)/1.5,roll(.88,1.04))
            for u,w in [(-.6,.12),(-.17,.3),(.4,.26)]:
                block(x,(a+b)*.5+.5+u*(b-a)/1.5,mid+u,.09,.16,w,(b-a)/1.5,roll(.92,1.07))
            block(x,(a+b)*.5+.73,mid,.135,.055,.6,(b-a)/1.5,1.1)
            fitting(start)
            rails.append([x,mid,min(a,b)-.32,max(a,b)+.84])


roots = {}


def card(k,root,axis,width,angle,tint=1,stem=None):
    p = Vector(root)
    tip = p+Vector(axis)
    side = Vector((cos(angle),0,sin(angle)))*width*.5
    leaves.quad(k,p-side,p+side,tip+side,tip-side,tint)
    if k in (7,9,12) and p.y<2.8 and axis[1]>0:
        for i in range(len(leaves.vertices)-4,len(leaves.vertices)):
            roots[i] = p if stem is None else stem


def frond(root,tip,width,a,tint,bloom):
    # A bent ribbon carries the vein continuously around the turn. Stems
    # stand a little taller than the leaves; attach the cup at its centre.
    side = Vector((cos(a),0,sin(a)))
    if bloom:
        tip = tip+up*.092
        width = .019
    root = root+side*.096*sin(5*a)
    reach = Vector((tip.x,0,tip.z))
    if not bloom:
        tip += reach*.61-up*tip.y*(.22+.33*sin(3*a))
    for j,t in enumerate((0,.23,.49,.76,1)):
        bend = t*(1-t)
        arch = .14 if bloom else .33+1.55*reach.length
        centre = root+tip*t+(up*arch-reach)*bend+side*(.08*bend*sin(t*4+a))
        half = (side+up*(.44*t*sin(a)))*width*.34
        v = .74-.48*t if bloom else 1-t
        i = leaves.dot(centre-half,7,0,v,tint)
        leaves.dot(centre+half,7,1,v,tint)
        roots[i] = roots[i+1] = root
        if j:
            leaves.join(i-2,i-1,i+1,i)
    if bloom:
        axis = Vector((.057*cos(a),.128+.022*sin(4*a),-.067+.021*sin(a)))
        card(12,root+tip-axis*.5,axis,.146+.024*cos(5*a),-.79+.39*sin(a),stem=root)


def limb(points,radii,sides=10,tint=.71,bark=False):
    # Carry the cross-section down the curve to keep the bark continuous.
    u = (points[1]-points[0]).orthogonal().normalized()
    for j,(p,r) in enumerate(zip(points,radii)):
        tangent = (points[min(len(points)-1,j+1)]-points[max(0,j-1)]).normalized()
        v = tangent.cross(u).normalized()
        u = v.cross(tangent)
        for i in range(sides+1):
            a = tau*i/sides
            d = u*cos(a)+v*sin(a)
            m = land.dot(p+r*d,2,j/(len(points)-1),i/sides,tint)
            if bark:
                bark_vertices.add(m)
            if i*j:
                land.join(m-sides-2,m-sides-1,m,m-1)


def lantern(x,z,base,side):
    start = len(land.vertices)
    y = base+2.7
    block(x,base+1.32,z,.115,1.51,.115,tint=1.02)
    timber(x+side*.35,y,z,.54,.065,.09)
    p = Vector((x,y-.61,z))
    limb([p,p+Vector((side*.55,.6,0))],[.068,.068],5)
    x += side*.73
    timber(x,y-.2,z,.021,.17,.021)
    def ring(dy,r):
        return [Vector((x+r*cos(a*pi/3),y+dy,z+r*sin(a*pi/3))) for a in range(6)]
    for top,bottom,rt,rb,k in [(-.34,-.47,.038,.228,2),(-.47,-.5,.228,.226,2),
                                (-.5,-.83,.168,.113,3),(-.83,-.88,.148,.148,2),(-.88,-.96,.14,.026,2)]:
        a,b = ring(top,rt),ring(bottom,rb)
        for i in range(6):
            land.quad(k,a[i-1],a[i],b[i],b[i-1])
    for a,b in zip(ring(-.5,.168),ring(-.84,.113)):
        limb([a,b],[.018,.014],4)
    fitting(start)


lantern(-2.88,0,arch(0),-1)
lantern(-.82,-1.5,arch(-1.5),1)
lantern(-3.67,7.35,ground(-3.67,7.35),1)
posts.append([-3.67,7.35,0,3.4,.09])


def crown(centre,r):
    # Keep the downstream bank and collision seeds unchanged. Fifteen old
    # sprays consumed one elevation and one tint each.
    for i in range(15):
        h = roll(-.86,.8) if i<12 else roll(.4,.99)
        tint = roll(.8,1.08)
        if i >= 2:
            continue
        a = i * 2.4
        # Seat the inner lobe directly on the bough. Overlap the outer
        # lobe even at the shallow underside of its furthest tier.
        p = centre + Vector((cos(a), h, sin(a))) * r * (.36 if i else 0)
        points,normals,faces = crown_mesh(p, Vector((1,.78,1))*r*1.14, p.x+p.z, 5)
        first = len(leaves.vertices)
        for q,n in zip(points,normals):
            idx = leaves.dot(q,4,.5,.5-.47*n.y,tint)
            crown_normals[idx] = n
        leaves.faces.extend(tuple(first+k for k in face) for face in faces)


def tree(x,y,z,size):
    root = Vector((x,y-.19,z))
    bend = Vector((.1*sin(z),0,.1*cos(x)))
    def bole(t):
        return root+(up*t+bend*sin(t*7)+Vector((.12*t,0,0)))*size
    limb([bole(t) for t in (0,.055,.097,.14,.21,.26,.38,.54,.69)],
         [size*r for r in (.128,.102,.081,.069,.059,.054,.052,.044,.024)],16,bark=True)
    if y<2:
        posts.append([x,z,y-.5,y+size*.7,.089*size])
        for j in range(5):
            phi = j*2.4
            foot = root+size*Vector((.29*cos(phi),0,.29*sin(phi)))
            foot.y = min(ground(foot.x,foot.z)-.09,foot.y)
            knee = bole(.036).lerp(foot,.36)
            path = [bole(.17).lerp(knee,t).lerp(knee.lerp(foot,t),t) for t in (0,.26,.55,1)]
            limb(path,[.054*size,.047*size,.032*size,.01*size],9,bark=True)
    for i in range(6):
        a = i*2.4
        start = bole(.34+.054*i)
        end = root+Vector((.32*cos(a),roll(.69,.94),.36*sin(a)))*size
        elbow = start.lerp(end,.53)+Vector((.042*sin(a),-.061,.08*cos(a)))*size
        # Follow a lifting arc and let the smaller fork turn out of plane.
        arc = [start.lerp(elbow,t).lerp(elbow.lerp(end,t),t) for t in (0,.23,.47,.77,1)]
        limb(arc,[size*r for r in (.039,.032,.026,.016,.007)],7,bark=True)
        if i%2==0:
            spur = arc[2]+Vector((.12*cos(a+1.3),.12,.13*sin(a+1.3)))*size
            limb([arc[2],spur,spur.lerp(end,.5)+up*.09*size],
                 [size*r for r in (.019,.011,.003)],5,bark=True)
        crown(end,size*roll(.24,.38))


def vines(x,y,z,length):
    vault = 2<x<6 and 7<z<11 and 4<y<5
    # Leave an opening below the hanging garden for the sword.
    lift = .23 if vault and 3.1<x<4.2 else 0
    p = Vector((x,y+lift,z))
    points = [p]
    for i in range(int(length/.15)):
        a = -.76+.38*sin(i+x)
        q = p+Vector((.064*sin(x+i*.64),-.15,.06*cos(z+i*.46)))
        for sign in (-1,1):
            if sin(i*4.76+x*5+sign*2)>.72:
                continue
            axis = Vector((sign*.163,-.207,-sign*.152))*roll(.68,1.15)
            tint = roll(.71,1.17)
            if not vault:
                card(7,p,axis,.147,a+.33*cos(z+i),tint)
            elif sign == (-1)**(i+int(9*x)):
                # Twist the lamina away from the stem and let the tip droop.
                side = Vector((.72,0,-.69))
                axis = Vector(axis)+up*(.071*sin(i*3+x)+.013)
                for j,t in enumerate((0,.31,.68,1)):
                    bend = t*(1-t)
                    c = p+axis*t+up*(.15*bend)+side*(sign*.11*bend)
                    h = (side+up*(sign*(.19+.3*t)))*(.11+.026*sin(x*5+i))
                    m = leaves.dot(c-h,7,0,1-t,tint)
                    leaves.dot(c+h,7,1,1-t,tint)
                    if j:
                        leaves.join(m-2,m-1,m+1,m)
        points.append(q)
        p = q
    limb(points,[.008]*len(points),3,.46)


# High split walls, with an open saddle for sunlight behind the falling water.
for i in range(27):
    a = tau*i/27
    x,z = 15*cos(a),15*sin(a)
    if z>8 and x>0:
        z += 1.5
    low = z < -8 and x < -3
    h = roll(5,9) if low else roll(10,18)
    if z<-9 and -11<x<-5:
        z -= 2.4
    # Recess the western buttress behind the narrow spillway.
    rock(x-1.68 if x<-11 and -9<z<-7 else x,-3,z,3.86,h+3,3.34,True)
    if i%2:
        crown(Vector((x,h-.1,z)),2.3)
    for j in range(3):
        sx,sz = x*.81+roll(-1.6,1.6),z*.81+roll(-1.5,1.5)
        if -11<sx<-4 and sz<-5 or 2<sx<11 and sz>7:
            continue
        top = roll(1,8)
        if sz < -8 and abs(sx+1.85)<1.9:
            sx = -1.85
            sz = min(sz,-11.9)
        rock(sx,-2,sz,roll(1.4,2.4),top+2,1.81,True)
        if j:
            crown(Vector((sx,top,sz)),1.44)
for j in range(24):
    a = tau*j/24
    x,z = 24*cos(a),24*sin(a)
    rock(x,-1,z,5.5,roll(7,11) if z<-6 and x<-4 else roll(15,27),5)
for x,z,h,r in [(-8,-11.8,10.36,3.15),(-12.31,-10,10.4,1.99),(-4.9,-11,7.2,1.6),
                (-10.96,-7,3.81,1.07),(-12.6,-6.8,7.2,2.31),(-4.87,-10.91,4.5,1.16),
                (-4.6,-12.1,8.4,1.75),(-11.7,-1,12,2.25),(-12.2,3.1,10,2.8)]:
    rock(x,-1.7,z,r,h+1.7,1.94,True)
    if x != -8:
        crown(Vector((x,h,z)),1.84)
        vines(x,h+.1,z+1.37,1.49)
for x,z,size in [(-8.1,6.6,2.77),(2,-6.77,5.65),(-7.3,1,3.67),(8.7,-1,4.7),
                 (-5.48,-11.04,3.56),(-7.9,11.38,6),(9,9,5.6),(5,-9,5.2)]:
    tree(x,ground(x,z),z,size)

# The throat runs diagonally toward the bridge. Overlapping keystones close
# the ceiling; the lower jambs leave the walk and the camera boom clear.
for side in [-1,1]:
    for row in range(3):
        across = side*roll(4.32,4.79)
        x,z = 4.52+across*.61-row*.78,9.15-across*.79-row*.6
        rock(x,-1.6,z,1.43,4.26,1.32,True)
        rock(x-.31*side,2.02,z+.38*side,1.47,2.46,1.23)
        rock(x,3.78,z,1.84,3.46,1.77)
        for j in range(4):
            px,pz = x+roll(-.8,.8)-side*.74,z+roll(-.6,.6)+side*.84
            rock(px,ground(px,pz)-.28,pz,.49,roll(.51,1.16),.52,True)
    for j in range(10):
        d = side*roll(.92,3.05)
        x,z = 4.3+d*.61,9.1-d*.79
        vines(x,5.16 if side>0 else 4.74,z,roll(1.35,2.42))
for i in range(-3,4):
    x,z = 4.47+i*.64,9.11-i*.82
    rock(x,4.16-.07*abs(i),z,1.31,roll(2.1,3.54),1.42)
    rock(x+.68,4.39,z+.5,1.37,2.12,1.41)
for j in range(108):
    x,z = choice([(-6.7,5.3),(2.6,-6.5),(-6.1,-1.7),(7.7,2.2),(-5,-7.2),(-3.8,8.1)])
    x,z = x+roll(-1.72,1.72),z+roll(-1.62,1.62)
    if -3.85<x<-.05:
        continue
    r = roll(.21,1.14)
    y = ground(x,z)
    rock(x,y-r*.55,z,r,r*roll(1.21,2.07),r*.84,r>.52)
    if j%3==0 and y>-.1:
        crown(Vector((x,y+r*.48,z)),r*.98)
# Root a spray of uneven blades at each tuft. Leave the broad walk clear.
for i in range(255):
    x,z = roll(-9,9),roll(-9,12)
    y = ground(x,z)
    if y<-.03 or -3.4<x<-.3 and abs(z)<8 or 0<x<8 and 7<z<12:
        continue
    size = roll(.22,.51)
    for j in range(2):
        a = roll(0,tau)
        card(9,(x,y-.025,z),(.066*cos(a),size*.69,.066*sin(a)),size,a,roll(.62,.95))
for i in range(7):
    x,z = -.25+roll(-.27,.23),6.43+roll(-.23,.16)
    p = Vector((x,ground(x,z)-.02,z))
    stem = Vector((.035*cos(i),roll(.12,.26),.035*sin(i)))
    card(7,p,stem,.024,i)
    card(12,p+stem-up*.04,(0,.09,0),.09,i,stem=p)
for i in range(18):
    x,z = 1.85,-1.7
    x,z = x+roll(-1.18,1.18),z+roll(-1.26,1.26)
    a = roll(0,tau)
    r = roll(.15,.43)
    axis = Vector((-sin(a),.024,cos(a)))*r
    p = Vector((x,roll(.016,.052),z))
    card(11,p-axis*.5,axis,r,a,roll(.74,1.17))
    if i%5==0:
        for j in range(3):
            card(12,p,(0,.18,0),.21,j*2.1)

# Both sheets leave the same lip. Parameterise by flight time so the
# pencil marks fall quadratically, with more sections around the crest.
flight = (0,.05,.1,.16,.23,.31,.41,.53,.67,.83,1)
for side,spans in [(False,10),(True,3)]:
    for i in range(spans+1):
        u = i/spans
        for t in flight:
            if side:
                x = -6.69+.54*t+.51*u-.09*t*sin(3*t)
                reach = 3.45-.17*u
            else:
                x = -9.83+3.06*u+.29*t-.37*t*u+.09*sin(4*t+u)
                reach = 5.03-1.11*u
            y = 10.46-10.61*t*t+.052*sin(4*x)
            z = -10.54+reach*t+.06*sin(6*x+t)+.043*cos(11*x)
            m = stream.dot((x,y,z),14,u,t,.5 if side else 1)
            if i and t:
                stream.join(m-len(flight)-1,m-len(flight),m,m-1)


# Join the two rear walls behind the camera. Keep the clifftop within
# the last terrain cell even where the high rim recedes above the cave.
for x,z in [(12,7.8),(11.3,10.8),(9.1,13.4),(5.5,14.4)]:
    rock(x,-1,z,2.38,7.16,2.3,True)


# Split shelves catch the sunset across the large western faces.
for j in range(19):
    x,z = roll(-11.5,-9.45),roll(-5.5,3.4)
    h = roll(1.1,7.4)
    rock(x,-1,z,roll(.8,1.54),h+1,roll(1.04,2),True)
    if j%2==0:
        crown(Vector((x,h-.1,z)),.93)
# Secondary voussoirs interrupt the long, flat edge of the opening.
for side in [-1,1]:
    for j in range(6):
        x,z = 4.03+side*2.38,8.99-side*3.1
        h = j*.75+.23
        rock(x+roll(-.24,.24),h,z+roll(-.35,.35),.86,1.21,.86)
    for j in range(5):
        d = side*roll(.65,1.84)
        vines(4.05+d*.61,4.81,8.84-d*.79,roll(.97,1.6))
for j in range(9):
    x,z = roll(-3.16,-2.61),roll(8.83,9.41)
    rock(x,ground(x,z)-.35,z,.51,roll(.46,.93),.49)


# Caps refer to the very same quantised vertices the walker will stand on.
# Each bed breaks at a different angle. Recess the toe below a jagged lip.
beds = []
chip = random.Random(919).uniform
def shelf(x,z,y,width,depth,angle):
    start = len(land.vertices)
    ring = [(-1,-.38),(-.74,-.87),(.21,-1),(.89,-.64),(1,.33),(.62,.85),(-.42,1),(-.94,.62)]
    rim = []
    for u,v in ring:
        a,b = width*(u+chip(-.12,.12)), depth*(v+chip(-.13,.13))
        rim.append((a*cos(angle)-b*sin(angle),a*sin(angle)+b*cos(angle)))
    tint = chip(.89,1.15)
    for a,b in rim:
        land.dot((x+a,y,z+b),0,.5,.5,tint)
    beds.append(start)
    for i in range(1,7):
        land.faces.append((start,start+i+1,start+i))
    thickness = .16+.079*sin(x*5+z*2)
    for j in range(3):
        for i,(a,b) in enumerate(rim):
            scale,h,value = [(chip(.97,1.025),chip(.018,.056),1.19),
                             (chip(.83,1.02),thickness*chip(.61,1.42),chip(.41,.89)),
                             (chip(.61,.86),.56,.25)][j]
            k = land.dot((x+a*scale,y-h,z+b*scale),0,.5,.5,value)
            prev = k-1 if i else k+7
            land.join(prev-8,k-8,k,prev)
    for i in range(start,len(land.vertices)):
        fittings[i] = -32768


# Interlocking aprons sit below the end boards, never above the tread.
for side in [-1,1]:
    shelf(-1.85,side*6.06,.522,1.66,.68,side*.025)
    shelf(-1.89,side*5.7,.282,1.91,.73,-side*.08)
    shelf(-1.67,side*5.19,.062,1.84,.77,side*.12)
    shelf(-.14,side*5.92,.17,.81,.62,side*.33)
    shelf(-3.64,side*5.79,.215,.87,.61,-side*.27)
    for x in [-2.88,-.82]:
        shelf(x,side*5.6,.38,.43,.55,side*.22)
# Longer breaks on the cove side climb diagonally into the vault.
for bed in [
    (-.07,6.52,.411,.94,.61,.18),(.39,7.15,.605,1.23,.56,.45),
    (1.14,6.72,.19,1.03,.47,.44),(1.72,7.43,.394,1.08,.56,.35),
    (1.29,7.98,.75,1.17,.54,.42),(2.11,8.35,.934,1.03,.53,.2),
    (3.53,8.98,1.204,1.77,.64,-.18),(2.13,9.27,1.128,.95,.8,.19),
    (3.54,8.15,.658,1.43,.48,-.23),(3.25,7.68,.37,1.29,.55,.09),
    (2.78,7.09,.106,1.38,.54,-.22),(5.14,7.56,.248,1.83,.5,.14),
    (5.66,8.19,.58,1.58,.65,.22),(6.48,7.04,.073,1.97,.61,-.08),
    (-5.14,5.64,.383,1.36,.71,-.13),(-4.81,5.08,.133,1.12,.56,.15),
    (-7.16,5.58,.41,1.59,.48,.12),(-7.65,5.08,.182,1.4,.48,-.17),
    (-.13,-6.14,.47,1.16,.62,.18),(1.55,-5.75,.368,1.32,.52,-.22),
    (1.09,-5.2,.121,1.87,.52,.11),(3.75,-5.65,.32,1.68,.57,.17),
    (4.38,-5.16,.121,1.89,.52,-.05),(6.46,-5.68,.402,1.87,.62,-.06),
    (-3.82,-6.59,.41,1.19,.61,.51),(-4.6,-7.21,.192,1.06,.53,.64),
    (3.74,6.93,.038,1.13,.53,-.19),(2.18,6.64,.062,.92,.41,.13),
    (1.11,6.17,.008,1.05,.48,.29),(3.69,8.48,.921,1.58,.44,.03),
    (2.24,7.88,.614,1.33,.47,.03),(.22,6.72,.372,.93,.61,.41),
    (1.18,7.12,.411,.87,.55,.42)
]:
    shelf(*bed)

# Root water rushes in the submerged bench. Separate fans break the
# silhouette, leaving a gap between the bridge and the right jamb.
for x,z,size in [(1.74,5.84,1.01),(2.04,5.75,.79),(2.26,5.95,.68),
                 (3.86,6.14,1.21),(4.13,5.91,.96),(3.55,6.26,.78),
                 (.13,5.16,.85),(.36,5.24,.63),(5.4,4.7,1.08),
                 (2.71,-4.5,.9),(2.88,-4.55,1.31),(-.21,-4.84,1.14)]:
    for angle in (.12,1.54,2.38):
        card(9,(x,-.32,z),(.11*cos(angle),size,.13*sin(angle)),size*.86,angle,.87)
# Broad, individually pitched leaves climb the shaded jambs.
for side in [-1,1]:
    for j in range(6):
        x,z = 4.82+side*1.19+roll(-.18,.18),9.35-side*1.39+roll(-.16,.16)
        p = Vector((x,roll(.33,1.04),z))
        stem = [p]
        for k in range(9):
            p = p+Vector((.11*cos(k*.55+j),.16,.087*sin(k*.51+j)))
            stem.append(p)
            a = (1 if k%2 else -1)*roll(.11,.29)
            rise = roll(.06,.26)
            width = roll(.15,.31)
            tint = roll(.46,1.13)
            axis = Vector((a*.69,rise*.71,-a*.59))
            tangent = axis.cross(Vector((.82,.1*sin(k),.66))).normalized()*width*.42
            tip = p+axis
            leaves.quad(13,p-tangent,p+tangent,tip+tangent,tip-tangent,tint)
            for i in range(len(leaves.vertices)-4,len(leaves.vertices)):
                roots[i] = p
        limb(stem,[.007]*len(stem),4)
for j in range(8):
    d = j*.6-2.1
    rock(4.44+d*.68,4.05-.084*abs(d)+roll(-.09,.12),9.33-d*.74,.66,1.2,.69)
for i in range(13):
    x,z = 1.3+i*.31,7.63+.23*sin(i)
    rock(x,-.57,z,.36,roll(.59,.87),.38)


for x,z,r,h in [(6.31,7.71,.78,1.3),(5.6,7.53,.61,.92),(6.1,7.91,.56,1.61),
                 (3.17,11.1,.69,2.34),(3.55,11.51,.83,2.32)]:
    rock(x,.08,z,r,h,r*.88,True)
for j in range(8):
    x,z = 4.1+j*.21,8.48-j*.17
    vines(x,4.36,z,roll(.52,.92))
# The cedar on the far landing is silhouetted against the saddle.
tree(.66,ground(.66,-8.51),-8.51,4.45)


# Fractured shoulders at the feet of the vault.
for x,z,r,h in [(2.1,10.48,.67,1.7),(1.99,10.95,.71,2.1),(2.83,10.83,.56,1.64),
                (5.67,7.19,.57,.97),(5.51,7.08,.88,.62),(6,7.04,.7,1.81)]:
    rock(x,.11,z,r,h,r*.89,True)


# Tilted, splitting banks of shale caught in the arch.
for i in range(14):
    d = -2.31+i*.36
    rock(4.09+d*.68,4.12-.11*abs(d)+roll(-.13,.14),8.96-d*.74,
         roll(.38,.72),roll(.44,.77),roll(.33,.56))
for j in range(6):
    rock(1.34+.1*sin(j),1.85+j*.41,10.8+.13*cos(j),.69,.99,.63)
# Slender arbutus on the sunward ledge beyond the eastern lantern.
tree(-.31,ground(-.31,-7.61),-7.61,5.94)
for x,z,top in [(-11.1,-.28,7.63),(-10.92,-2.61,8.85),(-12.2,-4.5,6.16),
                (-10.43,-3.22,5.6),(-10.02,-4.71,7.45),(-11.55,-4.84,8.3)]:
    rock(x,-.62,z,roll(1.48,2.1),top+.62,roll(.89,1.56),True)
    crown(Vector((x+.41,top-.24,z+.61)),roll(.63,1.24))
for j in range(10):
    x,z = roll(.87,1.38),roll(10.08,10.45)
    rock(x,ground(x,z)-.23,z,roll(.24,.57),roll(.38,1.),roll(.31,.43),True)
for j in range(12):
    x,z = roll(4.98,5.58),roll(5.63,7.16)
    rock(x,-.41,z,roll(.43,.88),roll(.65,1.49),roll(.47,.81),True)
for j in range(5):
    x,z = roll(-5.32,-4.62),roll(-5.56,-4.88)
    rock(x,-.62,z,roll(.38,.72),roll(1.21,2.17),roll(.49,.81),True)


# Separate wedges leave dark, crooked cracks where the soffit meets the pillars.
for j in range(13):
    d = -2.37+j*.4
    rock(4.14+d*.67,3.79+roll(-.11,.14)-.051*d*d,9.42-d*.77,
         roll(.38,.59),roll(.61,.9),roll(.4,.61))
for x,z in [(1.48,10.64),(1.83,10.94),(5.99,6.42),(6.13,7.32)]:
    for j in range(4):
        rock(x+.12*sin(j*3),.85+j*.76,z+.16*cos(j*2.7),roll(.56,.81),
             roll(.89,1.16),roll(.56,.85))
for j in range(9):
    x,z = -10.27+roll(-1.3,1.),roll(-4.54,.48)
    h = roll(5.55,9.1)
    rock(x,h-3.57,z,roll(.81,1.43),roll(3.43,4.87),roll(.78,1.74))
    if j%2:
        crown(Vector((x+.85,h-.18,z)),.83)


# Deep diagonal blocks break up the skyline on the western wall.
for x,y,z,r,h,d in [(-9.7,3.75,-1.9,1.24,2.1,1.41),(-9.72,5.48,-2.36,1.6,2.77,1.51),
                    (-9.67,6.42,-.8,1.17,3.91,.81),(-10.27,4.9,-4.58,1.17,2.23,1.28)]:
    rock(x,y,z,r,h,d)
    crown(Vector((x+.48,y+h,z)),r*.78)
for x,z in [(3.38,9.54),(4.86,8.33),(4.96,8.61)]:
    vines(x,4.31,z,roll(.95,1.51))


# Trailing gardens on the stepped rim, below the skyline.
for x,y,z,r in [(-9,6.2,-2.2,1.54),(-9.5,8.35,-3.3,1.94),(-8.9,5.8,-4.5,1.06),
                (-10.1,10.1,-5.7,1.82),(-6.1,9.76,-10.7,1.28),(-5.3,7.4,-9.6,1.14),
                (-9.8,10.1,-10.4,1.33),(-7.3,3.8,1.3,1.22)]:
    rock(x-.63,y-2.28,z-.31,1.31,2.18,1.04)
    crown(Vector((x,y-.16,z)),r)
    for k in range(3):
        vines(x+.21*k,y,z+.47,roll(.64,1.37))

# Fringes just inside the arch, with a shorter spray above the sightline.
for j in range(23):
    d = (j-11)*.19
    vines(4.03+d*.64,4.27,8.77-d*.77,.55+.25*abs(d)+roll(-.16,.21))

# Pink cups grow from the cracks at the feet of the arch.
for x,z in [(2.46,10.14),(2.62,10.27),(4.85,7.58),(4.53,7.49),(-.21,6.58)]:
    root = Vector((x,ground(x,z)-.06,z))
    for j in range(9):
        a = j*2.4
        size = roll(.21,.52)
        tip = Vector((.21*cos(a),size,.21*sin(a)))
        frond(root,tip,.078+.025*sin(3*a),a+1.4,roll(.7,1.08),j%3==0)

# Fan out of the cracks along both sides of the cove approach. Grow from
# the shelf caps, not the lower terrain hidden beneath them.
for x,y,z in [(-.42,.605,6.83),(.07,.605,6.86),(.51,.75,7.36),
              (1.45,.934,8.05),(2.42,1.204,9.34),(3.41,.37,7.56)]:
    root = Vector((x,y-.025,z))
    for j in range(12):
        a = j*2.4+x
        spread = roll(.12,.38)
        tip = Vector((spread*cos(a),roll(.33,.68),spread*sin(a)))
        frond(root,tip,.085+.039*cos(5*a),a+1.49,roll(.58,1.06),j%4==0)

# Loose pairs of reeds lean over the water rather than radiating from a tuft.
for x,y,z in [(.42,.75,7.29),(1.54,.934,7.93),(2.47,1.204,9.19),(3.36,.37,7.48)]:
    for j in range(6):
        a = .71*j+x
        root = Vector((x+.087*j,y-.046,z-.035*j))
        tip = Vector((.24*cos(a),.38+.23*sin(2*a),-.21-.06*cos(a)))
        frond(root,tip,.044+.021*sin(a),-.57+.43*cos(j),.87,False)

# Koi share the falls draw. The first swatch in this mesh carries the
# spine parameter and school index for the underwater pass.
fish_centres = {}
for school,(x,z) in enumerate([(1.25,4.42),(2.63,4.27),(3.1,1.2),(-5.4,1.3)]):
    first = len(stream.vertices)
    for j,(along,radius) in enumerate([(-.32,.004),(-.21,.021),(-.12,.052),(.03,.078),(.16,.062),(.22,.012)]):
        for i in range(8):
            a = tau*i/8
            m = stream.dot((x+along,-.115+radius*cos(a),z+radius*sin(a)),0,
                           (along+.37)/.59,school/4,1 if j in (2,4) and i not in (2,3) else .3)
            if j:
                last = m-1 if i else m+7
                stream.join(last-8,last,m,m-8)
    for side in (-1,1):
        for along,width in [(-.21,0),(-.37,.078),(-.33,.012),(-.315,0)]:
            m = stream.dot((x+along,-.115,z+side*width),0,(along+.37)/.59,school/4,.3)
        stream.join(m-3,m-2,m-1,m)
    for i in range(first,len(stream.vertices)):
        fish_centres[i] = round(z*512)


# Plant little fans in the shoulders of the same stone caps the walker
# stands on. Never change the collision mesh, or reseed the banks.
for start in beds:
    for j in range(3):
        a,b = [Vector(land.vertices[start+(2*j+k)%8]) for k in (1,2)]
        anchor = a.lerp(b,roll(.15,.85))
        x,z,y = anchor
        z = -z
        if abs(x+1.85)<1.32 or y<.09:
            continue
        for k in range(3):
            angle = j*1.6+k*2.4
            height = roll(.16,.42)
            card(9,(x+.07*cos(angle),y-.045,z+.07*sin(angle)),
                 (.13,height,-.064),height*1.5,angle,roll(.8,1.08))


def occlusion():
    obj = land.mesh('Cove')
    bpy.context.view_layer.objects.active = obj
    obj.select_set(True)
    mesh = obj.data
    colour = mesh.color_attributes.new(name='Contact',type='FLOAT_COLOR',domain='POINT')
    mesh.color_attributes.active_color = colour
    bpy.ops.object.bake(type='AO',target='VERTEX_COLORS')
    return obj, [v.color[0] for v in colour.data]


# Directly uploadable glTF: metre/512 positions, octet normals, UVs and diffuse AO.
views, accessors, primitives = [], [], []
binary = bytearray()


def view(data, **options):
    views.append(dict(buffer=0,byteOffset=len(binary),byteLength=len(data),**options))
    binary.extend(data)
    binary.extend(bytes(-len(data)%4))
    return len(views)-1


def accessor(chunk,offset,fmt,kind,count,**options):
    accessors.append(dict(bufferView=chunk,byteOffset=offset,componentType=fmt,type=kind,count=count,**options))
    return len(accessors)-1


def pack(brush,obj,kind,ao=None):
    points = obj.data.vertices
    count = len(points)
    assert count < 65536
    coords = np.rint(np.array(brush.vertices)[:,[0,2,1]]*[512,512,-512]).astype(int)
    buf = bytearray()
    for i,(u,v,tint) in enumerate(brush.paint):
        a,b,c = points[i].normal
        if brush is leaves and i in crown_normals:
            a,c,forward = crown_normals[i]
            b = -forward
        shade = 1 if ao is None else .56+.44*ao[i]
        value = min(255,4*round(51*tint*shade))
        # The fourth colour lane distinguishes living wood from milled boards.
        bark = brush is land and i in bark_vertices
        pivot = fittings.get(i,0) if brush is land else 0
        if brush is stream:
            pivot = fish_centres.get(i,0)
        span = 0
        alpha = 0 if bark else 255
        green,blue = value,value
        if brush is leaves and i in roots:
            # Offsets from the stem, including the flower's four corners.
            x,y,z = roots[i]
            u0,v0,h = brush.vertices[i]
            green,blue = round((u0-x)*128)+128,round((-v0-z)*128)+128
            span = round((h-y)*64)+24
        buf.extend(struct.pack('<4h4b2H4B',*coords[i],pivot,round(a*127),round(c*127),round(-b*127),span,
                               round(u*65535),round(v*65535),value,green,blue,alpha))
    chunk = view(buf,byteStride=20,target=34962)
    attributes = dict(POSITION=accessor(chunk,0,5122,'VEC3',count,min=coords.min(0).tolist(),max=coords.max(0).tolist()),
                      NORMAL=accessor(chunk,8,5120,'VEC3',count,normalized=True),
                      TEXCOORD_0=accessor(chunk,12,5123,'VEC2',count,normalized=True),
                      COLOR_0=accessor(chunk,16,5121,'VEC4',count,normalized=True))
    indices = view(np.array(brush.faces,dtype='<u2').tobytes(),target=34963)
    primitives.append(dict(material=kind,attributes=attributes,
                           indices=accessor(indices,0,5123,'SCALAR',len(brush.faces)*3)))
    print(obj.name,count,len(brush.faces))
    return buf


def ridges(vertices, faces):
    # Weld the *packed* positions across UV and bedding splits. Deltas to the
    # first copy compress well and keep the original edge IDs for pencil seeds.
    points = list(struct.iter_unpack('<4h4xH6x',vertices))
    first = {}
    weld = [first.setdefault(p[:3],i) for i,p in enumerate(points)]
    deltas = np.arange(len(points),dtype='<u2') - np.array(weld,dtype='<u2')
    flags = np.zeros(len(faces)*3,dtype=np.uint8)
    adjacent = {}
    for face in range(shore//3,len(faces)):
        a,b,c = faces[face]
        x,y,z = points[a][:3]
        u,v,w = points[b][:3]
        l,m,n = points[c][:3]
        nx = (v-y)*(n-z) - (w-z)*(m-y)
        ny = (w-z)*(l-x) - (u-x)*(n-z)
        nz = (u-x)*(m-y) - (v-y)*(l-x)
        length = hypot(nx,ny,nz)
        if not length:
            continue
        normal = nx/length,ny/length,nz/length
        # Mark the second encounter, retaining its direction and material.
        for slot,(i,j) in enumerate(((a,b),(b,c),(c,a))):
            key = min(weld[i],weld[j]),max(weld[i],weld[j])
            prev = adjacent.pop(key,None)
            if prev is None:
                adjacent[key] = normal
                continue
            timber = points[i][4] > 32767
            if sum(p*q for p,q in zip(normal,prev)) >= (.79 if timber else .951):
                continue
            ax,ay,az,pivot,_ = points[i]
            bx,by,bz = points[j][:3]
            if max(ay,by) < 12 or hypot(bx-ax,by-ay,bz-az) < (48 if timber else 148):
                continue
            # The material already draws full-width deck seams.
            if timber and pivot == 0 and abs(bx-ax) > 790:
                continue
            flags[face*3+slot] = 1
    return dict(count=int(flags.sum()),edges=view(np.packbits(flags,bitorder='little').tobytes()),
                weld=view(deltas.tobytes()))


obj, ao = occlusion()
terrain = pack(land,obj,0,ao)
pack(leaves,leaves.mesh('Fronds'),1)
pack(stream,stream.mesh('Cataract'),2)
images = [dict(bufferView=view(colour),mimeType='image/webp')]
creases = ridges(terrain,land.faces)
materials = [dict(name=name,doubleSided=True,alphaMode=alpha,
                  pbrMetallicRoughness=dict(baseColorTexture=dict(index=0)))
             for name,alpha in [('Stone and cedar','OPAQUE'),('Botanical','MASK'),('Falls','OPAQUE')]]
extension = ['KHR_mesh_quantization','EXT_texture_webp']
model = dict(asset=dict(version='2.0',copyright='CC0'),extensionsUsed=extension,extensionsRequired=extension,
             buffers=[dict(byteLength=len(binary))],bufferViews=views,accessors=accessors,images=images,
             materials=materials,textures=[dict(extensions=dict(EXT_texture_webp=dict(source=0)))],meshes=[dict(primitives=primitives)],
             scene=0,scenes=[dict(nodes=[0])],nodes=[dict(mesh=0,scale=[1/512]*3)],
             extras=dict(beds=beds,posts=posts,rails=rails,steps=steps,shore=shore,ridges=creases))
glb = container(model, binary)
(folder/'lagoon.glb').write_bytes(glb)
compressor = zlib.compressobj(level=9,wbits=31,memLevel=6)
parcel = compressor.compress(glb)+compressor.flush()
print('Parcel',len(parcel))
assert len(parcel) < 1_000_000
(Path(__file__).parents[2]/'bin/lagoon.bin').write_bytes(parcel)


# Round-trip the shipped GLB. This checks the actual accessors, maps, winding,
# alpha and scale, not a second high-poly version of the model.
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=str((folder/'lagoon.glb').resolve()))
# The game projects the grid onto Y=0 in WGSL. Put a still water surface
# at the same elevation for the Cycles material inspection.
bpy.ops.mesh.primitive_plane_add(size=32)
water = bpy.data.materials.new('Lagoon level')
water.use_nodes = True
pool = water.node_tree.nodes.get('Principled BSDF')
pool.inputs['Base Color'].default_value = (.022,.56,.47,1)
pool.inputs['Roughness'].default_value = .15
pool.inputs['Metallic'].default_value = .31
bpy.context.object.data.materials.append(water)
scene = bpy.context.scene
scene.render.engine = 'CYCLES'
scene.cycles.samples = 20
scene.cycles.max_bounces = 3
scene.cycles.transparent_max_bounces = 12
scene.cycles.use_denoising = False
scene.world = bpy.data.worlds.new('Reflected skylight')
scene.world.color = (.39,.57,.81)
bpy.ops.object.light_add(type='SUN', location=(5,-7,14))
bpy.context.object.rotation_euler = Vector((-.4,.38,-1)).to_track_quat('-Z','Y').to_euler()
bpy.context.object.data.energy = 4
bpy.context.object.data.angle = .061
bpy.context.object.data.color = (1,.86,.64)
bpy.ops.object.camera_add(location=(6.65,-10.65,2.4))
scene.camera = bpy.context.object
scene.camera.rotation_euler = (Vector((-3,-3,2.65))-scene.camera.location).to_track_quat('-Z','Y').to_euler()
scene.camera.data.lens = 26
scene.render.resolution_percentage = 100
scene.render.resolution_x = 960
scene.render.resolution_y = 600
scene.render.filepath = str((folder/'cycles.png').resolve())
bpy.ops.render.render(write_still=True)
