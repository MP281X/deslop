"""CC0. Alpine Stalker: a ridge predator grown around black stone fins.

`sculpt()` leaves one closed-shell mesh object per bone, authored at rest in the
game's metres: x left, y up, z forward. Flesh is a field of blended muscles,
stone and fur are lofted by hand on top of it.
"""

import random
from math import cos, pi, sin, tau

import bmesh
import bpy
import numpy as np

BONES = ('pelvis', 'belly', 'chest', 'fan', 'head',
         'upper.l', 'upper.r', 'fore.l', 'fore.r', 'paw.l', 'paw.r',
         'thigh.l', 'thigh.r', 'shin.l', 'shin.r', 'hock.l', 'hock.r', 'rear.l', 'rear.r')
PARENT = (None, 0, 1, 2, 2, 2, 2, 5, 6, 7, 8, 0, 0, 11, 12, 13, 14, 15, 16)
FLESH = (0, 1, 2, *range(4, 19))
MATERIALS = ('ink', 'iron', 'slate', 'moss', 'lime', 'brass', 'water', 'bone', 'gold', 'fur')


def V(*p):
    return np.array(p, float)


def unit(v):
    return v / np.maximum(np.linalg.norm(v, axis=-1, keepdims=True), 1e-9)


# --- Fields. Negative inside, metres outside.

def limb(a, b, ra, rb):
    a, b = V(*a), V(*b)
    axis = b - a

    def field(p):
        t = np.clip((p - a) @ axis / (axis @ axis), 0, 1)
        return np.linalg.norm(p - a - t[:, None] * axis, axis=1) - ra - (rb - ra) * t * t * (3 - 2 * t)
    return field


def mass(c, r, pitch=0):
    c, r = V(*c), V(*r)
    s, k = sin(pitch), cos(pitch)

    def field(p):
        q = p - c
        q = np.stack([q[:, 0], q[:, 1] * k - q[:, 2] * s, q[:, 1] * s + q[:, 2] * k], 1)
        near = np.linalg.norm(q / r, axis=1)
        return near * (near - 1) / np.maximum(np.linalg.norm(q / r / r, axis=1), 1e-6)
    return field


def merge(a, b, k):
    h = np.maximum(k - np.abs(a - b), 0) / k
    return np.minimum(a, b) - h * h * h * k / 6


def carve(a, b, k):
    return -merge(-a, b, k)


def grain(p, scale, seed):
    """Smooth value noise, stretched by `scale` so that it combs with the coat."""
    q = p * V(*scale) + seed * 17.31
    i = np.floor(q)
    f = q - i
    f = f * f * (3 - 2 * f)
    total = 0
    for x in (0, 1):
        for y in (0, 1):
            for z in (0, 1):
                n = np.sin((i[:, 0] + x) * 127.1 + (i[:, 1] + y) * 311.7 + (i[:, 2] + z) * 74.7) * 43758.5453
                total = total + (n - np.floor(n)) * np.prod(np.where(V(x, y, z) > 0, f, 1 - f), 1)
    return total * 2 - 1


def side(s):
    """Muscles of one side; s is 1 on the left."""
    def x(px, y, z):
        return (px * s, y, z)
    toes = [limb(x(.46 + d, .11, 1.22), x(.465 + d * 1.75, .065, 1.43 - abs(d) * .7), .066, .058)
            for d in (-.085, -.028, .03, .088)]
    rear = [limb(x(.42 + d, .1, -.98), x(.425 + d * 1.6, .06, -.79 - abs(d) * .7), .058, .05)
            for d in (-.066, 0, .066)]
    return {
        5: [mass(x(.33, 1.2, .7), (.17, .37, .27), -.35), limb(x(.38, 1.08, .74), x(.43, .72, .49), .19, .125),
            limb(x(.39, .98, .56), x(.43, .76, .42), .13, .085)],
        7: [limb(x(.43, .69, .46), x(.455, .45, .78), .125, .12), limb(x(.455, .47, .76), x(.46, .19, 1.11), .12, .088),
            mass(x(.43, .73, .39), (.075, .1, .08))],
        9: [limb(x(.46, .21, 1.08), x(.46, .13, 1.2), .095, .1), mass(x(.465, .1, 1.2), (.155, .1, .17)), *toes],
        11: [mass(x(.37, 1.06, -.97), (.23, .43, .41), .25), limb(x(.4, 1.08, -.8), x(.45, .68, -.56), .25, .13),
             limb(x(.4, .98, -1.18), x(.44, .67, -1.0), .2, .1)],
        13: [limb(x(.45, .64, -.54), x(.415, .42, -1.3), .125, .055), limb(x(.45, .64, -.72), x(.43, .5, -1.08), .125, .06),
             mass(x(.455, .655, -.5), (.1, .11, .09))],
        15: [mass(x(.41, .425, -1.365), (.062, .085, .075)), limb(x(.41, .39, -1.32), x(.42, .16, -1.07), .072, .07)],
        17: [limb(x(.42, .15, -1.06), x(.42, .1, -.98), .075, .08), mass(x(.42, .085, -.98), (.125, .085, .15)), *rear],
    }


