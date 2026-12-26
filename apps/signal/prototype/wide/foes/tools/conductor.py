# The Conductor: a lady of signal iron in a hoop dress. Her face is a station clock, round it six signal arms: yellow ahead, red behind, and an arm that strikes turns its red to you. The dial is twelve flaps, black; struck, they turn over white.
# In her second half the hoops of the dress are the tyre, the arms its spokes, the clock the hub, and the mast trails behind as a rod.
# Drawn 3 tall, in the land three times that. Zero of a part is its joint, y up, z ahead
import sys, os; sys.path.insert(0, os.path.dirname(os.path.abspath(__file__))); from forge import *
OUT, ROUND = (sys.argv[sys.argv.index('--') + 1:] + ['/tmp/ps', 'r'])[:2]
TINT['signal'] = (1.0, .74, .08); YEL = 'signal'
import forge; paper = forge.uv; forge.uv = lambda paint, *a: paper(BONE if paint == YEL else paint, *a) # yellow is painted on the same paper as white
parts = {}; T = Matrix.Translation; RX = lambda *r: Euler(r).to_matrix().to_4x4()
def part(name): p = parts[name] = Part(name); return p
def ring(n, r, z, ry=None, q=.5): ry = ry or r; return [(math.cos((i + q) / n * math.tau) * r, math.sin((i + q) / n * math.tau) * ry, z) for i in range(n)]
# ---- the clock: the only face she has. z ahead
p = part('clock'); N = 14
p.add(loft([ring(N, .40, -.13), ring(N, .47, -.10), ring(N, .47, .07), ring(N, .435, .105)]), DARK, [loft([ring(N, .390, -.105), ring(N, .390, .3)])], chamfer=.012, chips=5, pen=1.7, soft=20, tint=1.25)
p.add(loft([ring(10, .10, -.20), ring(10, .17, -.17), ring(10, .17, -.125)]), GREY, chamfer=.010, pen=1.3, tint=.8)
# one of twelve flaps, turning on the line from the middle outwards (y)
p = part('flap'); w = math.tan(math.pi / 12) * .985; wedge = lambda y0, y1, k=1: [(-w * y0 * k, y0), (w * y0 * k, y0), (w * y1 * k, y1), (-w * y1 * k, y1)]
p.add(prism(wedge(.075, .372), .0005, .010), DARK, chamfer=0, pen=0, tint=.8); p.add(prism(wedge(.075, .372, 1.03), -.010, -.0005), MASK, chamfer=0, pen=0, tint=1.25); p.add(box(0, .325, .012, .030, .062, .006), YEL, chamfer=0, pen=.5)
p = part('hour'); p.add(prism([(-.026, -.07), (.026, -.07), (.040, .12), (.0, .235), (-.040, .12)], .112, .128), YEL, chamfer=.004, pen=1.2)
p = part('minute'); p.add(prism([(-.018, -.10), (.018, -.10), (.026, .22), (.0, .345), (-.026, .22)], .132, .146), YEL, chamfer=.004, pen=1.2)
p.add(loft([ring(8, .040, -.10), ring(8, .040, .156), ring(8, .020, .168)]), YEL, chamfer=.004, pen=1)
# ---- a signal arm: y outwards. Yellow ahead with a black bar: she beats time. Red behind with a white one: that one strikes
p = part('arm'); W = lambda y: .075 + .055 * y
def blade(y0, y1, z0, z1, paint, tint=1, notch=0):
    P = [(-W(y0), y0), (W(y0), y0), (W(y1), y1)] + ([(0, y1 - .10)] if notch else []) + [(-W(y1), y1)]; return p.add(prism(P, z0, z1), paint, chamfer=.008, chips=2, pen=1.5, tint=tint)
