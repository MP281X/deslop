# The beast: a costume with nobody in it. A great mask with a jaw that snaps, a saddle, a rump, four boots; between them only cloth. Zero is the joint, y up, z ahead
import sys, os; sys.path.insert(0, os.path.dirname(os.path.abspath(__file__))); from forge import *
OUT, ROUND = (sys.argv[sys.argv.index('--') + 1:] + ['/tmp/ps', 'r'])[:2]
parts = {}
def part(name): p = parts[name] = Part(name); return p
def tilt(bm, r, o=(0, 0, 0)): return place(bm, Matrix.Translation(o) @ Euler(r).to_matrix().to_4x4())
# ---- the mask, cut across at every z: half width at the cheek, half width at the brow, cheek, brow and ridge heights, underside
def cut(z, w, b, yc, yb, yr, yu): return [(w * .82, yu, z), (w, yc, z), (b, yb, z), (0, yr, z), (-b, yb, z), (-w, yc, z), (-w * .82, yu, z)]
skull = lambda k=1: loft([[(x * k, lerp(.1, y, k), lerp(.42, z, k)) for x, y, z in q] for q in (cut(-.12, .34, .22, .20, .50, .56, -.04), cut(.16, .47, .31, .20, .62, .72, -.08), cut(.48, .46, .30, .14, .50, .60, -.10), cut(.86, .33, .20, .06, .22, .30, -.10), cut(1.02, .26, .15, .02, .10, .15, -.09))])
p = part('head')
eye = lambda s: tilt(solid([(x, y, z) for z in (-.3, .4) for x, y in ((-.15, .075), (.13, -.015), (.15, -.075), (-.12, -.035))], [(0, 1, 2, 3), (4, 5, 6, 7), (0, 1, 5, 4), (1, 2, 6, 5), (2, 3, 7, 6), (3, 0, 4, 7)]), (0, 0, 0), (0, 0, 0)) if s < 0 else solid([(-x, y, z) for z in (-.3, .4) for x, y in ((-.15, .075), (.13, -.015), (.15, -.075), (-.12, -.035))], [(0, 1, 2, 3), (4, 5, 6, 7), (0, 1, 5, 4), (1, 2, 6, 5), (2, 3, 7, 6), (3, 0, 4, 7)])
eyes = [place(eye(s), Matrix.Translation((s * .22, .27, .72)) @ Euler((-.35, s * .35, 0)).to_matrix().to_4x4()) for s in (-1, 1)]
p.add(skull(), BONE, eyes + [box(0, -.10, .42, .62, .16, 1.0), box(0, .30, -.10, .50, .60, .5)], chamfer=.020, chips=12, pen=1.7, soft=16)
p.add(skull(.86), DARK, chamfer=0, pen=0, tint=.3)
p.add(loft([[(x * k, y * k + .055, z) for x, y in ((.13, .06), (.05, -.075), (-.05, -.075), (-.13, .06), (-.08, .095), (.08, .095))] for z, k in ((.96, 1.1), (1.055, 1.1), (1.085, .7))]), DARK, chamfer=.010, pen=1.2, tint=.7) # its nose
for s in (-1, 1):
    for i in range(3): z = .42 + i * .19; w = lerp(.40, .27, i / 2); p.add(tilt(loft([octo(-.12, .028, .040, .3), octo(.03, .042, .060, .25)]), (0, 0, 0), (s * w, -.09, z)), BONE, chamfer=.008, pen=1.1)
    H = [(.27, .50, .08, .120), (.47, .70, .03, .108), (.66, .95, -.06, .085), (.68, 1.27, -.20, .040)]
    for i, (a, b) in enumerate(zip(H, H[1:])): A, B = V((a[0] * s, a[1], a[2])), V((b[0] * s, b[1], b[2])); d = B - A; p.add(place(loft([octo(0, a[3], a[3], .3), octo(d.length - .012, b[3], b[3], .3)]), along(A, d)), GREY if i < 2 else BONE, chamfer=.012, chips=2, pen=1.4, tint=.55 if i < 2 else 1)
for s in (-1, 1): p.add(tilt(loft([octo(-.12, .032, .034, .3), octo(.02, .046, .046, .25)]), (0, 0, 0), (s * .10, -.09, .95)), BONE, chamfer=.008, pen=1.1)
# ---- the jaw, hinged at its back
p = part('jaw'); J = lambda z, w, y0, y1: [(w, y1, z), (w * .86, y0, z), (-w * .86, y0, z), (-w, y1, z)]
p.add(loft([J(0, .33, -.20, -.02), J(.30, .37, -.24, -.03), J(.72, .29, -.20, -.02), J(.92, .20, -.13, .0)]), BONE, [box(0, .06, .40, .48, .22, .80)], chamfer=.018, chips=7, pen=1.6)
p.add(box(0, -.075, .40, .44, .05, .74), RED, chamfer=.01, pen=.8)
for s in (-1, 1):
    for i in range(3): z = .36 + i * .20; w = lerp(.315, .215, i / 2); p.add(tilt(loft([octo(-.03, .042, .056, .25), octo(.11, .024, .034, .3)]), (0, 0, 0), (s * w, 0, z)), BONE, chamfer=.008, pen=1.1)
