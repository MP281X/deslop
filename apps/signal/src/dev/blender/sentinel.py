"""CC0. The Falls Sentinel: retaining stone, sluice iron and the water that still finds a way through.

Everything is authored at rest in game axes: x left, y up, z forward, metres. Each mesh follows one bone (`BONES`).
Stones are cut from hulls, worn down as dense voxels, then reduced; moss grows from the same worn surface.
"""

from math import cos, radians, sin, tau
from random import Random

import bmesh
import bpy
from mathutils import Euler, noise
from mathutils import Vector as V
from mathutils.bvhtree import BVHTree

X, Y, Z = V((1, 0, 0)), V((0, 1, 0)), V((0, 0, 1))

PELVIS, BELLY, CHEST, RING, PIN = range(5)
LEFT_ARM, RIGHT_ARM, LEFT_FOREARM, RIGHT_FOREARM, LEFT_HAND, RIGHT_FIST = range(5, 11)
LEFT_THIGH, RIGHT_THIGH, LEFT_SHIN, RIGHT_SHIN, LEFT_FOOT, RIGHT_FOOT = range(11, 17)

BONES = {
    PELVIS: V((0, 2, 0)),
    BELLY: V((0, 2.4, 0)),
    CHEST: V((0, 3, 0)),
    RING: V((-0.95, 3.8, 0)),
    PIN: V((-0.75, 3.65, 0.45)),
    LEFT_ARM: V((1, 3.35, 0)),
    RIGHT_ARM: V((-1.2, 3.55, 0)),
    LEFT_FOREARM: V((1, 2.35, 0)),
    RIGHT_FOREARM: V((-1.2, 2.25, 0)),
    LEFT_HAND: V((1, 1.55, 0)),
    RIGHT_FIST: V((-1.2, 0.45, 0)),
    LEFT_THIGH: V((0.58, 2, 0)),
    RIGHT_THIGH: V((-0.58, 2, 0)),
    LEFT_SHIN: V((0.58, 1.1, 0)),
    RIGHT_SHIN: V((-0.58, 1.1, 0)),
    LEFT_FOOT: V((0.58, 0.26, 0)),
    RIGHT_FOOT: V((-0.58, 0.26, 0)),
}

# The grapple passes through here, along RING_AXIS. Nothing enters the RING_CLEAR radius.
RING_CENTRE = V((-0.95, 4.6, 0))
RING_AXIS = V((sin(radians(22)), 0, cos(radians(22))))
RING_CLEAR = 0.4

COLOURS = {
    'ink': (0.012, 0.014, 0.018),
    'iron': (0.05, 0.055, 0.06),
    'slate': (0.13, 0.165, 0.18),
    'moss': (0.105, 0.125, 0.04),
    'lime': (0.36, 0.34, 0.27),
    'brass': (0.2, 0.125, 0.045),
    'water': (0.06, 0.36, 0.36),
    'bone': (0.5, 0.45, 0.34),
    'gold': (0.95, 0.42, 0.06),
    'fur': (0.03, 0.03, 0.032),
}


def surface(name):
    material = bpy.data.materials.get(name)
    if material is None:
        material = bpy.data.materials.new(name)
        material.diffuse_color = (*COLOURS[name], 1)
    return material


def place(mesh, bone, materials):
    for name in materials:
        mesh.materials.append(surface(name))
    mesh.shade_smooth()
    item = bpy.data.objects.new(f'{bone:02d} {materials[0]}', mesh)
    item['bone'] = bone
    bpy.context.collection.objects.link(item)
    return item


def turned(degrees):
    return Euler([radians(a) for a in degrees], 'XYZ').to_matrix()


# Stone and forged plate


def box(centre, size, turn=(0, 0, 0), top=(1, 1), lean=(0, 0), prow=0, wobble=0.0, seed=0):
    """Corners of a tapered block. `top` scales its upper face, `lean` shifts it, `prow` draws out a cutwater."""
    r = Random(seed).uniform
    turn = turned(turn)
    corners = []
    for y in (-0.5, 0.5):
        sx, sz = top if y > 0 else (1, 1)
        dx, dz = lean if y > 0 else (0, 0)
        plan = [(-0.5, -0.5), (0.5, -0.5), (0.5, 0.5), (-0.5, 0.5)]
        if prow:
            plan += [(0.0, 0.5 + prow)]
        for x, z in plan:
            jitter = V((r(-1, 1), r(-1, 1), r(-1, 1))) * wobble
            point = V((x * sx * size[0] + dx, y * size[1], z * sz * size[2] + dz)) + jitter
            corners.append(V(centre) + turn @ point)
    return corners


