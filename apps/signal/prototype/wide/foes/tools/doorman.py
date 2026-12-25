# The Doorman: a lock plate for a head, and you can see right through its keyhole. A lintel for shoulders, door posts for limbs, in his chest a small double door. He carries the big red one
import sys, os, json; sys.path.insert(0, os.path.dirname(os.path.abspath(__file__))); from forge import *
OUT, ROUND = (sys.argv[sys.argv.index('--') + 1:] + ['/tmp/ps', 'r'])[:2]
parts = {}
def part(name): p = parts[name] = Part(name); return p
def tilt(bm, r, o=(0, 0, 0)): return place(bm, Matrix.Translation(o) @ Euler(r).to_matrix().to_4x4())
# ---- the lock plate, seen from the front: x, y. Its keyhole goes through everything
p = part('head'); arc = lambda cx, cy, r, a, b, n: [(cx + math.cos(lerp(a, b, i / (n - 1))) * r, cy + math.sin(lerp(a, b, i / (n - 1))) * r) for i in range(n)]
out = lambda k, g=0: [(x * k + math.copysign(g, x) * 0, y * k) for x, y in [(-.10, -.50), (.10, -.50), (.20, -.36), (.23, -.16), (.36, -.08), (.40, .10), (.40, .30), (.27, .47), (.12, .52), (-.12, .52), (-.27, .47), (-.40, .30), (-.40, .10), (-.36, -.08), (-.23, -.16), (-.20, -.36)]]
hole = lambda k: arc(0, .13, .125 * k, -1.12, math.pi + 1.12, 8) + [(-.115 * k, -.27 * k), (.115 * k, -.27 * k)]
def tapered(P, Q, z0, z1): n = len(P); return solid([(x, y, z0) for x, y in P] + [(x, y, z1) for x, y in Q], [list(range(n))] + [list(range(n, 2 * n))] + [[i, (i + 1) % n, n + (i + 1) % n, n + i] for i in range(n)])
p.add(tapered(out(1), out(.90), .02, .12), BONE, [prism(hole(1), -.5, .5), prism(hole(1.36), .085, .5)], chamfer=.014, chips=9, pen=1.25, soft=26)
p.add(prism(out(.93), -.10, .022), DARK, [prism(hole(1), -.5, .5)], chamfer=.008, pen=.6, tint=.8)
for x, y in ((-.27, .30), (.27, .30), (0, -.41)): p.add(loft(turn([octo(.10, .042, .042, .4, y, x), octo(.135, .036, .036, .4, y, x)], 'z')) if 0 else tilt(loft([octo(-.02, .042, .042, .4), octo(.028, .034, .034, .4)]), (math.pi / 2, 0, 0), (x, y, .105)), GREY, chamfer=.006, pen=.7, tint=.7)
# ---- the lintel: his shoulders. Two steps of stone, a keystone in the middle
p = part('lintel')
p.add(box(0, .02, 0, 1.62, .22, .46), BONE, [box(s * .58, .02, .23, .022, .3, .06) for s in (-1, 1)] + [box(s * .58, .02, -.23, .022, .3, .06) for s in (-1, 1)], chamfer=.018, chips=12, pen=1.3)
p.add(box(0, .175, 0, 1.86, .10, .58), BONE, chamfer=.016, chips=10, pen=1.2)
p.add(solid([(-.12, -.14, .05), (.12, -.14, .05), (.18, .26, .05), (-.18, .26, .05), (-.12, -.14, .31), (.12, -.14, .31), (.18, .26, .345), (-.18, .26, .345)], [(0, 1, 2, 3), (4, 5, 6, 7), (0, 1, 5, 4), (1, 2, 6, 5), (2, 3, 7, 6), (3, 0, 4, 7)]), GREY, chamfer=.014, chips=3)
# ---- the chest: a room with two leaves before it. Inside it is bright, and a stair goes up
p = part('chest'); W, H, D = 1.0, .92, .56
p.add(box(0, 0, 0, W, H, D), GREY, [box(0, .01, .16, .70, .74, .44)], chamfer=.018, chips=8, pen=1.25, tint=.30)
p.add(box(0, -.49, 0, .74, .12, .44), DARK, chamfer=.012, pen=.6)
for i in range(4): p.add(box(0, -.305 + i * .11, .20 - i * .07, .692, .11, .074), LINEN, chamfer=0, pen=.9, tint=1.22)
p.add(box(0, .19, -.052, .692, .37, .02), LINEN, chamfer=0, pen=0, tint=1.3)
def leaf(name, s):
    """hinged at x = 0, it goes to s * .30"""
    p = part(name); p.add(box(s * .175, 0, 0, .346, .732, .06), BONE, [box(s * .175, .185, .035, .20, .23, .04), box(s * .175, -.165, .035, .20, .30, .04)], chamfer=.010, chips=3, pen=1.0); p.add(tilt(loft([octo(-.02, .026, .026, .4), octo(.035, .022, .022, .4)]), (math.pi / 2, 0, 0), (s * .30, .0, .03)), DARK, chamfer=0, pen=.5)
