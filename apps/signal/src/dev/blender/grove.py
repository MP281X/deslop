"""CC0 Procedural World Kit (4 distinct tree species, boulders, ruins, wrought grapple rings).
Authored in Blender (Z up), packed into the game's Y-up metres (1/1024 quantization)."""
import random
import sys
from math import atan2, copysign, cos, sin, pi, tau
from pathlib import Path

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parent))
from architecture import build_architecture
from geology import quarry
from crowns import crown_mesh
from vigil import flutes, vigil
from parcel import Part, pack, scene

import bpy
from mathutils import Vector, noise

UP = Vector((0.0, 1.0, 0.0))


def add_leaf_cloud(part, centre, radii, seed, sway, sides=6):
    points, normals, faces = crown_mesh(centre, Vector(radii), seed, sides)
    first = len(part.verts)
    for p, n in zip(points, normals):
        part.add_vert(p, 4, .5, .5, normal=n, sway=sway, tint=.71+.21*n.y)
    part.faces.extend(tuple(first+k for k in face) for face in faces)


def build_oak():
    """Sketchbook gate oak; the two wood LODs share crown tips and bark coordinates."""
    rng = random.Random(43)
    arms = []
    crowns = []

    def bough(points, degree=2):
        arms.append((points, degree, rng.uniform(0, 6.28)))

    def crown(p, r):
        crowns.append((Vector(p[:3]), r))

    bough([
        (0, -.52, 0, 1.05), (-.08, .12, .02, .78), (-.15, .62, .03, .626),
        (-.07, 1.37, .1, .497), (.095, 2.1, 0, .50), (.055, 2.6, -.05, .555),
        (-.28, 3.38, -.14, .42), (-.65, 4.14, -.27, .342), (-.59, 4.9, -.35, .245),
        (-.26, 5.51, -.14, .182), (-.37, 6.46, .03, .098), (-.09, 7.19, .1, .027),
    ], 0)
    for j in range(8):
        a = j * 2.399
        length = rng.uniform(1.7, 2.9)
        bough([(-.09 + d * length * cos(a + off), h, .06 + d * length * sin(a + off), w)
               for d, off, h, w in [(.09, .11, 1.22, .205), (.234, .08, .54, .29), (.45, 0, .32, .257),
                                     (.76, -.147, .09, .136), (1, .043, -.27, .025)]], 1)
    for pts in [
        [(0.015, 2.21, 0, 0.405), (0.56, 2.86, 0.075, 0.36), (1.24, 3.21, 0.02, 0.265),
         (2.12, 3.29, -0.19, 0.193), (2.64, 3.6, -0.37, 0.151), (3.8, 3.97, -0.45, 0.086), (4.5, 4.42, -0.19, 0.021)],
        [(-0.21, 3.08, -0.05, 0.32), (-1.12, 3.61, 0.21, 0.25), (-1.83, 3.78, 0.59, 0.19),
         (-2.39, 4.15, 0.85, 0.155), (-3.31, 4.27, 1.09, 0.102), (-4.54, 4.95, 1.17, 0.012)],
        [(-0.51, 3.81, -0.29, 0.274), (-0.23, 4.51, -0.96, 0.205), (0.83, 4.96, -1.47, 0.16),
         (1.74, 5.38, -1.79, 0.124), (2.32, 6.18, -2.62, 0.02)],
        [(-0.08, 2.45, -0.08, 0.29), (-0.71, 2.96, -0.75, 0.227), (-0.79, 3.43, -1.79, 0.152),
         (-1.32, 3.6, -2.48, 0.105), (-1.51, 4.34, -3.84, 0.022)],
        [(-0.64, 4.62, -0.28, 0.234), (-1.34, 5.04, -0.67, 0.17), (-2.01, 5.83, -0.68, 0.125),
         (-2.89, 6.11, -0.84, 0.074), (-3.86, 6.44, -0.92, 0.025)],
        [(-0.37, 5.25, -0.17, 0.17), (0.57, 5.69, 0.21, 0.132), (1.09, 6.24, 0.381, 0.094),
         (1.97, 6.69, 0.26, 0.048), (2.93, 6.83, 0.07, 0.009)],
        [(-0.44, 3.73, -0.17, 0.232), (-0.46, 4.55, 0.56, 0.165), (-0.1, 5.09, 1.28, 0.138),
         (-0.31, 5.32, 2.39, 0.086), (0.11, 6.15, 3.11, 0.013)],
        [(1.18, 3.18, 0.01, 0.204), (1.56, 3.77, 0.68, 0.141), (2.28, 4.25, 1.41, 0.096),
         (2.9, 4.42, 2.48, 0.051), (3.15, 4.98, 2.98, 0.01)],
        [(-1.57, 3.7, 0.52, 0.157), (-1.65, 4.15, 1.04, 0.123), (-1.33, 4.48, 1.89, 0.092),
         (-1.74, 4.94, 2.81, 0.06), (-2.56, 5.25, 3.67, 0.014)],
    ]:
        bough(pts, 1)
        crown(pts[-1], rng.uniform(1.13, 1.52))
        for j in [2, len(pts) - 2]:
            start = Vector(pts[j][:3])
            a = atan2(start.z, start.x) + (1 if j == 2 else -1) * rng.uniform(.68, 1.57)
            dx, dz = cos(a), sin(a)
            scale = rng.uniform(1.36, 2.13)
            twig = [(*(start + Vector((dx * d * scale - dz * off, h * scale, dz * d * scale + dx * off))), pts[j][3] * r)
                    for d, h, off, r in [(0, 0, 0, .65), (.27, .29, .17, .48), (.46, .51, .025, .36),
                                         (.82, .61, -.085, .19), (1, .79, .016, .046)]]
            bough(twig)
            crown(twig[-1], rng.uniform(1.11, 1.58))
            end = Vector(twig[2][:3])
            side = Vector((-dz, .48, dx)) * rng.uniform(.71, 1.17)
            bough([(*end, .049), (*(end + .46 * side + Vector((0, .24, 0))), .032), (*(end + side), .006)], 3)
    crown((-.29, 7.18, .16), 1.93)
    crown((.12, 6.44, -.61), 1.95)

    # Reference oak1 at arm's length and oak2 over the hills. Carry the
    # distance along the curve in the second UV component, in tens of metres.
    height = 7.5
    near = Part('oak_wood')
    far = Part('oak_far')
    for wood, sides_by_degree, steps in [(near, [17, 9, 5], [2, 1, 1]), (far, [8, 5], [1, 1])]:
        for pts, degree, phase in arms:
            if degree >= len(steps) or (wood is far and degree and pts[0][1] < 1.5):
                continue
            sides = sides_by_degree[degree]
            sub = steps[degree]
            curve = [Vector(p) for p in pts]

            def interp(q):
                q = min(len(pts) - 1.00001, max(0, q))
                k = int(q)
                u = q - k
                aa, a, b, bb = curve[max(0, k - 1)], curve[k], curve[k + 1], curve[min(k + 2, len(pts) - 1)]
                return a + .5 * u * ((b - aa) + u * (2 * aa - 5 * a + 4 * b - bb + u * (3 * (a - b) + bb - aa)))

            cross = Vector((.79, .12, .62))
            arc = 0
            last = None
            for j in range((len(pts) - 1) * sub + 1):
                t = j / sub
                pos = interp(t)
                ctr = pos.xyz
                axis = (interp(t + .005).xyz - interp(t - .005).xyz).normalized()
                bi = axis.cross(cross).normalized()
                cross = bi.cross(axis).normalized()
                if last is not None:
                    arc += (ctr - last).length
                last = ctr
                for i in range(sides + 1):
                    a = tau * i / sides
                    ang = a + .082 * sin(.82 * t + phase)
                    ridge = .069 * cos(7 * a + .26 * t + phase) + .055 * sin(3 * a - .45 * t) + .024 * cos(a * 13 + t * .62)
                    # Keep even a twig end wider than a quantization step.
                    rad = max(.013, pos.w * (1 + ridge * (1.78 if degree == 0 else 1.08)))
                    p = (ctr + rad * (cross * cos(ang) + bi * sin(ang))) / height
                    n = wood.add_vert(p, 0, 0, 0, tint=.83, sway=max(0, p.y - .28) * .70)
                    wood.uvs[n] = (i / sides, arc / 10)
                    if i and j:
                        wood.join(n - sides - 2, n - sides - 1, n, n - 1)

    leaf = Part('oak_leaf', alpha=True)
    for centre, r in crowns:
        p = centre / height
        size = r / height
        sway = max(0, p.y - .28) * .70
        add_leaf_cloud(leaf, p, (size*1.29, size*.67, size*1.12), centre.x, sway, 7)
        # Folded, pointed terminal sprays break the sun-facing contour.
        # They share the bough's wind weight and drop with the near wood.
        for j in range(14):
            a = j * 2.4 + centre.z
            ray = Vector((cos(a), .28 + .36 * sin(j * 7), sin(a)))
            across = Vector((-sin(a), 0, cos(a)))
            start = p + size * (.84 * ray + Vector((0, .08, 0)))
            for side in (-1, 1):
                reach = size * (.49 * ray + .21 * side * across)
                ridge = start + reach * .56 + Vector((0, .013, 0))
                width = size * .118 * across
                first = len(near.verts)
                for q in (start, ridge - width, ridge + Vector((0, .012, 0)), ridge + width, start + reach):
                    near.add_vert(q, 0, 0, 0, normal=ray+Vector((0,.41,0)), tag=9, sway=sway)
                for face in [(0,1,2), (1,4,2), (0,2,3), (2,4,3)]:
                    near.faces.append(tuple(first+k for k in face))

        if p.y > .81:
            continue
        # The moss hangs from the wood. Folded pendants follow its sway.
        for j in range(3):
            start = p + Vector((.018*j, 0, -.012*j))
            length = rng.uniform(.11,.29)
            points = [start + Vector((.006*sin(k+j),-length*k/5,.004*cos(k))) for k in range(6)]
            near.tube(points, [.003,.004,.004,.003,.003,.001], sides=4, tag=9, sway_base=sway, sway_tip=sway)
            for k in [2,3,4]:
                end = points[k] + Vector((.016*cos(k),-.036,.018*sin(k)))
                near.tube([points[k],points[k].lerp(end,.46),end],[.002,.01,.001],sides=3,tag=9,sway_base=sway,sway_tip=sway)

    return near, far, leaf


