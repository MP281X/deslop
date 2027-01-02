"""Signal's hollow elders and flagged mountain pine. Metres, Y up.

Through both elders: all Z, -1.25 <= X <= 1.25, 0 <= Y <= 3.
The stone arch in giant_b crosses this path at Z = -4.46.

Roots and knees, both elders (X, Z, half X, half Z, turn in radians,
bottom, top). Turn carries +X toward +Z. These are inscribed body
boxes, not platforms: the bark flares and fingers project beyond them.
 -3.33 -3.76 .77 .61 -.15 0 2.7
  3.79 -3.48 .97 .76 0 0 2.7
 -4.64  2.64 .70 .51 .225 0 2.7
  3.32  3.99 .67 .65 .75 0 2.7
  5.75  -.13 .39 .34 .225 0 2.7
 -2.85 -3.08 .55 .58 .30 2.7 4.55
  3.22 -3.02 .83 .69 -.075 2.7 4.55

giant: back knees and trunk
 -3.91 1.74 .56 .56 -.375 2.7 4.55
  2.70 3.33 .35 .66 .375 2.7 4.55
  -.45  .16 1.51 1.73 .075 5.45 9.5
 -2.18  .70 .78 1.04 0 9.5 15.1
 -3.21 1.10 .98 .90 0 15.1 18.5

giant_b: piers, crotch and split leaders
 -2.60 -4.46 .50 .53 0 0 3
  2.60 -4.46 .50 .53 0 0 3
   .30  -.05 2.20 .85 0 5.45 8.9
 -3.03  1.05 .54 .51 .375 8.9 12.7
  2.38  -.81 .59 1.08 -.15 8.9 12.7
"""

from math import cos, pi, sin, tau
from random import Random

from mathutils import Vector

from architecture import _poly, plain_box
from crowns import UP, crown_mesh
from parcel import Part