for y0, y1, a, b, n in ((.20, .92, YEL, RED, 0), (.926, 1.05, DARK, BONE, 0), (1.056, 1.36, YEL, RED, 1)): blade(y0, y1, .004, .024, a, 1, n); blade(y0, y1, -.024, -.004, b, 1, n)
p.add(loft([octo(-.10, .050, .050, .35), octo(-.02, .066, .058, .35), octo(.18, .050, .046, .35), octo(.30, .030, .030, .35)]), DARK, chamfer=.008, chips=1, pen=1.4, tint=1.3)
# the pair of glasses at its root: a lamp shines through whichever stands before it
p.add(place(loft([ring(8, .105, -.022), ring(8, .105, .022)]), T((.155, .10, 0))), DARK, [place(loft([ring(8, .075, -.2), ring(8, .075, .2)]), T((.155, .10, 0)))], chamfer=.006, pen=1.2, tint=1.25)
p = part('glass'); p.add(loft([ring(8, .072, -.008), ring(8, .072, .008)]), YEL, chamfer=0, pen=.5, tint=1.35)
# ---- two of them end in white gloves; one holds the baton. z the way it points
p = part('glove'); fist(p)
for q in p.pieces: place(q['bm'], Matrix.Scale(1.55, 4)); q['pen'] *= 1.5; q.update(paint=YEL) if 'paint' in q else None
p.add(place(loft([octo(-.02, .100, .085, .35), octo(.08, .135, .120, .35), octo(.13, .130, .115, .35)]), T((.05, 0, -.17)) @ RX(-math.pi / 2, 0, 0)), YEL, chamfer=.010, chips=2, pen=1.4)
p = part('hand'); fl = lambda z, w, t: [(w, t, z), (-w, t, z), (-w, -t, z), (w, -t, z)]
p.add(loft([fl(-.10, .085, .045), fl(.06, .125, .050), fl(.16, .120, .040)]), YEL, chamfer=.012, chips=2, pen=1.4)
for i in range(4): x = -.090 + i * .060; k = [.86, 1, .96, .78][i]; finger(p, [(x, 0, .165), (x * 1.12, .004, .165 + .13 * k), (x * 1.18, -.012, .165 + .25 * k), (x * 1.18, -.045, .165 + .34 * k)], .027, .030)
finger(p, [(.120, 0, -.02), (.205, .01, .07), (.240, .0, .17)], .030, .032)
p.add(place(loft([octo(-.02, .095, .070, .35), octo(.08, .130, .100, .35), octo(.12, .125, .095, .35)]), T((0, 0, -.10)) @ RX(-math.pi / 2, 0, 0)), YEL, chamfer=.010, chips=1, pen=1.4)
for q in p.pieces: q['paint'] = YEL
p = part('baton'); p.add(loft([ring(6, .030, -.10), ring(6, .046, -.05), ring(6, .036, .06), ring(6, .020, .10)]), DARK, chamfer=.006, pen=1.2); p.add(loft([ring(6, .030, .105), ring(6, .016, 1.48)]), YEL, chamfer=.003, pen=1.2); p.add(place(loft([ring(8, .045, -.085), ring(8, .085, 0), ring(8, .045, .085)]), T((0, 0, 1.52))), YEL, chamfer=0, pen=1.2)
# ---- the leg: an iron lattice, narrow at the top. Zero at its foot
def lattice(p, H, a0, a1, n, r):
    for a in (-1, 1):
        for b in (-1, 1): p.add(rod((a * a0, 0, b * a0), (a * a1, H, b * a1), r, 4), DARK, chamfer=0, pen=1.2, tint=1.3)
    for i in range(n):
        y0, y1 = i / n * H, (i + 1) / n * H; w0, w1 = lerp(a0, a1, i / n), lerp(a0, a1, (i + 1) / n); s = 1 if i % 2 else -1
        for q in (-1, 1): p.add(rod((-s * w0, y0, q * w0), (s * w1, y1, q * w1), r * .6, 4), DARK, chamfer=0, pen=.9, tint=1.3); p.add(rod((q * w0, y0, -s * w0), (q * w1, y1, s * w1), r * .6, 4), DARK, chamfer=0, pen=.9, tint=1.3)
        p.add(loft([octo(y1 - .016, w1 + r * 1.3, w1 + r * 1.3, .2), octo(y1 + .010, w1 + r * 1.3, w1 + r * 1.3, .2)]), DARK, chamfer=0, pen=1.1, tint=1.3)