def hull(corners, chips=0, bite=0.2, seed=0):
    """The convex body of some corners with a few of its own corners struck off."""
    bm = bmesh.new()
    for corner in corners:
        bm.verts.new(corner)
    done = bmesh.ops.convex_hull(bm, input=list(bm.verts))
    bmesh.ops.delete(bm, geom=[v for v in done['geom_interior'] if isinstance(v, bmesh.types.BMVert)], context='VERTS')
    r = Random(seed)
    middle = sum(corners, V()) / len(corners)
    ridges = [(a + b) / 2 for a, b in zip(corners, corners[1:])]
    for corner in r.sample([*corners, *ridges], chips):
        away = corner - middle
        strike = (away.normalized() + V((r.uniform(-1, 1), r.uniform(-1, 1), r.uniform(-1, 1))) * 0.55).normalized()
        cut = bmesh.ops.bisect_plane(
            bm,
            geom=[*bm.verts, *bm.edges, *bm.faces],
            plane_co=corner - away * bite * r.uniform(0.6, 1.25),
            plane_no=strike,
            clear_outer=True,
        )
        rim = [e for e in cut['geom_cut'] if isinstance(e, bmesh.types.BMEdge)]
        bmesh.ops.holes_fill(bm, edges=rim)
    bmesh.ops.recalc_face_normals(bm, faces=list(bm.faces))
    mesh = bpy.data.meshes.new('hull')
    bm.to_mesh(mesh)
    bm.free()
    item = bpy.data.objects.new('hull', mesh)
    bpy.context.collection.objects.link(item)
    return item


def scar(spot, size, turn):
    """A bite to carve out where something heavy once struck an edge."""
    return hull(box(spot, (size * 1.5, size, size), (35, turn, 40), (0.5, 0.7), wobble=size * 0.12, seed=int(turn)))


def settled(item):
    """Bake the modifiers of a scratch object into a new mesh and drop the object."""
    graph = bpy.context.evaluated_depsgraph_get()
    mesh = bpy.data.meshes.new_from_object(item.evaluated_get(graph))
    discard(item)
    return mesh


def discard(item):
    mesh = item.data
    bpy.data.objects.remove(item)
    bpy.data.meshes.remove(mesh)


def reduced(mesh, count):
    item = bpy.data.objects.new('dense', mesh)
    bpy.context.collection.objects.link(item)
    thin = item.modifiers.new('thin', 'DECIMATE')
    thin.ratio = min(1, count / len(mesh.vertices))
    return settled(item)


def rock(bone, material, bodies, count, carve=(), grain=0.026, voxel=0.024, wear=2, moss=None, seed=0):
    """Union `bodies`, take away `carve`, weather the result and reduce it to about `count` vertices.

    `moss` is (reach, count): how readily it leaves the top faces and what it may cost.
    """
    whole = bodies[0]
    for body in bodies[1:]:
        join = whole.modifiers.new('join', 'BOOLEAN')
        join.operation, join.object, join.solver = 'UNION', body, 'EXACT'
    for body in carve:
        cut = whole.modifiers.new('cut', 'BOOLEAN')
        cut.operation, cut.object, cut.solver = 'DIFFERENCE', body, 'EXACT'
    skin = whole.modifiers.new('skin', 'REMESH')
    skin.mode, skin.voxel_size = 'VOXEL', voxel
    soft = whole.modifiers.new('soft', 'SMOOTH')
    soft.factor, soft.iterations = 0.5, wear
    dense = settled(whole)
    for body in [*bodies[1:], *carve]:
        discard(body)

    drift = V((seed * 3.7, seed * 1.9, seed * 5.3))
    normals = [v.normal.copy() for v in dense.vertices]
    for vertex, normal in zip(dense.vertices, normals):
        q = vertex.co * 1.9 + drift
        # Broad hollows, then shallow beds along the stone's own strata.
        worn = noise.noise(q) + 0.45 * noise.noise(q * 2.3) - 0.35 * abs(noise.noise(V((q.x, q.y * 4.6, q.z))))
        vertex.co += normal * worn * grain
    dense.update()

    if moss:
        reach, cost = moss
        grow(bone, dense, reach, cost, drift)
    return place(reduced(dense, count), bone, [material])


def grow(bone, stone, reach, count, drift):
    """Raise the damp part of a stone into a thick mat with a rounded rim."""
    bm = bmesh.new()
    bm.from_mesh(stone)
    top = max(v.co.y for v in bm.verts)
    lift = {}
    for vertex in bm.verts:
        q = vertex.co
        clump = noise.noise(q * 2.4 + drift)
        runnel = noise.noise(V((q.x * 5, q.y * 0.9, q.z * 5)) + drift)
        damp = vertex.normal.y - 0.75 + reach + clump * 0.75 + runnel * 0.75 - (top - q.y) * 0.9
        lift[vertex] = min(0.06, damp * 0.16) + 0.015 * noise.noise(q * 6)
    bmesh.ops.delete(bm, geom=[v for v, height in lift.items() if height < 0], context='VERTS')
    for vertex, height in lift.items():
        if height >= 0:
            vertex.co += vertex.normal * height - Y * height * 0.5
    # Crumbs too small to read only cost vertices.
    left = set(bm.verts)
    while left:
        island, queue = [], [left.pop()]
        while queue:
            vertex = queue.pop()
            island.append(vertex)
            around = {edge.other_vert(vertex) for edge in vertex.link_edges} & left
            left -= around
            queue.extend(around)
        if len(island) < 160:
            bmesh.ops.delete(bm, geom=island, context='VERTS')
    mesh = bpy.data.meshes.new('moss')
    bm.to_mesh(mesh)
    bm.free()
    mat = bpy.data.objects.new('moss', mesh)
    bpy.context.collection.objects.link(mat)
    deep = mat.modifiers.new('deep', 'SOLIDIFY')
    deep.thickness = 0.075
    skin = mat.modifiers.new('skin', 'REMESH')
    skin.mode, skin.voxel_size = 'VOXEL', 0.026
    soft = mat.modifiers.new('soft', 'SMOOTH')
    soft.factor, soft.iterations = 0.5, 4
    thick = settled(mat)

    # What the stone hides is never drawn.
    bm = bmesh.new()
    bm.from_mesh(thick)
    bpy.data.meshes.remove(thick)
    tree = BVHTree.FromPolygons([v.co for v in stone.vertices], [f.vertices for f in stone.polygons])
    buried = []
    for vertex in bm.verts:
        near, normal, _, _ = tree.find_nearest(vertex.co)
        if (vertex.co - near).dot(normal) < -0.03:
            buried.append(vertex)
    bmesh.ops.delete(bm, geom=buried, context='VERTS')
    mesh = bpy.data.meshes.new('moss')
    bm.to_mesh(mesh)
    bm.free()
    place(reduced(mesh, count), bone, ['moss'])