def build_orchard():
    """Wind-pruned tree. A crook below the forks, then branches grow out
    over the lane. Each ends in a fan of overlapping, uneven leaf masses."""
    rng = random.Random(211)
    wood = Part('orchard_wood')
    leaf = Part('orchard_leaf', alpha=True)
    trunk = [Vector(q) for q in [(0, -.25, 0), (0, 0, 0), (.02, .26, -.02),
                                (-.064, .43, .01), (-.03, .55, .045), (.08, .73, .02), (.04, .91, 0)]]
    wood.tube(trunk, [.078, .066, .046, .038, .033, .02, .007], sides=8, tint=.77, sway_tip=.26)
    for k, (joint, x, height, z) in enumerate([
        (3, -.36, .58, .08), (4, -.16, .69, -.24), (4, .18, .66, .32),
        (5, .4, .79, -.09), (5, -.27, .85, .17), (6, .08, .95, -.08)
    ]):
        fork = trunk[joint]
        tip = Vector((x, height, z))
        elbow = fork.lerp(tip, .54) - UP*.053
        wood.tube([fork, elbow, tip], [.026, .016, .005], sides=6, tint=.72, sway_base=.14, sway_tip=.43)
        spread = rng.uniform(.14, .21)
        add_leaf_cloud(leaf, tip, (spread*1.25, .095, spread), k*1.7, .52)
        for side in (-1, 1):
            twig = tip + Vector((z*side*.45, rng.uniform(-.046, .061), -x*side*.45))
            wood.tube([elbow, twig], [.012, .003], sides=4, tint=.79, sway_base=.29, sway_tip=.49)
            add_leaf_cloud(leaf, twig, (spread*.87, .072, spread*.8), rng.random()*tau, .65, 5)
    return wood, leaf


