# The Stray: a boat that drifts on the lake with a lamp over it, and the boat is the mouth. Two halves on one keel, their ribs are teeth; its oars are legs. Red and black outside, white inside: whoever sees white may hit.
# Drawn 4 long, in the land three times that. Zero is the keel under its middle, y up, z ahead (the bow)
import sys, os; sys.path.insert(0, os.path.dirname(os.path.abspath(__file__))); from forge import *
OUT, ROUND = (sys.argv[sys.argv.index('--') + 1:] + ['/tmp/ps', 'r'])[:2]
TINT['iron'] = (.17, .50, .42); IRON = 'iron'
parts = {}; T = Matrix.Translation; RX = lambda *r: Euler(r).to_matrix().to_4x4()
def part(name): p = parts[name] = Part(name); return p
# ---- the lines of the boat. s: 0 in the middle, 1 at the end. half beam, keel, gunwale
FORE, AFT = 2.10, 1.75
def lines_(s, fore): return (.80 * (1 - s ** 2.3) ** .78 + .015, .62 * s ** 3.2, .70 + .50 * s ** 2.2) if fore else (.80 * (1 - .50 * s ** 2.6), .30 * s ** 3, .70 + .24 * s ** 2.4)
# across: from the keel to the gunwale, four planks. u: 0 to 1
def across(s, fore, u, inn=0):
    b, k, g = lines_(s, fore); P = [(0, 0), (.46, .05), (.80, .28), (.96, .62), (1, 1)]; i = min(3, int(u * 4)); t = u * 4 - i; x = lerp(P[i][0], P[i + 1][0], t) * b; y = k + lerp(P[i][1], P[i + 1][1], t) * (g - k); dx = (P[i + 1][0] - P[i][0]) * b; dy = (P[i + 1][1] - P[i][1]) * (g - k); l = math.hypot(dx, dy) or 1; return x - dy / l * inn, y + dx / l * inn
def half(name, sd, fore):
    p = part(name); L = FORE if fore else -AFT; N = 7; S = [i / (N - 1) * (.985 if fore else 1) for i in range(N)]
    for q in range(4): # planks: each a little over the one below, white on their inner side
        for a, b, paint, t in ((.0, .045, RED if q in (1, 3) else DARK, 1), (.052, .075, BONE, 1)):
            lap = .020 * (q % 2 == 1) if paint != BONE else 0; rows = []
            for s in S:
                u0, u1 = q / 4 + (.0 if q else .012), (q + 1) / 4 - .006; A = across(s, fore, u0, a - lap); B = across(s, fore, u1, a - lap); C = across(s, fore, u1, b); D = across(s, fore, u0, b); rows.append([(sd * max(.004, x), y, s * L) for x, y in (A, B, C, D)])
            p.add(loft(rows), paint, chamfer=.010, chips=3 if paint != BONE else 0, pen=1.5 if paint != BONE else 1.0, soft=24, tint=1 if paint != DARK else 1.25)
    rows = [] # the rail
    for s in S: x, y = across(s, fore, .9999); rows.append([(sd * (x + a), y + b, s * L) for a, b in ((-.085, -.02), (.045, -.02), (.055, .05), (-.075, .05))])
    p.add(loft(rows), BONE, chamfer=.012, chips=6, pen=1.6)
    # ribs. On one side they stand between those of the other, so that they close like teeth
    n = 4 if fore else 3
    for i in range(n):
        s = ((i + .5 + (.25 if sd > 0 else -.25)) / n) * (.86 if fore else .92); z = s * L; w = .050; path = [across(s, fore, u, .095) for u in (.06, .26, .5, .75, .97)]; b, k, g = lines_(s, fore); long = (.62 - .16 * s) if fore else .50
        path = path[:4] + [(b - .115, g - .02), (b - .100, g + long * .35), (b - .150, g + long * .72), (b - .270, g + long)]; R = []
        for j, (x, y) in enumerate(path): t = [1, 1, 1, 1, 1.25, 1.15, .72, .10][j]; q = path[min(j + 1, len(path) - 1)]; r = path[max(j - 1, 0)]; d = V((q[0] - r[0], q[1] - r[1], 0)).normalized(); m = V((-d.y, d.x, 0)); R.append([(sd * (x + m.x * e * .050 * t), y + m.y * e * .050 * t, z + f * w * t) for e, f in ((-1, -1), (1, -1), (1, 1), (-1, 1))])
        p.add(loft(R), BONE, chamfer=.009, chips=1, pen=1.3, soft=24)
    if fore: # half of a high prow, thin as an axe. Its own part: when the planks shut, the beak stays
        p = part('prow' + name[-1])
        P = [(1.74, .16), (1.95, .50), (2.02, 1.05), (1.98, 1.55), (2.02, 1.95), (2.20, 2.22), (2.52, 2.34), (2.86, 2.22), (2.60, 2.12), (2.46, 1.96), (2.62, 1.86), (2.40, 1.72), (2.56, 1.60), (2.34, 1.46), (2.48, 1.32), (2.28, 1.16), (2.24, .60), (2.02, .20), (1.80, .04)]; bm = prism(P, 0, 1); place(bm, Matrix(((0, 0, 1, 0), (0, 1, 0, 0), (1, 0, 0, 0), (0, 0, 0, 1)))); place(bm, Matrix.Diagonal((sd * .065, 1, 1, 1))); place(bm, T((sd * .003, 0, 0))); p.add(bm, DARK, chamfer=.014, chips=4, pen=1.7, tint=1.25)
    else: # half of the flat stern
        P = [across(1, False, u) for u in (.012, .25, .5, .75, .985)] + [(0.004, lines_(1, False)[2] - .10)]; bm = prism([(sd * x, y) for x, y in P], -AFT - .055, -AFT + .0); p.add(bm, RED, chamfer=.012, chips=3, pen=1.6)