# ---- where you sit: two bows and a plate
p = part('saddle'); p.add(loft([[(x, y, z) for x, y in ((-.30, -.10), (-.23, .035), (0, .06), (.23, .035), (.30, -.10), (0, -.02))] for z in (-.30, .30)]), GREY, chamfer=.014, chips=4, pen=1.3, tint=.5)
for z, h in ((.32, .20), (-.32, .15)): p.add(loft([[(x, y, z + d) for x, y in ((-.31, -.12), (-.27, .06), (-.13, h), (.13, h), (.27, .06), (.31, -.12), (.20, -.08), (0, .02), (-.20, -.08))] for d in (-.045, .045)]), BONE, chamfer=.012, chips=4, pen=1.3)
# ---- legs: the hero's own, grown up
p = part('shin'); sh = lambda y, w, a, b: [(w * .7, y, b), (w, y, b * .3), (w * .8, y, a), (-w * .8, y, a), (-w, y, b * .3), (-w * .7, y, b)]
p.add(loft([sh(.06, .085, -.085, .11), sh(-.03, .125, -.12, .16), sh(-.26, .125, -.13, .125), sh(-.50, .085, -.085, .09)]), BONE, [box(0, -.42, 0, .5, .022, .5)], chamfer=.014, chips=5, pen=1.4)
p = part('boot'); bo = lambda y, w, a, b, c: [(w * .62, y, b), (w, y, c), (w, y, a), (-w, y, a), (-w, y, c), (-w * .62, y, b)]
p.add(loft([bo(-.115, .150, -.16, .30, .18), bo(-.02, .150, -.16, .29, .17), bo(.07, .115, -.13, .12, .07), bo(.13, .085, -.10, .08, .04)]), BONE, [box(0, -.10, .27, .02, .3, .2), box(-.075, -.10, .30, .016, .3, .16), box(.075, -.10, .30, .016, .3, .16)], chamfer=.014, chips=5, pen=1.4)
p = part('rump'); p.add(loft([octo(-.06, .20, .15, .35), octo(.03, .23, .18, .35), octo(.10, .12, .09, .35)]), GREY, chamfer=.014, chips=4, pen=1.3, tint=.5)
# ---- the haunch: a plate over the hip. x is outside
p = part('haunch'); hx = lambda x, k: [(x, .24 * k, .06), (x, .15 * k, .21 * k), (x, -.12 * k, .20 * k), (x, -.28 * k, .02), (x, -.14 * k, -.20 * k), (x, .14 * k, -.20 * k)]
p.add(loft([hx(-.02, 1), hx(.045, 1), hx(.10, .62)]), BONE, chamfer=.014, chips=4, pen=1.5, soft=18)
for q in parts.values(): finish(q, 1.35)
print('TRIS', {k: q.tris for k, q in parts.items()}, sum(q.tris for q in parts.values()))
save(os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'beast.bin'), parts)
if ROUND != 'data':
    T = Matrix.Translation; Hd = T((0, 1.62, 1.12)) @ Euler((.12, 0, 0)).to_matrix().to_4x4(); show(parts['head'], Hd); show(parts['jaw'], Hd @ T((0, -.10, .06)) @ Euler((.38, 0, 0)).to_matrix().to_4x4()); show(parts['saddle'], T((0, 1.66, -.10)))
    for x, z, f in ((.24, .72, .25), (-.24, .72, -.3), (.24, -.85, .3), (-.24, -.85, -.25)):
        h, k, a = V((x, 1.25, z)), V((x, .70, z + f * .5 + (.12 if z > 0 else .1))), V((x, .16, z + f)); limb([h, k, a], [.10, .08, .06]); show(parts['shin'], along(k.lerp(a, .08), k - a)); show(parts['boot'], T((a.x, .125, a.z + .02)))
    Z = [1.18, .85, .45, .1, -.35, -.75, -1.1, -1.28]; Y = [1.60, 1.72, 1.66, 1.60, 1.62, 1.66, 1.52, 1.25]; rows = []
    for z, y in zip(Z, Y): rows.append([(math.sin(a) * w, y - d, z) for a, w, d in ((-1.5, .56, .95), (-1.5, .52, .82), (-1.5, .48, .42), (-1.1, .42, .12), (-.6, .36, .02), (0, .3, 0), (.6, .36, .02), (1.1, .42, .12), (1.5, .48, .42), (1.5, .52, .82), (1.5, .56, .95))])
    sheet([r[1:-1] for r in rows], LINEN); sheet([r[:2] for r in rows], RED); sheet([r[-2:] for r in rows], RED)
    pictures(f'{OUT}/{ROUND}', [(1.57, .1, (0, 1.2, .2), 3.6), (.6, .12, (0, 1.2, .2), 3.6), (0, .02, (0, 1.6, 1.4), 1.9), (2.7, .3, (0, 1.2, 0), 3.6), (.8, .15, (0, 1.7, 1.5), 1.9), (1.57, 0, (0, 1.7, 1.5), 1.9)], size=(620, 560))