def build_birch():
    """Graceful birch/alder: collider-aligned shared lower bole splitting above head height into 3 curving pale stems."""
    rng = random.Random(419)
    wood = Part('birch_wood')
    leaf = Part('birch_leaf', alpha=True)

    # Shared compact root/lower trunk centered at (0,0) up to y=0.34 to align with collision post cleanly!
    base_bole = [
        Vector((0.0, -0.50, 0.0)),
        Vector((0.005, -0.10, 0.005)),
        Vector((0.010, 0.22, 0.008)),
        Vector((0.012, 0.36, 0.006)),
    ]
    wood.tube(base_bole, [0.068, 0.058, 0.048, 0.040], sides=9, tile=0, tint=0.92, sway_base=0.0, sway_tip=0.08)

    fork = base_bole[-1]
    stems = [
        (
            [fork, Vector((0.08, 0.56, 0.04)), Vector((0.18, 0.82, 0.08)), Vector((0.24, 1.04, 0.06))],
            [0.032, 0.024, 0.016, 0.006],
            0.28,
            0.24,
        ),
        (
            [fork, Vector((-0.10, 0.52, -0.06)), Vector((-0.24, 0.74, -0.11)), Vector((-0.34, 0.90, -0.10))],
            [0.028, 0.021, 0.014, 0.005],
            0.26,
            0.22,
        ),
        (
            [fork, Vector((-0.02, 0.48, 0.14)), Vector((-0.08, 0.64, 0.26)), Vector((-0.14, 0.76, 0.34))],
            [0.025, 0.018, 0.012, 0.005],
            0.24,
            0.20,
        ),
    ]
    for pts, rads, rx, ry in stems:
        wood.tube(pts, rads, sides=8, tile=0, tint=0.92, sway_base=0.0, sway_tip=0.40)
        # Feathery side sprays along upper half of each slender stem
        add_leaf_cloud(leaf, pts[-1] + UP * 0.03, (rx, ry, rx), rng.uniform(0, tau), 0.58)
        mid = pts[-2]
        out = Vector((mid.x, 0.0, mid.z))
        out = Vector((1.0, 0.0, 0.0)) if out.length < 1e-3 else out.normalized()
        twig = mid + out * 0.22 + UP * 0.06
        wood.tube([mid, twig], [0.012, 0.004], sides=5, tile=0, tint=0.88, sway_base=0.22, sway_tip=0.54)
        add_leaf_cloud(leaf, twig, (rx * 0.72, ry * 0.74, rx * 0.72), rng.uniform(0, tau), 0.64)

    return wood, leaf


