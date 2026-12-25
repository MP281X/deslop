# Three small ones. The thief: a sack that wears somebody's face the wrong way up. The stilts: a piece of the street that got up and left. The choir: stone eggs that split open to sing
import sys, os; sys.path.insert(0, os.path.dirname(os.path.abspath(__file__))); from forge import *
OUT, ROUND = (sys.argv[sys.argv.index('--') + 1:] + ['/tmp/ps', 'r'])[:2]
HERE = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..'); T = Matrix.Translation; RX = lambda *r: Euler(r).to_matrix().to_4x4()
def tilt(bm, r, o=(0, 0, 0)): return place(bm, T(o) @ RX(*r))
def new(d, name): p = d[name] = Part(name); return p
# ==== the thief
thief = {}
def face(k, z0, z1, ridge):
    O = [(0, .33), (.15, .27), (.205, .06), (.17, -.20), (.09, -.34), (0, -.37), (-.09, -.34), (-.17, -.20), (-.205, .06), (-.15, .27)]; n = len(O); v = [(x * k, y * k, z0) for x, y in O] + [(x * k * .80, y * k * .86, z1) for x, y in O] + [(0, .24 * k, z1 + ridge), (0, -.10 * k, z1 + ridge * 1.35), (0, -.27 * k, z1 + ridge * .6)]
    f = [list(range(n))] + [[i, (i + 1) % n, n + (i + 1) % n, n + i] for i in range(n)]; A, B, C = 2 * n, 2 * n + 1, 2 * n + 2; q = lambda i: n + i % n
    f += [[q(0), q(1), A], [q(1), q(2), B, A], [q(2), q(3), B], [q(3), q(4), C, B], [q(4), q(5), C], [q(5), q(6), C], [q(6), q(7), B, C], [q(7), q(8), B], [q(8), q(9), A, B], [q(9), q(0), A]]; return solid(v, f)
flip = lambda bm: tilt(bm, (0, 0, math.pi)); slit = lambda s: prism([(s * .035, .045), (s * .165, .085), (s * .160, .035), (s * .045, -.010)], -.1, .4)
p = new(thief, 'mask'); p.add(flip(face(1, -.02, .055, .05)), BONE, [flip(slit(1)), flip(slit(-1))], chamfer=.010, chips=6, pen=1.5, soft=18); p.add(flip(prism([(-.17, -.05), (.17, -.05), (.17, .12), (-.17, .12)], -.018, .02)), DARK, chamfer=0, pen=0, tint=.2)
p = new(thief, 'hand'); p.add(loft([octo(-.02, .034, .028, .35), octo(.03, .058, .034, .3), octo(.10, .068, .034, .3)]), BONE, chamfer=.008, chips=1, pen=1.2)
for x, a in ((-.045, -.012), (0, 0), (.045, .012)): finger(p, [(x, .10, 0), (x + a, .165, .018), (x + a * 1.6, .205, .062)], .020, .021)
finger(p, [(.055, .02, .01), (.098, .07, .03), (.090, .115, .055)], .021, .021)
for q in p.pieces[1:]: q['pen'] *= 1.6
def boot(p, k=1.):
    bo = lambda y, w, a, b, c: [(w * .62 * k, y * k, b * k), (w * k, y * k, c * k), (w * k, y * k, a * k), (-w * k, y * k, a * k), (-w * k, y * k, c * k), (-w * .62 * k, y * k, b * k)]; p.add(loft([bo(-.075, .075, -.085, .185, .11), bo(-.02, .075, -.085, .18, .10), bo(.045, .062, -.07, .075, .04), bo(.12, .066, -.072, .070, .04)]), BONE, [box(0, -.062 * k, .05, .4, .018 * k, .5)], chamfer=.010, chips=3, pen=1.3)
boot(new(thief, 'boot'), 1.15)
# ==== the stilts: a round of paving, broken out with the earth still under it
stilts = {}; p = new(stilts, 'slab'); R = .95; ring = lambda y, r, k=0: [(math.cos((i + .5) / 10 * math.tau) * r * (1 + k * rnd.uniform(-1, 1)), y, math.sin((i + .5) / 10 * math.tau) * r * (1 + k * rnd.uniform(-1, 1))) for i in range(10)]
gaps = [box(0, 0, .16, 3, .07, .030), box(-.24, 0, -.45, .030, .07, 1.2), box(.30, 0, .70, .030, .07, 1.06), box(-.62, 0, .16 + .4, .030, .07, .8)]
p.add(loft([ring(-.17, R * .97, .015), ring(-.11, R, .0), ring(0, R, .0)]), BONE, gaps, chamfer=.016, chips=16, pen=1.5)
p.add(loft([ring(-.62, .16, .2), ring(-.50, .42, .14), ring(-.30, .72, .10), ring(-.165, .88, .04)]), DARK, chamfer=.012, chips=6, pen=1.1, tint=1.1)
for i in range(6): a = i / 6 * math.tau + .3; r = .5 + .12 * (i % 2); p.add(tilt(box(0, 0, 0, .20, .16, .18, (.3 * i, i, .2)), (0, 0, 0), (math.cos(a) * r, -.34 + .05 * (i % 2), math.sin(a) * r)), GREY, chamfer=.012, chips=1, pen=1.1, tint=.75)
def post(name, l, w0, w1, paint, tint):
    p = new(stilts, name); p.add(loft([octo(0, w0 * .7, w0 * .7, .3), octo(-.06, w0, w0, .22), octo(-l + .06, w1, w1, .22), octo(-l, w1 * .7, w1 * .7, .3)]), paint, [box(0, -l * k, s * 0, .6, .024, .6) for k in (.22, .80) for s in (0,)], chamfer=.012, chips=5, pen=1.35, tint=tint)