p = part('mast'); lattice(p, .95, .165, .125, 4, .021)
p = part('mast2'); lattice(p, 1.25, .092, .062, 6, .017)
# ---- shoulders over it: a coat's collar cut from sheet iron, a black bow tie on yellow
p = part('collar'); co = lambda y, w, d: octo(y, w, d, .30)
p.add(loft([co(-.30, .125, .115), co(-.06, .250, .175), co(.10, .310, .190), co(.17, .235, .150)]), DARK, [prism([(-.13, .4), (.13, .4), (0, -.26)], .105, .5)], chamfer=.014, chips=5, pen=1.6, tint=1.2)
p.add(prism([(-.125, .165), (.125, .165), (0, -.235)], .085, .112), YEL, chamfer=.004, pen=1); [p.add(prism([(s * .012, .105), (s * .105, .150), (s * .105, .050), (s * .012, .085)], .118, .150), DARK, chamfer=.006, pen=1.3) for s in (-1, 1)]
for i in range(2): p.add(place(loft([ring(6, .016, .112), ring(6, .016, .124)]), T((0, .03 - i * .085, 0))), DARK, chamfer=0, pen=.8)
# ---- what she stands on: a trolley with buffers. The wheels turn by themselves
p = part('cart'); p.add(box(0, .235, 0, .62, .10, 1.05), DARK, chamfer=.016, chips=4, pen=1.6, tint=1.25); p.add(loft([octo(.285, .250, .250, .3), octo(.345, .190, .190, .3)]), GREY, chamfer=.012, pen=1.3, tint=.75)
for s in (-1, 1):
    p.add(box(s * .335, .235, 0, .045, .13, 1.10), YEL, chamfer=.010, chips=3, pen=1.5)
    for e in (-1, 1): p.add(place(loft([ring(8, .035, .0), ring(8, .035, .10)]), Matrix.Diagonal((1, 1, e, 1)) @ T((s * .20, .235, .525))), GREY, chamfer=0, pen=1, tint=.7); p.add(place(loft([ring(10, .085, .10), ring(10, .085, .135)]), Matrix.Diagonal((1, 1, e, 1)) @ T((s * .20, .235, .525))), GREY, chamfer=.008, pen=1.3)
