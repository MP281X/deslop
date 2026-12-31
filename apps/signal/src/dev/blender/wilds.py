"""Signal: Splitwater fragments, the Black Comb and the Rootvault.
Nominal metres in begin(), Y up, bottom centre, +Z front. The giant pairs
share one transform each. Both leave x = [-1.25, 1.25] through all Z
clear to 3 m. Root arch: [-2, 2] clear to 3 m; flat landing at 4.6
over X [-1.03, .92], Z [-.85, .85]. Steps rise by .17 towards -Z.
Through openings (width x height): gate 3 x 4.2, cloisters 2 x 3.2,
comb_door 1.7 x 2.6, comb_window .9 x 1.4 from 1.03. Stump ring
centre (0, 8.2, 1.66). Bent pine uses the same transform for both runs.

Packed bounds in 1/1024 of the nominal W x H x D, before wind:
X and Z [-512,512], Y [0,1024], except the endpoints listed below.
stump           2.6 x 9.4 x 3.2   aqueduct remnant    Zmax 562
gable_b         8.4 x 4.2 x .5    stepped stone       Zmax 717
gable_c         8.4 x 4.2 x .5    fallen infill       Xmax 510 Ymax 1021 Zmax 737
oriel           2.8 x 3.4 x 1.3   corbelled bay
gate            5.6 x 6.8 x 1.8   town arch           Zmax 603
stall           2.8 x 2.6 x 2     striped canopy      Ymax 1018 Zmin -505
comb_wall       2.8 x 3.4 x .6    dry slate           Zmax 702
comb_window     2.8 x 3.4 x .6    deep light          Zmax 734
comb_door       2.8 x 3.4 x .6    timber lintel       Zmax 693
comb_roof       2.8 x 6.2 x 4.7   single slope
comb_gable      8.4 x 6.2 x .6    braced timber       Zmax 811
shelter         5.6 x 3.6 x 4.4   avalanche wedge
mast            1.4 x 11 x 1.4    torn signal flag    Ymax 1021
cistern         4.2 x 5 x 4.2     iron-bound tank
bent_pine_wood  4 x 9 x 4         trunk and sprays    X[-434,410] Ymax 1017 Z[-263,254]
bent_pine_leaf  4 x 9 x 4         pine foliage        X[-431,451] Y[292,1023] Z[-292,344]
giant           16 x 34 x 16      left lean           X[-493,493] Ymax 935 Z[-461,444]
giant_crown     16 x 34 x 16      left foliage        X[-476,486] Y[581,988] Z[-475,491]
giant_b         16 x 34 x 16      right lean          X[-493,495] Ymax 965 Z[-461,439]
giant_b_crown   16 x 34 x 16      right foliage       X[-477,435] Y[570,1019] Z[-474,484]
root_arch       9 x 4.6 x 2.4     root crossing       Z[-495,508]
root_step       3 x 1.7 x 3.2     ten risers
cloister        2.8 x 4.2 x .7    open bay            Zmax 760
cloister_ivy    2.8 x 4.2 x .7    trailing ivy        Zmax 757
vault_rib       6 x 6.5 x .8      broken arch
fallen          5 x 1.6 x 1.6     toppled column      Z[-487,487]
horn_post       1.6 x 5.2 x 1.6   horn and ember pan
camp            3 x 1.2 x 3       hearth and packs    X[-505,505] Z[-328,328]
"""

import sys
from math import cos, sin, tau, pi
from pathlib import Path
from random import Random

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parent))

from mathutils import Vector
from architecture import _poly, plain_box, add_ivy_strand
from crowns import crown_mesh
from parcel import Part, pack

parts = []
rng = Random(9307)
signs = (-1, 1)


def begin(name, w, h, d, step=0.19, leaf=False):
    global p
    p = Part(name, alpha=leaf, step=step)
    p.norm_scale = (w, h, d)
    parts.append(p)


def box(tag, x, y, z, w, h, d, **kw):
    plain_box(p, x, y, z, w, h, d, tag, **kw)