MUSCLES = {
    0: [mass((0, 1.17, -1.02), (.33, .33, .42)), mass((0, 1.33, -.94), (.17, .2, .38), .12),
        limb((0, 1.31, -.8), (0, 1.22, -.36), .19, .15), limb((0, 1.24, -1.36), (0, 1.0, -1.62), .1, .05)],
    1: [limb((0, 1.22, -.5), (0, 1.25, .32), .14, .22), limb((0, 1.13, -.45), (0, .98, .36), .13, .27)],
    2: [mass((0, 1.1, .52), (.35, .42, .5)), mass((0, 1.4, .66), (.22, .2, .4)), mass((0, .9, .76), (.21, .25, .42), -.45),
        limb((0, 1.29, .88), (0, 1.13, 1.36), .27, .19), limb((0, 1.0, .95), (0, 1.0, 1.36), .23, .15)],
    4: [mass((0, 1.12, 1.48), (.21, .165, .27)), mass((0, 1.16, 1.7), (.18, .07, .13), .3),
        limb((0, 1.06, 1.68), (0, 1.0, 1.98), .135, .085), mass((0, 1.0, 2.03), (.075, .062, .07)),
        *[mass((.075 * s, .965, 1.93), (.06, .062, .11)) for s in (1, -1)],
        *[mass((.17 * s, 1.0, 1.58), (.1, .15, .18)) for s in (1, -1)]],
}
for s in (1, -1):
    for bone, muscles in side(s).items():
        MUSCLES[bone + (s < 0)] = muscles

JAW = [limb((0, .95, 1.44), (0, .845, 1.84), .14, .072), mass((0, .85, 1.88), (.092, .062, .1))]


def gape(p):
    """The wedge between the jaws."""
    return np.maximum(np.abs(p[:, 1] - .925 + .1 * (p[:, 2] - 1.75)) - .13 * (p[:, 2] - 1.66), 1.66 - p[:, 2])


def plate(p):
    """Where the mountain shows through the face: one slab down the bridge, split over the eyes."""
    ax, z = np.abs(p[:, 0]), p[:, 2]
    width = np.interp(z, (1.3, 1.62, 1.76, 1.86, 1.97, 2.05), (.06, .1, .15, .062, .05, .085))
    return np.maximum(ax - width - .012 * grain(p, (20, 14, 14), 4), 1.075 - .3 * (z - 1.7) - p[:, 1])


def socket(p):
    return np.linalg.norm((np.stack([np.abs(p[:, 0]), p[:, 1], p[:, 2]], 1) - (.14, 1.075, 1.83)) / (.09, .05, .11), axis=1) - 1


def muscle(bone, p):
    d = MUSCLES[bone][0](p)
    for m in MUSCLES[bone][1:]:
        d = merge(d, m(p), .05 if bone in (9, 10, 17, 18) else .11)
    if bone == 4:
        jaw = merge(JAW[0](p), JAW[1](p), .06)
        d = merge(carve(d, gape(p), .03), carve(jaw, gape(p), .03), .05)
        for s in (1, -1):
            d = carve(d, mass((.15 * s, 1.08, 1.83), (.07, .04, .09), .2)(p), .035)
        # The snout ends in a broken plane instead of a ball.
        d = carve(d, V(0, 1, 2.082) @ V(0, -.3, .954) - p @ V(0, -.3, .954), .035)
        d = d - .016 * np.clip(.5 - plate(p) / .012, 0, 1)
    return d