leaf('leafL', -1); leaf('leafR', 1)
p = part('hips'); p.add(loft([octo(.16, .30, .21, .3), octo(.06, .38, .26, .3), octo(-.12, .34, .24, .3), octo(-.20, .22, .17, .3)]), GREY, [box(0, .0, .26, .9, .022, .05)], chamfer=.016, chips=5, tint=.34)
# ---- limbs like door posts: a square shaft, a groove, a foot. y down from the joint
def post(name, l, w, d, paint=BONE, tint=1., foot=.05, groove=True):
    p = part(name); g = [box(s * (w + .002), -l * .5, 0, .036, l * .46, d * .55) for s in (-1, 1)] + [box(0, -l * .5, s * (d + .002), w * .55, l * .46, .036) for s in (-1, 1)] if groove else []
    p.add(loft([octo(0, w * .62, d * .62, .2), octo(-.06, w, d, .16), octo(-l + .22, w * .95, d * .95, .16), octo(-l + .20, w * .95, d * .95, .16)]), paint, g, chamfer=.014, chips=7, pen=1.2, tint=tint)
    p.add(loft([octo(-l + .205, w + foot * .5, d + foot * .5, .16), octo(-l + .13, w + foot, d + foot, .16), octo(-l + .02, w + foot, d + foot, .16), octo(-l, w * .7, d * .7, .16)]), paint, chamfer=.014, chips=4, pen=1.1, tint=tint)
post('upper', .74, .135, .140, GREY, .34, .012, False); post('fore', .92, .175, .180, BONE, 1, .045); post('thigh', .62, .155, .170, GREY, .34, .012, False); post('shin', .84, .170, .185, BONE, 1, .045)
p = part('foot'); p.add(loft([[(x, y, z) for x, z in ((-w, a), (w, a), (w, b), (w * .72, c), (-w * .72, c), (-w, b))] for y, w, a, b, c in ((-.17, .225, -.27, .30, .43), (-.05, .225, -.27, .30, .43), (-.045, .185, -.22, .22, .33), (.06, .165, -.20, .12, .20))]), BONE, [box(0, -.17, .05, .6, .05, .14)], chamfer=.016, chips=7, pen=1.2)
fist(part('fist')); K = 2.05
for q in parts['fist'].pieces: place(q['bm'], Matrix.Scale(K, 4)); q['c'] *= 1.7; q['pen'] *= 1.25
# ---- the red door: x across, y up, z the side he shows. The case with its back, and the leaf that opens in the second half
HW, HL, HT = .92, 1.85, .15; p = part('case'); IW, IH = .69, 1.56
p.add(box(0, 0, 0, HW * 2, HL * 2, HT * 2), GREY, [box(0, .02, 0, IW * 2, IH * 2, 1)], chamfer=.022, chips=22, pen=1.4, tint=.26, deep=1.2)
for s in (1, -1):
    for x, y, w, h in ((-IW - .045, .02, .05, IH * 2 + .18), (IW + .045, .02, .05, IH * 2 + .18), (0, IH + .065, IW * 2 + .14, .05)): p.add(box(x, y, s * .152, w, h, .03), BONE, chamfer=.006, chips=1, pen=.9)