def build_pine():
    """Rugged alpine spruce/cedar: irregular drooping organic boughs, windswept gaps, jagged spire."""
    rng = random.Random(303)
    wood = Part('pine_wood')
    leaf = Part('pine_leaf', alpha=True)

    def bole(t):
        return Vector((0.032 * sin(t * 3.0), -0.50 + t * 1.50, 0.024 * cos(t * 2.4) - 0.024))

    ts = (0.0, 0.16, 0.32, 0.48, 0.65, 0.82, 1.0)
    rs = (0.064, 0.054, 0.044, 0.034, 0.024, 0.015, 0.005)
    wood.tube([bole(t) for t in ts], rs, sides=8, tile=0, tint=0.64, sway_base=0.0, sway_tip=0.26)

    # Irregular windswept spiral boughs (skip occasional bough for organic negative-space gaps!)
    for idx in range(38):
        if idx in (5, 13, 22):
            continue
        frac = idx / 37.0
        h_frac = 0.34 + frac * 0.62 + rng.uniform(-0.026, 0.026)
        ang = idx * 2.399963 + rng.uniform(-0.32, 0.32)
        taper = (1.0 - frac * 0.78) ** 0.85
        reach = (0.37 * taper) * rng.uniform(0.74, 1.28)
        cr_x = 0.24 * taper + 0.05
        cr_y = 0.14 * taper + 0.04
        p0 = bole(max(0.30, min(0.98, h_frac)))
        dx, dz = cos(ang), sin(ang)
        droop = -0.10 * taper + rng.uniform(-0.03, 0.015)
        p_tip = p0 + Vector((dx * reach, droop, dz * reach))
        if idx < 12 and idx % 2 == 0:
            wood.tube([p0, p0.lerp(p_tip, 0.72)], [0.013, 0.005], sides=5, tile=0, tint=0.58, sway_base=0.05, sway_tip=0.35)

        mid = p0.lerp(p_tip, 0.64)
        add_leaf_cloud(leaf, mid, (cr_x, cr_y, cr_x), ang, .20 + .54 * frac, 4)

    spire = bole(0.98)
    add_leaf_cloud(leaf, spire + UP * 0.04, (0.14, 0.16, 0.14), rng.uniform(0, tau), 0.72)
    return wood, leaf


def stack(part, rings, tag, bevel=0):
    """Join profile rings, retaining a hard break in the normals at each dressed edge."""
    count = len(rings[0])
    faces = [tuple(range(count)), tuple(reversed(range((len(rings) - 1) * count, len(rings) * count)))]
    for j in range(len(rings) - 1):
        for i in range(count):
            a = j * count + i
            c = j * count + (i + 1) % count
            faces.append((a, a + count, c + count, c))
    vertices = [p for row in rings for p in row]
    if not bevel:
        base = len(part.verts)
        for p in vertices:
            part.add_vert(p, 1, 0, 0, tag=tag)
        part.faces.extend(tuple(base + i for i in face) for face in faces)
        return

    mesh = bpy.data.meshes.new('cut')
    mesh.from_pydata(vertices, [], faces)
    obj = bpy.data.objects.new('chisel', mesh)
    scene.collection.objects.link(obj)
    wear = obj.modifiers.new('edge wear', 'BEVEL')
    wear.width = bevel
    wear.segments = 1
    wear.angle_limit = .44
    evaluated = obj.evaluated_get(bpy.context.evaluated_depsgraph_get())
    cut = evaluated.to_mesh()
    for poly in cut.polygons:
        part.faces.append(tuple(part.add_vert(cut.vertices[i].co, 1, 0, 0, tag=tag, normal=poly.normal)
                                for i in poly.vertices))
    evaluated.to_mesh_clear()
    bpy.data.objects.remove(obj, do_unlink=True)
    bpy.data.meshes.remove(mesh)


