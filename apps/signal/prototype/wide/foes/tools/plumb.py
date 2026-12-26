# Plumb: her head is a spirit level, the bubble is her eye; her braid is the cable, and the weight is tied into its end. Drawn 3.2 m tall, in the land five times that. Zero is the joint, y up, z ahead
import sys, os; sys.path.insert(0, os.path.dirname(os.path.abspath(__file__))); from forge import *
OUT, ROUND = (sys.argv[sys.argv.index('--') + 1:] + ['/tmp/ps', 'r'])[:2]
parts = {}; T = Matrix.Translation; RX = lambda *r: Euler(r).to_matrix().to_4x4()
def part(name): p = parts[name] = Part(name); return p
def tilt(bm, r, o=(0, 0, 0)): return place(bm, T(o) @ RX(*r))
# ---- the level and the narrow face under it: a T
p = part('head'); bar = lambda x, k: [(x, y * k + .30, z * k) for y, z in ((-.13, -.15), (-.13, .13), (-.07, .185), (.09, .185), (.15, .12), (.15, -.15))]
p.add(loft([bar(-.66, .86), bar(-.62, 1), bar(.62, 1), bar(.66, .86)]), BONE, [box(0, .315, .17, .84, .125, .20)] + [box(s * .53, .30, 0, .022, .5, .6) for s in (-1, 1)], chamfer=.014, chips=9, pen=1.5, soft=20)
p.add(box(0, .315, .085, .86, .13, .02), DARK, chamfer=0, pen=0, tint=.25)
for s in (-1, 1): p.add(box(s * .115, .315, .165, .020, .128, .035), RED, chamfer=0, pen=.9)
p.add(loft([[(x, y, z) for x, z in ((-w, -d), (-w * .9, f * .7), (0, f), (w * .9, f * .7), (w, -d))] for y, w, d, f in ((-.24, .035, .02, .10), (-.12, .105, .07, .165), (.06, .165, .10, .185), (.175, .180, .11, .165))]), BONE, [box(0, -.045, .17, .10, .016, .08)], chamfer=.012, chips=3, pen=1.4, soft=20)
# ---- the knot of hair behind it, three pins hold it
p = part('bun'); p.add(tilt(loft([octo(-.02, .16, .14, .4), octo(.10, .245, .215, .4), octo(.24, .235, .205, .4), octo(.36, .13, .11, .4)]), (-math.pi / 2 - .25, 0, 0)), RED, chamfer=.012, pen=1.4, soft=24, tint=.85)
p = part('pin'); p.add(loft([octo(-.42, .006, .006, .3), octo(-.30, .020, .020, .3), octo(.30, .026, .026, .3)]), BONE, chamfer=.004, pen=1.2); p.add(loft([octo(.28, .030, .030, .3), octo(.33, .075, .075, .3), octo(.42, .075, .075, .3), octo(.47, .035, .035, .3)]), RED, chamfer=.008, pen=1.3)
# ---- the body: narrow plates over black
p = part('chest'); tr = lambda y, w, b, f: [(-w, y, -b * .5), (-w * .9, y, f * .55), (-w * .35, y, f), (w * .35, y, f), (w * .9, y, f * .55), (w, y, -b * .5), (w * .5, y, -b), (-w * .5, y, -b)]
p.add(loft([tr(.02, .165, .12, .13), tr(.22, .20, .14, .16), tr(.44, .285, .15, .185), tr(.60, .345, .13, .13), tr(.67, .20, .10, .08)]), BONE, [box(0, .24, .16, .016, .60, .10)], chamfer=.014, chips=6, pen=1.5, soft=20)
p = part('waist'); p.add(loft([octo(-.10, .20, .165, .35), octo(-.02, .185, .15, .35), octo(.06, .175, .14, .35)]), RED, chamfer=.010, pen=1.2)
p = part('sleeve'); p.add(loft([octo(.03, .060, .060, .3), octo(-.06, .085, .085, .3), octo(-.40, .165, .150, .3), octo(-.47, .150, .135, .3)]), BONE, [loft([octo(-.36, .10, .09, .3), octo(-.6, .15, .13, .3)]), box(0, -.36, 0, .6, .018, .6)], chamfer=.012, chips=4, pen=1.4)
fist(part('fist'))
for q in parts['fist'].pieces: place(q['bm'], Matrix.Scale(1.15, 4)); q['pen'] *= 1.4
p = part('shin'); p.add(loft([octo(.05, .058, .058, .3), octo(-.05, .088, .095, .3), octo(-.26, .082, .092, .3), octo(-.62, .045, .050, .3)]), BONE, [box(0, -.52, 0, .5, .018, .5)], chamfer=.012, chips=3, pen=1.4)
p = part('shoe'); sh = lambda y, w, a, m, f: [(w * .16, y, f), (w, y, m), (w * .8, y, a), (-w * .8, y, a), (-w, y, m), (-w * .16, y, f)]
p.add(loft([sh(-.075, .062, -.08, .10, .36), sh(-.02, .066, -.085, .10, .355), sh(.05, .055, -.075, .05, .16), sh(.09, .045, -.05, .03, .06)]), DARK, chamfer=.010, chips=1, pen=1.4, tint=1.1)
# ---- the weight. Its eye is on top, where the braid is tied in
p = part('bob'); ten = lambda y, r: [(math.cos((i + .5) / 10 * math.tau) * r, y, math.sin((i + .5) / 10 * math.tau) * r) for i in range(10)]
p.add(loft([ten(-.10, .10), ten(-.16, .17), ten(-.34, .47), ten(-.50, .56)]), BONE, chamfer=.020, chips=8, pen=1.7, soft=16); p.add(loft([ten(-.505, .575), ten(-.66, .575)]), RED, chamfer=.016, chips=4, pen=1.6); p.add(loft([ten(-.665, .55), ten(-.80, .50), ten(-1.26, .15), ten(-1.44, .015)]), DARK, chamfer=.018, chips=7, pen=1.6, soft=16, tint=1.15); p.add(loft([octo(-.14, .13, .13, .35), octo(.05, .105, .105, .35)]), GREY, chamfer=.010, pen=1.2, tint=.7)
# ---- a clasp round the braid: something to hold on to
p = part('clasp'); p.add(loft([octo(-.075, .165, .165, .35), octo(-.05, .195, .195, .35), octo(.05, .195, .195, .35), octo(.075, .165, .165, .35)]), BONE, [loft([octo(-.2, .115, .115, .35), octo(.2, .115, .115, .35)])], chamfer=.010, chips=4, pen=1.5)
for q in parts.values(): finish(q, .9)
print('TRIS', {k: q.tris for k, q in parts.items()}, sum(q.tris for q in parts.values()))
save(os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'plumb.bin'), parts)
if ROUND != 'data':
    Y = 1.5; O = lambda *q: T((0, Y, 0)) @ T(q); Hd = O(0, 1.22, .04) @ RX(-.06, 0, .16); show(parts['head'], Hd); show(parts['bun'], Hd @ T((0, .22, -.13)))
    for a in (-.9, .0, .9): show(parts['pin'], Hd @ T((0, .30, -.32)) @ RX(0, 0, a) @ RX(-.5, 0, 0) @ T((0, .30, 0)))
    show(parts['chest'], O(0, .28, 0)); show(parts['waist'], O(0, .24, 0)); limb([(0, Y + .9, 0), (0, Y + 1.24, .03)], [.075, .06])
    for s in (-1, 1):
        a, e, w = V((s * .33, Y + .84, 0)), V((s * .56, Y + .42, .10)), V((s * .16, Y + .30, .52)); limb([a, e], [.065, .05]); show(parts['sleeve'], along(e, e - w)); show(parts['fist'], hold(w, (-.3 * s, 0, 1)))
        h, k, f = V((s * .12, Y + .10, .1)), V((s * .15, Y + .10, .80)), V((s * .15, Y - .60, .86)); show(parts['shin'], along(k, k - f)); show(parts['shoe'], T(f) @ RX(.5, 0, 0))
    rows = [[(math.cos(a) * r, Y + y, z + math.sin(a) * d) for a in [-(i + .5) / 14 * math.tau for i in range(14)]] for y, r, d, z in ((.22, .20, .16, 0), (.10, .46, .42, .14), (.05, .62, .62, .32), (-.22, .72, .70, .36), (-.42, .76, .72, .36))]; sheet(rows, LINEN, True)
    show(parts['bob'], T((1.6, 2.2, 0))); show(parts['clasp'], T((1.6, 2.6, 0)))
    pictures(f'{OUT}/{ROUND}', [(.3, .08, (.6, 1.8, 0), 3.6), (0, .02, (0, 2.6, 0), 1.7), (2.7, .15, (.3, 1.9, 0), 3.4), (1.2, .08, (0, 1.9, 0), 3.2), (.7, .15, (0, 2.7, 0), 1.6), (3.3, .2, (0, 2.75, 0), 1.6)])
