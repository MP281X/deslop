# What the blots found and now wear: a shard of a mask, somebody's hand, a boot, the top of a lantern. Zero is where it sits on the head, y up, z where the blot looks
import sys, os; sys.path.insert(0, os.path.dirname(os.path.abspath(__file__))); from forge import *
OUT, ROUND = (sys.argv[sys.argv.index('--') + 1:] + ['/tmp/ps', 'r'])[:2]
parts = {}
def part(name): p = parts[name] = Part(name); return p
R = lambda bm, r, o=(0, 0, 0): place(bm, Matrix.Translation(o) @ Euler(r).to_matrix().to_4x4())
# half a face, broken across; it lies on the head like a cap, its one eye to the sky
p = part('shard'); O = [(-.27, .02), (-.25, .24), (-.12, .36), (.10, .37), (.24, .25), (.28, .05), (.20, -.02), (.15, .06), (.06, -.08), (-.02, .02), (-.10, -.12), (-.17, -.02)]
def curve(bm):
    for v in bm.verts: v.co.z -= 1.1 * v.co.x ** 2 + .7 * max(0, v.co.y - .12) ** 2 * 2
    return bm
eye = [(.05, .16), (.10, .21), (.19, .19), (.20, .15), (.11, .13)]; bm = boolean(prism(O, 0, .055), [prism(eye, -.2, .2)]); bmesh.ops.triangulate(bm, faces=bm.faces); p.add(R(curve(bm), (-1.05, 0, .12), (0, .055, .17)), BONE, chamfer=.008, chips=3, pen=1.2, soft=30)
# a hand that stands on it and holds on to nothing
p = part('hand'); p.add(loft([octo(-.02, .062, .05, .35), octo(.05, .075, .055, .35), octo(.10, .10, .055, .35), octo(.225, .115, .05, .3)]), BONE, [box(0, .075, .06, .3, .016, .03)], chamfer=.010, chips=3, pen=1.2)
for i in range(4): x = -.09 + i * .06; k = (.86, 1.04, 1, .8)[i]; finger(p, [(x, .235, 0), (x * 1.35, .235 + .115 * k, .012), (x * 1.5, .235 + .19 * k, .055), (x * 1.5, .235 + .20 * k, .105)], .026, .028)
finger(p, [(.10, .08, .01), (.175, .135, .03), (.185, .205, .055)], .029, .029)
for q in p.pieces[1:]: q['pen'] *= 1.7
# a boot, the wrong way up
p = part('boot'); s = lambda z, w, a, b, c=.018: [(w, a, z), (w, b - c, z), (w - c, b, z), (-w + c, b, z), (-w, b - c, z), (-w, a, z)]
bt = loft([s(-.17, .075, .0, .14), s(-.10, .11, -.01, .21, .04), s(.06, .115, -.01, .16, .04), s(.20, .10, -.01, .09, .03), s(.31, .05, .0, .045, .012)]); so = loft([[(x * w, y, z) for x, z in ((1, -.17), (1.06, .02), (.92, .20), (.35, .33), (-.35, .33), (-.92, .20), (-1.06, .02), (-1, -.17))] for y, w in ((-.085, .115), (-.012, .108))])
T1 = lambda b: R(b, (math.pi - .32, 0, 0), (0, .155, .03)); p.add(T1(bt), BONE, chamfer=.010, chips=4, pen=1.2); p.add(T1(so), GREY, [T1(box(0, -.08, .05, .5, .05, .05))], chamfer=.010, chips=4, pen=1.1, tint=.6)
# the red top of a paper lantern, with its ring
p = part('lantern'); p.add(loft([octo(-.03, .27, .27, .5), octo(.06, .245, .245, .5), octo(.15, .16, .16, .5), octo(.17, .10, .10, .5)]), RED, [box(0, .0, 0, .8, .012, .8)], chamfer=.010, chips=3, pen=1.25); p.add(loft([octo(.16, .095, .095, .5), octo(.215, .085, .085, .5)]), DARK, chamfer=.006, pen=.9); p.add(loft([octo(-.055, .285, .285, .5), octo(-.02, .285, .285, .5)]), DARK, chamfer=.006, pen=1.)
n = 7
for i in range(n): a, b = i / n * math.tau, (i + 1) / n * math.tau; p.add(rod((math.cos(a) * .055, .265 + math.sin(a) * .055, 0), (math.cos(b) * .055, .265 + math.sin(b) * .055, 0), .012, 5), BONE, chamfer=0, pen=.6)
for q in parts.values(): finish(q, .8)
print('TRIS', {k: q.tris for k, q in parts.items()}, sum(q.tris for q in parts.values()))
save(os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'blot.bin'), parts)
if ROUND != 'data':
    for i, k in enumerate(parts):
        T = Matrix.Translation((i * 1.1, .72, 0)); show(parts[k], T); rows = [[(i * 1.1 + math.cos(j / 10 * math.tau) * r, y, math.sin(j / 10 * math.tau) * r) for j in range(10)] for y, r in ((.02, .30), (.14, .42), (.34, .44), (.52, .36), (.66, .22), (.72, .05))]; sheet(rows[::-1], DARK, True)
    pictures(f'{OUT}/{ROUND}', [(.5, .25, (i * 1.1, .6, 0), 1.5) for i in range(4)] + [(2.6, .3, (1.65, .6, 0), 4.6), (.2, .1, (1.65, .6, 0), 4.6)])