def build_rock(name, seed, bed=False):
    """Rounded river cores and split, sheared bedding with narrowing fissures."""
    part = Part(name)
    uniform = random.Random(seed).uniform
    exponent = uniform(.38, .60) if bed else uniform(.43, .73)
    tilt, incline = uniform(-.12, .12), uniform(-.12, .12)
    phase, bias = uniform(0, tau), uniform(-.14, .14)
    sides = 20 if bed else 9
    angles = [(tau * (j + uniform(.06, .68)) / sides, 0) for j in range(sides)]
    if bed:
        for i in range(5):
            a = tau * (i + uniform(.18, .84)) / 5
            width, depth = uniform(.047, .128), uniform(.13, .36)
            angles = [(b, r) for b, r in angles if abs(b - a) > width * 1.12 or r]
            angles.extend([(a - width, 0), (a, depth), (a + width * .62, 0)])
        angles.sort()
    # Fold the buried end of a river stone towards its centre, where it is seated.
    profile = ([(-.35, .76), (-.21, .96), (.04, 1), (.26, .97), (.42, 1.01), (.49, .99), (.535, .90),
                (.588, .97), (.72, .975), (.873, .944), (.962, .84), (1, .64), (.998, .28)] if bed else
               [(-.92, .21), (-.27, .91), (.12, 1), (.6, .95), (.68, .84), (.73, .93), (.93, .86), (1, .62)])
    outline = [uniform(.95, 1.05) for _ in angles]

    def shape(t):
        return copysign(abs(t) ** exponent, t)

    rows = []
    for y, r in profile:
        row = []
        for i, (a, cut) in enumerate(angles):
            u = a + .042 * sin(4 * y + phase + 2 * a) + .074 * y
            x, z = shape(cos(u)), shape(sin(u))
            scale = r * (outline[i] + .063 * sin(3 * a + phase) + .039 * sin(6 * a + phase + y * 2)
                         + .034 * sin(y * 5 + a * 3) + uniform(-.023, .024) - cut * (.7 + .3 * sin(5 * y + a)))
            h = y + r * (incline * x + tilt * z + .04 * sin(3 * a + phase + y) + .018 * cos(7 * a + phase)
                         + uniform(-.017, .017))
            row.append((scale * x + bias * y, y if not rows else h, scale * z + tilt * y))
        rows.append(row)
    # The outcrop's highest point coincides with the existing standable top.
    high = max(y for row in rows for x, y, z in row)
    stack(part, [[(x, y / high, z) for x, y, z in row] for row in rows], 4)
    if not bed:
        # Keep the split basalt shelf, rather than a smooth pebble normal.
        flat = Part(name)
        for face in part.faces:
            points = [Vector(part.verts[i]) for i in face]
            n = (points[1]-points[0]).cross(points[2]-points[0]).normalized()
            flat.faces.append(tuple(flat.add_vert((x,z,-y), 1, 0, 0, tag=4, normal=(n.x,n.z,-n.y))
                                    for x,y,z in points))
        return flat
    return part


def block(part, bottom, top, radius, tag, bevel, rng):
    rings = []
    for y in [bottom, top]:
        rings.append([(x * radius + rng.uniform(-.015, .015), y, z * radius + rng.uniform(-.015, .015))
                      for x, z in [(-1, -1), (1, -1), (1, 1), (-1, 1)]])
    stack(part, rings, tag, bevel)


def build_column():
    """Settled courses between a slightly projecting plinth and capital."""
    rng = random.Random(505)
    part = Part('column')
    block(part, -1, -.80, 1, 2, .043, rng)
    for j in range(8):
        block(part, -.80 + j * .21, -.80 + (j + 1) * .21, rng.uniform(.84, .93), rng.choice([1, 1, 2]), .027, rng)
    block(part, .88, 1, 1, 3, .035, rng)
    return part