# Bars, drums, strands and water


def flowed(points, steps):
    """Catmull-Rom through points of any width."""
    out = []
    for i in range(len(points) - 1):
        a, b, c, d = (points[max(0, min(len(points) - 1, i + k))] for k in (-1, 0, 1, 2))
        for s in range(steps):
            t = s / steps
            out.append(
                [
                    0.5 * (2 * q + (r - p) * t + (2 * p - 5 * q + 4 * r - s_) * t * t + (3 * q - p - 3 * r + s_) * t**3)
                    for p, q, r, s_ in zip(a, b, c, d)
                ]
            )
    return [*out, list(points[-1])]


def bar(bone, material, path, sides=8, square=0.38, steps=1, up=Z, bevel=0.03, hammer=0.0):
    """Sweep a rounded section along (x, y, z, half width, half depth). Depth lies along `up`."""
    path = flowed(path, steps) if steps > 1 else [list(p) for p in path]
    spots = [V(p[:3]) for p in path]
    first, last = path[0], path[-1]
    into, back = (spots[1] - spots[0]).normalized(), (spots[-2] - spots[-1]).normalized()

    def eased(p, d):
        shrink = [max(p[3] - bevel, p[3] * 0.45), max(p[4] - bevel, p[4] * 0.45)]
        return [*p[:3], *shrink], [*(V(p[:3]) + d * bevel), p[3], p[4]]

    if bevel:
        path = [*eased(first, into), *path[1:-1], *reversed(eased(last, back))]
        spots = [V(p[:3]) for p in path]
    bm = bmesh.new()
    rings = []
    for i, (p, spot) in enumerate(zip(path, spots)):
        along = (spots[min(i + 1, len(spots) - 1)] - spots[max(i - 1, 0)]).normalized()
        side = along.cross(up).normalized()
        up = side.cross(along).normalized()
        ring = []
        for j in range(sides):
            a = tau * (j + 0.5) / sides
            c, s = cos(a), sin(a)
            q = side * p[3] * abs(c) ** square * (1 if c > 0 else -1) + up * p[4] * abs(s) ** square * (
                1 if s > 0 else -1
            )
            q += spot
            ring.append(bm.verts.new(q + noise.noise_vector(q * 4) * hammer))
        rings.append(ring)
    for a, b in zip(rings, rings[1:]):
        for j in range(sides):
            k = (j + 1) % sides
            bm.faces.new((a[j], a[k], b[k], b[j]))
    bm.faces.new(rings[0])
    bm.faces.new(rings[-1])
    return closed(bm, bone, [material])


def closed(bm, bone, materials):
    bmesh.ops.recalc_face_normals(bm, faces=list(bm.faces))
    mesh = bpy.data.meshes.new('forged')
    bm.to_mesh(mesh)
    bm.free()
    return place(mesh, bone, materials)


def drum(bone, material, start, along, profile, sides=14, hammer=0.0):
    """Turn a (distance, radius) profile about an axis."""
    start, along = V(start), V(along).normalized()
    path = [(*(start + along * d), w, w) for d, w in profile]
    return bar(bone, material, path, sides, 1, up=Y if abs(along.y) < 0.9 else Z, bevel=0, hammer=hammer)


def hinge(bone, centre, half, radius, sides=12):
    """An iron barrel across x with a bronze boss at each end."""
    x, y, z = centre
    drum(
        bone,
        'iron',
        (x - half, y, z),
        X,
        [(0, radius * 0.86), (0.04, radius), (2 * half - 0.04, radius), (2 * half, radius * 0.86)],
        sides,
    )
    for s in (-1, 1):
        drum(
            bone,
            'brass',
            (x + s * (half - 0.03), y, z),
            X * s,
            [(0, radius * 0.66), (0.075, radius * 0.6), (0.11, radius * 0.28)],
            8,
        )