def flesh(bone, p):
    """The common skin of a bone and its neighbours, sunk where a neighbour owns it."""
    own = muscle(bone, p)
    near = [b for b in FLESH if PARENT[b] == bone or b == PARENT[bone]]
    skin, other = own, np.full(len(p), 9.)
    for b in near:
        d = muscle(b, p)
        skin = merge(skin, d, .1)
        other = np.minimum(other, d)
    if bone != 4:
        coat = .4 if bone in (9, 10, 15, 16, 17, 18) else 1
        skin = skin + coat * .017 * grain(p, (9, 5, 4), 2)
    sunk = np.clip((own - other) * .45, 0, .045)
    return carve(skin + sunk, .045 - own, .05)


def slope(field, p, e=.004):
    steps = np.concatenate([np.eye(3), -np.eye(3)]) * e
    d = field((p[None] + steps[:, None]).reshape(-1, 3)).reshape(6, -1)
    return unit((d[:3] - d[3:]).T)


def settle(field, p, rounds=3):
    for _ in range(rounds):
        p = p - slope(field, p) * np.clip(field(p), -.03, .03)[:, None]
    return p


def net(field, centre, reach, step):
    """Surface nets: one vertex per crossed cell, one quad per crossed edge."""
    lo = V(*centre) - reach
    n = np.ceil(2 * V(*reach) / step).astype(int) + 1
    grid = np.stack(np.meshgrid(*[np.arange(k) for k in n], indexing='ij'), -1)
    v = field(lo + grid.reshape(-1, 3) * step).reshape(n)
    cut = [slice(None, -1), slice(1, None)]
    total, count = np.zeros((*(n - 1), 3)), np.zeros(n - 1)
    for axis in range(3):
        for i in (0, 1):
            for j in (0, 1):
                corner = [i, j]
                corner.insert(axis, 0)
                a = v[tuple(cut[c] for c in corner)]
                far = list(corner)
                far[axis] = 1
                b = v[tuple(cut[c] for c in far)]
                hit = (a < 0) != (b < 0)
                at = np.zeros((*a.shape, 3)) + corner
                at[..., axis] = a / np.where(hit, a - b, 1)
                total += at * hit[..., None]
                count += hit
    live = count > 0
    index = np.full(live.shape, -1)
    index[live] = np.arange(live.sum())
    points = lo + (np.argwhere(live) + total[live] / count[live][:, None]) * step
    quads = []
    for axis in range(3):
        a = np.moveaxis(v, axis, 0)
        cells = np.moveaxis(index, axis, 0)
        hit = np.argwhere((a[:-1, 1:-1, 1:-1] < 0) != (a[1:, 1:-1, 1:-1] < 0))
        i, j, k = hit.T
        quad = np.stack([cells[i, j, k], cells[i, j + 1, k], cells[i, j + 1, k + 1], cells[i, j, k + 1]], 1)
        flip = (a[i, j + 1, k + 1] > 0) != (axis == 1)
        quads.append(np.where(flip[:, None], quad[:, ::-1], quad))
    return points, np.concatenate(quads)


# --- Shells collected per bone.

class Shell:
    def __init__(self):
        self.points, self.faces, self.paint = [], [], []

    def add(self, points, faces, paint):
        base = len(self.points)
        self.points.extend(points)
        self.faces.extend([[base + i for i in f] for f in faces])
        self.paint.extend([paint] * len(faces) if isinstance(paint, str) else paint)


def loft(shell, rings, tip, paint):
    """Close stacked rings; each ring runs anticlockwise seen from the tip."""
    n = len(rings[0])
    points = [p for ring in rings for p in ring] + [tip]
    faces, colours = [list(range(n))[::-1]], [paint(0, 0)]
    for j in range(len(rings) - 1):
        for i in range(n):
            faces.append([j * n + i, j * n + (i + 1) % n, (j + 1) * n + (i + 1) % n, (j + 1) * n + i])
            colours.append(paint(j, i))
    last = (len(rings) - 1) * n
    for i in range(n):
        faces.append([last + i, last + (i + 1) % n, len(points) - 1])
        colours.append(paint(len(rings) - 1, i))
    shell.add(points, faces, colours)


def bend(a, b, c, t):
    return (1 - t) ** 2 * a + 2 * t * (1 - t) * b + t * t * c