def grain(wood, path, sides, tag=6, phase=0, split=0, far=0, close=False, foot=None):
    """Transport a fluted section along the grain. Clefts drift round the
    heartwood; facets run across the growth, not down a cylinder seam."""
    start = len(wood.verts)
    cross = Vector((0.79, 0.12, 0.62))
    points = [Vector(k[:3]) for k in path]
    assert all((b - a).length <= 3 for a, b in zip(points, points[1:])), wood.name
    for j, (centre, knot) in enumerate(zip(points, path)):
        axis = (points[min(len(points) - 1, j + 1)] - points[max(j - 1, 0)]).normalized()
        across = axis.cross(cross).normalized()
        cross = across.cross(axis)
        first = len(wood.verts)
        for i in range(sides):
            a = tau * i / sides
            roll = a + 0.115 * j + 0.09 * sin(j * 0.94 + phase)
            fold = sin(a * 3 - j * 0.41 + phase) * 0.10
            if sides >= 10:
                fold += 0.16 * cos(a * (sides // 3) + phase - 0.23 * j) + 0.06 * sin(a * 2 + phase)
            direction = cross * cos(roll) + across * sin(roll)
            v = centre + direction * knot[3] * (1 + fold)
            # Curl the fingers back into the buried heart of their own
            # buttress. A straight extrusion leaves an open end over a drop.
            if foot is not None and j == 0:
                v = v.lerp(foot, 0.81)
                v.y = -3
            elif foot is None and (v.y < 0 or (j == 0 and centre.y == 0)):
                v.y = 0
            if j == len(points) - 1:
                v += axis * split * (0.32 + 0.6 * sin(2.4 * i) + 0.29 * cos(a))
            n = wood.add_vert(v, 0, 0, 0, tint=0.88 + 0.34 * fold, tag=tag)
            if wood.name.startswith('giant'):
                # Weld along the grain, never across a fork: a metric grid
                # as wide as a root would pinch a thin bough to a thread.
                if far:
                    ring = j if j == len(path) - 1 else j - j % 2
                    sector = round(i * far / sides) % far
                    wood.weld[n] = start + ring * sides + round(sector * sides / far)
                else:
                    wood.weld[n] = start
            if j:
                nxt = first + (i + 1) % sides
                wood.join(n - sides, nxt - sides, nxt, n)
        if split and j == len(points) - 1:
            heart = wood.add_vert(centre - axis * split * 0.32, 0, 0, 0, tag=7)
            for i in range(sides):
                wood.faces.append((heart, first + i, first + (i + 1) % sides))

    if close:
        # Keep the concatenated rings contiguous for the weld and seal
        # the exposed soffit where a walker looks up between the roots.
        axis = (points[1] - points[0]).normalized()
        heart = wood.add_vert(points[0] - axis * 0.61, 0, 0, 0, tag=tag)
        for i in range(sides):
            wood.faces.append((heart, start + (i + 1) % sides, start + i))


def pair(name, leaf, scale, step, leaf_step):
    wood = Part(name, step=step)
    crown = Part(leaf, step=leaf_step, alpha=True)
    wood.norm_scale = crown.norm_scale = scale
    return wood, crown


def cloud(leaf, centre, radii, phase, sides):
    points, normals, faces = crown_mesh(centre, radii, phase, sides)
    start = len(leaf.verts)
    for v, n in zip(points, normals):
        leaf.add_vert(v, 4, 0.5, 0.5, normal=n, sway=0.34, tint=0.71 + 0.21 * n.y, tag=9)
    leaf.faces.extend(tuple(start + i for i in face) for face in faces)
    if leaf.name.startswith('giant'):
        for i in range(len(points)):
            tier, j = divmod(i, sides)
            leaf.weld[start + i] = start + tier * sides + (j - j % 2 if tier in (1, 2) else 0)
    return points


def spray(leaf, base, ray, width, normal):
    """Fold a taper around its midrib. Light it with the parent cloud."""
    mid = base + ray * 0.54
    first = len(leaf.verts)
    for v in (base, mid - width, mid + UP * width.length * 0.63, mid + width, base + ray):
        n = leaf.add_vert(v, 4, 0.5, 0.5, normal=normal, sway=0.34, tag=9)
        if leaf.name.startswith('giant'):
            leaf.weld[n] = first
    for face in ((0, 1, 2), (1, 4, 2), (0, 2, 3), (2, 4, 3)):
        leaf.faces.append(tuple(first + i for i in face))


def bent_pine():
    wood, leaf = pair('bent_pine_wood', 'bent_pine_leaf', (4, 9, 4), 0.3, 0.31)
    rng = Random(231)
    spine = [
        (-1.38, 0, 0, 0.45), (-1.31, 0.59, 0.13, 0.31), (-1.41, 1.53, 0.18, 0.26),
        (-1.33, 2.63, 0.06, 0.23), (-1.1, 3.47, -0.07, 0.21), (-0.68, 4.27, -0.13, 0.18),
        (-0.45, 5.08, 0, 0.16), (-0.39, 6, 0.08, 0.14), (-0.1, 6.84, 0.18, 0.14),
        (0.42, 7.59, 0.18, 0.105), (0.65, 8.52, -0.02, 0.075),
    ]
    grain(wood, spine, 11, split=0.45)
    grain(wood, [(0.51, 8, 0.09, 0.081), (0.47, 8.29, 0.07, 0.046), (0.36, 8.47, 0.09, 0.013)], 5, 7)
    # A west wind. Only snapped spurs on the scoured flank.
    for j in (3, 5, 6, 8, 9):
        v = Vector(spine[j][:3])
        reach = Vector((-rng.uniform(0.31, 0.65), rng.uniform(0, 0.67), rng.uniform(-0.49, 0.44)))
        grain(wood, [(*v, 0.084), (*(v + reach * 0.64 - UP * 0.12), 0.046), (*(v + reach), 0.019)], 5, 7)
    for j, x, y, z, width in [
        (3, 0.69, 2.19, 0.51, 0.81), (4, 0.27, 3.85, -1.02, 0.69),
        (5, 0.99, 4.07, -0.34, 0.74), (5, 0.47, 4.89, 0.97, 0.53),
        (7, 0.83, 5.47, 0.54, 0.78), (7, 0.39, 6.24, -0.85, 0.61),
        (8, 1.12, 6.98, -0.05, 0.62), (9, 1.17, 7.67, 0.41, 0.43),
    ]:
        root = Vector(spine[j][:3])
        tip = Vector((x, y, z))
        joint = root.lerp(tip, 0.41) - UP * 0.23
        grain(wood, [(*root, width * 0.14), (*joint, 0.067), (*(tip - UP * 0.07), 0.03), (*tip, 0.019)], 5)
        for k in (-1, 0, 1):
            end = tip + Vector((-abs(k) * 0.73, k * 0.28, k * 0.52)) * width
            if k:
                grain(wood, [(*joint, 0.047), (*(joint.lerp(end, 0.62) - UP * 0.06), 0.028), (*end, 0.014)], 4)
            r = width * (1 if not k else 0.74)
            cloud(leaf, end, Vector((r, 0.30 * r, 0.58 * r)), rng.random() * tau, 5)
            for i in (-1, 0, 1):
                base = end + Vector((0.12, 0, i * 0.27)) * r
                ray = Vector((rng.uniform(0.79, 1.16), rng.uniform(-0.36, 0.2), i * 0.33))
                spray(leaf, base, ray * r, Vector((0, 0, 0.17 * r)), ray + UP * 0.82)
            # Downturned combs below the plates; the gaps show the branch.
            for i in (-1, 1):
                start = end + Vector((0.19 * i, 0, 0.17 * k)) * r
                spray(leaf, start, Vector((0.42, -rng.uniform(0.35, 0.65), 0.16 * i)) * r,
                      Vector((0.15, 0.06, 0.09)) * r, Vector((0.31, -0.75, i)))
    return wood, leaf


# The two western and two eastern strands form a groin vault. Each splits
# into a long toe and a shorter twisting spur before it meets the ground.
FEET = [(-3.91, -3.76), (4.23, -3.69), (-4.78, 3.1), (3.54, 4.45), (6.2, 0.21)]


def buttresses(wood, fork):
    lean = 1 if fork else -1
    for i, (x, z) in enumerate(FEET):
        ray = Vector((x, 0, z)).normalized()
        side = Vector((-ray.z, 0, ray.x))
        toe = Vector((x, 0, z))
        size = (1.39, 1.65, 1.31, 1.26, 1.02)[i]
        curl = (0.44, -0.36, 0.57, -0.19, -0.76)[i]
        path = [
            (toe, 1.23),
            (toe + UP * 0.62 - ray * 0.12, 1.02),
            (toe + UP * 1.56 - ray * 0.33 + side * curl * 0.37, 0.86),
            (toe + UP * 2.76 - ray * 0.67 + side * curl, 0.87),
            (toe * 0.69 + UP * 4.12 + side * curl, 0.99),
            (toe * 0.47 + UP * 5.13 + side * 0.18, 1.10),
            (toe * 0.32 + UP * 6.28 - side * 0.47, 1.12),
            (ray * 1.61 + UP * 7.67 - side * 0.56, 0.96),
            (Vector((lean * 0.89, 9.21, 0.24)) + ray * 1.72, 0.72),
            (Vector((lean * 1.69, 11.02, 0.54)) + ray * 1.52 + side * 0.68, 0.55),
            (Vector((lean * 2.47, 12.98, 0.53)) + ray * 1.41 + side * 0.92, 0.28),
        ]
        if fork:
            centre = Vector((-3.42, 13, 1.88) if x < 0 else (2.96, 13, -0.89))
            for j in range(7, len(path)):
                point, r = path[j]
                t = (j - 6) / 4
                path[j] = (point.lerp(centre + ray * 0.91, t * t), r)
        grain(wood, [(*v, size * r) for v, r in path], 16, phase=2.71 * i, far=6, foot=toe)
        for k in (-1, 1):
            start = toe + ray * (2.27 if k > 0 else 1.36) + side * k * 1.35
            ridge = [(*start, 0.37), (*(start.lerp(toe, 0.34) + UP * 0.46), 0.54)]
            for j, (centre, r) in enumerate(path[1:9]):
                t = 0.91 * k - j * 0.14 + curl
                offset = (side * sin(t) + ray * cos(t)) * r * size
                v = centre + offset * (1.08 if j in (2, 3) else 0.93)
                ridge.append((*v, size * (0.36 - 0.036 * j)))
            grain(wood, ridge, 6, 7 if i == 2 or k == -1 else 6, i * k, foot=toe)
        # Curl back under the arch. These are the ribs a walker sees
        # rather than the great buttresses on the other side of the tree.
        ridge = []
        for j, (centre, r) in enumerate(path[:8]):
            angle = curl * 1.14 + 0.62 * sin(0.84 * j + i)
            v = centre - (ray * cos(angle) + side * sin(angle)) * size * r * 0.91
            ridge.append((*v, size * (0.13 + 0.058 * sin(1.48 * j))))
        grain(wood, ridge, 5, 7, foot=toe)
        # A fine return on the inside of the vault winds around that rib.
        # Let both ends disappear into the fibres instead of cutting them off.
        if i < 4:
            strand = []
            for j, knot in enumerate(ridge):
                twist = j * 0.95 + i
                v = Vector(knot[:3]) + (side * cos(twist) - ray * sin(twist)) * knot[3]
                if j == 0 or j == 7:
                    v += ray * 0.34
                strand.append((*v, 0.055 + 0.053 * sin(j * 0.44)))
            grain(wood, strand, 4, phase=i, foot=toe)
    # Torn open on the approach side. The two lips enclose a deep hollow.
    for s in (-1, 1):
        lip = s if fork else -1
        grain(wood, [
            (s * 2.9, 3.39, -2.96, 0.58), (s * 2.05, 4.76, -2.62, 0.59),
            (s * 1.14, 5.72, -2.55, 0.6), (s * 0.74, 6.5, -2.74, 0.38),
            (s * 0.88, 7.71, -2.81, 0.37), (s * 0.64 + lip * 0.71, 8.96, -2.24, 0.4),
            (lip * 1.85, 10.1, -1.42, 0.36), (lip * 2.72, 11.45, 0.42, 0.17),
        ], 9, 7, far=4)


def arch(wood):
    # The roots are wider than the piers now. A broken ashlar archivolt
    # crosses the path, its western spring almost lost in a woody fold.
    for s in (-1, 1):
        x = s * 2.6
        for y, h, w, depth in [(1.37, 2.74, 1.03, 1.1), (2.87, 0.33, 1.36, 1.36), (-1.19, 3.62, 1.38, 1.52)]:
            plain_box(wood, x, y, -4.46, w, h, depth, 3 if 1 < h < 3 else 2)

    def cut(i, r, z):
        angle = pi * i / 11
        return Vector((r * cos(angle), 3 + r * 0.78 * sin(angle), z))

    for i in range(11):
        r = 3.33 if i == 5 else 3.05
        back = [cut(j, radius, -3.94) for j, radius in [(i, 2.08), (i, r), (i + 1, r), (i + 1, 2.08)]]
        front = [v - Vector((0, 0, 1.28 if i == 5 else 1.05)) for v in back]
        tag = 1 if i == 5 else 2 + i % 2
        _poly(wood, back, tag)
        _poly(wood, front[::-1], tag)
        for j in (range(4) if i in (0, 5, 10) else (0, 2)):
            _poly(wood, [back[j - 1], front[j - 1], front[j], back[j]], tag)
    grain(wood, [
        (-3.61, 0, -5.38, 0.72), (-3.24, 1.12, -5.14, 0.57), (-3.3, 2.42, -4.96, 0.73),
        (-2.82, 3.61, -4.98, 0.58), (-1.94, 4.67, -4.83, 0.48), (-1.51, 5.21, -4.23, 0.53),
        (-1.46, 5.65, -3.51, 0.59), (-1.16, 6.72, -2.38, 0.57),
    ], 10, 7, far=4, foot=Vector((FEET[0][0], 0, FEET[0][1])))


def canopy(leaf, tip, size, rng):
    phase = rng.random() * tau
    size *= 0.89
    radii = Vector((size, size * rng.uniform(0.34, 0.48), size * rng.uniform(0.78, 1.14)))
    points = cloud(leaf, tip, radii, phase, 10)
    for j in range(10):
        v = points[10 + j]
        horizontal = v - tip
        horizontal.y = 0
        horizontal.normalize()
        side = horizontal.cross(UP)
        reach = horizontal * rng.uniform(0.41, 1.14) + UP * rng.uniform(-0.73, 0.72)
        spray(leaf, v - horizontal * 0.69, reach + horizontal * 0.55, 0.29 * side, horizontal + UP * 0.47)
    if tip.y > 29:
        return
    for j in (1, 2, 6):
        base = points[j].lerp(points[j + 10], 0.61)
        length = rng.uniform(1.59, 5.42)
        side = Vector((cos(phase + j), 0, sin(phase + j)))
        for k in range(4):
            ray = side * rng.uniform(-0.19, 0.19) - UP * length / 4
            spray(leaf, base, ray * 1.31, side * (0.26 - 0.047 * k), side - UP * 0.42)
            if k in (1, 2):
                across = side.cross(UP)
                spray(leaf, base, ray * 0.86 + side * 0.39, across * 0.16, side)
            base += ray


def boughs(wood, leaf, leaders, branches, rng):
    # A scaffold limb, three diverging branchlets, then the small fan
    # inside each leaf mass. Send the tips up through the underside.
    for limb, tips in branches:
        grain(wood, limb, 9, phase=rng.random() * tau, far=4)
        # Shorter sprays gather round the one long hanging creeper. Keep
        # them in the foliage pass, with the same wind weight as the leaves.
        if limb[-1][1] < 25:
            for i in range(3):
                base = Vector(limb[-2][:3]).lerp(Vector(limb[-1][:3]), i * 0.16)
                for k in range(6 - i):
                    length = 0.88 - i * 0.18
                    a = k * 1.92 + i
                    step = Vector((0.07 * sin(a), -length, 0.11 * cos(a)))
                    side = Vector((cos(a), 0, sin(a)))
                    spray(leaf, base, step * 1.36, side * (0.21 - 0.02 * k), side - UP * 0.52)
                    base += step
        for j, (x, y, z, radius) in enumerate(tips):
            base = Vector(limb[j - 3][:3])
            tip = Vector((x, y, z))
            ray = tip - base
            side = ray.cross(UP).normalized() * (1 if j % 2 else -1)
            bend = side * rng.uniform(0.4, 0.86)
            mid = base.lerp(tip, 0.52) + bend - UP * 0.47
            joint = mid.lerp(tip, 0.5) + side * 0.12 - UP * 0.31
            grain(wood, [
                (*base, 0.44 - 0.06 * j), (*(base.lerp(mid, 0.52) + UP * 0.33), 0.32),
                (*mid, 0.25), (*joint, 0.16), (*tip, 0.065),
            ], 6, far=3)
            for s in (-1, 1):
                end = tip + side * radius * 0.59 * s
                grain(wood, [(*mid, 0.15), (*(mid.lerp(end, 0.51) - UP * 0.36), 0.078), (*end, 0.033)], 4)
            canopy(leaf, tip, radius, rng)
    for leader in leaders:
        grain(wood, leader, 23, phase=rng.random() * tau, far=6, close=True)
        # Buttress strands reappear higher up, running out at the forks.
        for i in range(4):
            rib = []
            for j, (x, y, z, radius) in enumerate(leader[1:-2]):
                a = tau * i / 4 + 0.18 * j + 0.24 * sin(j * 0.86 + i)
                r = radius * (0.74 if j in (0, len(leader) - 4) else 1.03)
                rib.append((x + cos(a) * r, y, z + sin(a) * r, radius * (0.14 + 0.06 * sin(j + i))))
            grain(wood, rib, 6, 6 if i % 2 else 7, phase=i)
        canopy(leaf, Vector(leader[-1][:3]), 5.2, rng)


def elder(fork):
    name = 'giant_b' if fork else 'giant'
    wood, leaf = pair(name, name + '_crown', (16, 34, 16), 1.33, 2.1)
    wood.ao_distance = 2.6
    rng = Random(819 if fork else 231)
    buttresses(wood, fork)
    if fork:
        arch(wood)
        leaders = [
            [(0, 5, 0, 1.53), (0.31, 6.9, 0, 2.14), (1.64, 8.51, -0.25, 1.74), (2.32, 10.62, -0.7, 1.6),
             (2.74, 12.72, -0.81, 1.39), (3.48, 14.76, -1.15, 1.33), (4.72, 16.91, -1, 1.26),
             (5.21, 19.13, -0.6, 1.19), (5.12, 21.23, -0.33, 1.08), (4.24, 23.62, 0.27, 1.04),
             (4.44, 26.1, 0.77, 0.83), (5.12, 28.42, 0.36, 0.7), (4.62, 30.87, -0.51, 0.58),
             (3.42, 33.25, -0.84, 0.31), (3.81, 35, -1.23, 0.13)],
            [(0, 6.3, 0, 1.61), (-1.15, 7.71, 0.41, 1.84), (-2.47, 9.68, 0.83, 1.52),
             (-3.15, 11.82, 1.63, 1.47), (-3.63, 14.37, 2.12, 1.39), (-3.7, 16.91, 2.11, 1.23),
             (-4.3, 19.08, 1.87, 1.16), (-5.58, 21.45, 1.2, 1.12), (-6.14, 23.44, 0.57, 0.91),
             (-5.79, 25.72, 0.77, 0.74), (-4.97, 27.38, 1.16, 0.61), (-4.38, 29.8, 1.74, 0.36),
             (-4.51, 31.32, 2.31, 0.14)],
        ]
        branches = [
            ([(-3.5, 15, 2, 0.93), (-4.74, 17.1, 1.43, 0.84), (-6.58, 18.42, 0.37, 0.71),
              (-8.51, 19.28, -0.36, 0.64), (-9.86, 20.09, -1.72, 0.5), (-10.75, 21.29, -2.54, 0.32)],
             [(-9, 23.6, 2, 3.9), (-9.7, 22.9, -6.6, 4.8), (-13.6, 22.5, -2.7, 2.5)]),
            ([(4.6, 17.2, -1, 1), (5.86, 19.21, -0.44, 0.83), (7.14, 20.45, 0.78, 0.74),
              (7.39, 21.71, 2.68, 0.61), (8.53, 22.68, 4.12, 0.51), (10.13, 23.46, 4.9, 0.32)],
             [(6, 26, 9.1, 5.2), (12.2, 24.7, 7, 3.4), (12.8, 26, 2.2, 3.6)]),
            ([(-5.4, 21.4, 1.2, 0.83), (-6.32, 23.31, 2.84, 0.69), (-6.45, 24.74, 4.74, 0.61),
              (-7.15, 25.55, 6.4, 0.51), (-8.94, 26.56, 7.48, 0.35)],
             [(-3.2, 28.1, 10, 5.2), (-9.1, 28.7, 10.4, 3.6), (-11.6, 29.2, 6, 3.8)]),
            ([(4.88, 21.5, -0.3, 0.88), (5.17, 23.14, -2.1, 0.74), (4.89, 24.23, -4.31, 0.64),
              (5.23, 25.27, -6.2, 0.57), (6.66, 26.3, -7.86, 0.37)],
             [(2.1, 28.9, -9.1, 5.4), (9.5, 28.3, -6, 4.6), (7.3, 29.7, -12, 2.8)]),
            ([(-6, 23.4, 0.57, 0.77), (-6.14, 25.8, -1.04, 0.68), (-5.13, 27.87, -2.32, 0.61),
              (-4.93, 29.34, -3.79, 0.44), (-3.38, 30.51, -5.2, 0.31)],
             [(-9.8, 30.2, -4, 4.4), (-6.1, 32.2, -8.4, 4.1), (-1.6, 33.5, -6.7, 4.5)]),
            ([(4.6, 26.4, 0.72, 0.78), (5.71, 28.1, 1.46, 0.68), (7.13, 29.63, 1.95, 0.51),
              (8.56, 30.28, 1.64, 0.38), (9.62, 31.17, 0.03, 0.31)],
             [(5.9, 32.7, 5.7, 5.4), (10.9, 32, 2.8, 3.4), (10.3, 33, -2.6, 4.1)]),
        ]
    else:
        leaders = [[
            (0, 4.91, 0.54, 1.6), (0.14, 6.2, 0.27, 2.47), (-0.23, 7.9, 0.21, 2.4),
            (-1.2, 10.1, 0.18, 2.24), (-2.38, 12.1, 0.42, 2.14), (-3.08, 14.2, 1.12, 2.23),
            (-3.31, 16.34, 1.28, 1.95), (-3.14, 18.3, 0.89, 1.86), (-2.42, 20.11, -0.06, 1.69),
            (-1.05, 21.86, -0.73, 1.46), (0.92, 23.71, -1.24, 1.22), (2.16, 25.34, -1.1, 1.05),
            (2.49, 27.21, -0.63, 0.86), (2.1, 28.96, 0.14, 0.71), (0.88, 30.49, 0.26, 0.46),
            (0.43, 31.34, 0.09, 0.23),
        ]]
        branches = [
            ([(-2.39, 12.17, 0.45, 1.48), (-4.1, 14.11, 0.32, 1.29), (-5.83, 15.21, -0.29, 1.13),
              (-7.81, 15.72, -1.41, 0.89), (-9.66, 16.95, -2, 0.69), (-11.12, 18.38, -1.84, 0.42)],
             [(-8.1, 20.8, -6.31, 4.4), (-11.6, 20, 1.2, 4.9), (-13.3, 20.1, -3.3, 3)]),
            ([(-2.83, 15.17, 1.38, 1.44), (-0.98, 16.94, 1.07, 1.21), (1.1, 17.56, 1.14, 1),
              (3.58, 17.77, 1.67, 0.87), (5.52, 18.84, 1.46, 0.72), (7.34, 19.27, 0.53, 0.64),
              (9.11, 19.34, -0.42, 0.52), (10.54, 20.13, -0.82, 0.35)],
             [(8, 22.1, 4.1, 5.4), (10.9, 22.5, -4.62, 4.8), (13.7, 21.6, -0.78, 2.8)]),
            ([(-3.25, 17.34, 1.24, 1.25), (-3.79, 18.98, 2.96, 1.04), (-4.2, 20.27, 5.24, 0.92),
              (-5.74, 21.03, 6.94, 0.69), (-6.04, 22.25, 8.66, 0.49), (-5.33, 23.21, 10.3, 0.32)],
             [(-9.68, 24.5, 7.49, 4.6), (-1, 25.7, 10.4, 5.1), (-6.52, 25.4, 12.21, 2.7)]),
            ([(-2.73, 19, 0.46, 1.18), (-2.66, 20.34, -1.39, 1.1), (-2.16, 21.18, -3.61, 0.96),
              (-0.37, 21.91, -5.07, 0.79), (0.13, 22.95, -7.4, 0.64), (1.51, 23.67, -9.1, 0.36)],
             [(-3.22, 25.69, -8.62, 4.4), (5.73, 24.98, -9.19, 4.7), (0.28, 26, -12.28, 3.2)]),
            ([(-1.32, 21.88, -0.46, 1.09), (-2.72, 23.41, -0.38, 0.97), (-4.83, 24.6, -0.33, 0.78),
              (-6.38, 25.93, -1.24, 0.64), (-8.02, 26.82, -1.38, 0.38)],
             [(-5.23, 29.9, 2.8, 5.7), (-6.1, 29.1, -5.2, 4.96), (-10.98, 27.91, 0.08, 4.53)]),
            ([(1.94, 25, -1.17, 0.91), (3.63, 26.34, -0.87, 0.82), (5.41, 26.76, 0.24, 0.7),
              (7.02, 27.49, 1.35, 0.54), (8.82, 27.84, 1.62, 0.32)],
             [(6.47, 30.6, -2.46, 5.3), (6.23, 30.28, 5.47, 5.1), (10.9, 29.69, 2.2, 4.1)]),
        ]
    boughs(wood, leaf, leaders, branches, rng)
    # The weight tore this limb off along the grain.
    x = 2.68 if fork else -1.93
    grain(wood, [
        (x, 11.7, 0, 1.09), (x + 1.19, 13.42, -0.67, 0.91), (x + 2.45, 14.23, -1.88, 0.69),
        (x + 4.31, 14.5, -2.61, 0.5), (x + 5.96, 15.18, -2.83, 0.39),
    ], 13, split=1.48, far=4)
    grain(wood, [(x + 3.51, 14.39, -2.27, 0.3), (x + 3.84, 15.46, -3, 0.18),
                 (x + 3.72, 16.24, -3, 0.09), (x + 4.16, 17.4, -3.1, 0.035)], 6, 7)
    return wood, leaf