def loft(tag, rows, caps=True):
    rows = [list(map(Vector, row)) for row in rows]
    if caps:
        _poly(p, rows[0][::-1], tag)
        _poly(p, rows[-1], tag)
    for a, b in zip(rows, rows[1:]):
        for i in range(len(a)):
            _poly(p, [a[i - 1], a[i], b[i], b[i - 1]], tag, tint=0.94)


def panel(tag, path, back, front):
    loft(tag, [[(x, y, z) for x, y in path] for z in (back, front)])


def beam(tag, start, end, width, depth=None):
    a, b = Vector(start), Vector(end)
    axis = (b - a).normalized()
    side = axis.cross(Vector((0, 0, 1)))
    u = (side.normalized() if side.length else Vector((1, 0, 0))) * (width / 2)
    v = axis.cross(u).normalized() * ((depth or width) / 2)
    loft(tag, [[c - u - v, c + u - v, c + u + v, c - u + v] for c in (a, b)])


def lathe(tag, x, z, profile, n=8, caps=True):
    loft(
        tag,
        [[(x + r * cos(tau * i / n), y, z - r * sin(tau * i / n)) for i in range(n)] for y, r in profile],
        caps,
    )


def limb(path, n=7, tag=6):
    pts = [Vector(a[:3]) for a in path]
    start = len(p.verts)
    p.tube(pts, [a[3] for a in path], sides=n, sway_tip=0, tag=tag, tint=0.97)
    if pts[0].y == 0:
        for i in range(start, start + n + 1):
            x, b, _ = p.verts[i]
            p.verts[i] = (x, b, 0)


def leaves(x, y, z, w, h, d, n=6):
    points, normals, faces = crown_mesh(Vector((x, y, z)), Vector((w, h, d)), rng.random() * tau, n)
    start = len(p.verts)
    for v, normal in zip(points, normals):
        p.add_vert(v, 4, 0.5, 0.5, normal=normal, sway=0.34, tint=0.71 + 0.21 * normal.y, tag=9)
    p.faces.extend(tuple(start + i for i in face) for face in faces)


def arcade(gate=False):
    r, spring, rise, half, h, depth = (
        (1.525, 4.24, 1.38, 2.8, 6.8, 0.9) if gate else (1.023, 3.24, 0.64, 1.4, 4.2, 0.35)
    )
    for s in signs:
        x = s * (half + r) / 2
        box(3, x, h / 2, 0, half - r, h, depth * 2)
        for y, dy in [(0.29, 0.58), (spring - 0.19, 0.28), (h - 0.15, 0.3)]:
            box(2, x, y, depth + 0.065, half - r, dy, 0.13)
        if gate:
            box(4, s * 2.35, 2.64, 0.89, 0.78, 5.28, 0.34, taper_top=0.7)
            box(6, s * 1.72, 2.1, 0.93, 0.26, 4.2, 0.23)

    def arc(i, extra):
        a = i * pi / 9
        return (-(r + extra) * cos(a), spring + (rise + extra) * sin(a))

    for i in range(9):
        a, b = arc(i, 0), arc(i + 1, 0)
        panel(2, [a, b, (b[0], h), (a[0], h)], -depth, depth)
        t = (0.43 if gate else 0.21) * (1.3 if i == 4 else rng.uniform(0.87, 1))
        panel(3 if i % 3 else 1, [a, b, arc(i + 1, t), arc(i, t)], depth, depth + rng.uniform(0.09, 0.17))


