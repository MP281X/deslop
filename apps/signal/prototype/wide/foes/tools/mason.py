# The Mason: a hill with a gate through it, until it stands up. The two sides of the gate walk; what holds it all is one red stone. Drawn 3.4 m tall, in the land five times that. Zero is the joint, y up, z ahead
import sys, os; sys.path.insert(0, os.path.dirname(os.path.abspath(__file__))); from forge import *
OUT, ROUND = (sys.argv[sys.argv.index('--') + 1:] + ['/tmp/ps', 'r'])[:2]
parts = {}; T = Matrix.Translation; RX = lambda *r: Euler(r).to_matrix().to_4x4()
def part(name): p = parts[name] = Part(name); return p
def tilt(bm, r, o=(0, 0, 0)): return place(bm, T(o) @ RX(*r))
def rock(x0, x1, y0, y1, z0, z1, k=.05, top=0., j=.030):
    """a hewn block: straight cuts that are never quite square, two of its corners knocked off"""
    cx, cz = (x0 + x1) / 2, (z0 + z1) / 2; J = [(rnd.uniform(-j, 0), rnd.uniform(-j, 0)) for _ in range(4)]; tw = [rnd.uniform(-j, 0) for _ in range(4)]; cut = [k * rnd.uniform(.3, 1.7) for _ in range(4)]; R = []
    for y, i, m in ((y0, 0, 0), (y1, top, 1)):
        q = []
        for n, (sx, sz) in enumerate(((1, 1), (-1, 1), (-1, -1), (1, -1))):
            x, z, c = (x1 if sx > 0 else x0) + sx * (J[n][0] * m - i), (z1 if sz > 0 else z0) + sz * (J[n][1] * m - i), cut[n]; P = [(x, y + tw[n] * m, z - sz * c), (x - sx * c, y + tw[n] * m, z)]; q += P if sx * sz > 0 else P[::-1]
        R.append(q)
    return loft(R)
def arch(z0, z1, w=.42, spring=.64, y0=-.2, n=8): return prism([(-w, y0)] + [(-math.cos(i / n * math.pi) * w, spring + math.sin(i / n * math.pi) * w) for i in range(n + 1)] + [(w, y0)], z0, z1)
# ---- the gate: two piers, one great stone over them, terraces behind
p = part('gate')
for s in (-1, 1):
    a = lambda u, v: (min(s * u, s * v), max(s * u, s * v))
    p.add(rock(*a(.42, 1.04 + .04 * s), 0, .615, -.40, .41), BONE, [box(s * .73, .30 + s * .06, .41, 1, .014, .05)], chamfer=.013, chips=2, pen=1.9)
