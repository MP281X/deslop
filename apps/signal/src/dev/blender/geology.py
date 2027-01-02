"""Carve below the walker's rim. All cuts are in packed, Y-up coordinates."""
import json
import math
import random
from pathlib import Path
from mathutils import Vector

# Height of the main joint and dip across each axis.
LIME = {'buttress': (.57, .34, -.13), 'strata': (.39, -.22, .21),
        'cantilever': (.69, -.27, -.12), 'talus': (.43, .46, .18),
        'ledge': (.31, .12, -.28), 'needle': (.6, -.36, .12), 'spur': (.48, .1, .49)}
# How the crown of a blade falls away across each axis, from one end at full height: slate splits to an edge.
SLATE = {'fin': (.1, -.5), 'comb': (-.06, .55), 'scree': (.24, .1), 'shard': (-.2, .42)}
UP = Vector((0, 1, 0))


def columns(name, rim, rng):
    # Split the longest faces with a wedge that pinches out at the crown.
    # Run the slate joints up the blade, rather than around it.
    edges = list(zip(rim, rim[1:] + rim[:1]))

    def priority(edge):
        a, b = edge
        return (b-a).length + .54*(a.z+b.z)

    split = sorted(edges, key=priority, reverse=True)[:3 if name in SLATE or name in ('buttress', 'cantilever') else 2]
    slate = name in SLATE
    for a, b in edges:
        yield a, 0, Vector((0, 0, 0))
        if (a, b) in split:
            t = rng.randint(5, 11)/16
            drift = (b-a)*(-.17 if slate else rng.uniform(-.135, .135))
            for offset, bite in [(-.125, 0), (0, 1), (.0625, 0)]:
                yield a.lerp(b, t+offset), bite, drift


def section(name, p, bite, rng):
    # Each entry: height, depth of cut, light caught by the face above.
    roll = rng.random()
    if name in LIME:
        level, dx, dz = LIME[name]
        h = max(.17, min(.79, level + (p.x*dx + p.z*dz)/1024 + rng.uniform(-.079, .079)))
        chip = max(bite, roll**4)
        # Tall chalk faces split vertically. The fracture widens near the
        # foot and leaves a few broad uninterrupted planes at the crown.
        if name in ('buttress', 'cantilever'):
            facet = 4+44*bite+9*chip
            return [(0, facet, .65), (.12+.17*roll, facet*.72, .82-.39*bite),
                    (.58+.18*roll, facet, .92-.28*bite), (.88+.09*roll, 3+41*bite, .99), (1, 0, 1)]
        # A mineral joint feathers out towards the intact side of a block.
        gap = min(1, max(.17, .48+p.x/455+p.z/1100))
        return [(0, 3+32*roll, .76), (h-.12, 4+52*chip, .62),
                (h-.033*gap, 9+43*bite, .79-.61*gap),
                (h, 10+43*bite+(14+35*roll)*(1-bite)*gap, .83-.55*gap),
                (h+(.018+.06*roll)*gap, 2+55*bite, .88-.45*bite),
                (.99-(.98-h)*.51*roll, 5+48*chip, .54+.45*roll), (1, 0, 1)]
    if name in SLATE:
        lean = 17 + 29*roll if p.x > 0 else 3
        return [(0, lean, .73), (.31*roll+.09, 5+52*bite, .84-.52*bite),
                (.44+.24*roll, 2+55*bite, .92-.64*bite), (.936+.054*roll-.23*bite, 3+55*bite, .99), (1, 0, 1)]
    h = .38+.24*p.x/512+.08*roll
    return [(0, 6, .69), (h-.09, 14+12*bite, .75), (h, 38+20*roll, .63),
            (h+.19, 26+30*bite, .81), (.89+.08*roll, 3+26*bite, .94), (1, 0, 1)]


def quarry(Part):
    beds = json.loads((Path(__file__).parents[2] / 'rules/beds.json').read_text())
    for name, outline in beds.items():
        rng = random.Random(name)
        part = Part(name)
        part.norm_scale = (1, 1, 1)
        _, dx, dz = LIME.get(name, (0, .13, -.09))
        part.dip = (.5+dx, .5+dz)
        tag = 4 if name in LIME else 5 if name in SLATE else 6
        rim = [Vector((x, 0, z)) for x, z in outline]
        edges = list(zip(rim, rim[1:] + rim[:1]))
        for a, b in edges:
            assert all((b-a).cross(c-a).y < 0 for c in rim if c != a and c != b)

        fall = SLATE.get(name, (0, 0))
        crown = Vector((fall[0], 1, fall[1])).normalized()

        def cut(p, h, depth):
            q = p-p.normalized()*depth
            # At subdivided edges, round towards the interior, not through the rim.
            v = Vector((round(q.x), round(h*1024*(1-sum(abs(a)*(.5+math.copysign(1, a)*b/1024)
                                                               for a, b in zip(fall, (p.x, p.z))))), round(q.z)))
            if any((b-a).cross(v-a).y > 0 for a, b in edges):
                v.x, v.z = round(q.x*.995), round(q.z*.995)
            assert all((b-a).cross(v-a).y <= 0 for a, b in edges)
            assert (p-Vector((v.x, 0, v.z))).length <= 61
            return v/1024

        rows = []
        for p, bite, drift in columns(name, rim, rng):
            rows.append([(cut(p+drift*(1-h), h, depth), tint) for h, depth, tint in section(name, p, bite, rng)])
        for left, right in zip(rows, rows[1:] + rows[:1]):
            for k in range(len(left)-1):
                a, tint = left[k]
                b, c, d = left[k+1][0], right[k+1][0], right[k][0]
                normal = (c-a).cross(d-b).normalized()
                normals = [normal]*4
                if tag == 6:
                    # Water smooths the returns but leaves a sharp crown.
                    normals = [normal.lerp(Vector((v.x, 0, v.z)).normalized(), .56)
                               for v in (a, b, c, d)]
                part.quad(1, a, b, c, d, tint, normals=normals, tag=tag)
        for high in (False, True):
            points = [row[-1][0] for row in reversed(rows)] if high else [row[0][0] for row in rows]
            part.faces.append(tuple(part.add_vert(p, 1, 0, 0, 1 if high else .44, tag=tag,
                                                  normal=crown if high else -UP) for p in points))
        assert len(part.verts) <= 420
        yield part