def fin(shell, root, tip, bow, face, width, thick, seed, snapped=.08, notch=.45, base=.7):
    """A slab of black stone: worn spine, long bedding planes, a stepped break on the trailing edge."""
    chip = random.Random(seed).uniform
    root, tip, face = V(*root), V(*tip), unit(V(*face))
    mid = (root + tip) / 2 + V(*bow)
    stack = []
    cuts = (0, .24, notch, notch + .035, .74, .775, .97) if width > .19 else (0, notch * .8, notch * .8 + .05, .74, .97)
    steps = (0, .06, .2, -.12, .12, -.1, 0) if width > .19 else (0, .16, -.12, .08, 0)
    for j, t in enumerate(cuts):
        p = bend(root, mid, tip, t)
        along = unit(2 * (1 - t) * (mid - root) + 2 * t * (tip - mid))
        n = unit(face - along * (face @ along))
        w = np.cross(n, along)
        size = width * (base + (1.75 - base) * t - 1.65 * t ** 2.2 + snapped)
        lead = size * (.45 + chip(-.025, .025))
        trail = size * (.55 + steps[j] + chip(-.05, .05))
        depth = thick * (1 - .75 * t)
        shear = along * width * .3 * (j == len(cuts) - 1)
        stack.append([p + w * lead + n * depth * .3 + shear, p + w * lead * .42 + n * depth, p + w * lead * .2 + n * depth,
                      p - w * trail + n * depth * .12 - shear, p - w * trail - n * depth * .12 - shear,
                      p + w * lead * .2 - n * depth, p + w * lead * .42 - n * depth, p + w * lead - n * depth * .3 + shear])
    end = np.mean(stack[-1], axis=0) + unit(tip - mid) * width * .06
    loft(shell, stack, end, lambda j, i: 'iron' if i == 7 else 'ink')


def claw(shell, root, tip, bow, r, paint, n=6, rings=4):
    root, tip = V(*root), V(*tip)
    mid = (root + tip) / 2 + V(*bow)
    stack = []
    for j in range(rings):
        t = j / rings
        along = unit(2 * (1 - t) * (mid - root) + 2 * t * (tip - mid))
        u = unit(np.cross(along, V(1, 0, 0)))
        w = np.cross(along, u)
        size = r * (1 - t) ** .75
        stack.append([bend(root, mid, tip, t) + size * (u * cos(tau * i / n) + w * sin(tau * i / n) * .75) for i in range(n)])
    loft(shell, stack, tip, lambda j, i: paint)


def lock(shell, bone, at, flow, length, width, lift, paint, hug=.6, twist=0, fork=.5, steps=4):
    """One sculpted clump: it hugs the muscle, leaves the silhouette and tears into two tips."""
    def field(p):
        return flesh(bone, p)
    p = settle(field, V(*at)[None], 8)[0]
    flow = unit(V(*flow))
    n = slope(field, p[None])[0]
    stack, line = [], []
    for j in range(steps):
        t = j / steps
        line.append((p, n))
        heading = unit(flow - n * (flow @ n))
        p = p + heading * length / steps
        if t < hug:
            p = settle(field, p[None], 2)[0]
            n = unit(n + slope(field, p[None])[0])
    tip = p + n * lift
    spots = [q + m * (lift * (j / steps) ** 1.8 + width * (-.55, .04, .1, .1)[j]) for j, (q, m) in enumerate(line)] + [tip]
    for j, share in zip(range(steps), (.5, 1, .86, .56)):
        along = unit(spots[j + 1] - spots[max(j - 1, 0)])
        m = unit(line[j][1] - along * (line[j][1] @ along))
        u = np.cross(m, along)
        turn = twist * j / steps
        u, m = u * cos(turn) + m * sin(turn), m * cos(turn) - u * sin(turn)
        w, d = width * share * .5, width * share * .22
        stack.append([spots[j] + u * w - m * d * .35, spots[j] + m * d + u * w * .12, spots[j] - u * w - m * d * .35, spots[j] - m * d * .7])
    left, right = tip + u * width * .12, tip - u * width * .34 - along * length * (.13 + .05 * fork)
    points = [q for ring in stack for q in ring] + [left, right]
    faces = [[3, 2, 1, 0]]
    for j in range(steps - 1):
        faces += [[j * 4 + i, j * 4 + (i + 1) % 4, j * 4 + 4 + (i + 1) % 4, j * 4 + 4 + i] for i in range(4)]
    a, b, c, d = range(steps * 4 - 4, steps * 4)
    faces += [[a, b, d + 1], [b, d, d + 1], [d, a, d + 1], [b, c, d + 2], [c, d, d + 2], [d, b, d + 2]]
    shell.add(points, faces, paint)


# --- Paint. Each layer covers the coat where its field is negative.