p = part('wheel'); w12 = lambda x, r: [(x, math.sin((i + .5) / 12 * math.tau) * r, math.cos((i + .5) / 12 * math.tau) * r) for i in range(12)]
p.add(loft([w12(-.030, .165), w12(.012, .165), w12(.014, .195), w12(.032, .195)]), DARK, [loft([w12(-.2, .125), w12(.2, .125)])], chamfer=.006, pen=1.4, tint=1.3)
for i in range(5): a = i / 5 * math.tau; p.add(rod((0, 0, 0), (0, math.sin(a) * .135, math.cos(a) * .135), .020, 4), GREY, chamfer=0, pen=1)
p.add(loft([w12(-.036, .042), w12(.036, .042)]), YEL, chamfer=.004, pen=1.1)
# the wheel's own tyre, in six pieces: until she needs them they are the hoops of her dress, from the waist to the floor. x along the rim, y outwards
p = part('tyre'); R0 = 1.36; seg = lambda a, r, z: (math.sin(a) * r, math.cos(a) * r - R0, z)
A = [(-.5 + i / 4) * math.tau / 6 * .97 for i in range(5)]; p.add(loft([[seg(a, R0 + .015, -.075), seg(a, R0 + .015, .075), seg(a, R0 + .115, .060), seg(a, R0 + .115, -.060)] for a in A]), DARK, chamfer=.010, chips=3, pen=1.6, tint=1.25)
for a in A[:-1]: p.add(solid([seg(a + d, r, z) for r, w, zz in ((R0 + .112, .055, .050), (R0 + .195, .020, .020)) for d, z in ((-w, -zz), (w, -zz), (w, zz), (-w, zz))], [(0, 1, 2, 3), (4, 5, 6, 7), (0, 1, 5, 4), (1, 2, 6, 5), (2, 3, 7, 6), (3, 0, 4, 7)]), GREY, chamfer=.006, pen=1.2, tint=.55)
for k, q in parts.items(): finish(q, 1.5)
print('TRIS', {k: q.tris for k, q in parts.items()}, sum(q.tris for q in parts.values()))
save(os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'conductor.bin'), parts)
if ROUND != 'data':
    def clock(C, white=0, h=-1.0, m=.5):
        show(parts['clock'], C); show(parts['hour'], C @ RX(0, 0, h)); show(parts['minute'], C @ RX(0, 0, m)); [show(parts['flap'], C @ RX(0, 0, -(i + .5) / 12 * math.tau) @ RX(0, math.pi * white, 0)) for i in range(12)]
    def arms(C, A, red=(), r=.40, hands=True):
        for i, a in enumerate(A):
            M = C @ RX(0, 0, a) @ T((0, r, -.17 - .055 * (i % 3))) @ RX(0, math.pi if i in red else 0, 0); show(parts['arm'], M); show(parts['glass'], M @ T((.155, .10, 0)))
            if hands and i < 2: E = M @ T((0, 1.38, 0)); show(parts['glove' if i == 0 else 'hand'], E @ RX(-math.pi / 2, 0, 0)); i == 0 and show(parts['baton'], E @ T((-.02, .02, .04)) @ RX(-.9, 0, .35))
    def lady(O, A, W=1.90, wide=.86, red=(), white=0, C=None):
        clock(C or O @ T((0, W + .63, .04)), white); arms(C or O @ T((0, W + .63, .04)), A, red); show(parts['cart'], O @ Matrix.Diagonal((.8, .8, .8, 1))); show(parts['mast'], O @ T((0, .27, 0))); show(parts['mast2'], O @ T((0, W - 1.25, 0))); show(parts['collar'], O @ T((0, W + .04, 0)))
        for x in (-.22, .22):
            for z in (-.27, .27): show(parts['wheel'], O @ T((x, .155, z)) @ Matrix.Scale(.8, 4))
        top, L = W - .10, 1.44; dy = min(L * .985, top - .12); out = max(wide - .12, math.sqrt(max(0, (L * .985) ** 2 - dy ** 2))); hoops = []
        for i in range(6):
            a = (i + .5) / 6 * math.tau; B = O @ RX(0, a, 0) @ T((0, top - dy / 2, .12 + out / 2)) @ RX(math.atan2(-out, dy), 0, 0); M = B @ Matrix(((0, 0, 1, 0), (-1, 0, 0, 0), (0, 1, 0, 0), (0, 0, 0, 1))) ; show(parts['tyre'], M)
            hoops.append([tuple(M @ V((math.sin(u) * 1.40, math.cos(u) * 1.40 - 1.36, 0))) for u in [(-.5 + k / 5) * math.tau / 6 * .95 for k in range(6)]])
        sheet([[hoops[i % 6][k] for i in range(7)] for k in range(6)], DARK)
    def wheel(O, white=0):
        C = O @ T((0, 1.60, 0)); clock(C, white); A = [i / 6 * math.tau for i in range(6)]; arms(C, A, range(6), .06, False); [show(parts['tyre'], C @ RX(0, 0, a) @ T((0, 1.38, -.20))) for a in A]
        R = C @ T((0, 0, -.42)) @ RX(0, 0, 0); back = O @ T((1.9, .27, -.42)); a = math.atan2(1.9, 1.33); D = T((0, 0, 0)); show(parts['mast2'], C @ T((0, 0, -.42)) @ RX(0, 0, -(math.pi - a)) @ T((0, .1, 0))); show(parts['mast'], C @ T((0, 0, -.42)) @ RX(0, 0, -(math.pi - a)) @ T((0, 2.3, 0)) @ RX(0, 0, math.pi)); show(parts['cart'], O @ T((1.95, 0, -.42)) @ RX(0, math.pi / 2, 0) @ Matrix.Scale(.8, 4))
        for x in (-.27, .27):
            for z in (-.22, .22): show(parts['wheel'], O @ T((1.95 + x, .155, -.42 + z)) @ RX(0, math.pi / 2, 0) @ Matrix.Scale(.8, 4))
    lady(T((0, 0, 0)), (.75, -1.15, 1.95, -2.0, 2.45, -2.5)); wheel(T((6, 0, 0))); lady(T((-6, 0, 0)), (1.35, -.3, 1.6, .3, 1.85, 2.1), red=(0, 2, 4, 5)); lady(T((-12, 0, 0)), (1.75, -1.75, 2.1, -2.1, 2.4, -2.4), W=.72, white=1)
    pictures(f'{OUT}/{ROUND}', [(.45, .08, (0, 1.75, 0), 5.0), (0, .02, (0, 1.75, 0), 5.0), (2.6, .10, (0, 1.75, 0), 5.0), (.5, .08, (6.6, 1.6, 0), 4.6), (.35, .05, (-6, 1.9, 0), 5.0), (.35, .12, (-12, 1.2, 0), 4.2)], size=(560, 620))
