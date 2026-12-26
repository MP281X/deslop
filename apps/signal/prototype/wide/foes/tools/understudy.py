# The Understudy: his neck is an arm, and its hand holds up whatever face he needs. A stage batten for shoulders, a red curtain, actor's boots with high soles
import sys, os; sys.path.insert(0, os.path.dirname(os.path.abspath(__file__))); from forge import *
OUT, ROUND = (sys.argv[sys.argv.index('--') + 1:] + ['/tmp/ps', 'r'])[:2]
parts = {}
def part(name): p = parts[name] = Part(name); return p
# ---- three faces, each with its own outline, its holes cut right through. All 0.52 wide where the hand holds them
def face(name, rows, holes, extra=None):
    """rows: height, half width, how far the edge, the cheek and the ridge stand out"""
    K = 1.28; rows = [tuple(v * K for v in q) for q in rows]; holes = [[(x * K, y * K) for x, y in h] for h in holes]
    def ring(q, k, d): y, w, e, c, r = q; return [(-w * k, y, e + d), (-w * k * .52, y, c + d), (0, y, r + d), (w * k * .52, y, c + d), (w * k, y, e + d)]
    n = len(rows); F, B = [ring(q, 1, 0) for q in rows], [ring(q, .9, -.05) for q in rows]; v = [p for q in F + B for p in q]; f = []
    for s in (0, n * 5):
        for i in range(n - 1):
            for j in range(4): a, b, c, d = s + i * 5 + j, s + i * 5 + j + 1, s + i * 5 + j + 6, s + i * 5 + j + 5; f += [(a, b, c), (a, c, d)] if j < 2 else [(a, b, d), (b, c, d)]
    o = n * 5
    for i in range(n - 1): f += [(i * 5, i * 5 + 5, o + i * 5 + 5, o + i * 5), (i * 5 + 4, i * 5 + 9, o + i * 5 + 9, o + i * 5 + 4)]
    for j in range(4): f += [(j, j + 1, o + j + 1, o + j), (o - 5 + j, o - 4 + j, 2 * o - 4 + j, 2 * o - 5 + j)]
    p = part(name); p.add(solid(v, f), MASK, [prism(h, -.4, .5) for h in holes], chamfer=.011, chips=5, soft=26, pen=1.1)
    def zf(x, y):
        i = next((i for i in range(n - 2) if y >= rows[i + 1][0]), n - 2); t = clamp((rows[i][0] - y) / (rows[i][0] - rows[i + 1][0])); w, e, c, r = [lerp(rows[i][k], rows[i + 1][k], t) for k in (1, 2, 3, 4)]; u = abs(x) / w; return lerp(r, c, u / .52) if u < .52 else lerp(c, e, clamp((u - .52) / .48))
    for h in holes: m = len(h); p.add(solid([(x, y, zf(x, y) - .024) for x, y in h] + [(x, y, zf(x, y) - .046) for x, y in h], [[0, i, i + 1] for i in range(1, m - 1)] + [[m, m + i, m + i + 1] for i in range(1, m - 1)] + [[i, (i + 1) % m, m + (i + 1) % m, m + i] for i in range(m)]), DARK, chamfer=0, pen=0, tint=.42)
    if extra: extra(p)
both = lambda P: [P, [(-x, y) for x, y in P][::-1]]
arc = lambda cx, cy, rx, ry, a, b, n=5: [(cx + math.cos(lerp(a, b, i / (n - 1))) * rx, cy + math.sin(lerp(a, b, i / (n - 1))) * ry) for i in range(n)]
face('calm', [(.40, .13, -.02, .035, .06), (.30, .235, -.05, .055, .10), (.08, .27, -.06, .075, .135), (-.10, .26, -.055, .075, .185), (-.30, .175, -.03, .055, .10), (-.42, .07, .0, .03, .06)],
     both([(.045, .055), (.205, .115), (.215, .085), (.055, .012)]) + [[(-.075, -.255), (.075, -.255), (.06, -.278), (-.06, -.278)]])
