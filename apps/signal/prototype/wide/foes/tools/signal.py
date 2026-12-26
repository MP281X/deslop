# The Signal: a semaphore that got onto a handcar and drives itself. A red arm, two lenses for eyes, a round board behind them
import sys, os; sys.path.insert(0, os.path.dirname(os.path.abspath(__file__))); from little import *
def disc(r, z0, z1, n=12, x=0, y=0): return prism([(x + math.cos((i + .5) / n * math.tau) * r, y + math.sin((i + .5) / n * math.tau) * r) for i in range(n)], z0, z1)
# the car: zero on the rails under its middle, z ahead
p = part('car')
for x in (-.50, .50): p.add(box(x, .52, 0, .13, .20, 1.90), BONE, chamfer=.012, chips=4, pen=1.7)
for i in range(5): p.add(box(0, .655, -.76 + i * .38, 1.24, .07, .35), GREY, chamfer=.010, chips=2, pen=1.3)
for z in (-1.0, 1.0): p.add(box(0, .52, z, 1.10, .16, .12), DARK, chamfer=.010, pen=1.4)
p.add(tube([(-.30, .69, -.55), (0, 1.12, -.55), (.30, .69, -.55)], .035, 5), DARK, chamfer=0, pen=1.1)
p = part('wheel'); p.add(place(disc(.34, -.05, .05), R(math.pi / 2, 'Y')), GREY, [place(disc(.075, -.1, .1, 6, math.cos(i / 5 * math.tau) * .19, math.sin(i / 5 * math.tau) * .19), R(math.pi / 2, 'Y')) for i in range(5)], chamfer=.012, chips=3, pen=1.7, tint=.6); p.add(place(disc(.39, -.072, -.045), R(math.pi / 2, 'Y')), DARK, chamfer=.006, pen=1.2); p.add(place(disc(.07, -.09, .09, 6), R(math.pi / 2, 'Y')), BONE, chamfer=.008, pen=1.1)
# the pump: zero is its axle
p = part('pump'); p.add(box(0, 0, 0, .07, .09, 1.30), BONE, chamfer=.010, chips=2, pen=1.4)
for z in (-.62, .62): p.add(tube([(-.30, .05, z), (.30, .05, z)], .032, 6), DARK, chamfer=0, pen=1.1)
# the post, zero at its foot on the car
p = part('post'); p.add(loft([octo(0, .13, .13, .3), octo(.10, .105, .105, .3), octo(1.5, .075, .075, .3), octo(2.26, .065, .065, .3)]), BONE, chamfer=.010, chips=6, pen=1.8); p.add(loft([octo(2.24, .10, .10, .3), octo(2.32, .10, .10, .3), octo(2.52, .02, .02, .3)]), DARK, chamfer=.010, pen=1.4); p.add(loft([octo(.52, .115, .115, .3), octo(.66, .11, .11, .3)]), GREY, chamfer=.010, pen=1.3)
for i in range(4): p.add(box(0, .80 + i * .30, -.12, .30, .035, .05), DARK, chamfer=0, pen=1.)
# the head: a board with two lens hoods. Zero is its middle, it looks along z
p = part('head'); p.add(prism([(x * .27, y * .42) for x, y in ((1, .55), (.55, 1), (-.55, 1), (-1, .55), (-1, -.55), (-.55, -1), (.55, -1), (1, -.55))], -.05, .05), DARK, chamfer=.014, chips=3, pen=1.8, tint=.8)
for y in (-.18, .18):
    p.add(loft([[(math.cos(t) * r, y + math.sin(t) * r, z) for t in [(i + .5) / 8 * math.tau for i in range(8)]] for z, r in ((.04, .155), (.10, .155))]), BONE, chamfer=.010, pen=1.4); p.add(place(skin_ := loft([[(math.cos(t) * r, math.sin(t) * r, z) for t in ([.35 + i / 5 * 2.44 for i in range(6)] + [2.79 - i / 5 * 2.44 for i in range(6)])[:6] ] + [(math.cos(t) * (r - .03), math.sin(t) * (r - .03), z) for t in [2.79 - i / 5 * 2.44 for i in range(6)]] for z, r in ((.08, .155), (.30, .145))]), T(0, y, 0)), GREY, chamfer=.006, pen=1.2)
# the arm: zero is the bolt; it points along x, notched like a swallow's tail
p = part('arm'); p.add(prism([(-.34, -.09), (-.34, .09), (.10, .12), (1.36, .15), (1.24, .0), (1.36, -.15), (.10, -.12)], -.028, .028), RED, chamfer=.012, chips=5, pen=1.9); p.add(prism([(.98, -.145), (.98, .145), (1.12, .148), (1.12, -.148)], -.036, .036), BONE, chamfer=.006, pen=1.2); p.add(disc(.11, -.06, .06, 8), DARK, chamfer=.010, pen=1.4)
done('signal', 1.1, [(.6, .1, (0, 1.7, 0), 3.9), (2.5, .15, (0, 1.7, 0), 3.9)], [('car', T(0, 0, 0)), *[('wheel', T(x, .39, z)) for x in (-.5, .5) for z in (-.62, .62)], ('post', T(0, .69, .35)), ('head', T(0, 2.70, .50)), ('arm', T(.0, 2.15, .47) @ R(.5, 'Z')), ('pump', T(0, 1.12, -.55))])