def curtain(bone, material, path, wide, turn=0.0, thick=0.03, torn=0.45, seed=0):
    """A sheet let down along a path, ridged and torn along its lower edge: falling water or hanging moss."""
    r = Random(seed).uniform
    turn = turned((0, turn, 0))
    line = [V(p) for p in flowed(path, 3)]
    columns, rows = 5, 5 if material == 'water' else 4
    front, back = [], []
    for j in range(columns):
        u = j / (columns - 1) * 2 - 1
        reach = 1 - torn * r(0, 1)
        ridge = thick * (1 - 0.6 * u * u) * (1.25 if j % 2 else 0.8)
        for i in range(rows):
            at = i / (rows - 1) * reach * (len(line) - 1)
            step = min(int(at), len(line) - 2)
            t = at / (len(line) - 1)
            spot = line[step].lerp(line[step + 1], at - step)
            spot = spot + turn @ X * (u * wide * 0.5 * (0.8 + 0.7 * t - 1.1 * t * t) + r(-0.03, 0.03) * wide)
            full = ridge * r(0.8, 1.2) * (1 if i < rows - 1 else 0.2)
            front.append(spot + turn @ Z * full)
            back.append(spot - turn @ Z * full * 0.6)
    bm = bmesh.new()
    front, back = [bm.verts.new(q) for q in front], [bm.verts.new(q) for q in back]
    rim = [j * rows for j in range(columns)] + [(columns - 1) * rows + i for i in range(1, rows)]
    rim += [j * rows + rows - 1 for j in range(columns - 2, -1, -1)] + list(range(rows - 2, 0, -1))
    for j in range(columns - 1):
        for i in range(rows - 1):
            a = j * rows + i
            for side in (front, back):
                bm.faces.new((side[a], side[a + 1], side[a + rows + 1], side[a + rows]))
    for a, b in zip(rim, [*rim[1:], rim[0]]):
        bm.faces.new((front[a], front[b], back[b], back[a]))
    return closed(bm, bone, [material])


def cramp(bone, centre, turn, long=0.3, wide=0.1, material='brass'):
    """A dovetail cramp let into two stones across their joint."""
    turn = turned(turn)
    bm = bmesh.new()
    plan = [(-0.5, 0.5), (0, 0.2), (0.5, 0.5), (0.5, -0.5), (0, -0.2), (-0.5, -0.5)]
    layers = []
    for z, inset in ((-0.05, 1), (0.015, 1), (0.03, 0.8)):
        layers.append(
            [bm.verts.new(V(centre) + turn @ V((x * long * inset, y * wide * 2 * inset, z))) for x, y in plan]
        )
    for a, b in zip(layers, layers[1:]):
        for j in range(6):
            k = (j + 1) % 6
            bm.faces.new((a[j], a[k], b[k], b[j]))
    for layer in (layers[0], layers[-1]):
        bm.faces.new((layer[0], layer[1], layer[4], layer[5]))
        bm.faces.new((layer[1], layer[2], layer[3], layer[4]))
    return closed(bm, bone, [material])


# The body


def legs():
    for s, thigh, shin, foot in ((1, LEFT_THIGH, LEFT_SHIN, LEFT_FOOT), (-1, RIGHT_THIGH, RIGHT_SHIN, RIGHT_FOOT)):
        heavy = s < 0
        x = s * 0.6
        # A bridge pier each: footing, two courses with a cutwater, a drum. The loaded side is thicker.
        sole = hull(
            box((s * 0.61, 0.165, 0.14), (0.8, 0.3, 1.2), (0, s * 5, 0), (0.9, 0.84), (0, -0.06), 0.14, 0.03, 3 + s),
            5,
            0.13,
            11 + s,
        )
        instep = hull(
            box((s * 0.6, 0.33, 0.04), (0.66, 0.26, 0.9), (-9, s * 4, 0), (0.84, 0.72), (0, -0.08), 0.2, 0.02, 5 + s),
            3,
            0.12,
            s + 4,
        )
        rock(foot, 'slate', [sole, instep], 160, moss=(0.05, 32), seed=20 + s)

        wide = 0.78 if heavy else 0.68
        lower = hull(
            box((x, 0.61, -0.04), (wide, 0.42, 0.72), (2, s * 3, s * 2), (0.92, 0.92), (0, 0), 0.42, 0.02, 7 + s),
            4,
            0.13,
            31 + s,
        )
        upper = hull(
            box(
                (x, 1.03, -0.02),
                (wide * 0.94, 0.44, 0.62),
                (7, -s * 5, -s * 3),
                (0.86, 0.72),
                (0, 0.1),
                0.5,
                0.02,
                s + 9,
            ),
            4,
            0.14,
            35 + s,
        )
        rock(shin, 'slate', [lower], 85, seed=30 + s)
        rock(shin, 'lime' if heavy else 'slate', [upper], 95, moss=(0.05, 35) if heavy else None, seed=33 + s)
        drum(shin, 'ink', (x, 0.2, 0), Y, [(0, 0.16), (0.3, 0.22), (0.85, 0.2), (0.95, 0.1)], 8)
        hinge(shin, (x, 1.13, -0.2), wide * 0.48, 0.17, 12)

        block = hull(
            box((x + s * 0.05, 1.7, 0.0), (0.66, 0.78, 0.76), (-5, 0, s * -3), (1.12, 1.1), (s * 0.03, 0), 0, 0.04, s),
            6,
            0.18,
            41 + s,
        )
        rock(thigh, 'lime', [block], 120, moss=(0.05, 35), seed=40 + s)
        drum(thigh, 'ink', (x, 1.1, -0.03), Y, [(0, 0.12), (0.1, 0.22), (0.8, 0.24), (0.9, 0.12)], 8)
        if heavy:
            strap = hoop((x - 0.05, 1.56, 0), 0.4, 0.45, 0.025, 0.07, tilt=-5)
            bar(thigh, 'iron', strap, sides=6, up=Y, bevel=0, hammer=0.012)