face('laugh', [(.40, .17, -.02, .04, .06), (.27, .30, -.06, .06, .10), (.06, .31, -.07, .08, .13), (-.10, .26, -.055, .085, .165), (-.27, .20, -.03, .07, .11), (-.38, .09, .0, .04, .065)],
     both(arc(.135, .055, .085, .10, .1, 3.04) + arc(.135, .055, .085, .045, 3.04, .1)[1:-1]) + [arc(0, -.10, .215, .20, 3.3, 6.12, 7) + arc(0, -.115, .20, .045, 6.12, 3.3, 5)])
face('weep', [(.40, .13, -.01, .03, .05), (.24, .215, -.05, .05, .09), (.04, .27, -.065, .07, .13), (-.10, .26, -.055, .075, .17), (-.32, .15, -.03, .05, .10), (-.56, .03, .0, .015, .04)],
     both([(.06, .125), (.075, .135), (.215, .03), (.205, .005), (.15, -.005), (.055, .075)]) + both([(.115, .02), (.145, .008), (.135, -.24), (.120, -.27)]) + [arc(0, -.335, .07, .06, .3, 2.84, 5) + [(-.05, -.335), (.05, -.335)]])
# ---- a hand of blocks. y along the fingers' knuckles, z the way they point
# the hand that holds the face: it comes from above, fingers over the brow, the thumb behind
p = part('holder')
p.add(place(loft([octo(-.115, .150, .052, .35), octo(.06, .135, .064, .35), octo(.13, .088, .056, .4)]), along((0, .665, -.215), (0, .62, -.52), (0, .5, 1))), BONE, chamfer=.012, chips=3, pen=.95)
for i in range(4): x = .112 - i * .075; k = (.86, 1, .97, .80)[i]; finger(p, [(x, .625, -.135), (x * 1.04, .640, .015), (x * 1.06, .565, .125), (x * 1.04, .565 - .21 * k, .170 - .01 * abs(i - 1.5))], .033, .034)
finger(p, [(-.12, .60, -.21), (-.10, .46, -.20), (-.05, .36, -.135)], .038, .036)
p.add(place(loft([octo(-.03, .064, .055, .4), octo(.09, .066, .060, .4)]), along((0, .755, -.295), (0, .62, -.52), (0, .5, 1))), DARK, chamfer=0, pen=.5)
# ---- his other two hands, closed round a grip that runs along y
fist(part('fist'))
for q in parts['fist'].pieces: place(q['bm'], Matrix.Scale(1.32, 4)); q['c'] *= 1.2
# ---- the stage sword: a long flat strip with one cut corner, a round plate, a red grip. z along it
p = part('blade'); L = 1.72
p.add(solid([(0, -.068, .16), (0, .060, .16), (0, .074, L - .34), (0, .016, L - .12), (0, -.074, L), (.013, -.018, .16), (-.013, -.018, .16), (.012, -.018, L - .26), (-.012, -.018, L - .26)], [(0, 5, 7, 4), (1, 2, 7, 5), (2, 3, 7), (3, 4, 7), (0, 4, 8, 6), (1, 6, 8, 2), (2, 8, 3), (3, 8, 4), (0, 6, 5), (1, 5, 6)]), STEEL, [prism([(-.1, 0), (0, 0)], 0, 1)] if 0 else [], chamfer=0, pen=1.1)
p.add(place(loft([octo(-.012, .085, .115, .42), octo(.014, .080, .110, .42)]), Matrix.Translation((0, 0, .145)) @ Euler((math.pi / 2, 0, 0)).to_matrix().to_4x4()), BONE, chamfer=.006, chips=2)
p.add(rod((0, 0, -.19), (0, 0, .135), .024, 6), RED, chamfer=0, pen=.7); p.add(rod((0, 0, -.225), (0, 0, -.185), .034, 6), GREY, chamfer=.005, pen=.7)
# ---- the batten: his shoulders. The curtain hangs under it
p = part('batten')
p.add(loft(turn([octo(-.80, .075, .085, .30, 0, -.055), octo(-.70, .115, .125, .28, 0, -.045), octo(-.22, .105, .115, .28, 0, .0), octo(0, .110, .120, .28, 0, .022), octo(.22, .105, .115, .28, 0, .0), octo(.70, .115, .125, .28, 0, -.045), octo(.80, .075, .085, .30, 0, -.055)], 'x')), BONE,
      [rod((x, -.09 + .1 * 0, -.3), (x, -.06, .3), .030, 6) for x in (-.56, .56)] + [box(s * .40, .115, 0, .028, .10, .4) for s in (-1, 1)] + [loft([octo(.02, .070, .075, .4), octo(.4, .085, .09, .4)])], chamfer=.014, chips=9, soft=24, pen=1.15)
