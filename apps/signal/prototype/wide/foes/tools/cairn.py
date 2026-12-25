# The Cairn: four rough stones, each 1.2 high and every one stands on any other. Dark, bone, dark, and a head of bone. The three below also exist in red: that one is loose
import sys, os; sys.path.insert(0, os.path.dirname(os.path.abspath(__file__))); from forge import *
OUT, ROUND = (sys.argv[sys.argv.index('--') + 1:] + ['/tmp/ps', 'r'])[:2]
parts = {}
def part(name): p = parts[name] = Part(name); return p
def stone(seed, rings, cuts=()):
    """rings: height, half width, half depth, off to the side, turned. A rough block with its corners knocked off"""
    R = random.Random(seed); v = []
    for y, w, d, o, a in rings:
        for i in range(6):
            t = i / 6 * math.tau + a + R.uniform(-.24, .24); k = R.uniform(.88, 1.10); v.append((math.cos(t) * w * k + o, y + R.uniform(-.05, .05) * (abs(y) < .55), math.sin(t) * d * k))
    bm = bmesh.new(); [bm.verts.new(V(p)) for p in v]; h = bmesh.ops.convex_hull(bm, input=bm.verts); bmesh.ops.delete(bm, geom=[g for g in h['geom_interior'] if isinstance(g, bmesh.types.BMVert)], context='VERTS'); bmesh.ops.dissolve_limit(bm, angle_limit=.34, verts=bm.verts, edges=bm.edges); bmesh.ops.recalc_face_normals(bm, faces=bm.faces); return bm
def crack(R, y, a, w=.9):
    """a wedge of dark cut into the side"""
    M = Matrix.Rotation(a, 4, 'Y') @ Matrix.Translation((0, y, R)) @ Matrix.Rotation(.5 if y > 0 else -.6, 4, 'Z'); return place(box(0, 0, 0, w, .055, .30), M)
S = [(3, [(-.60, .66, .60, 0, 0), (-.18, .84, .74, .04, .4), (.22, .78, .72, .02, .1), (.60, .58, .54, .03, .5)], [crack(.72, .12, .5), crack(.72, -.2, 2.9)]),
     (8, [(-.60, .56, .52, 0, .2), (-.10, .70, .64, -.05, 0), (.34, .74, .62, -.05, .5), (.60, .54, .50, -.02, .2)], [crack(.66, .05, -.5), crack(.66, .25, 2.4)]),
     (15, [(-.60, .54, .50, 0, .1), (-.24, .66, .60, .06, .4), (.24, .60, .58, .07, 0), (.60, .46, .44, .05, .3)], [crack(.60, .0, .9), crack(.60, -.1, 3.6)])]
for i, (seed, rings, cuts) in enumerate(S):
    for name, paint in ((f's{i}', BONE if i == 1 else GREY), (f'r{i}', RED)):
        rnd.seed(seed); q = part(name); q.add(stone(seed, rings), paint, [c.copy() for c in cuts], chamfer=.030, chips=11, pen=2.0, soft=24, deep=1.8, tint=.50 if paint == GREY else 1)
        # what the ink left between them: a dark foot
        q.add(loft([octo(-.66, .34, .32, .35), octo(-.56, .42, .40, .35)]), DARK, chamfer=0, pen=.8)
# the head: a brow that hangs over two deep holes, a mouth that never quite closed
rnd.seed(21); brow = [(-.40, .30), (.40, .34), (.44, .16), (.10, .02), (-.08, .02), (-.42, .10)]
q = part('head'); q.add(stone(21, [(-.60, .48, .46, 0, 0), (-.20, .60, .56, 0, .3), (.22, .62, .60, .02, .1), (.52, .44, .42, -.04, .4), (.62, .26, .24, -.07, .2)]), BONE, [box(.23, .04, .56, .24, .17, .34, (0, .2, -.32)), box(-.23, .04, .56, .24, .17, .34, (0, -.2, .32)), prism([(-.30, -.24), (.26, -.20), (.31, -.27), (.04, -.36), (-.25, -.33)], .28, 1.2)], chamfer=.026, chips=8, pen=2.0, soft=24, deep=1.6)
q.add(box(0, -.02, .32, .78, .56, .10), DARK, chamfer=0, pen=0, tint=.42); q.add(place(box(0, .19, .54, .92, .13, .20, (.25, 0, -.04)), Matrix.Identity(4)), GREY, chamfer=.022, chips=4, pen=2.2, soft=16); q.add(loft([octo(-.66, .30, .28, .35), octo(-.56, .36, .34, .35)]), DARK, chamfer=0, pen=.8)
# when it is all that is left it gets up on these
q = part('foot'); q.add(loft([[(x * w, y, z) for x, y in ((1, 0), (.86, h), (-.86, h), (-1, 0))] for z, w, h in ((-.16, .13, .17), (.0, .17, .20), (.20, .16, .13), (.28, .10, .07))]), GREY, chamfer=.016, chips=4, pen=1.8, soft=18)
for q in parts.values(): finish(q, 1.5)
print('TRIS', {k: q.tris for k, q in parts.items()}, sum(q.tris for q in parts.values()))
save(os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'cairn.bin'), parts)
if ROUND != 'data':
    for i, n in enumerate(('s0', 'r1', 's2', 'head')): show(parts[n], Matrix.Translation((0, .62 + i * 1.2, 0)) @ Matrix.Rotation(i * .2, 4, 'Y'))
    pictures(f'{OUT}/{ROUND}', [(.35, .10, (0, 2.4, 0), 5.4), (2.7, .15, (0, 2.4, 0), 5.4)])