def underfur(p):
    """Pale below, torn upward in combed tongues at flank, throat and inner leg."""
    y, z = p[:, 1], p[:, 2]
    line = np.interp(z, (-1.6, -1.1, -.6, -.15, .3, .8, 1.05, 1.3), (.8, .78, .95, 1.1, .95, .74, .84, .98))
    return y - line + .1 * grain(p, (3, 2.5, 5), 7) + .07 * grain(p, (6, 5, 12), 9)


def leg(p):
    """Blue-grey inner limbs; the charcoal coat runs down the outside."""
    return np.maximum(np.abs(p[:, 0]) - .37 - .05 * grain(p, (4, 6, 5), 3), p[:, 1] - .85)


def sole(p):
    return p[:, 1] - .15 - .05 * grain(p, (12, 5, 12), 6)


def cheek(p):
    return p[:, 1] - 1.09 + .12 * (p[:, 2] - 1.6) + .3 * np.maximum(1.5 - p[:, 2], 0) + .035 * grain(p, (9, 9, 14), 5)


def moss(*at):
    """A torn patch in the shelter behind a fin."""
    return lambda p: np.linalg.norm((p - V(*at)) / (.15, .14, .24), axis=1) - 1 + .45 * grain(p, (16, 16, 11), 8)


LAYERS = {
    0: [(underfur, 'lime'), (moss(.1, 1.52, -.74), 'moss')], 1: [(underfur, 'lime')], 2: [(underfur, 'lime')],
    4: [(cheek, 'lime'), (socket, 'ink'), (plate, 'ink'), (lambda p: gape(p) - .008, 'ink')],
    **{b: [(leg, 'slate')] for b in (5, 6, 7, 8, 11, 12, 13, 14)},
    **{b: [(sole, 'ink')] for b in (9, 10, 17, 18)},
}
LAYERS[6].append((moss(-.42, 1.5, .62), 'moss'))
LAYERS[11].append((moss(.5, 1.4, -.82), 'moss'))


def cover(mesh, layer, colour):
    """Cut the coat along the layer's own contour, so its edge is a stroke and not a stair."""
    bm = bmesh.new()
    bm.from_mesh(mesh)
    value = layer(np.array([v.co[:] for v in bm.verts]))
    bm.verts.ensure_lookup_table()
    moved = {}
    for e in bm.edges:
        a, b = (v.index for v in e.verts)
        if value[a] * value[b] < 0:
            t = value[a] / (value[a] - value[b])
            pick, reach = (a, t) if t < .5 else (b, 1 - t)
            if reach < .34 and reach < moved.get(pick, (1,))[0]:
                moved[pick] = (reach, e.verts[0].co.lerp(e.verts[1].co, t))
    for i, (_, co) in moved.items():
        bm.verts[i].co = co
        value[i] = 0
    zero = {bm.verts[i] for i in moved}
    values = {v: value[v.index] for v in bm.verts}
    for e in list(bm.edges):
        a, b = e.verts
        if values[a] * values[b] < 0:
            t = values[a] / (values[a] - values[b])
            _, v = bmesh.utils.edge_split(e, a, t)
            values[v] = 0
            zero.add(v)
    bmesh.ops.connect_verts(bm, verts=list(zero))
    slot = MATERIALS.index(colour)
    for f in bm.faces:
        if sum(values[v] for v in f.verts) < 0:
            f.material_index = slot
    bmesh.ops.triangulate(bm, faces=bm.faces[:])
    bm.to_mesh(mesh)
    bm.free()


BUDGET = {0: 260, 1: 150, 2: 340, 4: 580, 5: 150, 7: 120, 9: 180, 11: 230, 13: 110, 15: 70, 17: 150}


def body(shell, bone):
    def field(p):
        return flesh(bone, p)
    probe = np.random.default_rng(5).uniform((-.9, -.1, -2), (.9, 1.9, 2.4), (60000, 3))
    inside = probe[field(probe) < .02]
    lo, hi = inside.min(0) - .07, inside.max(0) + .07
    points, quads = net(field, (lo + hi) / 2, (hi - lo) / 2, .012 if bone in (4, 9, 10, 17, 18) else .02)
    mesh = bpy.data.meshes.new('flesh')
    mesh.from_pydata(points.tolist(), [], quads.tolist())
    thing = bpy.data.objects.new('flesh', mesh)
    bpy.context.scene.collection.objects.link(thing)
    keep = thing.modifiers.new('masses', 'DECIMATE')
    keep.ratio = BUDGET[bone if bone in BUDGET else bone - 1] / len(points)
    lean = bpy.data.meshes.new_from_object(thing.evaluated_get(bpy.context.evaluated_depsgraph_get()))
    bpy.data.objects.remove(thing)
    bpy.data.meshes.remove(mesh)
    lean.vertices.foreach_set('co', settle(field, np.array([v.co[:] for v in lean.vertices]), 2).ravel())
    for material in MATERIALS:
        lean.materials.append(bpy.data.materials.get(material) or bpy.data.materials.new(material))
    lean.polygons.foreach_set('material_index', [MATERIALS.index('fur')] * len(lean.polygons))
    for layer, colour in LAYERS.get(bone, ()):
        cover(lean, layer, colour)
    shell.add([np.array(v.co) for v in lean.vertices], [list(f.vertices) for f in lean.polygons],
              [MATERIALS[f.material_index] for f in lean.polygons])
    bpy.data.meshes.remove(lean)