def build_arch():
    """The spring line follows the two existing column tops, across local Z."""
    rng = random.Random(339)
    part = Part('arch')
    count, radius, thickness = 11, 1.38, .62
    for i in range(count):
        key = i == count // 2
        a, c = pi * i / count + .001, pi * (i + 1) / count - .001
        rings = []
        for r in [radius - (.14 * thickness if key else 0), radius + thickness * (1.19 if key else rng.uniform(.955, 1.04))]:
            rings.append([(side * .40 * (1.16 if key else rng.uniform(1, 1.05)), r * sin(ang), -r * cos(ang))
                          for ang, side in [(c, -1), (a, -1), (a, 1), (c, 1)]])
        stack(part, rings, 3 if key else rng.choice([1, 1, 2]), .05)
    # Ivy hangs from both faces; every leaf is folded about its midrib.
    leaf = [(0, 0, 0), (.28, .29, .2), (1.21, .35, .3), (1.03, -.21, .41), (1.81, -1.34, .32),
            (.65, -.84, .46), (.15, -1.12, .28), (-.12, -.28, .19), (.69, -.32, .7)]
    for side in (-1, 1):
        for start, y, length, direction in [(-1.58, 1.17, 2.15, 1), (-1.33, 1.46, 1, 1), (.41, 1.93, 1.2, -1),
                                            (1.54, 1.24, 2.61, 1), (-.58, 1.77, .68, -1)]:
            points = []
            radii = []
            for j in range(int(length * 10) + 1):
                u = j * .1
                z = start + direction * (.14 * sin(u * 3.1) + .09 * u)
                p = Vector((side * (.38 + .092 * min(1, u * 4) + .049 * sin(u * 4)), y - u, side * z))
                points.append(p)
                radii.append(.016 * (1 - u / length) + .005)
                w = rng.uniform(.097, .154) * (1 - .43 * u / length)
                first = len(part.verts)
                for dx, dy, dz in leaf:
                    pos = p + Vector((side * dz, dy, (-1) ** j * dx)) * w
                    part.add_vert(pos, 1, 0, 0, tag=9)
                for k in range(8):
                    part.faces.append((first + k, first + (k + 1) % 8, first + 8))
            part.tube(points, radii, sides=4, tag=6, sway_tip=0)
    return part


def build_ring():
    """Hammered bronze hoop in the YZ plane; a riveted shoe sinks into the cap."""
    part = Part('ring')
    for radius, tube, y, sides in [(0.306, 0.057, 0, 32), (0.108, 0.035, -0.365, 16)]:
        rows = []
        for j in range(sides):
            a = tau * j / sides
            radial = Vector((0, cos(a), sin(a))) if y == 0 else Vector((cos(a), 0, sin(a)))
            axis = Vector((1, 0, 0)) if y == 0 else UP
            centre = radial * radius + UP * y
            row = []
            for k in range(8):
                b = tau * k / 8
                n = radial * cos(b) + axis * sin(b)
                row.append(part.add_vert(centre + n * tube, 1, j / sides, k / 8, normal=n))
            rows.append(row)
        for j, row in enumerate(rows):
            prev = rows[j - 1]
            for k in range(8):
                part.join(row[k - 1], row[k], prev[k], prev[k - 1])
    return part


oak_w, oak_far, oak_l = build_oak()
orchard_w, orchard_l = build_orchard()
birch_w, birch_l = build_birch()
pine_w, pine_l = build_pine()
rock_a = build_rock('rock_a', 601)
rock_b = build_rock('rock_b', 607)
bed = build_rock('bed', 339, bed=True)
arch = build_arch()
column = build_column()
ruin = Part('ruin')
block(ruin, -1, 1, 1, 1, .06, random.Random(961))
ring = build_ring()

arch_parts = build_architecture(Part)
# Match the shipped sanctuary relief; Blender otherwise seeds vector noise from the clock.
noise.seed_set(1798663407)
flutes(next(part for part in arch_parts if part.name == "stele"))

all_parts = [
    oak_w, oak_l, orchard_w, orchard_l, birch_w, birch_l, pine_w, pine_l,
    rock_a, rock_b, column, ruin, ring, oak_far, bed, arch,
    *arch_parts, vigil(Part),
    *quarry(Part),
]
shrine = {'altar','stele','lantern','vigil','tower'}
pack('grove', [p for p in all_parts if p.name not in shrine])
pack('sanctuary', [p for p in all_parts if p.name in shrine])