p.add(box(0, .02, -.02, IW * 2 + .02, IH * 2 + .02, .02), DARK, chamfer=0, pen=0, tint=.25)
def board(p, x, z, s):
    """the red leaf: two panels, a ring to pull"""
    p.add(box(x, .02, z, IW * 2 - .016, IH * 2 - .016, .085), RED, [box(x + a * .315, y, z + s * .05, .47, h, .05) for a in (-1, 1) for y, h in ((.83, 1.10), (-.66, 1.36))], chamfer=.012, chips=9, pen=1.2)
    for a in (-1, 1):
        for y, h in ((.83, .94), (-.66, 1.20)): p.add(box(x + a * .315, y, z + s * .030, .33, h, .035), RED, chamfer=.012, chips=1, pen=1., tint=.86)
    p.add(tilt(loft([octo(-.03, .085, .085, .4), octo(.03, .070, .070, .4)]), (math.pi / 2, 0, 0), (x + .53 * (1 if s > 0 else -1), .10, z + s * .06)), BONE, chamfer=.006, pen=.9)
    n = 8; c = (x + .53 * (1 if s > 0 else -1), -.06, z + s * .09)
    for i in range(n): a, b = i / n * math.tau, (i + 1) / n * math.tau; p.add(rod((c[0] + math.cos(a) * .125, c[1] + math.sin(a) * .125, c[2]), (c[0] + math.cos(b) * .125, c[1] + math.sin(b) * .125, c[2]), .022, 5), DARK, chamfer=0, pen=.5)
