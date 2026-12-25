# The Prompter: thin, in a coat of ink, under the hood of a prompt box (red inside), a page of the script for a face, and a pen nib as long as he is for a blade
import sys, os; sys.path.insert(0, os.path.dirname(os.path.abspath(__file__))); from forge import *
OUT, ROUND = (sys.argv[sys.argv.index('--') + 1:] + ['/tmp/ps', 'r'])[:2]
parts = {}
def part(name): p = parts[name] = Part(name); return p
def skin(A, B):
    """a plate between two grids of the same size"""
    n, m = len(A), len(A[0]); v = [p for q in A + B for p in q]; o = n * m; f = []
    for i in range(n - 1):
        for j in range(m - 1): a, b, c, d = i * m + j, i * m + j + 1, i * m + m + j + 1, i * m + m + j; f += [(a, b, c), (a, c, d), (o + a, o + c, o + b), (o + a, o + d, o + c)]
    for i in range(n - 1):
        for j in (0, m - 1): f.append((i * m + j, i * m + m + j, o + i * m + m + j, o + i * m + j))
    for j in range(m - 1):
        for i in (0, n - 1): f.append((i * m + j, i * m + j + 1, o + i * m + j + 1, o + i * m + j))
    return solid(v, f)
# the hood: eight ribs from ear to ear, open to the front. Zero is the nape
def dome(R, lift=0):
    G = []
    for i, e in enumerate((-.16, .22, .62, 1.0, 1.36)):
        G.append([(math.sin(a) * math.cos(e) * R * k, math.sin(e) * R * 1.12 + .02 + lift, -math.cos(a) * math.cos(e) * R * .86 * k + .05 + .10 * max(0, math.sin(e))) for j in range(9) for a, k in [(lerp(-1.95, 1.95, j / 8), 1.0 if j % 2 else .90)]])
    return G
p = part('hood'); p.add(skin(dome(.56), dome(.525)), GREY, chamfer=.010, chips=6, pen=1.5, soft=16); p.add(skin(dome(.524), dome(.512)), RED, chamfer=0, pen=.8, soft=16)
p.add(loft([octo(.58, .075, .06, .35, .05), octo(.64, .055, .045, .35, .06), octo(.70, .015, .015, .35, .06)]), BONE, chamfer=.008, pen=1.1)
# the face: a page folded once down the middle, two slits, and where the mouth would be the lines he whispers
ROWS = [(.30, .150, -.02, .02), (.10, .175, -.045, .045), (-.10, .165, -.045, .055), (-.31, .120, -.02, .02)]
def page(d): return [[(-w, y, e + d), (-w * .5, y, lerp(e, r, .55) + d), (0, y, r + d), (w * .5, y, lerp(e, r, .55) + d), (w, y, e + d)] for y, w, e, r in ROWS]
slit = [(.030, .075), (.135, .125), (.140, .095), (.040, .040)]
p = part('page'); p.add(skin(page(0), page(-.028)), MASK, [prism(slit, -.3, .3), prism([(-x, y) for x, y in slit][::-1], -.3, .3), box(.13, .31, 0, .10, .06, .4, (0, 0, -.7))], chamfer=.007, chips=2, pen=1.25, soft=24)
for s in (-1, 1): p.add(skin([[(s * x, y, -.035 + z) for x in ((.02, .15) if s > 0 else (.15, .02))] for y, z in ((.135, .0), (.03, .0))], [[(s * x, y, -.045 + z) for x in ((.02, .15) if s > 0 else (.15, .02))] for y, z in ((.135, .0), (.03, .0))]), DARK, chamfer=0, pen=0, tint=.42)
for i, (a, b) in enumerate(((-.095, .085), (-.10, .045), (-.085, .09), (-.07, .02))):
    y = -.055 - i * .055
    for x0, x1 in ((a, -.006), (.006, b)):
        xs = (x0 + x1) / 2; w, r = .165, .055; z = lerp(.05, -.02, abs(xs) / w); p.add(box(xs, y, z - .002, x1 - x0, .020, .012, (0, math.copysign(.52, xs), 0)), DARK, chamfer=0, pen=0, tint=.55)