# --- Stone and coat, placed by eye.

def stone(shells):
    # The fan: centre blades stand in profile, outer ones lie like shingles and face forward once raised.
    # (side, root z, length, elevation, splay, roll, width, snapped)
    blades = [(.3, .84, .7, .72, .1, .25, .24, .08), (1, .72, .98, .55, .34, .6, .27, .22), (-1, .68, 1.12, .52, .4, .65, .28, .05),
              (1, .52, 1.36, .37, .42, .8, .31, .04), (-1, .5, .86, .3, .6, .9, .28, .3), (-.3, .48, 1.52, .4, .08, .3, .33, .06),
              (1, .36, .9, .16, .78, 1.05, .25, .06), (-1, .32, 1.2, .16, .64, 1.0, .27, .05)]
    for i, (s, z, length, rise, splay, roll, width, snapped) in enumerate(blades):
        root = V(.1 * s, 1.47 - .035 * abs(s), z)
        ray = unit(V(sin(splay) * np.sign(s), sin(rise), -cos(rise) * cos(splay)))
        fin(shells[3], root - ray * .12, root + ray * length, (0, -.09 * length, 0),
            (cos(roll) * np.sign(s), sin(roll), 0), width, .04, 31 + i, snapped, .36 + .05 * (i % 4))
    # The face is a split ridge: a keel over the bridge, brows swept back into horns, the right one broken.
    head = shells[4]
    fin(head, (0, 1.04, 1.98), (0, 1.5, 1.2), (0, -.03, .03), (1, 0, 0), .15, .03, 3, base=.3)
    fin(head, (.055, 1.068, 1.93), (.37, 1.46, 1.12), (.035, .0, .0), (.25, .95, .2), .155, .034, 12, .04, .55, base=.12)
    fin(head, (-.055, 1.068, 1.93), (-.32, 1.36, 1.34), (-.03, .01, .0), (-.25, .95, .2), .165, .034, 14, .28, base=.08)
    # The mountain keeps surfacing: hips, flanks, forearms, hocks.
    fin(shells[0], (0, 1.38, -.6), (.03, 1.78, -1.22), (0, .02, 0), (1, 0, 0), .25, .04, 41)
    fin(shells[0], (0, 1.36, -.95), (-.03, 1.57, -1.55), (0, .04, 0), (1, 0, 0), .2, .035, 42, .2)
    for s, wide in ((1, .3), (-1, .23)):
        thigh, upper = shells[11 + (s < 0)], shells[5 + (s < 0)]
        fin(thigh, (.48 * s, 1.16, -.72), (.7 * s, 1.52, -1.36), (.05 * s, 0, 0), (s, .15, 0), wide, .045, 50 + s, .1 + .14 * (s < 0))
        fin(thigh, (.52 * s, .95, -.82), (.69 * s, 1.12, -1.44), (.05 * s, 0, 0), (s, .15, 0), wide * .7, .035, 53 + s)
        fin(upper, (.42 * s, 1.18, .86), (.66 * s, 1.54, .28), (.05 * s, 0, 0), (s, .2, 0), wide * .9, .04, 60 + s, .06 + .16 * (s > 0))
        fin(shells[7 + (s < 0)], (.48 * s, .4, .86), (.58 * s, .82, .18), (.03 * s, -.03, 0), (s, .1, 0), .16, .03, 64 + s)
        fin(shells[15 + (s < 0)], (.41 * s, .3, -1.2), (.45 * s, .64, -1.68), (0, -.03, 0), (s, 0, 0), .13, .026, 70 + s)
    for s, x, z, reach in ((1, .31, .42, .44), (1, .27, .16, .36), (-1, .31, .32, .5)):
        fin(shells[2], (x * s, 1.12, z), ((x + .14) * s, 1.24, z - reach), (.03 * s, 0, 0), (s, .3, 0), .15, .028, int(80 + z * 9))