for n, s, f in (('foreL', 1, True), ('foreR', -1, True), ('aftL', 1, False), ('aftR', -1, False)): half(n, s, f)
# ---- the keel: a spine, seen when it breaks
for name, L in (('keelF', 1.72), ('keelA', -1.55)):
    p = part(name); n = 7
    for i in range(n): s = (i + .5) / n; z = s * L; y = lines_(z / (FORE if L > 0 else -AFT), L > 0)[1]; k = 1 - .35 * s; p.add(place(loft([octo(-.105, .055 * k, .085, .4), octo(-.055, .105 * k, .105, .35), octo(.012, .085 * k, .10, .35)]), T((0, y - .02, z))), BONE if i % 2 == 0 else GREY, chamfer=.010, chips=1, pen=1.2, tint=1 if i % 2 == 0 else .7)
# ---- an oar, from its elbow down
p = part('oar'); p.add(loft([octo(.06, .040, .040, .3), octo(-.02, .062, .062, .3), octo(-.16, .052, .052, .3)]), BONE, chamfer=.008, chips=1, pen=1.3); p.add(loft([octo(-.165, .034, .034, .3), octo(-.95, .028, .028, .3)]), DARK, chamfer=.006, pen=1.2, tint=1.3)
bl = lambda y, w, d: [(w, y, d), (-w, y, d), (-w, y, -d), (w, y, -d)]
p.add(loft([bl(-.90, .035, .030), bl(-1.02, .10, .024), bl(-1.20, .135, .020)]), BONE, chamfer=.008, chips=1, pen=1.4); p.add(loft([bl(-1.205, .136, .020), bl(-1.33, .142, .018)]), RED, chamfer=.006, pen=1.3); p.add(loft([bl(-1.335, .142, .018), bl(-1.52, .125, .014), bl(-1.60, .05, .008)]), BONE, chamfer=.006, chips=2, pen=1.4)
p = part('lock'); p.add(loft([octo(-.06, .070, .070, .35), octo(.0, .095, .095, .35), octo(.07, .070, .070, .35)]), GREY, chamfer=.010, pen=1.3, tint=.8)
# ---- the lamp: like every other in these gardens, but for the lid
ten = lambda y, r: [(math.cos((i + .5) / 10 * math.tau) * r, y, math.sin((i + .5) / 10 * math.tau) * r) for i in range(10)]
p = part('hood'); p.add(loft([ten(.16, .020), ten(.11, .045), ten(.055, .125), ten(.0, .150)]), IRON, chamfer=.006, chips=1, pen=1.4, soft=30)
p = part('lid'); p.add(loft([[(x, y, z) for x, z in ((-r, .0), (-r * .72, r * .72), (0, r), (r * .72, r * .72), (r, .0), (r * .86, .0), (r * .6, r * .6), (0, r * .84), (-r * .6, r * .6), (-r * .86, .0))] for y, r in ((-.005, .135), (-.10, .142), (-.19, .10), (-.225, .035))]), IRON, chamfer=.005, pen=1.3)
for k, q in parts.items(): finish(q, 2.6 if k[:4] in ('fore', 'aftL', 'aftR', 'keel', 'prow') else 1.4)
print('TRIS', {k: q.tris for k, q in parts.items()}, sum(q.tris for q in parts.values()))
save(os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'stray.bin'), parts)
if ROUND != 'data':
    def boat(O, wide, bend=0, ang=.0, lamp=((0, .6, 1.2), (0, 2.6, 1.3), (0, 2.3, 3.3))):
        for s, a in (('L', 'fore'), ('R', 'fore'), ('L', 'aft'), ('R', 'aft')): e = 1 if s == 'L' else -1; M = O @ (RX(-bend, 0, 0) if a == 'fore' else Matrix()); show(parts[a + s], M @ RX(0, 0, -e * wide)); a == 'fore' and show(parts['prow' + s], M @ RX(0, 0, -e * max(0, wide)))
        F = O @ RX(-bend, 0, 0); show(parts['keelF'], F); show(parts['keelA'], O)
        for i in range(5):
            z = [1.25, .55, -.25, -.85, -1.4][i]; M = F if z > 0 else O; b, k, g = lines_(abs(z) / (FORE if z > 0 else AFT), z > 0)
            for e in (-1, 1): h = (M @ RX(0, 0, -e * wide)) @ V((e * b * .98, k + (g - k) * .62, z)); fz = z * .35 + .1 * (i % 2); el = h + (M.to_3x3() @ V((e * .55, .55 + ang, fz * .6))); w = h + (M.to_3x3() @ V((e * 1.15, -.85 + ang, fz))) if not (bend and z > 0) else h + (M.to_3x3() @ V((e * .9, .2, 1.1))); show(parts['lock'], T(h)); limb([h, el], [.045, .036]); show(parts['oar'], along(el, el - w, (0, 0, 1)))
        P = [F @ V(q) for q in lamp]; C = [P[0].lerp(P[1], t).lerp(P[1].lerp(P[2], t), t) for t in [i / 8 for i in range(9)]]; limb(C, [.035 - .018 * i / 8 for i in range(9)]); show(parts['hood'], T(C[-1] + V((0, -.16, 0)))); 
    boat(T((0, .55, 0)), 0); boat(T((5.2, .75, 0)), .62); boat(T((-5.4, 1.3, -.4)), .35, 1.25, .2)
    pictures(f'{OUT}/{ROUND}', [(.75, .22, (0, 1.0, .2), 5.6), (.35, .3, (5.2, 1.2, .3), 6.0), (.6, .12, (-5.4, 2.2, 0), 6.6), (1.57, .05, (0, 1.0, .2), 5.6), (0, .1, (5.2, 1.2, .3), 5.4), (0, .55, (0, 1.0, .2), 5.2)], size=(620, 560))
