# The Latch: a padlock on two thin legs, a red key for a beak, and a whole door leaf for a shield
import sys, os; sys.path.insert(0, os.path.dirname(os.path.abspath(__file__))); from little import *
# the lock: zero is the middle of its body, the keyhole looks along z
p = part('lock'); hole = [prism([(math.cos(i / 8 * math.tau) * .085, .02 + math.sin(i / 8 * math.tau) * .085) for i in range(8)], .1, .6), prism([(-.035, .0), (.035, .0), (.065, -.20), (-.065, -.20)], .1, .6)]
p.add(turn([octo(-.24, .42, .40, .30), octo(-.17, .50, .48, .28), octo(.17, .50, .48, .28), octo(.24, .42, .40, .30)], 'z') and loft([[(x * w, y * h - .02, z) for x, y in ((1, .55), (.72, .92), (-.72, .92), (-1, .55), (-1, -.62), (-.70, -1), (.70, -1), (1, -.62))] for z, w, h in ((-.25, .44, .40), (-.18, .52, .47), (.18, .52, .47), (.25, .44, .40))]), GREY, hole, chamfer=.018, chips=7, pen=1.9, soft=18)
p.add(box(0, -.02, .10, .5, .5, .06), DARK, chamfer=0, pen=0, tint=.42)
for x, y in ((-.36, .26), (.36, .26), (-.36, -.32), (.36, -.32)): p.add(place(loft([octo(0, .045, .045, .35), octo(.03, .035, .035, .35)]), T(x, y, .235) @ R(math.pi / 2, 'X')), BONE, chamfer=.005, pen=.9)
# the bow over it, open on one side: that is his head seen from afar
p = part('bow'); a = [(math.pi - i / 8 * math.pi) for i in range(9)]; p.add(tube([(-.32, .30, 0)] + [(math.cos(t) * .32, .62 + math.sin(t) * .30, 0) for t in a] + [(.32, .50, 0)], .085, 6), BONE, chamfer=.010, chips=5, pen=1.7, soft=24)
# the key. Zero is in the hole, it points along z
p = part('key'); p.add(tube([(0, 0, -.10), (0, 0, .92)], .052, 6), RED, chamfer=.006, pen=1.3, soft=24); p.add(box(0, 0, .30, .15, .15, .05), RED, chamfer=.008, pen=1.2); p.add(box(0, 0, .38, .13, .13, .04), RED, chamfer=.008, pen=1.)
p.add(prism([(.0, .05), (.27, .05), (.27, .12), (.16, .12), (.16, .17), (.27, .17), (.27, .30), (.20, .30), (.20, .24), (.10, .24), (.10, .30), (0, .30)], -.035, .035) and place(prism([(.0, .0), (.27, .0), (.27, .08), (.16, .08), (.16, .13), (.27, .13), (.27, .28), (.0, .28)], -.035, .035), T(0, -.03, .60) @ R(math.pi / 2, 'X') @ R(-math.pi / 2, 'Z') @ T(0, 0, 0)), RED, chamfer=.008, chips=2, pen=1.3)
# the leaf he carries: zero is where his hand holds the handle; z is the side that looks at you
p = part('leaf'); W, H = .56, 1.02; p.add(box(0, .02, .02, W * 2, H * 2, .09), BONE, [box(0, y, .075, .78, .40, .03) for y in (-.62, -.10, .56)], chamfer=.014, chips=8, pen=1.8, soft=20)
for y in (-.62, -.10, .56): p.add(box(0, y, .055, .74, .36, .02), GREY, chamfer=.010, pen=1.1)
for y in (-.70, .74): p.add(box(-.50, y, .075, .20, .09, .03), DARK, chamfer=.006, pen=1.); p.add(box(-.50, y, -.035, .20, .09, .03), DARK, chamfer=.006, pen=1.)
p.add(tube([(.43, .16, .06), (.43, .16, .15), (.28, .16, .15)], .026, 6), DARK, chamfer=0, pen=1.); p.add(tube([(.12, -.02, -.02), (.0, -.02, -.11), (-.12, -.02, -.02)], .028, 6), DARK, chamfer=0, pen=1.)
p = part('fist'); fist(p)
p = part('shoe'); p.add(loft([[(x * w, y, z) for x, y in ((1, 0), (.85, h), (-.85, h), (-1, 0))] for z, w, h in ((-.12, .075, .11), (.0, .095, .14), (.14, .09, .09), (.21, .06, .05))]), BONE, chamfer=.010, chips=2, pen=1.4)
p = part('fore'); p.add(loft([octo(-.36, .050, .046, .32), octo(-.28, .064, .058, .3), octo(-.08, .072, .064, .3), octo(-.01, .054, .050, .32)]), GREY, chamfer=.010, chips=2, pen=1.2)
done('latch', .9, [(.5, .1, (0, 1.2, 0), 2.9), (2.7, .15, (0, 1.2, 0), 2.9)], [('lock', T(0, 1.35, 0)), ('bow', T(0, 1.35, 0)), ('key', T(0, 1.37, .22)), ('leaf', T(.95, 1.1, .3)), ('shoe', T(.2, 0, 0)), ('fore', T(-.7, 1.2, 0))])