begin('stump', 2.6, 9.4, 3.2)
# Scoured shaft, a broken pair of haunches and the two lips of the leat.
box(4, 0, 0.57, 0, 2.52, 1.14, 3.2, taper_top=0.83)
box(2, 0, 1.19, 0, 2.17, 0.23, 3.08)
box(3, 0, 3.58, 0, 1.72, 4.64, 2.78, taper_top=0.76)
box(2, 0, 5.91, 0, 1.82, 0.38, 3)
box(3, 0, 6.69, 0, 1.39, 1.2, 2.67)
for s in signs:
    # Thin recessed lancet in the long flank.
    for z in (-0.99, 0.99):
        beam(2, (s * 0.87, 1.31, z), (s * 0.67, 5.72, z), 0.18, 0.36)
    for x in (-0.43, 0.43):
        beam(4, (x, 1.28, s * 1.38), (x * 0.71, 5.65, s * 1.38), 0.2, 0.19)
    panel(
        3,
        [(s * x, y) for x, y in [(0.57, 6.06), (0.82, 6.06), (1.3, 7.37), (1.05, 7.31), (0.68, 7.59)]][::s],
        -1.42,
        1.42,
    )
    panel(
        2, [(s * x, y) for x, y in [(0.36, 7.12), (1.04, 7.28), (1.29, 8.48), (0.34, 8.48)]][::s], -1.36, 1.36
    )
    panel(
        1, [(s * x, y) for x, y in [(0.62, 6.1), (0.85, 6.1), (1.24, 7.17), (0.82, 7.34)]][::s], 1.39, 1.565
    )
    for i, height in enumerate([8.98, 9.4, 9.16, 9.28] if s > 0 else [9.4, 9.07, 8.8, 9.13]):
        x = i * 0.64 - 1.28
        panel(
            3,
            [(x, 8.54), (x + 0.64, 8.54), (x + 0.63, height - 0.17), (x + 0.17, height), (x, height - 0.05)],
            s * 1.3 - 0.22,
            s * 1.3 + 0.22,
        )
box(2, 0, 7.79, 0, 1.52, 1.43, 2.86)
box(4, 0, 8.51, 0, 2.6, 0.24, 3.06)
box(14, 0, 8.68, 1.59, 0.24, 0.31, 0.32)
loft(
    14,
    [
        [
            (cos(a) * (0.52 + 0.11 * cos(b)), 8.2 + sin(a) * (0.52 + 0.11 * cos(b)), 1.66 - 0.11 * sin(b))
            for b in (j * tau / 6 for j in range(6))
        ]
        for a in (i * tau / 14 for i in range(15))
    ],
    False,
)

begin('gable_b', 8.4, 4.2, 0.5)
for i in range(7):
    w = 8.4 - i * 1.2
    box(2, 0, i * 0.6 + 0.24, 0, w, 0.48, 0.5)
    box(3, 0, i * 0.6 + 0.54, 0.05, w, 0.12, 0.6)
begin('gable_c', 8.4, 4.2, 0.5)
panel(2, [(-4.2, 0), (0.62, 0), (-0.86, 1.91), (-1.43, 2.77)], -0.25, 0.25)
for x in (-1.36, 0, 1.36, 2.72):
    h = 4.07 - abs(x)
    box(6, x, h / 2, 0.08, 0.2, h, 0.32)
for s in signs:
    beam(6, (0, 4.1, 0), (s * 4.1, 0.1, 0), 0.24, 0.5)
beam(7, (-1.31, 0.18, 0.27), (1.28, 2.56, 0.27), 0.16, 0.18)
begin('oriel', 2.8, 3.4, 1.3)
for x in (-1, 0, 1):
    beam(3, (x, 0.096, -0.55), (x, 1.09, 0.5), 0.23, 0.26)
box(7, 0, 1.21, 0, 2.72, 0.44, 1.3)
box(22, 0, 2.19, -0.08, 2.46, 1.52, 1.14)
for x in (-1.24, -0.42, 0.42, 1.24):
    box(6, x, 2.19, 0.51, 0.14, 1.52, 0.28)
box(7, 0, 2.47, 0.53, 2.58, 0.1, 0.18)
box(20, 0, 3.175, 0, 2.8, 0.45, 1.3, taper_top=0.77)
begin('gate', 5.6, 6.8, 1.8)
arcade(True)
box(3, 0, 6.56, 0.07, 5.6, 0.36, 1.94)
begin('stall', 2.8, 2.6, 2)
for x in (-1.24, 1.24):
    for z in (-0.81, 0.81):
        h = 2.46 if z < 0 else 2.07
        box(6, x, h / 2, z, 0.116, h, 0.116)
box(7, 0, 0.91, 0.53, 2.8, 0.15, 0.93)
for i in range(7):
    x = (i - 3) * 0.4
    tag = 11 if i % 3 == 0 else 12
    beam(tag, (x, 2.56, -0.98), (x, 2.09, 0.98), 0.4, 0.052)
    h = rng.uniform(0.14, 0.32)
    panel(tag, [(x - 0.2, 2 - h), (x + 0.2, 2.07 - h), (x + 0.2, 2.1), (x - 0.2, 2.1)], 0.95, 1)