post('thigh', 1.72, .085, .10, GREY, .45); post('shin', 1.86, .115, .065, BONE, 1)
p = new(stilts, 'hoof'); p.add(loft([octo(-.02, .20, .20, .3), octo(.10, .19, .19, .3), octo(.30, .075, .075, .3)]), BONE, [box(0, .0, 0, .05, .13, .9), box(0, .0, 0, .9, .13, .05)], chamfer=.014, chips=5, pen=1.5)
p = new(stilts, 'knee'); p.add(tilt(loft([octo(-.13, .10, .10, .3), octo(.13, .10, .10, .3)]), (0, 0, math.pi / 2)), DARK, chamfer=.010, pen=1.2)
# ==== the choir: cup below, cap above, hinged at the back. Inside all red
choir = {}; eg = lambda y, r, d=1: octo(y, r, r * d, .42)
p = new(choir, 'cup'); p.add(loft([eg(-.15, .10), eg(-.09, .185), eg(0, .235)]), BONE, [loft([eg(-.07, .13), eg(.05, .20)])], chamfer=.010, chips=4, pen=1.5, soft=18); p.add(loft([eg(-.11, .10), eg(-.055, .175), eg(-.03, .185)]), RED, chamfer=0, pen=.6)
for i in range(6): a = lerp(.35, math.pi - .35, i / 5); p.add(tilt(loft([octo(-.03, .026, .018, .3), octo(.035, .018, .012, .3)]), (0, -a + math.pi / 2, 0), (math.cos(a) * .205, 0, math.sin(a) * .205)), BONE, chamfer=.004, pen=.9)
eye = lambda s: prism([(s * .035, .100), (s * .155, .140), (s * .150, .088), (s * .045, .062)], .02, .5)
p = new(choir, 'cap'); p.add(loft([eg(.006, .238), eg(.10, .230), eg(.21, .165), eg(.285, .075)]), BONE, [loft([eg(-.05, .205), eg(.08, .195), eg(.17, .12)]), eye(1), eye(-1)], chamfer=.010, chips=5, pen=1.5, soft=18); p.add(loft([eg(.03, .195), eg(.09, .19), eg(.165, .115)]), RED, [loft([eg(-.05, .17), eg(.07, .16), eg(.13, .10)])], chamfer=0, pen=.5, tint=.75)
for i in range(6): a = lerp(.35, math.pi - .35, i / 5); p.add(tilt(loft([octo(-.030, .018, .012, .3), octo(.035, .026, .018, .3)]), (0, -a + math.pi / 2, 0), (math.cos(a) * .207, .006, math.sin(a) * .207)), BONE, chamfer=.004, pen=.9)
boot(new(choir, 'boot'), .85)
for n, d, k in (('thief', thief, .7), ('stilts', stilts, 1.8), ('choir', choir, .7)):
    for q in d.values(): finish(q, k)
    print('TRIS', n, {k: q.tris for k, q in d.items()}, sum(q.tris for q in d.values())); save(os.path.join(HERE, n + '.bin'), d)
if ROUND != 'data':
    show(thief['mask'], T((-.6, .74, .3))); show(thief['hand'], T((-1.05, 1.0, .1))); show(thief['boot'], T((-.75, .09, 0))); show(thief['boot'], T((-.45, .09, .1)))
    sheet([[(-.6 + math.cos(-a / 12 * math.tau) * r, y, math.sin(-a / 12 * math.tau) * r) for a in range(12)] for y, r in ((1.12, .13), (1.02, .06), (.92, .20), (.70, .31), (.45, .33), (.28, .22))], LINEN, True)
    for i, (o, w, h) in enumerate(((1.1, 1.25, .85), (.0, 1.0, 1.0), (.3, .8, 1.1))): M = T((.35 + i * .75, .70 * h, 0)) @ Matrix.Diagonal((w, h, w, 1)); show(choir['cup'], M); show(choir['cap'], M @ T((0, 0, -.21)) @ RX(-o, 0, 0) @ T((0, 0, .21))); sheet([[(.35 + i * .75 + math.cos(-a / 12 * math.tau) * r * w, y * h, math.sin(-a / 12 * math.tau) * r * w) for a in range(12)] for y, r in ((.60, .12), (.45, .22), (.12, .33))], RED, True)
    X = 4.6; show(stilts['slab'], T((X, 4.2, 0)))
    for i in range(4): a = (i + .5) / 4 * math.tau; h = V((X + math.cos(a) * .55, 3.8, math.sin(a) * .55)); k = V((X + math.cos(a) * 1.25, 2.1, math.sin(a) * 1.25)); f = V((X + math.cos(a) * 1.15, .1, math.sin(a) * 1.15)); show(stilts['thigh'], along(h, h - k)); show(stilts['shin'], along(k, k - f)); show(stilts['knee'], T(k)); show(stilts['hoof'], T((f.x, .02, f.z)))
    pictures(f'{OUT}/{ROUND}', [(.3, .12, (.5, .6, 0), 2.6), (-.5, .12, (-.6, .7, .1), 1.5), (.6, .2, (1.1, .8, 0), 1.9), (.4, -.02, (X, 2.2, 0), 5.2), (.5, .5, (X, 4.0, 0), 2.6), (.4, -.45, (X, 3.8, 0), 2.6)])