def hoop(centre, wide, deep, thick, tall, tilt=0.0, start=0.0, sweep=360.0, count=12):
    """Path of a strap bent round a block with softly square corners."""
    turn = turned((0, 0, tilt))
    path = []
    for i in range(count + 1):
        a = radians(start + sweep * i / count)
        c, s = cos(a), sin(a)
        q = V((abs(c) ** 0.55 * (1 if c > 0 else -1) * wide, 0, abs(s) ** 0.55 * (1 if s > 0 else -1) * deep))
        path.append((*(V(centre) + turn @ q), thick, tall))
    return path


def trunk():
    # Hips: a keystone wedged between the legs, still pinned to both.
    key = hull(
        box((0, 1.99, 0.04), (0.4, 0.76, 0.62), (3, 0, 2), (3.1, 1.5), (0, 0), 0, 0.04, 4),
        6,
        0.12,
        3,
    )
    rock(PELVIS, 'lime', [key], 170, [scar((0.5, 2.36, 0.45), 0.2, 15)], moss=(0.1, 60), seed=1)
    drum(PELVIS, 'ink', (-0.8, 1.98, -0.05), X, [(0, 0.1), (0.05, 0.2), (1.55, 0.2), (1.6, 0.1)], 10)

    # Waist: two worn discs that never quite touch.
    drum(BELLY, 'ink', (0, 2.2, -0.02), Y, [(0, 0.1), (0.05, 0.17), (0.5, 0.15), (0.9, 0.2), (1.0, 0.1)], 8)
    low = hull(box((-0.05, 2.54, 0.0), (0.84, 0.2, 0.7), (3, 12, -6), (0.92, 0.92), wobble=0.04, seed=8), 5, 0.17, 5)
    high = hull(box((0.05, 2.8, 0.02), (0.68, 0.18, 0.62), (-4, -14, 6), (1.1, 1.1), wobble=0.04, seed=9), 5, 0.17, 6)
    rock(BELLY, 'slate', [low], 90, seed=2)
    rock(BELLY, 'lime', [high], 80, seed=3)

    # Chest: retaining blocks round a dark hollow, leaning together under the bearing.
    rock(CHEST, 'ink', [hull(box((-0.1, 3.36, -0.04), (0.7, 0.72, 0.6), top=(1.7, 1.1)))], 40, grain=0, voxel=0.06)
    left = hull(
        box((0.5, 3.33, 0.05), (0.52, 0.78, 0.78), (9, -8, -7), (1.6, 1.35), (0.08, 0.02), 0, 0.05, 21), 6, 0.16, 7
    )
    course = hull(box((-0.45, 3.52, 0.1), (0.9, 0.42, 1.0), (8, 5, 5), (1.1, 1.05), wobble=0.05, seed=22), 6, 0.14, 8)
    footing = hull(
        box((-0.36, 3.12, 0.06), (0.56, 0.32, 0.8), (6, -6, 8), (1.3, 1.15), wobble=0.04, seed=26), 5, 0.14, 16
    )
    rock(CHEST, 'lime', [left], 180, [scar((0.98, 3.2, 0.5), 0.2, 50)], seed=4)
    rock(CHEST, 'lime', [course], 140, [scar((-0.2, 3.72, 0.66), 0.17, -30)], seed=5)
    rock(CHEST, 'slate', [footing], 100, seed=25)
    back = hull(box((0.1, 3.84, -0.14), (1.52, 0.38, 0.95), (8, 3, -11), (0.85, 0.8), wobble=0.05, seed=23), 6, 0.14, 9)
    rock(CHEST, 'slate', [back], 120, moss=(0.3, 85), seed=6)
    cap = hull(box((1.06, 3.56, -0.02), (0.66, 0.42, 0.9), (0, 5, -22), (0.72, 0.8), wobble=0.05, seed=24), 5, 0.18, 10)
    rock(CHEST, 'lime', [cap], 100, moss=(0.25, 50), seed=7)
    # An open gutter down the spine, the course it once served.
    chute = hull(box((0.1, 3.6, -0.6), (0.6, 1.0, 0.4), (-14, 0, 5), (1.25, 0.9), wobble=0.04, seed=25), 5, 0.14, 11)
    trough = hull(box((0.1, 3.6, -0.84), (0.3, 1.6, 0.42), (-14, 0, 5), (1.2, 1)))
    rock(CHEST, 'lime', [chute], 120, [trough], seed=8)


def head():
    # A keystone fallen forward and away from the load, worn through by its own spring.
    lean = (17, 6, -9)
    centre = V((0.2, 3.98, 0.5))
    stone = hull(box(centre, (0.36, 0.8, 0.46), lean, (1.7, 1.35), (0, -0.04), 0.12, 0.03, 51), 5, 0.14, 21)
    turn = turned(lean)
    slot = hull(
        [
            centre + turn @ V(q)
            for z in (0.02, 0.6)
            for q in ((0.05, 0.27, z), (0.12, 0.1, z), (0.075, -0.6, z), (-0.05, -0.6, z), (-0.055, 0.02, z))
        ]
    )
    rock(CHEST, 'lime', [stone], 230, [slot], voxel=0.018, moss=(0.2, 65), seed=13)
    throat = [(0, 0.1), (0.05, 0.14), (0.5, 0.13), (0.66, 0.04)]
    drum(CHEST, 'ink', centre + turn @ V((0.03, -0.42, 0.04)), turn @ Y, throat, 8)
    drum(CHEST, 'gold', centre + turn @ V((0.045, 0.06, 0.13)), turn @ Z, [(0, 0.042), (0.04, 0.036), (0.06, 0.016)], 8)
    drum(CHEST, 'ink', (0.13, 3.5, 0.1), V((0.1, 0.7, 0.6)), [(0, 0.2), (0.1, 0.26), (0.5, 0.2), (0.6, 0.1)], 8)


