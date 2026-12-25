# The shade's one hand, far too big for it: a palm, a finger and its claw. Zero is the wrist or the knuckle, y along the hand, z where it grips
import sys, os; sys.path.insert(0, os.path.dirname(os.path.abspath(__file__))); from forge import *
OUT, ROUND = (sys.argv[sys.argv.index('--') + 1:] + ['/tmp/ps', 'r'])[:2]
parts = {}
def part(name): p = parts[name] = Part(name); return p
p = part('palm'); p.add(loft([octo(-.03, .055, .042, .35), octo(.05, .085, .050, .3), octo(.15, .150, .058, .28), octo(.245, .165, .050, .28), octo(.275, .150, .036, .3)]), BONE, [box(-.055, .20, .07, .014, .16, .05), box(.055, .20, .07, .014, .16, .05)], chamfer=.014, chips=5, pen=1.5)
p = part('bone'); p.add(loft([octo(-.012, 0.036, .034, .35), octo(.03, .058, .048, .3), octo(.12, .046, .042, .3), octo(.175, .053, .048, .3), octo(.20, .034, .034, .35)]), BONE, chamfer=.009, chips=2, pen=1.4)
p = part('claw'); p.add(loft([octo(-.012, .034, .034, .35), octo(.025, .050, .044, .3), octo(.12, .034, .032, .3), octo(.25, .004, .005, .3)]), BONE, chamfer=.008, chips=1, pen=1.4)
for q in parts.values(): finish(q, .8)
print('TRIS', {k: q.tris for k, q in parts.items()}, sum(q.tris for q in parts.values()))
save(os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'shade.bin'), parts)
if ROUND != 'data':
    def hand(o, c1, c2, splay):
        P = Matrix.Translation(o); show(parts['palm'], P)
        for x, a, k in ((-.115, .30, .92), (0, 0, 1.08), (.115, -.30, 1), (.150, -1.15, .85)):
            K = P @ Matrix.Translation((x, .10 if k == .85 else .27, 0)) @ Matrix.Rotation(a * splay, 4, 'Z') @ Matrix.Rotation(c1, 4, 'X') @ Matrix.Scale(k, 4); show(parts['bone'], K); show(parts['claw'], K @ Matrix.Translation((0, .20, 0)) @ Matrix.Rotation(c2, 4, 'X'))
    hand((0, 0, 0), .15, .35, 1); hand((1, 0, 0), .9, 1.1, .5)
    pictures(f'{OUT}/{ROUND}', [(.3, .15, (.5, .3, 0), 2.1), (2.8, .2, (.5, .3, 0), 2.1), (1.4, .1, (.5, .3, 0), 2.1)])
