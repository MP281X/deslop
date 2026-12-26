# The Heron: legs and wings of oars, a neck of lamp post, a lantern for a head. Its light is red
import sys, os; sys.path.insert(0, os.path.dirname(os.path.abspath(__file__))); from little import *
def oar(p, l, w, b, paint=BONE):
    """y from zero down to -l; the blade is the last b"""
    p.add(tube([(0, 0, 0), (0, -(l - b) * .5, 0), (0, -(l - b), 0)], [.036, .042, .034], 6), paint, chamfer=.004, pen=1.1, soft=30); s = -(l - b); p.add(loft([[(x * W, y, z * t) for x, z in ((1, 0), (.4, 1), (-.4, 1), (-1, 0), (-.4, -1), (.4, -1))] for y, W, t in ((s + .06, .034, .034), (s - b * .22, w * .8, .030), (s - b * .72, w, .022), (-l, w * .82, .014))]), paint, chamfer=.010, chips=3, pen=1.5, soft=18)
    p.add(loft([octo(s + .13, .052, .052, .35), octo(s + .20, .052, .052, .35)]), DARK, chamfer=.006, pen=.9)
# the body: a small boat turned keel up. Zero is the middle, z ahead
p = part('body'); p.add(loft([[(x * w, y * h + o, z) for x, y in ((1, -.25), (.86, .35), (.34, .85), (0, 1), (-.34, .85), (-.86, .35), (-1, -.25))] for z, w, h, o in ((-.98, .05, .10, .22), (-.62, .26, .26, .08), (-.10, .38, .36, 0), (.36, .32, .32, .02), (.72, .12, .20, .12))]), GREY, chamfer=.014, chips=7, pen=1.8, soft=16)
for z in (-.50, .0, .42): p.add(place(box(0, 0, 0, .80 if z == 0 else .62, .07, .07), T(0, -.06, z)), BONE, chamfer=.008, chips=1, pen=1.2)
p.add(place(box(0, 0, 0, .06, .08, 1.5), T(0, .35, -.12) @ R(-.05, 'X')), DARK, chamfer=.006, pen=1.1)
# legs: an oar each from the knee down (its blade is the foot), and above it a shorter pole
p = part('shin'); oar(p, 1.62, .17, .46)
p = part('thigh'); p.add(tube([(0, 0, 0), (0, -.70, 0), (0, -1.02, 0)], [.060, .046, .040], 6), DARK, chamfer=.004, pen=1.1, soft=30); p.add(loft([octo(-1.08, .062, .062, .35), octo(-.96, .070, .070, .35)]), BONE, chamfer=.010, pen=1.2)
# the neck: three pieces of post, y along it
for i, (l, r) in enumerate(((.74, .070), (.74, .056), (.66, .046))):
    p = part(f'post{i}'); p.add(loft([octo(0, r, r, .35), octo(l * .5, r * .86, r * .86, .35), octo(l, r * .8, r * .8, .35)]), DARK, chamfer=.006, chips=1, pen=1.3); p.add(loft([octo(-.03, r * 1.45, r * 1.45, .35), octo(.05, r * 1.45, r * 1.45, .35)]), BONE, chamfer=.008, pen=1.2); p.add(loft([octo(l * .42, r * 1.2, r * 1.2, .35), octo(l * .47, r * 1.2, r * 1.2, .35)]), GREY, chamfer=.005, pen=.9)
# the head: a lantern lying along z, four bars, a peaked roof; the beak is a boat hook, long and straight
p = part('head')
for x in (-1, 1):
    for y in (-1, 1): p.add(tube([(x * .125, y * .125, -.15), (x * .165, y * .165, .20)], .020, 4), DARK, chamfer=0, pen=1.1)
p.add(turn([octo(-.23, .10, .10, .3), octo(-.15, .175, .175, .3), octo(-.12, .175, .175, .3)], 'z') and loft([[(x * w, y * w, z) for x, y in ((1, .7), (.7, 1), (-.7, 1), (-1, .7), (-1, -.7), (-.7, -1), (.7, -1), (1, -.7))] for z, w in ((-.36, .03), (-.24, .11), (-.14, .20), (-.10, .20))]), BONE, chamfer=.010, chips=2, pen=1.5); p.add(loft([[(x * w, y * w, z) for x, y in ((1, .7), (.7, 1), (-.7, 1), (-1, .7), (-1, -.7), (-.7, -1), (.7, -1), (1, -.7))] for z, w in ((.19, .21), (.24, .21), (.33, .10))]), BONE, chamfer=.010, chips=2, pen=1.5)
p.add(prism([(-.02, .0), (.02, .0), (.0, .42)], -.012, .012) and place(prism([(.10, 0), (-.05, .40), (-.03, .0)], -.014, .014), T(0, .10, -.22) @ R(math.pi / 2, 'Y') @ R(.9, 'Z')), DARK, chamfer=.004, pen=1.3); p.add(place(prism([(.08, 0), (-.03, .30), (-.03, .0)], -.014, .014), T(0, .04, -.27) @ R(math.pi / 2, 'Y') @ R(1.15, 'Z')), DARK, chamfer=.004, pen=1.3)
p = part('beak'); p.add(loft([[(x * w, y * h - .02 * (z > .5), z) for x, y in ((1, 0), (0, 1), (-1, 0), (0, -1))] for z, w, h in ((.0, .085, .075), (.10, .075, .07), (.75, .036, .042), (1.25, .004, .006))]), BONE, chamfer=.008, chips=3, pen=1.6, soft=18)
# one feather of the wing: an oar, longer than a leg
p = part('oar'); oar(p, 1.75, .15, .62)
p = part('wrist'); p.add(tube([(0, 0, 0), (0, -.86, 0)], [.052, .044], 6), DARK, chamfer=.004, pen=1.2, soft=30); p.add(loft([octo(-.90, .070, .070, .35), octo(-.80, .070, .070, .35)]), BONE, chamfer=.008, pen=1.1)
done('heron', 1.4, [(1.0, .1, (0, 2.0, .4), 4.8), (.2, .15, (0, 2.0, .4), 4.8)], [('body', T(0, 2.45, 0)), ('shin', T(.2, 1.62, 0)), ('thigh', T(-.2, 2.45, 0)), ('post0', T(0, 2.6, .6)), ('post1', T(0, 3.35, .6)), ('head', T(0, 4.1, .7)), ('beak', T(0, 4.1, 1.0)), ('oar', T(.6, 2.6, -.4) @ R(1.0, 'Z'))])