def talons(shells):
    head = shells[4]
    for s in (1, -1):
        claw(head, (.082 * s, .95, 1.95), (.088 * s, .79, 1.975), (.012 * s, 0, .03), .026, 'bone')
        claw(head, (.06 * s, .86, 1.91), (.07 * s, .965, 1.955), (.012 * s, 0, .02), .018, 'bone', 5, 3)
        for i, z in enumerate((1.87, 1.81, 1.75)):
            claw(head, (.09 * s, .945 + .005 * i, z), (.095 * s, .885 + .012 * i, z), (0, 0, 0), .018, 'bone', 4, 1)
        claw(head, (.12 * s, 1.105, 1.715), (.096 * s, 1.05, 1.905), (.105 * s, .008, .03), .026, 'gold', 6, 4)
        # Forepaws bite sideways: the inner toe carries one oversized climbing hook, stone on the right.
        paw = shells[9 + (s < 0)]
        for i, d in enumerate((-.085, -.028, .03, .088)):
            x, z = .465 + d * 1.75, 1.43 - abs(d) * .7
            claw(paw, (x * s, .085, z), ((x + d * .35) * s, .012, z + .17 + .02 * (i % 2)), (0, .07, .02), .034, 'bone' if s > 0 else 'brass', 5, 3)
        claw(paw, ((.33 if s > 0 else .35) * s, .16, 1.17), (.27 * s, .02, 1.5 if s < 0 else 1.38), (-.05 * s, .13, .05), .05, 'ink' if s < 0 else 'bone')
        for d in (-.066, 0, .066):
            x, z = .425 + d * 1.6, -.79 - abs(d) * .7
            claw(shells[17 + (s < 0)], (x * s, .075, z), ((x + d * .3) * s, .01, z + .13), (0, .05, .01), .028, 'bone', 5, 3)