def slate(left, right, bottom, top, count):
    box(16, (right + left) / 2, (top + bottom) / 2, -0.024, right - left, top - bottom, 0.552)
    for i in range(count):
        y = bottom + (top - bottom) * i / count
        cuts = [left, right]
        if right - left > 1.3:
            cuts.insert(1, rng.uniform(left + 0.42, right - 0.42))
        for a, b in zip(cuts, cuts[1:]):
            h = (top - bottom) / count
            panel(
                3 if rng.random() < 0.39 else 4,
                [(a, y), (b, y + 0.018), (b, y + h - 0.024), (a, y + h)],
                0.23,
                rng.uniform(0.304, 0.414),
            )


for name, r, sill, lintel in [
    ('comb_wall', 0, 0, 0),
    ('comb_window', 0.456, 1.025, 2.439),
    ('comb_door', 0.853, 0, 2.605),
]:
    begin(name, 2.8, 3.4, 0.6)
    if r:
        for s in signs:
            slate(*sorted((s * 1.4, s * r)), 0, lintel, 7)
        if sill:
            slate(-r, r, 0, sill, 3)
            box(6, 0, sill - 0.08, 0.075, 1.48, 0.16, 0.71)
        box(6, 0, lintel + 0.14, 0.053, 2.8, 0.28, 0.7)
        slate(-1.4, 1.4, lintel + 0.28, 3.4, 2)
    else:
        slate(-1.4, 1.4, 0, 3.4, 10)

begin('comb_roof', 2.8, 6.2, 4.7)
for i in range(10):
    y, z = 0.6 * i, 2.35 - 0.45 * i
    loft(
        20,
        [
            [(x, y, z - 0.19), (x, y + 0.17, z), (x, y + 0.77, z - 0.45), (x, y + 0.6, z - 0.65)]
            for x in (-1.4, 1.4)
        ],
    )
# Packed snow, wind-carved into a cornice that laps over the highest course.
loft(
    1,
    [
        [
            (x, 5.93, -2.35),
            (x, 5.5 + dy, -1.81 - dy * 0.74),
            (x, 5.57 + dy, -1.61 - dy * 0.74),
            (x, 6.15, -1.97),
            (x, 6.2, -2.35),
        ]
        for x, dy in [(-1.4, 0), (-0.78, -0.34), (-0.68, 0.17), (0.04, 0.11), (0.89, -0.21), (1.4, 0)]
    ],
)
begin('comb_gable', 8.4, 6.2, 0.6)
panel(6, [(-4.2, 0), (4.2, 0), (0, 6.2)], -0.3, 0.3)
for x in range(-3, 4):
    h = (4.2 - abs(x) - 0.1) * 6.2 / 4.2
    box(7, x, h / 2, 0.34, 0.19, h, 0.21)
for s in signs:
    beam(6, (s * 3.86, 0.13, 0.34), (s * 0.07, 5.75, 0.34), 0.22, 0.21)
    beam(6, (s * 2.88, 0.08, 0.36), (0, 2.6, 0.36), 0.2, 0.23)
box(6, 0, 0.1, 0.35, 8.4, 0.2, 0.24)
begin('shelter', 5.6, 3.6, 4.4)
for x in (-2.46, 2.46):
    box(4, x, 1.58, 1.79, 0.65, 3.16, 0.7)
loft(3, [[(x, 0, -2.2), (x, 0, 2.2), (x, 3.35, 2.2)] for x in (-2.8, -2.21)])
loft(4, [[(x, 0, -2.2), (x, 0, -1.19), (x, 0.77, -1.19)] for x in (-2.8, 2.8)])
loft(3, [[(x, 0, -2.2), (x, 3.26, 2.2), (x, 3.6, 2.2), (x, 0.34, -2.2)] for x in (-2.8, 2.8)])
for s in signs:
    for y in (0.22, 2.91):
        box(3, s * 2.46, y, 1.79, 0.68, 0.38, 0.82)
    beam(6, (s * 2.41, 0.63, -1.62), (s * 2.41, 3.35, 2.07), 0.19, 0.18)
    beam(6, (s * 2.47, 1.75, 1.91), (s * 1.12, 3, 1.91), 0.22, 0.24)