# the nib: a leaf of steel, slit from the breathing hole to the point. Zero is the grip, y along it
def leaf(rows): return loft([[(w, y, 0), (w * .35, y, t), (-w * .35, y, t), (-w, y, 0), (-w * .35, y, -t), (w * .35, y, -t)] for y, w, t in rows])
p = part('nib'); p.add(leaf([(.20, .030, .022), (.34, .070, .018), (.80, .098, .018), (1.22, .080, .014), (1.72, .026, .010), (2.02, .004, .004)]), STEEL, [prism([(-.006, .92), (.006, .92), (.004, 2.1), (-.004, 2.1)], -.1, .1), prism([(math.cos(i / 6 * math.tau) * .034, .90 + math.sin(i / 6 * math.tau) * .045) for i in range(6)], -.1, .1)], chamfer=.008, chips=3, pen=1.3, soft=18)
p.add(loft([octo(-.30, .012, .012, .35), octo(-.24, .026, .026, .35), octo(.14, .030, .030, .35), octo(.24, .040, .034, .35)]), DARK, chamfer=.004, pen=.8); p.add(loft([octo(.13, .050, .046, .35), octo(.19, .050, .046, .35)]), BONE, chamfer=.008, pen=1.)
p = part('fist'); fist(p)
p = part('fore'); p.add(loft([octo(-.42, .046, .042, .32), octo(-.34, .058, .052, .3), octo(-.10, .070, .062, .3), octo(-.01, .052, .048, .32)]), BONE, [box(0, -.22, .07, .010, .26, .03)], chamfer=.010, chips=3, pen=1.2)
p = part('shoe'); p.add(loft([[(x * w, y, z) for x, y in ((1, 0), (.82, h), (-.82, h), (-1, 0))] for z, w, h in ((-.10, .050, .11), (-.03, .062, .15), (.08, .060, .10), (.20, .046, .062), (.33, .006, .075))]), BONE, chamfer=.008, chips=2, pen=1.2); p.add(box(0, -.025, -.06, .085, .05, .07), DARK, chamfer=.004, pen=.8)
p = part('yoke'); p.add(loft([octo(-.10, .13, .10, .3), octo(.0, .245, .125, .3), octo(.055, .225, .11, .3), octo(.10, .10, .085, .3)]), GREY, chamfer=.012, chips=4, pen=1.4)
# the book, open: cover, two heaps of pages. It lies on the hand, y up out of it
p = part('book')
for s in (-1, 1): p.add(place(box(s * .105, 0, 0, .21, .014, .29), Matrix.Rotation(s * -.20, 4, 'Z') if False else Matrix.Rotation(s * .20, 4, 'Z')), DARK, chamfer=.003, pen=1.); p.add(place(box(s * .098, .024, 0, .185, .032, .262), Matrix.Rotation(s * .20, 4, 'Z')), LINEN, chamfer=.004, pen=.9)
for q in parts.values(): finish(q, .8)
print('TRIS', {k: q.tris for k, q in parts.items()}, sum(q.tris for q in parts.values()))
save(os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'prompter.bin'), parts)
if ROUND != 'data':
    show(parts['hood'], Matrix.Translation((0, 1.72, 0))); show(parts['page'], Matrix.Translation((0, 1.86, .12))); show(parts['yoke'], Matrix.Translation((0, 1.55, 0))); show(parts['nib'], Matrix.Translation((.75, .4, .1))); show(parts['book'], Matrix.Translation((-.6, 1.2, .2))); show(parts['shoe'], Matrix.Translation((.12, .05, 0))); show(parts['fore'], Matrix.Translation((-.4, 1.5, 0)))
    pictures(f'{OUT}/{ROUND}', [(.35, .10, (.1, 1.25, 0), 2.7), (2.7, .15, (.1, 1.25, 0), 2.7)])