def shoulder():
    # The bearing: a corbel, a bed, and the springing of an arch that has gone.
    low = hull(
        box((-1.27, 3.58, 0.0), (1.06, 0.52, 1.24), (0, 4, 4), (1.24, 1.14), (-0.06, 0), 0, 0.05, 31), 6, 0.13, 12
    )
    rock(CHEST, 'slate', [low], 130, moss=(0.05, 40), seed=9)
    bed = hull(
        box((-1.74, 4.05, -0.02), (0.98, 0.54, 1.5), (0, 3, -4), (0.95, 0.95), (-0.03, 0), 0, 0.05, 32), 5, 0.13, 13
    )
    rock(CHEST, 'lime', [bed], 150, [scar((-1.95, 3.82, 0.76), 0.24, 20)], moss=(0.1, 65), seed=10)
    first = hull(
        box((-1.9, 4.44, -0.04), (0.72, 0.32, 1.24), (0, 3, 10), (0.95, 0.95), (0, 0), 0, 0.03, 33), 4, 0.13, 14
    )
    second = hull(
        box((-2.08, 4.67, -0.1), (0.68, 0.34, 1.0), (0, -2, 15), (0.9, 0.85), (0, 0), 0, 0.04, 34), 6, 0.17, 15
    )
    rock(CHEST, 'lime', [first], 85, seed=11)
    rock(CHEST, 'slate', [second], 85, moss=(0.2, 45), seed=12)
    drum(CHEST, 'iron', (-1.9, 4.4, -0.05), V((-0.45, 1, 0)), [(0, 0.09), (0.36, 0.09)], 8)
    cramp(CHEST, (-1.76, 4.26, 0.65), (0, 0, 98), 0.36, 0.08)

    # Its ring, bolted into the bed. The strap runs over the front to an eye, and only the pin holds that.
    turn = turned((0, 22, 0))
    bm = bmesh.new()
    rings = []
    around = 27
    for i in range(around):
        a = tau * i / around
        out = V((cos(a), sin(a), 0))
        foot = max(0, -sin(a)) ** 2
        worn = 0.035 * noise.noise(out * 2.6 + V((3, 1, 7)))
        inner = RING_CLEAR + 0.012
        outer = 0.6 + 0.06 * foot + worn
        deep = 0.12 + 0.07 * foot + worn
        plan = [
            (inner, -deep * 0.55),
            (inner, deep * 0.55),
            (inner + 0.04, deep),
            (outer - 0.05, deep),
            (outer, deep * 0.6),
            (outer, -deep * 0.6),
            (outer - 0.05, -deep),
            (inner + 0.04, -deep),
        ]
        rings.append([bm.verts.new(RING_CENTRE + turn @ (out * d + Z * z)) for d, z in plan])
    for i, a in enumerate(rings):
        b = rings[(i + 1) % around]
        for j in range(8):
            k = (j + 1) % 8
            bm.faces.new((a[j], a[k], b[k], b[j])).material_index = int(j in (0, 1, 7))
    closed(bm, RING, ['iron', 'brass'])

    # One torn lug where the load's hanger went, and a collar where somebody once mended the ring.
    out = turn @ V((cos(radians(38)), sin(radians(38)), 0))
    root, tip = RING_CENTRE + out * 0.55, RING_CENTRE + out * 0.72 + Y * 0.02
    bar(RING, 'iron', [(*root, 0.12, 0.1), (*tip, 0.075, 0.07)], up=turn @ Z, bevel=0.025, hammer=0.03)
    collar = [RING_CENTRE + turn @ V((cos(radians(a)), sin(radians(a)), 0)) * 0.515 for a in (152, 163, 174)]
    bar(RING, 'brass', [(*q, 0.1, 0.155) for q in collar], up=turn @ Z, bevel=0.02, hammer=0.01)

    saddle = hull(
        box((-0.95, 3.94, 0), (0.62, 0.3, 0.72), (0, 22, 0), (0.72, 0.72), wobble=0.015, seed=54), 3, 0.12, 22
    )
    rock(RING, 'iron', [saddle], 60, grain=0.012, seed=14)
    strap = [
        (-0.93, 4.06, 0.2, 0.13, 0.05),
        (-0.9, 4.04, 0.46, 0.13, 0.045),
        (-0.84, 3.93, 0.68, 0.12, 0.04),
        (-0.77, 3.76, 0.75, 0.13, 0.04),
        (-0.74, 3.55, 0.74, 0.15, 0.045),
        (-0.72, 3.42, 0.72, 0.08, 0.04),
    ]
    bar(RING, 'iron', strap, up=Y, bevel=0.02, hammer=0.012)

    # The broken pin: a bronze bolt driven aslant, its head sheared.
    drive = V((-0.16, 0.12, 1)).normalized()
    start = BONES[PIN] - drive * 0.1
    drum(PIN, 'brass', start, drive, [(0, 0.05), (0.03, 0.07), (0.62, 0.07), (0.68, 0.05)], 10, 0.012)
    drum(PIN, 'brass', start + drive * 0.42, drive, [(0, 0.1), (0.02, 0.13), (0.07, 0.13), (0.1, 0.1)], 10)