box(6, 0, 3.1, 1.89, 5.6, 0.31, 0.36)
begin('mast', 1.4, 11, 1.4, 0.13)
lathe(4, 0, 0, [(0, 0.7), (0.82, 0.56), (1.04, 0.38)])
limb([(0, 0.87, 0, 0.28), (-0.42, 4, 0, 0.18), (-0.36, 7, 0, 0.16), (-0.53, 10.96, 0.21, 0.093)])
for y in (1.32, 6.7, 9.42):
    lathe(14, -0.38 if y > 2 else -0.09, 0, [(y, 0.26), (y + 0.12, 0.26)])
# Broken strips of the same flag, with different tails and folded returns.
beam(6, (-0.63, 10.55, 0.14), (0.62, 10.29, 0.21), 0.12)
for i, (x, end) in enumerate([(-0.41, 6.43), (-0.18, 7.86), (0.05, 6.89), (0.28, 8.14)]):
    rows = []
    for t, drift, z in [(0, 0, 0.17), (0.35, 0.07, 0.29), (0.69, -0.042, 0.035), (1, 0.16, 0.34)]:
        y = 10.55 - (x + 0.63) * 0.21
        y += (end - y) * t
        u = x + drift
        v = u + 0.225 - 0.109 * t**4
        z += 0.079 * sin(i * 2.4 + t * 4)
        rows.append([(u, y, z), (v, y - 0.25 * t, z + 0.04), (v, y - 0.25 * t, z + 0.09), (u, y, z + 0.05)])
    start = len(p.verts)
    loft(12, rows)
    for k in range(start, len(p.verts)):
        p.sways[k] = 0.19 * (10.6 - p.verts[k][2])
begin('cistern', 4.2, 5, 4.2)
lathe(
    4,
    0,
    0,
    [(0, 2.1), (0.48, 2.1), (0.69, 1.84), (3.91, 1.78), (4.29, 2.05), (5, 2.05), (5, 1.68), (3.87, 1.55)],
    12,
)
for y in (1.19, 3.68):
    lathe(14, 0, 0, [(y, 1.91), (y + 0.158, 1.91)], 12, False)


for i in range(6):
    a = tau * i / 6
    box(6, 1.78 * sin(a), 2.29, 1.78 * cos(a), 0.21, 3.32, 0.37, yaw=a)
begin('bent_pine_wood', 4, 9, 4, 0.16)
spine = [
    (-1.41, 0, 0, 0.32),
    (-1.22, 2.52, 0.23, 0.23),
    (0.22, 4.84, 0, 0.19),
    (0.35, 6.12, -0.15, 0.135),
    (1.28, 8.12, 0.08, 0.08),
    (1.34, 8.94, 0.11, 0.027),
]
limb(spine)
sprays = []
for i in range(16):
    t = i / 16
    y = 2.94 + 5.69 * t
    a, b = next((a, b) for a, b in zip(spine, spine[1:]) if b[1] >= y)
    base = Vector(a[:3]).lerp(Vector(b[:3]), (y - a[1]) / (b[1] - a[1]))
    end = base + Vector((cos(i * 2.39), -0.33, sin(i * 2.39))) * (1.26 - t)
    end.x = max(-1.61, min(1.59, end.x + 0.24))
    limb([(*base, 0.083), (*end, 0.031)], 5)
    if i % 5:
        sprays.append((end.lerp(base, 0.28), t))
    twig = end.lerp(base, 0.46)
    limb([(*twig, 0.044), (*(twig + Vector((0.21, 0.36, 0.19))), 0.01)], 4)