p.add(loft([octo(-.06, .072, .072, .4), octo(.135, .066, .066, .4), octo(.17, .052, .052, .4)]), DARK, chamfer=0, pen=.6)
# ---- forearms (and the neck's): the hero's block, longer, with a groove all round and a hole through
def fore(name, l, k=1):
    p = part(name); g = lambda y: [box(0, y, s * .125 * k, .5, .022, .045) for s in (-1, 1)] + [box(s * .118 * k, y, 0, .045, .022, .5) for s in (-1, 1)]
    p.add(loft([octo(-.01, .062 * k, .064 * k), octo(-.075, .098 * k, .102 * k), octo(-l * .72, .112 * k, .118 * k), octo(-l * .93, .100 * k, .104 * k), octo(-l, .070 * k, .072 * k)]), BONE, g(-l * .70) + [rod((-.3, -l * .33, 0), (.3, -l * .33, 0), .026 * k, 6)], chamfer=.012, chips=6, pen=1.05)
fore('fore', .48); fore('nape', .46, .96); fore('crane', .74, .84)
# ---- legs: a long shin, and the boot of a tragic actor: a foot on a sole as high as a brick
p = part('shin'); p.add(loft([octo(.07, .046, .040, .34, .04), octo(.0, .092, .090, .34, .016), octo(-.14, .104, .110, .34, -.004), octo(-.44, .080, .084), octo(-.49, .058, .060)]), BONE, [box(0, -.17, .11, .30, .020, .05), box(0, -.215, .11, .30, .020, .05)], chamfer=.012, chips=5)
p = part('boot'); s = lambda z, w, a, b, c=.018: [(w, a, z), (w, b - c, z), (w - c, b, z), (-w + c, b, z), (-w, b - c, z), (-w, a, z)]
p.add(loft([s(-.13, .060, .0, .085), s(-.09, .088, -.01, .125, .03), s(.05, .092, -.01, .110, .03), s(.17, .086, -.01, .045, .02), s(.29, .050, -.005, .018, .012), s(.325, .020, .0, .012, .006)]), BONE, chamfer=.010, chips=4)
p.add(loft([[(x * w, y, z) for x, z in ((1, -.12), (1.06, .02), (.92, .19), (.35, .33), (-.35, .33), (-.92, .19), (-1.06, .02), (-1, -.12))] for y, w in ((-.185, .092), (-.03, .084))]), GREY, [box(0, -.19, .05, .4, .10, .075)], chamfer=.010, chips=5, tint=.62)
p.add(loft([octo(-.035, .070, .10, .3, .03), octo(.005, .070, .10, .3, .03)]), DARK, chamfer=0, pen=0)
# ---- hips, and what the open curtain shows: a narrow chest, hollow
p = part('hips'); p.add(loft([octo(.10, .13, .10), octo(.03, .185, .135), octo(-.12, .10, .095)]), BONE, chamfer=.012, chips=3)
p = part('chest'); p.add(loft([octo(.30, .16, .11), octo(.20, .235, .15), octo(-.08, .20, .145), octo(-.22, .13, .105)]), BONE, [prism([(-.085, .16), (.085, .16), (.115, .02), (0, -.12), (-.115, .02)], 0, .4)], chamfer=.012, chips=4); p.add(box(0, .03, .03, .22, .30, .06), DARK, chamfer=0, pen=0)
for q in parts.values(): finish(q, 1.6)
print('TRIS', {k: q.tris for k, q in parts.items()}, sum(q.tris for q in parts.values()))
save(os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'understudy.bin'), parts)
# ---- him, standing, to look at
if ROUND != 'data':
    I = Matrix.Identity(4); T = Matrix.Translation; by = 2.52
    def figure(ox, mask, neck, handR, dirR, handL, dirL, openk, who='calm'):
        O = T((ox, 0, 0)); at = lambda p: (p[0] + ox, p[1], p[2]); show(parts['batten'], O @ T((0, by, 0))); root = V((0, by + .13, 0)); mc = V(mask[0]); F = O @ hold(mc, mask[1]); show(parts[who], F); show(parts['holder'], F); wr = hold(mc, mask[1]) @ V((0, .80, -.335)); el = V(neck); limb([at(root - V((0, .1, 0))), at(root.lerp(el, .5)), at(el)], [.070, .062, .052]); show(parts['nape'], O @ along(el, el - wr, (0, 1, 1))); limb([at(el), at(wr)], [.050, .046]); show(parts['crane'], O @ along(root.lerp(el, .86), el - root, (0, 0, 1)))
        for s, k in ((-1, 'laugh'), (1, 'weep')): show(parts[k], O @ hold(V((s * .36, by - .50, -.42)), (0, -.25, -1)))
        for s, h, dr in ((-1, handR, dirR), (1, handL, dirL)):
            sh = V((s * .74, by - .05, 0)); h = V(h); dr = V(dr).normalized(); f = V((h.x - sh.x, h.y - sh.y, h.z - sh.z)).normalized(); z = (f - dr * f.dot(dr)).normalized(); w = h - z * .16; m = (sh + w) / 2 + V((s * .16, -.10, -.22)); limb([at(sh), at(m), at(w)], [.07, .052, .042]); show(parts['fore'], O @ along(m, m - w)); H = hold(h, z, dr); show(parts['fist'], O @ H if s < 0 else O @ H); show(parts['blade'], O @ hold(h, dr, z))
        for s in (-1, 1): hp, kn, an = V((s * .15, 1.16, 0)), V((s * .19, .72, .10)), V((s * .21, .24, -.02 + (.12 if s > 0 else -.08))); limb([at(hp), at(kn), at(an)], [.085, .06, .05]); show(parts['shin'], O @ along(kn, kn - an)); show(parts['boot'], O @ T(an - V((0, .055, 0))) @ Euler((0, s * .28, 0)).to_matrix().to_4x4())
        show(parts['hips'], O @ T((0, 1.24, 0))); show(parts['chest'], O @ T((0, 1.95, 0))); limb([at((0, 1.3, 0)), at((0, 1.8, 0))], [.10, .11]); limb([at((0, 2.1, 0)), at((0, 2.5, 0))], [.10, .08]); rows = []
        n = 17
        for i in range(6):
            u = i / 5; r = []
            for j in range(n):
                x = j / (n - 1); a = math.pi / 2 + lerp(openk, .05, 0) + x * (math.tau - 2 * openk); w = .70 + .10 * u; dp = .16 + .30 * u; k = 1 + (.10 if j % 2 else -.05) * (.4 + u); r.append(at((math.copysign(abs(math.cos(a)) ** .55, math.cos(a)) * w * (1 - .10 * (j % 2) * u), by - .10 - u * 1.80 - (.05 if j % 2 else 0) * u, math.copysign(abs(math.sin(a)) ** .8, math.sin(a)) * dp * k)))
            rows.append(r)
        sheet(rows, RED)
    figure(0, ((0, by + .60, .16), (0, -.05, 1)), (0, by + 1.52, -.62), (-.95, 1.5, .35), (-.3, -.8, .5), (.95, 1.62, .4), (.25, .75, .55), .14)
    # beside it, what the three faces are, near
    for i, k in enumerate(('calm', 'laugh', 'weep')): M = T((3.2 + i * .9, 1.4, 0)); show(parts[k], M); show(parts['holder'], M)
    show(parts['fist'], T((6.2, 1.4, 0))); show(parts['fore'], T((6.7, 1.7, 0))); show(parts['boot'], T((7.2, 1.3, 0)) @ Euler((0, .6, 0)).to_matrix().to_4x4()); show(parts['shin'], T((7.7, 1.7, 0)))
    m, t = (0, 2.1, 0), 4.9; V4 = [(0.0, .02, m, t), (.65, .02, m, t), (-1.57, .02, m, t), (2.7, .06, m, t), (.35, .0, (4.1, 1.55, 0), 3.5), (0, .25, (0, 3.2, .1), 1.9)]
    pictures(f'{OUT}/{ROUND}', V4)