board(p, 0, -.085, -1); board(part('leaf'), IW, 0, 1)
# ---- a hand round the door's edge: y along the edge, z to the middle of the door, x to the side he shows
p = part('grip'); p.add(loft([[(x, y, z) for x, z in ((-.17, -.20), (.13, -.20), (.20, -.12), (.20, -.012), (-.20, -.012), (-.20, -.12))] for y in (-.215, .215)]), BONE, [box(0, 0, -.20, .8, .03, .05)], chamfer=.016, chips=4, pen=1.2)
for i in range(4): y = .160 - i * .107; k = (.92, 1.04, 1, .84)[i]; finger(p, [(.215, y, -.10), (.225, y, .115 * k), (.215, y, .29 * k)], .049, .052)
finger(p, [(-.205, .15, -.12), (-.225, .20, .06), (-.215, .16, .22)], .054, .054)
for q in p.pieces[1:]: q['pen'] *= 1.5; q['c'] = .012
# ---- what comes out of it: a long arm of the same posts, and a hand as big as you
p = part('link'); p.add(loft([octo(.46, .10, .10, .3), octo(.40, .155, .155, .22), octo(-.40, .140, .140, .22), octo(-.46, .09, .09, .3)]), BONE, [box(0, .0, s * .15, .5, .024, .05) for s in (-1, 1)], chamfer=.014, chips=5, pen=1.2)
p = part('claw'); p.add(loft([[(x, y, z) for x, y in ((-.27 * k, -.10), (.27 * k, -.10), (.29 * k, .05), (.20 * k, .12), (-.20 * k, .12), (-.29 * k, .05))] for z, k in ((-.30, .55), (-.12, .92), (.26, 1.0))]), BONE, [box(0, .12, -.04, .7, .05, .028)], chamfer=.018, chips=6, pen=1.25)
for i in range(4): x = -.225 + i * .15; k = (.9, 1.04, 1.02, .84)[i]; sp = (i - 1.5) * .09; finger(p, [(x, .02, .28), (x + sp, .10, .28 + .34 * k), (x + sp * 1.9, .02, .28 + .60 * k), (x + sp * 2.3, -.20, .28 + .74 * k)], .066, .070)
finger(p, [(.27, -.02, -.10), (.46, .0, .12), (.52, -.10, .36)], .074, .074)
for q in p.pieces[1:]: q['pen'] *= 1.5; q['c'] = .014
for k, q in parts.items(): finish(q, 2.0)
print('TRIS', {k: q.tris for k, q in parts.items()}, sum(q.tris for q in parts.values()))
save(os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'doorman.bin'), parts)
if ROUND != 'data':
    B = json.load(open('/tmp/doorman.json')); T = Matrix.Translation
    frame = lambda o, x, y, z: Matrix(((x.x, y.x, z.x, o[0]), (x.y, y.y, z.y, o[1]), (x.z, y.z, z.z, o[2]), (0, 0, 0, 1)))
    def figure(ox, b, open_):
        o = V((ox, 0, 0)); g = lambda p: V(p) + o; up = V(b['up']); sr = -V(b['sr']); F = sr.cross(up).normalized(); neck, hip = g(b['neck']), g(b['hip']); C = hold(neck, F, up)
        show(parts['lintel'], C); ch = C @ T((0, -.56, .02)); show(parts['chest'], ch)
        for s, k in ((-1, 'leafR'), (1, 'leafL')): show(parts[k], ch @ T((s * .35, .01, .285)) @ Euler((0, s * open_ * 2.0, 0)).to_matrix().to_4x4())
        hc = g(b['hc']); lk = V(b['look']).normalized(); hd = V(b['hd']); show(parts['head'], hold(hc + V(hd) * .42 + lk * .10, lk, hd)); limb([neck, neck + (hc - neck) * 1.3], [.11, .09])
        hp = hold(hip, F.lerp(V(b['f']), .6), up.lerp(V((0, 1, 0)), .5)); show(parts['hips'], hp); limb([hip, hip + up * .5], [.17, .20], 8)
        for s, L in zip((1, -1), b['legs']): h, k, a = [g(q) for q in L]; f = V(b['f']); limb([h, k], [.10, .075]); limb([k, a], [.075, .07]); show(parts['thigh'], along(h.lerp(k, .16), h - k, f)); show(parts['shin'], along(k.lerp(a, .06), k - a, f)); show(parts['foot'], hold(V((a.x, a.y, a.z)), f))
        d = b['door']; c, A, N = g(d['c']), V(d['A']), V(b['face']); D = hold(c, N, A); show(parts['case'], D); show(parts['leaf'], D @ T((-IW, 0, .085)) @ Euler((0, -b['leaf'] * 1.9, 0)).to_matrix().to_4x4()); X = D.to_3x3() @ V((1, 0, 0))
        for L in b['arms']:
            s, e, h = [g(q) for q in L]; limb([s, e], [.10, .075]); limb([e, h], [.075, .06]); f = V(b['f']); show(parts['upper'], along(s.lerp(e, .12), s - e, f)); show(parts['fore'], along(e.lerp(h, .05), e - h, f)); sd = 1 if (h - c).dot(X) > 0 else -1; al = clamp((h - c).dot(A), -HL + .25, HL - .25); ed = c + A * al + X * sd * HW
            if (h - ed).length < .3: show(parts['grip'], frame(ed, N, A * sd, -X * sd))
            else: show(parts['fist'], hold(h, h - e, (0, 1, 0)))
        if b['long']:
            P = [g(q) for q in b['long']]
            for i in range(8): m = (P[i] + P[i + 1]) / 2; dv = P[i + 1] - P[i]; show(parts['link'], along(m, dv, (0, 1, .01)) @ Matrix.Diagonal((1, dv.length / .92, 1, 1)))
            show(parts['claw'], hold(P[8], P[8] - P[7], (0, 1, 0)))
        n = 13; rows = []
        for i in range(5):
            u = i / 4; r = []
            for j in range(n): a = math.pi * .82 + j / (n - 1) * math.pi * 1.36; q = hp @ V((math.cos(a) * (.42 + .30 * u), -.02, math.sin(a) * (.30 + .42 * u) * (1.12 if j % 2 else .92))); r.append((q.x, max(.05, q.y - 1.35 * u), q.z))
            rows.append(r)
        sheet(rows, DARK)
    figure(0, B['idle'], 0); figure(6, B['slam'], 0); figure(12, B['kneel'], 1); figure(18, B['second'], 0); figure(26, B['waits'], 0)
    pictures(f'{OUT}/{ROUND}', [(.5, .05, (0, 2.0, 0), 5.0), (.4, .0, (6, 3.4, 0), 8.2), (.45, .22, (12, 1.2, .6), 4.6), (.9, .1, (18, 2.2, 3), 8.5), (.0, .0, (0, 3.5, .4), 2.0), (2.6, .1, (26, 2.0, 0), 5.0)])