begin('bent_pine_leaf', 4, 9, 4, 0.18, True)
for v, t in sprays:
    leaves(*v, 0.64 - 0.38 * t, 0.29, 0.61 - 0.3 * t, 5)
    leaves(v.x + 0.13, v.y + 0.23, v.z, 0.45 - 0.21 * t, 0.38, 0.42 - 0.23 * t, 5)
    leaves(v.x + 0.08, v.y - 0.16, v.z + 0.18, 0.41 - 0.17 * t, 0.28, 0.44 - 0.2 * t, 4)
leaves(1.34, 8.42, 0.08, 0.33, 0.51, 0.36)


def giant(second):
    name = 'giant_b' if second else 'giant'
    begin(name, 16, 34, 16, 0.47)
    p.ao_distance = 2.6
    # Buttresses twist apart above the walk. Offsets break radial symmetry.
    for s in signs:
        for i, z in enumerate((-5.7, 0, 5.4)):
            x = s * (rng.uniform(3.57, 5.16) if i != 1 else 6.34)
            offset = rng.uniform(-0.72, 0.72)
            toe = Vector((x, 0, z))
            knee = Vector((x * 0.92, 1.65, z * 0.81 + offset))
            fork = Vector((s * (3.46 + 0.33 * second), 3.94, z * 0.67))
            hip = Vector((s * 1.59, 5.48, z * 0.43 + offset))
            limb([(*toe, 1.38), (*knee, 0.84), (*fork, 1.07), (*hip, 1.29), (0, 7.69, 0, 1.35)], 10)
            side = Vector((s * 0.42, 0, 0.66 if z >= 0 else -0.66))
            limb(
                [
                    (*(toe + side * 1.66), 0.51),
                    (*(knee + side), 0.44),
                    (*(fork + side), 0.54),
                    (*(hip + side * 1.4), 0.37),
                    (0, 8.26, 0, 0.18),
                ],
                7,
                7,
            )
            limb(
                [
                    (s * min(7.46, abs(x) + 1.85), 0, z * 0.8, 0.43),
                    (*(toe + side * 0.4 + Vector((0, 0.7, 0))), 0.67),
                    (*knee, 0.41),
                    (*fork, 0.13),
                ],
                6,
            )
    spine = (
        [
            (0, 5.18, 0, 1.95),
            (0.65, 8.7, 0, 1.78),
            (2.56, 13.4, -1, 1.62),
            (2, 18, -1, 1.32),
            (-1, 23, 1, 1.19),
            (-3, 27, 2, 0.82),
            (-2, 32, 1, 0.2),
        ]
        if second
        else [
            (0, 5.38, 0, 2.18),
            (-1, 9.3, 0.52, 1.87),
            (-3, 17, 0.4, 1.6),
            (-1.6, 20.5, 0, 1.45),
            (2.4, 26, -1, 1.22),
            (3, 31, -1, 0.3),
        ]
    )
    limb(spine, 17)
    for i in range(9):
        a = i * tau / 9
        ridge = []
        for j, (x, y, z, r) in enumerate(spine[:-1]):
            theta = a + 0.31 * sin(j * 1.39 + i) + j * 0.24
            ridge.append(
                (x + r * 0.94 * cos(theta), y, z + r * 0.94 * sin(theta), r * (0.09 if j == 0 else 0.2))
            )
        limb(ridge, 6, 6 if i % 3 else 7)
    tips = [spine[-1][:3]]
    for i in range(7):
        a = i * 2.38 + second * 2.14
        x, y, z, r = spine[2 + i % 3]
        end = (5 * cos(a), 21 + 1.47 * i, 5 * sin(a))
        mid = ((x + end[0]) * 0.5, y + 1.45, (z + end[2]) * 0.5)
        limb([(x, y, z, r * 0.71), (*mid, 0.73), (end[0], end[1] - 1, end[2], 0.54), (*end, 0.26)], 9)
        tips.append(end)
        shoot = (end[0] - 0.8 * sin(a), end[1] - 1, end[2] + 1.5 * cos(a))
        limb([(*mid, 0.34), (*shoot, 0.19), (shoot[0] + 0.72, shoot[1] + 1.51, shoot[2] - 0.52, 0.044)], 6)
        for j in range(2):
            u, v = mid[0] + j * 0.38, mid[2] + j * 0.27
            limb(
                [
                    (mid[0], mid[1], mid[2], 0.109),
                    (u, mid[1] - 1, v, 0.069),
                    (u + 0.23, mid[1] - rng.uniform(1.7, 5.1), v + 0.13, 0.018),
                ],
                4,
            )
    begin(name + '_crown', 16, 34, 16, 0.58, True)
    fringe = Random(819 if second else 231)
    for x, y, z in tips:
        leaves(x, y, z, 2.43, 1.63, 2.34, 9)
        for i in range(4):
            a = i * 1.57 + rng.random()
            leaves(
                x * 0.89 + 1.74 * cos(a), y + rng.uniform(-1.22, 1), z * 0.89 + 1.74 * sin(a), 1.4, 0.85, 1.26
            )
        for i in range(5):
            a = i * tau / 5 + fringe.random()
            u, v = x * 0.82 + 2.49 * cos(a), z * 0.82 + 2.44 * sin(a)
            leaves(u, y + fringe.uniform(-1.48, 1.23), v, 1.05, 0.56, 1.06, 5)


