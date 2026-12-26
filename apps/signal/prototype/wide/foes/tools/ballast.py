# The Ballast: a cast iron weight as high as a door, on two small feet. The ring on top, a red belt, two eyes in the shadow of its shoulder
import sys, os; sys.path.insert(0, os.path.dirname(os.path.abspath(__file__))); from little import *
def ring(y, r, n=10, k=.0): return [(math.cos((i + .5) / n * math.tau) * r, y, math.sin((i + .5) / n * math.tau) * r) for i in range(n)]
# zero is the middle of the round body, so that it can roll about it: 0.92 to all sides but the top
p = part('body'); p.add(loft([ring(-.86, .50), ring(-.74, .74), ring(-.30, .93), ring(.12, .94), ring(.46, .80), ring(.62, .56), ring(.70, .40)]), GREY, [box(0, .10, .92, .74, .24, .34), box(-.62, -.52, .58, .30, .05, .4, (0, -.8, .3)), box(.5, .5, -.62, .26, .05, .4, (0, 2.4, .5))], chamfer=.026, chips=9, pen=2.4, soft=16, tint=.55, deep=1.4)
p.add(box(0, .10, .72, .74, .26, .10), DARK, chamfer=0, pen=0, tint=.42); p.add(loft([ring(.70, .30), ring(.86, .30), ring(.90, .22)]), GREY, chamfer=.012, chips=2, pen=1.6, tint=.6)
# the two letters of its weight, raised, as they are cast: a bar and two strokes
for x, w, h in ((-.22, .07, .26), (.0, .07, .26), (.22, .07, .26)): p.add(place(box(0, 0, 0, w, h, .05), T(x, -.16 - .02, 0) @ T(0, -.02, .925 - .10 * abs(x))), BONE, chamfer=.008, pen=1.2)
p = part('belt'); p.add(loft([ring(-.55, .855), ring(-.55, .90), ring(-.36, .97), ring(-.36, .90)]) if False else loft([ring(-.56, .865), ring(-.36, .955)]), RED, chamfer=.012, chips=4, pen=1.8, soft=16)
p = part('ring'); p.add(tube([(math.cos(t) * .30, .30 + math.sin(t) * .30, 0) for t in [(-1.25 + i / 8 * (math.pi + 2.5 - .0)) for i in range(9)]], .072, 6), BONE, chamfer=.010, chips=4, pen=1.8, soft=26)
p = part('foot'); p.add(loft([[(x * w, y, z) for x, y in ((1, 0), (.86, h), (-.86, h), (-1, 0))] for z, w, h in ((-.17, .13, .15), (.0, .17, .20), (.22, .16, .13), (.31, .10, .07))]), BONE, chamfer=.014, chips=3, pen=1.8, soft=18)
done('ballast', 1.3, [(.45, .1, (0, 1.3, 0), 3.0), (2.6, .15, (0, 1.3, 0), 3.0)], [('body', T(0, 1.30, 0)), ('belt', T(0, 1.30, 0)), ('ring', T(0, 2.16, 0)), ('foot', T(.3, 0, .1)), ('foot', T(-.3, 0, .1))])