def right_arm():
    bone = RIGHT_ARM
    drum(bone, 'ink', (-1.26, 3.55, 0), V((-0.12, -1, 0)), [(0, 0.12), (0.06, 0.24), (1.2, 0.2), (1.3, 0.1)], 8)
    high = hull(
        box((-1.38, 3.04, 0.0), (0.76, 0.52, 0.84), (3, -6, -5), (1.1, 1.08), wobble=0.04, seed=61), 6, 0.15, 23
    )
    deep = hull(box((-1.4, 2.61, 0.02), (0.6, 0.32, 0.68), (-3, 8, 3), (1.05, 1.05), wobble=0.04, seed=62), 5, 0.15, 24)
    rock(bone, 'lime', [high], 115, moss=(0.05, 40), seed=15)
    rock(bone, 'slate', [deep], 90, seed=16)
    bar(bone, 'iron', hoop((-1.39, 2.79, 0.0), 0.38, 0.42, 0.03, 0.055, tilt=4), sides=6, up=Y, bevel=0, hammer=0.012)

    # The forearm is sluice gear: jointed rails either side of a bronze screw, daylight between.
    bone = RIGHT_FOREARM

    def core(y):
        return -1.46 - (2.25 - y) * 0.12

    hinge(bone, (-1.45, 2.25, 0), 0.38, 0.24)
    knots = [(2.28, 0.0, 0.27), (1.7, 0.05, 0.3), (1.16, 0.09, 0.33), (0.6, 0.12, 0.35)]
    for (y, z, w), (y2, z2, w2) in zip(knots, knots[1:]):
        for s in (-1, 1):
            path = [
                (core(y) + s * w * 0.86, y + 0.05, z, 0.05, 0.11),
                (core(y) + s * (w + 0.05), (y * 2 + y2) / 3, z - 0.03, 0.06, 0.17),
                (core(y2) + s * (w2 + 0.03), (y + y2 * 2) / 3, z2 + 0.01, 0.055, 0.15),
                (core(y2) + s * w2 * 0.88, y2 - 0.02, z2, 0.05, 0.11),
            ]
            bar(bone, 'iron', path, up=Z, bevel=0.03, hammer=0.015)
    screw = V((core(0.6) - core(2.1), -1.5, 0.1))
    drum(bone, 'brass', (core(2.1), 2.1, 0.02), screw, [(0, 0.06), (0.04, 0.085), (1.5, 0.085), (1.55, 0.06)], 10)
    for y, z, w in knots[1:3]:
        c = core(y)
        cuff = hull(
            box((c, y, z), (w * 2 + 0.2, 0.15, 0.46), (0, 0, 6), (0.92, 0.9), (0, 0), 0.14, 0.015, 63), 3, 0.1, 25
        )
        rock(bone, 'iron', [cuff], 60, grain=0.012, seed=17)
        for s in (-1, 1):
            boss = (c + s * (w + 0.08), y + s * 0.03, z)
            drum(bone, 'brass', boss, X * s, [(0, 0.09), (0.05, 0.085), (0.075, 0.03)], 8)
    # Ridged lames, each hung from the joint above and overriding the next.
    for y, w, tilt, seed in ((1.95, 0.36, -3, 1), (1.42, 0.42, 4, 2), (0.88, 0.5, -2, 3)):
        spot = (core(y) + 0.02 * tilt / 3, y, 0.29 + (2.25 - y) * 0.05)
        lame = box(spot, (w, 0.5, 0.09), (-11, 0, tilt), (0.8, 1), (0, 0), 1.0, 0.02, 80 + seed)
        rock(bone, 'iron', [hull(lame, 4, 0.13, 80 + seed)], 70, grain=0.015, seed=80 + seed)

    # The fist: one river stone held by iron fingers.
    bone = RIGHT_FIST
    palm = hull(
        box((-1.67, 0.38, 0.06), (0.68, 0.64, 0.7), (4, -5, 2), (1.12, 1.06), wobble=0.06, seed=64), 9, 0.17, 26
    )
    rock(bone, 'slate', [palm], 140, moss=(0.05, 50), seed=18)
    cuff = hull(
        box((-1.65, 0.66, 0.1), (0.96, 0.2, 0.74), (6, 0, -4), (0.84, 0.82), (0, 0), 0.14, 0.02, 65), 5, 0.1, 27
    )
    rock(bone, 'iron', [cuff], 100, grain=0.012, seed=19)
    for x, reach, long in ((-1.93, 0.0, 0.5), (-1.66, 0.07, 0.54), (-1.39, 0.02, 0.47)):
        knuckle = V((x, long, 0.6 + reach))
        near = [(x, 0.64, 0.36, 0.075, 0.08), (x, long + 0.09, 0.5 + reach, 0.095, 0.085), (*knuckle, 0.085, 0.075)]
        claw = [
            (x, long + 0.03, 0.58 + reach, 0.075, 0.07),
            (x + 0.01, long * 0.55, 0.645 + reach, 0.085, 0.075),
            (x + 0.02, 0.12, 0.57 + reach, 0.065, 0.06),
            (x + 0.03, 0.02, 0.45 + reach, 0.03, 0.028),
        ]
        bar(bone, 'iron', near, up=Y, bevel=0.025, hammer=0.012)
        bar(bone, 'iron', claw, up=Z, bevel=0.02, hammer=0.012)