giant(False)
giant(True)
begin('root_arch', 9, 4.6, 2.4)
# Worn top, rounded shoulders and a torn undercut. Section order faces +X.
sections = [
    (-4.5, -2.77, 0, 0, -0.08),
    (-4.06, -2.64, 1.14, 1.4, -0.14),
    (-3.81, -2.28, 3.33, 2.82, -0.03),
    (-2.51, -1.84, 4.24, 3.32, 0.19),
    (-1.04, -0.93, 4.6, 3.57, 0.04),
    (0.93, 0.68, 4.6, 3.46, -0.04),
    (2.13, 1.91, 4.34, 3.22, -0.15),
    (3.36, 2.46, 3.55, 2.83, -0.18),
    (4.11, 2.57, 1.66, 1.74, 0.06),
    (4.5, 2.88, 0, 0, 0.12),
]
rows = []
for a, b, top, base, z in sections:
    row = []
    for t, d in [
        (0, -0.9),
        (0.18, -0.97),
        (0.77, -0.98),
        (1, -0.82),
        (1, 0.81),
        (0.73, 1),
        (0.22, 0.91),
        (0, 0.9),
    ]:
        row.append((a + (b - a) * t, top + (base - top) * t, z + d))
    rows.append(row[::-1])
loft(6, rows)
for s in signs:
    limb(
        [
            (-3.78, 0, 0.73 * s, 0.29),
            (-3.51, 1.37, 0.78 * s, 0.33),
            (-3.16, 3.06, 0.87 * s, 0.28),
            (-2.32, 3.74, 0.86 * s, 0.19),
            (-0.97, 4.36, 0.91 * s, 0.08),
        ],
        7,
        7,
    )
    limb(
        [
            (3.95, 0, 0.67 * s, 0.34),
            (3.48, 1.86, 0.68 * s, 0.25),
            (2.87, 3.22, 0.71 * s, 0.18),
            (2.03, 4.07, 0.72 * s, 0.06),
        ],
        6,
    )
limb(
    [
        (-4.37, 0, -0.21, 0.11),
        (-3.78, 1.91, -0.44, 0.2),
        (-3.37, 3.21, -0.37, 0.19),
        (-2.43, 4.11, 0.07, 0.17),
        (-1.07, 4.5, 0.57, 0.07),
    ],
    6,
    7,
)
begin('root_step', 3, 1.7, 3.2)
for i in range(10):
    h = (i + 1) * 0.17
    z = 1.44 - i * 0.32
    # Broken outer bark beside a planar, full-depth two-metre tread.
    left = -1.42 + 0.08 * sin(i * 2.71)
    right = 1.4 + 0.1 * cos(i * 1.81)
    edge = [
        (left, 0),
        (left + 0.16, 0.16),
        (right - 0.25, 0.16),
        (right, 0.07),
        (right - 0.1, -0.16),
        (left + 0.08, -0.16),
    ]
    loft(6, [[(x, y, z + d) for x, d in edge] for y in (0, h)])
    beam(7, (-1.18, h - 0.065, z + 0.114), (1.11, h - 0.065, z + 0.114), 0.11, 0.092)