def coat(shells):
    rng = random.Random(77)
    def tuft(bone, at, flow, length, width, lift=.1, paint='fur', hug=.75):
        for s in (1, -1) if at[0] else (1,):
            j = [rng.uniform(-1, 1) for _ in range(6)]
            b = bone + (s < 0) if bone > 4 else bone
            lock(shells[b], b, ((at[0] + .02 * j[0]) * s, at[1] + .025 * j[1], at[2] + .03 * j[2]),
                 (flow[0] * s, flow[1] + .12 * j[3], flow[2]), length * (1.28 + .2 * j[4]), width * (.92 + .16 * j[5]), lift, paint, hug, .25 * j[0], j[2])
    # Cheeks flare wide of the skull, then two broken collars bury the neck.
    tuft(4, (.2, 1.02, 1.62), (.42, -.2, -1), .3, .13, .07, 'lime', .4)
    tuft(4, (.17, .9, 1.58), (.3, -.5, -1), .28, .12, .06, 'lime', .4)
    for a, long, paint in ((.3, .36, 'fur'), (.9, .42, 'fur'), (1.45, .46, 'fur'), (2.0, .4, 'slate'), (2.6, .32, 'lime')):
        tuft(4, (.21 * sin(a), 1.08 + .17 * cos(a), 1.46), (.5 * sin(a), .3 * cos(a) - .1, -1), long, .16, .08, paint, .35)
    for z, long in ((1.16, .5), (.94, .54)):
        for a, paint in ((.3, 'fur'), (.8, 'fur'), (1.3, 'fur'), (1.8, 'slate' if z > 1 else 'fur'), (2.3, 'lime'), (2.8, 'lime')):
            tuft(2, (.27 * sin(a), 1.18 + .25 * cos(a), z), (.3 * sin(a), .1 * cos(a) - .22, -1), long, .19, .08, paint)
    tuft(2, (.1, .84, 1.27), (.16, -.55, -1), .36, .15, .09, 'lime')
    tuft(2, (.09, .77, 1.05), (.14, -.45, -1), .4, .17, .08, 'lime')
    tuft(2, (.14, .68, .66), (0, -.35, -1), .42, .17, .06, 'lime')
    tuft(2, (.27, .82, .5), (.05, -.3, -1), .44, .18, .05, 'lime')
    tuft(2, (.33, .98, .42), (.05, -.3, -1), .44, .18, .06)
    tuft(2, (.26, 1.36, .34), (.1, -.25, -1), .48, .2, .05)
    for y, z, paint in ((.86, .24, 'lime'), (1.02, .12, 'fur'), (.97, -.06, 'lime'), (1.14, -.12, 'fur'), (1.3, .02, 'fur')):
        tuft(1, (.2, y, z), (.05, -.3, -1), .4, .17, .04, paint)
    for at, flow, long, wide in (((.13, 1.44, -.5), (.2, 0, -1), .4, .18), ((.14, 1.5, -.85), (.25, -.15, -1), .44, .2),
                                 ((.18, 1.38, -1.2), (.25, -.55, -1), .4, .19), ((.1, 1.2, -1.42), (.2, -.9, -.8), .42, .16)):
        tuft(0, at, flow, long, wide, .08)
    tuft(0, (0, 1.24, -1.42), (0, -.6, -1), .5, .17, .1)
    for at, flow, long, wide, lift in (((.42, 1.42, -.72), (.1, -.25, -1), .48, .22, .05), ((.5, 1.26, -.62), (.05, -.45, -.8), .5, .23, .05),
                                       ((.52, 1.02, -.56), (0, -.6, -.7), .46, .21, .05), ((.45, 1.34, -1.05), (.1, -.6, -.9), .46, .22, .1),
                                       ((.52, 1.1, -.98), (0, -.8, -.7), .46, .23, .08), ((.48, 1.08, -1.28), (.05, -1, -.5), .42, .2, .1),
                                       ((.5, .84, -.86), (0, -.7, -.7), .38, .18, .07), ((.44, .86, -1.2), (0, -1, -.35), .34, .16, .1),
                                       ((.53, 1.2, -.86), (.05, -.6, -.8), .4, .16, .08), ((.5, .96, -.72), (0, -.6, -.7), .4, .16, .05),
                                       ((.38, 1.22, -1.28), (.1, -.9, -.6), .4, .17, .1), ((.51, .98, -1.12), (0, -.9, -.6), .4, .17, .09)):
        tuft(11, at, flow, long, wide, lift)
    for at, flow, long, wide, lift in (((.36, 1.46, .84), (.12, -.35, -1), .46, .2, .05), ((.44, 1.3, .92), (.05, -.7, -.7), .46, .2, .04),
                                       ((.47, 1.1, .84), (0, -.8, -.6), .44, .19, .05), ((.47, 1.12, .56), (0, -.6, -.8), .4, .19, .09),
                                       ((.45, .86, .42), (0, -.75, -.8), .32, .16, .09), ((.46, 1.26, .7), (.04, -.65, -.8), .42, .16, .06),
                                       ((.48, .96, .7), (0, -.8, -.6), .38, .15, .06)):
        tuft(5, at, flow, long, wide, lift)
    for at, flow, long, wide in (((.45, .68, .34), (0, -.8, -.45), .36, .14), ((.45, .54, .55), (0, -1, 0), .34, .13), ((.46, .4, .74), (0, -1, .15), .26, .11)):
        tuft(7, at, flow, long, wide, .08)
    tuft(7, (.5, .6, .66), (.02, -.8, .75), .38, .16, .03)
    tuft(9, (.48, .28, 1.12), (.05, -.6, .8), .2, .12, .02, hug=1)
    for at, flow, long, wide in (((.47, .64, -.66), (0, -.35, -1), .38, .14), ((.44, .5, -.98), (0, -.6, -.9), .28, .11)):
        tuft(13, at, flow, long, wide, .06)


def sculpt():
    shells = [Shell() for _ in BONES]
    for bone in FLESH:
        body(shells[bone], bone)
    stone(shells)
    talons(shells)
    coat(shells)
    made = []
    for bone, (name, shell) in enumerate(zip(BONES, shells)):
        mesh = bpy.data.meshes.new('stalker.' + name)
        mesh.from_pydata([p.tolist() for p in shell.points], [], shell.faces)
        for material in MATERIALS:
            mesh.materials.append(bpy.data.materials.get(material) or bpy.data.materials.new(material))
        mesh.polygons.foreach_set('material_index', [MATERIALS.index(k) for k in shell.paint])
        mesh.shade_smooth()
        thing = bpy.data.objects.new(mesh.name, mesh)
        thing['bone'] = bone
        bpy.context.scene.collection.objects.link(thing)
        made.append(thing)
    return made