def left_arm():
    bone = LEFT_ARM
    drum(bone, 'ink', (1.02, 3.4, 0), V((0.06, -1, 0)), [(0, 0.1), (0.06, 0.18), (0.95, 0.13), (1.0, 0.08)], 8)
    stone = hull(box((1.13, 2.87, 0), (0.42, 0.66, 0.52), (3, 10, 4), (1.15, 1.1), wobble=0.04, seed=71), 5, 0.17, 28)
    rock(bone, 'slate', [stone], 95, moss=(0.0, 30), seed=21)

    # A length of conduit for a forearm, split at the wrist.
    bone = LEFT_FOREARM
    hinge(bone, (1.1, 2.35, 0), 0.23, 0.15, 10)
    drum(
        bone,
        'brass',
        (1.1, 2.3, 0),
        V((0.05, -1, 0.05)),
        [
            (0, 0.1),
            (0.08, 0.13),
            (0.1, 0.19),
            (0.17, 0.19),
            (0.19, 0.14),
            (0.52, 0.155),
            (0.54, 0.22),
            (0.62, 0.22),
            (0.65, 0.17),
            (0.74, 0.18),
        ],
        12,
        0.014,
    )
    bar(
        bone,
        'iron',
        [(1.27, 2.3, -0.02, 0.05, 0.08), (1.35, 1.98, 0, 0.045, 0.09), (1.33, 1.62, 0.03, 0.05, 0.07)],
        8,
        0.5,
        2,
        hammer=0.012,
    )

    bone = LEFT_HAND
    palm = hull(box((1.15, 1.43, 0.05), (0.22, 0.3, 0.36), (-4, 12, 3), (1.1, 0.9), wobble=0.02, seed=72), 3, 0.15, 29)
    rock(bone, 'slate', [palm], 60, seed=22)
    for z, long, out in ((-0.1, 0.34, 0.03), (0.05, 0.42, 0.05), (0.2, 0.37, 0.04)):
        path = [
            (1.17, 1.42, z, 0.055, 0.05),
            (1.2 + out, 1.42 - long * 0.42, z * 1.15 + 0.02, 0.06, 0.055),
            (1.14 + out, 1.42 - long, z * 1.2 + 0.04, 0.03, 0.028),
        ]
        bar(bone, 'iron', path, 6, 0.7, 2, bevel=0.015)
    thumb = [(1.1, 1.46, 0.2, 0.05, 0.05), (1.02, 1.3, 0.32, 0.055, 0.05), (1.02, 1.16, 0.33, 0.028, 0.026)]
    bar(bone, 'iron', thumb, 6, 0.7, 2, bevel=0.015)


def growth():
    for seed, (bone, (x, y, z), long, wide, turn) in enumerate(
        (
            (CHEST, (-2.1, 3.86, 0.2), 0.55, 0.62, 80),
            (CHEST, (-1.68, 3.84, 0.68), 0.3, 0.4, 0),
            (CHEST, (-1.7, 3.86, -0.7), 0.62, 0.6, 5),
            (CHEST, (1.34, 3.46, -0.05), 0.42, 0.5, 80),
            (CHEST, (0.62, 3.72, -0.6), 0.5, 0.42, 0),
            (PELVIS, (0.38, 2.36, 0.47), 0.5, 0.34, 8),
            (PELVIS, (-0.15, 1.95, -0.42), 0.5, 0.42, 0),
        )
    ):
        root = V((x, y + 0.03, z)) - turned((0, turn, 0)) @ Z * 0.16 * (1 if z > -0.4 else -1)
        path = [(*root,), (x, y - 0.04, z), (x, y - long * 0.5, z), (x, y - long, z)]
        curtain(bone, 'moss', path, wide, turn, 0.055, 0.6, seed)


def water():
    # One spring: out of the head, between the blocks, over the hips. Then the gutter, the bearing, the split pipe.
    for seed, (bone, wide, path) in enumerate(
        (
            (CHEST, 0.15, [(0.05, 3.62, 0.42), (0.05, 3.4, 0.5), (0.03, 3.15, 0.47), (0.03, 2.78, 0.42)]),
            (BELLY, 0.24, [(0.04, 2.9, 0.33), (0.05, 2.79, 0.37), (0.0, 2.62, 0.38), (-0.03, 2.3, 0.38)]),
            (
                PELVIS,
                0.34,
                [(-0.03, 2.42, 0.24), (-0.04, 2.4, 0.585), (-0.02, 1.9, 0.48), (0, 1.6, 0.42), (0, 1.2, 0.4)],
            ),
            (
                CHEST,
                0.34,
                [(0.15, 4.0, -0.36), (0.14, 3.92, -0.62), (0.1, 3.5, -0.66), (0.08, 3.1, -0.58), (0.07, 2.55, -0.55)],
            ),
            (CHEST, 0.26, [(-1.24, 3.84, 0.5), (-1.24, 3.79, 0.74), (-1.24, 3.5, 0.75), (-1.25, 2.95, 0.75)]),
            (LEFT_FOREARM, 0.13, [(1.12, 1.62, 0.12), (1.11, 1.52, 0.21), (1.12, 1.2, 0.25), (1.11, 0.85, 0.26)]),
        )
    ):
        curtain(bone, 'water', path, wide, thick=0.022, torn=0.4, seed=seed + 20)


def sculpt():
    legs()
    trunk()
    head()
    shoulder()
    right_arm()
    left_arm()
    growth()
    water()