rng.seed(119)
for name in ('cloister', 'cloister_ivy'):
    begin(name, 2.8, 4.2, 0.7)
    arcade()
    if name.endswith('ivy'):
        for x, h in [(-1.09, 1.84), (-0.91, 0.54)]:
            start = len(p.verts)
            add_ivy_strand(p, Vector((x, 4.14, 0.33)), (0, -1, 0), (0, 0, 1), h, rng, 0.072, 0.126)
            for i in range(start, len(p.verts)):
                x, b, y = p.verts[i]
                p.verts[i] = (max(-1.39, min(-1.045, x) if y < 3.36 else x), b, y)
begin('vault_rib', 6, 6.5, 0.8)
box(4, -2.61, 1.39, 0, 0.78, 2.78, 0.8)
for i in range(8):

    def curve(j, t):
        a = j * pi / 16
        return 3 - (5.27 + t) * cos(a), 2.72 + (3.17 + t) * sin(a)

    panel(2 if i % 3 else 3, [curve(i, 0), curve(i + 1, 0), curve(i + 1, 0.61), curve(i, 0.61)], -0.31, 0.31)
begin('fallen', 5, 1.6, 1.6)
loft(
    3,
    [
        [(x, 0.8 + r * cos(i * tau / 10), r * sin(i * tau / 10)) for i in range(10)]
        for x, r in [(-2.5, 0.8), (-2, 0.8), (-1.83, 0.56), (1.91, 0.48), (2.15, 0.76), (2.5, 0.76)]
    ],
)

begin('horn_post', 1.6, 5.2, 1.6, 0.14)
box(6, 0, 2.23, 0, 0.44, 4.46, 0.45)
lathe(4, 0, 0, [(0, 0.8), (0.74, 0.59), (0.95, 0.36)])
loft(
    14,
    [
        [(x, y + r * cos(i * tau / 10), r * sin(i * tau / 10)) for i in range(10)]
        for x, y, r in [
            (-0.8, 3.99, 0.083),
            (-0.31, 4.04, 0.12),
            (0.39, 4.36, 0.27),
            (0.8, 4.71, 0.49),
            (0.8, 4.71, 0.41),
            (0.42, 4.39, 0.19),
        ]
    ],
)
for y in (1.04, 3.48, 3.78):
    box(14, 0, y, 0, 0.52, 0.11, 0.52)
beam(6, (0, 3.17, 0), (0.62, 4.02, 0), 0.14)
box(7, 0, 1.59, 0.34, 0.19, 0.15, 0.87)
lathe(14, 0, 0.47, [(1.66, 0.14), (1.88, 0.32)])
lathe(23, 0, 0.47, [(1.88, 0.29), (1.96, 0.21)])
begin('camp', 3, 1.2, 3, 0.14)
for i in range(9):
    a = tau * i / 9
    box(4, 0.54 * sin(a), 0.13, 0.54 * cos(a), 0.34, rng.uniform(0.18, 0.26), 0.26, yaw=a, taper_top=0.83)
for s in signs:
    box(6, 1.18 * s, 0.24, 0, 0.59, 0.48, 1.92)
    box(7, 1.18 * s, 0.79, s * 0.56, 0.53, 0.62, 0.48, taper_top=0.83)
    box(11, 1.18 * s, 1.08, s * 0.56, 0.6, 0.24, 0.31)
    beam(6, (-0.29, 0.1, 0.11 * s), (0.28, 0.29, -0.11 * s), 0.16)
lathe(23, 0, 0, [(0.06, 0.37), (0.25, 0.26)])
for x in (-0.18, 0.08, 0.21):
    limb([(x, 0.21, 0, 0.13), (x - 0.08, rng.uniform(0.53, 0.87), 0.05, 0.013)], 5, 25)


for part in parts:
    w, h, d = part.norm_scale
    assert len(part.verts) <= 3000, part.name
    for x, b, y in part.verts:
        assert (
            abs(x) <= w / 2 + 0.0001 and -0.0001 <= y <= h + 0.0001 and -d / 2 - 0.0001 <= -b <= d / 2 + 0.18
        ), (part.name, x, y, -b)

pack('wilds', parts)