P = [(-1.10, .645), (-1.30, 1.02), (-1.22, 1.38), (-.80, 1.50), (-.42, 1.80), (.30, 1.84), (.66, 1.56), (1.24, 1.40), (1.34, .98), (1.12, .645)]
cr = [box(math.cos(a) * .66, .64 + math.sin(a) * .66, .47, .44, .016, .06, (0, 0, a)) for a in (.18, .62, 1.05, math.pi - 1.05, math.pi - .62, math.pi - .18)]
p.add(prism(P, -.44, .46), BONE, [arch(-1, 1), prism([(-.13, .98), (.13, .98), (.19, 1.37), (-.19, 1.37)], .02, .6)] + cr, chamfer=.018, pen=2.1)
# the terraces behind, cut from the same hill: a stair for whoever climbs
for y0, y1, z, w, g in ((0, .34, -1.02, 1.04, GREY), (.36, .72, -.86, 1.10, GREY), (.74, 1.10, -.70, 1.02, GREY), (1.12, 1.46, -.58, .72, GREY)): p.add(rock(-w * rnd.uniform(.86, 1.04), w * rnd.uniform(.86, 1.04), y0, y1, z, -.425, .05), g, [arch(-2, 1)], chamfer=.014, chips=2, pen=1.7)
# ---- the ground it has carried since it lay down: slabs of turf, roots under them
p = part('turf'); sl = lambda pts, y, h: loft([[(x * .95, y - h, z * .95) for x, z in pts], [(x, y - h * .3, z) for x, z in pts], [(x * .97, y, z * .97) for x, z in pts]])
p.add(tilt(sl([(.40, -.36), (.42, .34), (.05, .50), (-.36, .44), (-.30, -.10), (-.34, -.44)], .07, .13), (0, 0, -.26), (1.00, 1.50, -.02)), GREY, chamfer=.012, chips=2, pen=1.8, tint=.72)
p.add(tilt(sl([(.36, -.36), (.30, .40), (-.10, .48), (-.44, .30), (-.40, -.34)], .06, .12), (0, 0, .26), (-1.02, 1.47, -.02)), GREY, chamfer=.012, chips=2, pen=1.8, tint=.72)
p.add(tilt(sl([(.46, -.40), (.52, .10), (.30, .54), (-.22, .58), (-.50, .20), (-.44, -.38)], .06, .15), (.05, 0, .03), (-.06, 1.86, -.02)), GREY, chamfer=.012, chips=2, pen=1.8, tint=.72)
for i in range(7): a = i * .9 + .3; x = 1.02 + math.cos(a) * .30; z = math.sin(a) * .36; y = 1.56 - (x - 1) * .27; p.add(rod((x, y, z), (x + math.cos(a) * .06, y + .13, z + math.sin(a) * .06), .012, 3), DARK, chamfer=0, pen=.7)
# ---- the tree on its shoulder, bent by the wind of all its walking: three flat crowns
p = part('tree'); p.add(loft([octo(-.05, .09, .08, .4), octo(.10, .055, .055, .4, x=.01), octo(.34, .042, .042, .4, x=.10), octo(.58, .032, .032, .4, x=.06), octo(.80, .02, .02, .4, x=-.08)]), DARK, chamfer=0, pen=1.3); p.add(rod((.10, .34, 0), (.36, .52, .05), .024, 4), DARK, chamfer=0, pen=.9); p.add(rod((.06, .56, 0), (-.28, .64, -.02), .022, 4), DARK, chamfer=0, pen=.9)
for x, y, z, r, h, t in ((.40, .50, .05, .27, .15, -.10), (-.34, .62, -.02, .30, .16, .12), (-.06, .80, 0, .38, .22, .06)): p.add(tilt(loft([[(math.cos(j / 7 * math.tau + r * 9) * r * k * (1 + .12 * math.sin(j * 2.4)), h * v, math.sin(j / 7 * math.tau + r * 9) * r * .85 * k) for j in range(7)] for v, k in ((0, .80), (.30, 1), (1, .46))]), (0, 0, t), (x, y, z)), LINEN, chamfer=.008, pen=1.5, soft=20, tint=1.0)
# ---- arms: a block, a bigger block. The left ends in a fist, the right in the tongs that lift stones
p = part('arm'); p.add(rock(-.20, .20, -.62, .0, -.21, .21, .05), BONE, chamfer=.013, chips=2, pen=1.8); p.add(rock(-.30, .27, .02, .24, -.31, .31, .06), GREY, chamfer=.013, chips=1, pen=1.8, tint=.8); p.add(box(0, .01, 0, .3, .1, .3), DARK, chamfer=0, pen=0)
p = part('fore'); p.add(rock(-.32, .32, -.78, -.03, -.31, .31, .07, -.03), BONE, [box(0, -.50, .33, 1, .014, .06), box(.33, -.50, 0, .06, .014, 1), box(-.33, -.50, 0, .06, .014, 1)], chamfer=.014, chips=3, pen=1.9)
p = part('fist'); p.add(rock(-.38, .38, -.36, .0, -.36, .36, .05), BONE, chamfer=.014, chips=2, pen=1.9)
for i in range(3): p.add(rock(-.38, .28, -.66, -.38, -.35 + i * .238, -.35 + i * .238 + .215, .03), BONE, chamfer=.012, chips=1, pen=1.7, tint=.95)
p.add(rock(-.56, -.40, -.52, -.08, .02, .28, .03), BONE, chamfer=.012, pen=1.7); p.add(box(-.03, -.40, 0, .5, .2, .6), DARK, chamfer=0, pen=0)
p = part('tongs'); p.add(rock(-.20, .20, -.16, .0, -.20, .20, .03), DARK, chamfer=.010, chips=2, pen=1.4, tint=1.3)
p = part('jaw'); p.add(prism([(-.10, -.02), (.03, .02), (.52, -.28), (.58, -.68), (.40, -.88), (.34, -.80), (.45, -.66), (.41, -.35)], .005, .125), DARK, chamfer=.010, pen=1.4, tint=1.3)
p = part('stone'); p.add(rock(-.40, .40, -.38, .36, -.38, .38, .06), BONE, [box(s * .4, .02, 0, .07, .16, .16) for s in (-1, 1)], chamfer=.015, chips=4, pen=2.0)
# ---- legs go on where the gate's sides end
p = part('thigh'); p.add(rock(-.28, .27, -.52, -.02, -.34, .34, .06), BONE, chamfer=.013, chips=2, pen=1.9)
p = part('shin'); p.add(rock(-.31, .32, -.60, .0, -.35, .35, .06, .05), BONE, [box(0, -.24, .35, 1, .014, .06)], chamfer=.014, chips=3, pen=1.9)
p = part('foot'); p.add(rock(-.38, .38, -.27, -.02, -.40, .58, .06, .04), GREY, chamfer=.014, chips=3, pen=1.9, tint=.8)
# ---- the red stone: whatever it sits in holds as long as it is there
p = part('key'); p.add(loft([[(x * w, y, z) for x, z in ((-1, -.13), (1, -.13), (1, .15), (.8, .18), (-.8, .18), (-1, .15))] for y, w in ((-.19, .118), (.19, .178))]), RED, [box(0, .02, .13, .13, .15, .14)], chamfer=.016, chips=3, pen=1.8); p.add(box(0, .02, .055, .15, .17, .02), DARK, chamfer=0, pen=0, tint=.4)
p = part('wedge'); p.add(loft([[(x * w, y, z) for x, z in ((-1, -.10), (1, -.10), (1, .08), (.75, .13), (-.75, .13), (-1, .08))] for y, w in ((-.15, .10), (.17, .165))]), RED, [box(0, .02, .13, 1, .016, .05)], chamfer=.014, chips=2, pen=1.8)
for q in parts.values(): finish(q, 1.6)
print('TRIS', {k: q.tris for k, q in parts.items()}, sum(q.tris for q in parts.values()))
save(os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'mason.bin'), parts)
if ROUND != 'data':
    def figure(o, up, arms, legs, head=(0, 1.44, .28), hr=(0, 0, 0)):
        G = T(o) @ T((0, up, 0)); show(parts['gate'], G); show(parts['turf'], G); show(parts['tree'], G @ T((1.02, 1.52, -.10)) @ RX(0, 0, -.06)); show(parts['key'], G @ T((0, 1.17, .40)))
        for s, (e, w, f) in zip((1, -1), arms):
            a = V((s * 1.38, 1.12, 0)); e, w = V(e), V(w); limb([G @ V((s * 1.0, 1.15, 0)), G @ a, G @ e, G @ w], [.17, .17, .15, .15]); show(parts['arm'], G @ along(a.lerp(e, .02), a - e)); show(parts['fore'], G @ along(e, e - w)); H = G @ along(w, V(f) * -1); show(parts['fist' if s > 0 else 'tongs'], H)
            if s < 0:
                for a in (0, math.pi): show(parts['jaw'], H @ T((0, -.10, 0)) @ RX(0, a, 0))
            if s < 0: show(parts['stone'], H @ T((0, -.70, 0)))
        if legs:
            for s, (k, f) in zip((1, -1), legs): h, k, f = V((s * .70, -.02, 0)), V(k), V(f); limb([G @ h, G @ k, G @ f], [.2, .18, .18]); show(parts['thigh'], G @ along(h, h - k)); show(parts['shin'], G @ along(k, k - f)); show(parts['foot'], G @ T(f))
    figure((0, 0, 0), 1.46, [((1.74, .50, .10), (1.72, -.26, .40), (0, -1, .15)), ((-1.76, .52, .08), (-1.72, -.24, .36), (0, -1, 0))], [((.70, -.54, .12), (.70, -1.18, .02)), ((-.70, -.52, .22), (-.70, -1.16, -.12))])
    figure((7, 0, 0), 0, [((1.78, .62, .16), (1.70, .67, .92), (0, -1, .1)), ((-1.80, .72, .10), (-1.86, 1.10, .74), (0, -1, 0))], None, (0, 1.30, .20), (.35, 0, 0))
    pictures(f'{OUT}/{ROUND}', [(.35, .05, (0, 1.75, 0), 5.6), (0, -.12, (0, 1.75, 0), 5.6), (2.7, .15, (0, 1.75, 0), 5.6), (1.4, .06, (0, 1.75, 0), 5.6), (.35, .12, (7, .9, 0), 5.0), (2.8, .3, (7, .9, 0), 5.0)])
