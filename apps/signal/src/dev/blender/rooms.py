"""Splitwater joinery. W x H x D metres, Y up, back -Z, foot at origin.
All packed extents X/Z [-512,512], Y [0,1024] in 1024ths of nominal size.

partition_door (1.7 x 2.5 clear), partition, lattice 2.8 x 3.06 x .2;
post .4 x 3.06 x .4; cupboard 1.6 x 2.2 x .6; rack 2 x 1.9 x .4;
counter 2.6 x 1.1 x .8; crates 1.7 x 1.5 x 1.2; desk 1.8 x 1.2 x .9;
bench 2 x .5 x .45; cauldron 1.2 x 1.4 x 1.2; vats 2.4 x 1.3 x 1.2;
bookcase 2 x 2.4 x .5; gear 1.8 x 2.6 x .7; altar_niche 1.6 x 2.4 x .6;
candles .5 x 1.5 x .5; loaves 2 x 1.8 x .5; cloths 2 x 2 x .6;
cradle .9 x .8 x .6; rug 2.8 x .03 x 1.9; lamp .6 x 1 x .6;
herbs 1.8 x .8 x .4; tapestry 1.9 x 2.1 x .12.
"""

import sys
from math import cos, sin, tau
from pathlib import Path

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parent))
from mathutils import Vector
from architecture import _poly, plain_box
from parcel import Part, pack

parts = []
hands = (-1, 1)


def begin(name, w, h, d):
    global p
    p = Part(name, step=0.17)
    p.norm_scale = (w, h, d)
    parts.append(p)


def face(tag, *points):
    _poly(p, list(map(Vector, points)), tag, tint=0.94)


def box(tag, x, y, z, w, h, d, **kw):
    plain_box(p, x, y, z, w, h, d, tag, **kw)


def skin(tag, a, b):
    for i in range(len(a)):
        face(tag, a[i - 1], a[i], b[i], b[i - 1])


def cut(tag, path, z, depth, ends=True):
    a = [(x, y, z - depth / 2) for x, y in path]
    b = [(x, y, z + depth / 2) for x, y in path]
    if ends:
        skin(tag, a, b)
    else:
        for i in (0, 2):
            face(tag, a[i - 1], a[i], b[i], b[i - 1])
    face(tag, *reversed(a))
    face(tag, *b)


def bar(tag, x, y, u, v, z, w, d):
    direction = Vector((v - y, x - u)).normalized() * (w / 2)
    a, b = Vector((x, y)), Vector((u, v))
    cut(tag, [a - direction, a + direction, b + direction, b - direction], z, d)


def spun(tag, x, z, profile, n=8, cap=True):
    rows = [[(x + r * cos(tau * i / n), y, z - r * sin(tau * i / n)) for i in range(n)] for y, r in profile]
    for a, b in zip(rows, rows[1:]):
        skin(tag, a, b)
    if cap:
        face(tag, *rows[-1])


def diamond(tag, x, y, w, h, z):
    face(tag, (x - w / 2, y, z), (x, y - h / 2, z), (x + w / 2, y, z), (x, y + h / 2, z))


for name in ('partition_door', 'partition', 'lattice'):
    begin(name, 2.8, 3.06, 0.2)
    for s in hands:
        box(6, s * 1.325, 1.53, 0, 0.15, 3.06, 0.2)
    box(6, 0, 2.955, 0, 2.52, 0.21, 0.2)
    if name == 'partition_door':
        for s in hands:
            box(6, s * 0.93, 1.25, 0, 0.16, 2.5, 0.2)
            box(21, s * 1.13, 1.25, 0, 0.24, 2.5, 0.13)
            box(7, s * 0.96, 2.38, 0, 0.22, 0.12, 0.2)
        box(6, 0, 2.59, 0, 2.52, 0.18, 0.2)
        box(21, 0, 2.765, 0, 2.51, 0.17, 0.13)
    else:
        box(7, 0, 0.47, 0, 2.52, 0.94, 0.13)
        for x in (-0.81, -0.12, 0.64):
            box(6, x, 0.45, 0, 0.066, 0.9, 0.16)
        box(6, 0, 0.94, 0, 2.52, 0.12, 0.2)
        if name == 'partition':
            box(21, 0, 1.92, 0, 2.5, 1.86, 0.12)
            bar(6, -1.26, 1, 0.15, 2.86, 0, 0.14, 0.18)
            box(6, 0.61, 1.92, 0, 0.13, 1.89, 0.18)
        else:
            for s in hands:
                for k in range(-2, 3):
                    x = k * 0.74
                    a, b = max(-0.96, -1.26 - x), min(0.96, 1.26 - x)
                    bar(7, s * (x + a), 1.925 + a, s * (x + b), 1.925 + b, s * 0.03, 0.07, 0.06)

begin('post', 0.4, 3.06, 0.4)
for y, h, w, tag in [
    (0.15, 0.3, 0.4, 3),
    (0.34, 0.08, 0.36, 7),
    (1.65, 2.56, 0.21, 6),
    (2.49, 0.09, 0.27, 14),
    (2.93, 0.26, 0.4, 7),
]:
    box(tag, 0, y, 0, w, h, w)
for s in hands:
    bar(6, s * 0.05, 2.48, s * 0.15, 2.84, 0, 0.1, 0.17)
    box(7, 0, 2.72, s * 0.117, 0.142, 0.29, 0.059, taper_top=1.28)
    box(14, 0, 0.45, s * 0.108, 0.095, 0.224, 0.034)
box(6, 0, 2.92, 0, 0.384, 0.1, 0.404)


begin('cupboard', 1.6, 2.2, 0.6)
box(6, 0, 1.11, -0.07, 1.42, 1.94, 0.46)
box(7, 0, 2.13, 0, 1.6, 0.14, 0.6)
box(6, 0, 0.14, 0, 1.5, 0.14, 0.56)
for s in hands:
    box(6, s * 0.59, 0.06, 0, 0.18, 0.12, 0.44)
    box(7, s * 0.35, 1.13, 0.195, 0.66, 1.79, 0.09)
    for y in (0.52, 1.77):
        box(14, s * 0.56, y, 0.25, 0.32, 0.067, 0.04)
    box(14, s * 0.09, 1.09, 0.27, 0.08, 0.18, 0.06)
    diamond(6, s * 0.35, 1.2, 0.44, 1.11, 0.242)
    diamond(11, s * 0.35, 1.2, 0.24, 0.71, 0.246)

begin('rack', 2, 1.9, 0.4)
for s in hands:
    box(6, s * 0.86, 0.95, -0.1, 0.14, 1.9, 0.2)
    box(7, s * 0.86, 0.07, 0, 0.27, 0.14, 0.4)
for y in (0.32, 1.36):
    box(7, 0, y, -0.022, 2, 0.15, 0.13)
for x, top, tip in [(-0.62, 1.76, 0.19), (-0.27, 1.88, 0.05), (0.12, 1.71, 0.48)]:
    box(6, x, (top + 1.4) / 2, 0.1, 0.07, top - 1.4, 0.08)
    box(14, x, 1.42, 0.1, 0.33, 0.073, 0.12, skip=("-z",))
    diamond(11, x, top - 0.032, 0.114, 0.133, 0.145)
    cut(14, [(x - 0.085, 1.4), (x - 0.06, tip + 0.2), (x, tip), (x + 0.06, tip + 0.2), (x + 0.085, 1.4)], 0.09, 0.07)
    face(21, (x, tip, 0.127), (x + 0.06, tip + 0.2, 0.127), (x + 0.084, 1.39, 0.127), (x, 1.39, 0.153))
bar(7, 0.44, 0.14, 0.62, 1.73, 0.1, 0.08, 0.1)
cut(14, [(0.5, 1.5), (0.88, 1.32), (0.93, 1.7), (0.5, 1.64)], 0.09, 0.16)


def loaf(x, y, z, w):
    # Low, hand-scored split crown, flat base.
    a = [
        (x + w * u, y + w * v, z + w * t)
        for u, t, v in [
            (-0.5, 0, 0),
            (-0.3, 0.24, 0),
            (0.29, 0.25, 0),
            (0.5, 0, 0),
            (0.27, -0.23, 0),
            (-0.3, -0.23, 0),
        ]
    ]
    b = [(x + 0.94 * (u - x), y + w * (0.208 + 0.035 * sin(u * 8)), z + 0.93 * (t - z)) for u, _, t in a]
    c = [(x + 0.68 * (u - x), y + w * (0.33 + 0.02 * sin(u * 9)), z + 0.65 * (t - z)) for u, _, t in a]
    base = len(p.verts)
    for pt in a + b + c + [(x - 0.05 * w, y + 0.41 * w, z)]:
        p.add_vert(pt, 1, 0, 0, tag=11)
    # Knife cuts open pale flour under the crust. Follow both halves of the crown.
    for u in (-0.147, 0.097):
        face(
            21,
            (x + w * (u - 0.09), y + 0.218 * w, z + 0.236 * w),
            (x + w * (u + 0.04), y + 0.358 * w, z + 0.17 * w),
            (x + w * (u + 0.102), y + 0.403 * w, z - 0.04 * w),
            (x + w * (u - 0.02), y + 0.366 * w, z + 0.147 * w),
        )
    for i in range(6):
        j, k = base + i, base + (i + 1) % 6
        p.join(j, k, k + 6, j + 6)
        p.join(j + 6, k + 6, k + 12, j + 12)
        p.faces.append((j + 12, k + 12, base + 18))


begin('counter', 2.6, 1.1, 0.8)
box(6, 0, 0.44, 0, 2.41, 0.88, 0.68)
box(7, 0, 0.87, 0, 2.6, 0.1, 0.8)
for x in (-1.12, -0.41, 1.12):
    box(7, x, 0.43, 0, 0.113, 0.86, 0.75)
box(7, 0.41, 0.47, 0.01, 1.34, 0.54, 0.68)
for x, z in [(-0.97, -0.04), (-0.55, 0.08), (-0.1, 0.03)]:
    loaf(x, 0.92, z, 0.439)
spun(14, 0.77, -0.08, [(0.92, 0.12), (1.08, 0.23), (1.08, 0.2), (0.97, 0.1)], 7)

# A towel caught under the bowl, with one corner curling over the board.
face(21, (0.32, 0.926, -0.36), (0.37, 0.926, 0.407), (0.94, 0.926, 0.407), (1.1, 0.926, -0.3))
for a, b, c, d in [(0.37, 0.63, 0.44, 0.36), (0.63, 0.94, 0.36, 0.47)]:
    left = 0.449 if a == 0.63 else 0.425
    right = 0.449 if b == 0.63 else 0.425
    face(21, (a, 0.926, 0.407), (a, c, left), (b, d, right), (b, 0.926, 0.407))
    face(
        12,
        (a, c + 0.07, left + 0.004),
        (a, c + 0.024, left + 0.004),
        (b, d + 0.024, right + 0.004),
        (b, d + 0.07, right + 0.004),
    )

begin('crates', 1.7, 1.5, 1.2)
for x, y, z, w in [(-0.425, 0, 0, 0.85), (0.43, 0, -0.09, 0.84), (0.17, 0.75, -0.04, 0.91)]:
    box(7, x, y + 0.375, z, w - 0.06, 0.74, 1.08)
    for s in hands:
        box(6, x + s * (w / 2 - 0.05), y + 0.375, z, 0.1, 0.75, 1.2 if x < 0 else 1.12)
    for v in (0.06, 0.69):
        box(6, x, y + v, z, w - 0.15, 0.108, 1.107)
    bar(6, x - w / 2 + 0.085, y + 0.055, x + w / 2 - 0.085, y + 0.695, z + 0.541, 0.103, 0.05)


def trestles(height, width, depth):
    for s in hands:
        box(6, s * width * 0.36, height / 2, 0, 0.14, height, depth * 0.62)
        box(7, s * width * 0.36, 0.05, 0, 0.2, 0.1, depth)
    box(6, 0, height * 0.52, 0, width * 0.87, 0.1, 0.12)
    box(7, 0, height - 0.057, 0, width, 0.114, depth)
    for s in hands:
        box(14, s * width * 0.439, height * 0.52, 0, 0.047, 0.175, 0.061, yaw=s * 0.09)


begin('desk', 1.8, 1.2, 0.9)
trestles(0.87, 1.8, 0.9)
box(21, -0.12, 0.885, 0, 0.97, 0.022, 0.63, yaw=-0.13)
for x in (-0.62, 0.39):
    box(21, x, 0.915, 0, 0.1, 0.1, 0.66, yaw=-0.13)
spun(16, 0.65, -0.16, [(0.87, 0.082), (0.98, 0.095), (1.04, 0.05)], 6)
cut(21, [(0.64, 1), (0.84, 1.12), (0.88, 1.2), (0.78, 1.18)], -0.16, 0.02)

# Inked coast, river mouth and two red waypoints on the chart.
shore = [(-0.49, -0.16), (-0.37, -0.04), (-0.14, -0.08), (-0.19, 0.085), (0.041, 0.16), (0.21, 0.069)]
for (x, z), (u, v) in zip(shore, shore[1:]):
    face(6, (x, 0.899, z), (x + 0.021, 0.899, z + 0.013), (u + 0.021, 0.899, v + 0.013), (u, 0.899, v))
for x, z in (shore[1], shore[4]):
    face(12, (x - 0.04, 0.902, z), (x, 0.902, z + 0.045), (x + 0.04, 0.902, z), (x, 0.902, z - 0.045))

begin('bench', 2, 0.5, 0.45)
trestles(0.5, 2, 0.45)
for s in hands:
    bar(6, s * 0.72, 0.18, s * 0.48, 0.41, 0, 0.08, 0.14)

begin('cauldron', 1.2, 1.4, 1.2)
spun(16, 0, 0, [(0, 0.6), (0.14, 0.56), (0.14, 0.48)], cap=False)
spun(23, 0, 0, [(0.08, 0.47), (0.17, 0.36)], 7)
for a in (-0.66, 0.66):
    box(16, 0, 0.19, 0, 0.89, 0.089, 0.171, yaw=a)
spun(14, 0, 0, [(0.3, 0.2), (0.45, 0.44), (0.77, 0.5), (0.92, 0.39), (0.96, 0.44), (0.96, 0.35), (0.8, 0.39)], 7)
for s in hands:
    bar(16, s * 0.52, 0.05, s * 0.4, 0.86, 0, 0.075, 0.09)
    bar(14, s * 0.46, 0.81, s * 0.18, 1.37, 0, 0.056, 0.06)
box(7, 0, 1.36, 0, 0.42, 0.08, 0.09)

begin('vats', 2.4, 1.3, 1.2)
for x, h, dye in [(-0.6, 1.3, 12), (0.6, 0.84, 9)]:
    spun(7, x, 0, [(0, 0.45), (h, 0.59), (h, 0.525), (h - 0.18, 0.5)], cap=False)
    for y in (0.12, h - 0.18):
        r = 0.47 + 0.14 * y / h
        spun(14, x, 0, [(y, r), (y + 0.09, r + 0.01)], cap=False)
    face(dye, *((x + 0.52 * cos(i * tau / 8), h - 0.12, -0.52 * sin(i * tau / 8)) for i in range(8)))


def shelves(h, levels, closed=False):
    for s in hands:
        box(6, s * 0.94, h / 2, 0, 0.12, h, 0.5)
    if closed:
        box(16, 0, h / 2, -0.21, 1.8, h, 0.08)
    for y in levels:
        box(7, 0, y - 0.043, 0, 1.8, 0.086, 0.49)


begin('bookcase', 2, 2.4, 0.5)
shelves(2.4, [0.16, 0.75, 1.26, 1.81, 2.4], True)
for i, y in enumerate((0.16, 0.75, 1.26, 1.81)):
    for j in range(5):
        x = -0.865 + j * 0.28
        h = 0.29 + ((i * 3 + j * 7) % 5) * 0.031
        dx = 0.12 if j == 4 else 0
        tag = [6, 12, 7, 21, 9][(i + j) % 5]
        a, b = x, x + 0.268
        face(tag, (a, y, 0.19), (b, y, 0.19), (b + dx, y + h, 0.19), (a + dx, y + h, 0.19))
        face(21, (a + dx, y + h, 0.19), (b + dx, y + h, 0.19), (b + dx, y + h, -0.18), (a + dx, y + h, -0.18))
        face(
            11,
            (a + 0.02, y + 0.08, 0.193),
            (b - 0.02, y + 0.08, 0.193),
            (b - 0.02, y + 0.109, 0.193),
            (a + 0.02, y + 0.109, 0.193),
        )
        if dx:
            face(
                tag,
                (x + 0.268, y, 0.19),
                (x + 0.268, y, -0.18),
                (x + 0.268 + dx, y + h, -0.18),
                (x + 0.268 + dx, y + h, 0.19),
            )

begin('gear', 1.8, 2.6, 0.7)
box(6, 0, 1.3, -0.24, 0.24, 2.6, 0.22)
box(14, 0, 1.43, 0, 0.34, 0.34, 0.7)
for i in range(8):
    a = tau * i / 8

    def spoke(r, t=0):
        return r * cos(a + t), 1.43 + r * sin(a + t)

    cut(
        7,
        [spoke(0.54, -tau / 16), spoke(0.74, -tau / 16), spoke(0.74, tau / 16), spoke(0.54, tau / 16)],
        0.06,
        0.21,
        False,
    )
    cut(6, [spoke(0.71, -0.12), spoke(0.9, -0.075), spoke(0.9, 0.075), spoke(0.71, 0.12)], 0.06, 0.15)
    if i in (0, 2):
        bar(6, *spoke(-0.59), *spoke(0.59), 0.06, 0.13, 0.14)

begin('altar_niche', 1.6, 2.4, 0.6)
box(3, 0, 0.42, 0, 1.41, 0.84, 0.54)
box(2, 0, 0.89, 0, 1.6, 0.15, 0.6)
cut(16, [(-0.62, 0.94), (0.62, 0.94), (0.62, 1.87), (0, 2.4), (-0.62, 1.87)], -0.25, 0.1)
for s in hands:
    box(3, s * 0.6, 1.4, -0.08, 0.16, 1.02, 0.42)
    bar(2, s * 0.71, 1.79, 0, 2.33, -0.08, 0.16, 0.44)
diamond(11, 0, 1.58, 0.69, 1.11, -0.18)
diamond(12, 0, 1.58, 0.46, 0.73, -0.17)
diamond(23, 0, 1.58, 0.25, 0.45, -0.16)

begin('candles', 0.5, 1.5, 0.5)
spun(14, 0, 0, [(0, 0.25), (0.06, 0.25), (0.17, 0.059), (0.92, 0.035), (1.05, 0.24), (1.09, 0.25)])
for x, z, h in [(-0.139, 0, 1.32), (0.11, -0.07, 1.41), (0.05, 0.11, 1.23)]:
    spun(21, x, z, [(1.09, 0.061), (h, 0.056)], 6)
    spun(23, x, z, [(h, 0.022), (h + 0.03, 0.035), (h + 0.09, 0.004)], 5)

begin('loaves', 2, 1.8, 0.5)
shelves(1.8, [0.19, 0.65, 1.12, 1.55])
for i, y in enumerate((0.19, 0.65, 1.12, 1.55)):
    for x in [-0.42, 0.29] if i % 2 else [-0.56, 0.05, 0.61]:
        loaf(x, y, 0.041, 0.58 if i % 2 else 0.51)

begin('cloths', 2, 2, 0.6)
for s in hands:
    box(6, s * 0.92, 1, -0.12, 0.105, 2, 0.12)
    box(6, s * 0.92, 0.07, 0, 0.15, 0.14, 0.6)
    box(6, s * 0.92, 1.194, 0.04, 0.1, 0.097, 0.34)
for y, z in [(1.88, -0.12), (1.25, 0.15)]:
    box(7, 0, y, z, 2, 0.081, 0.09)
for x, tag, y, z, bottom in [
    (-0.81, 12, 1.94, -0.12, 0.25),
    (-0.16, 11, 1.94, -0.12, 0.51),
    (0.35, 9, 1.94, -0.12, 0.35),
    (-0.42, 21, 1.31, 0.15, 0.07),
]:
    prev = None
    for i in range(4):
        u = x + i * 0.18
        v = bottom + [0.084, 0.02, -0.06, 0.047][i]
        t = z + 0.08 + 0.065 * (i % 2)
        drift = 0.046 * cos(i * 2 + x * 7)
        row = [
            (u, y - 0.34, z - 0.08),
            (u, y, z - 0.06),
            (u, y, t),
            (u + drift, v + 0.14, t),
            (u + drift, v + 0.09, t),
            (u + drift, v, t),
        ]
        if prev:
            for j in range(5):
                face(6 if j == 3 else tag, prev[j], prev[j + 1], row[j + 1], row[j])
        prev = row

begin('cradle', 0.9, 0.8, 0.6)
for s in hands:
    box(6, s * 0.39, 0.42, 0, 0.12, 0.76, 0.48)
    box(7, 0, 0.43, s * 0.226, 0.68, 0.28, 0.07)
    # Three soles form a rocking foot, with daylight under the toes.
    box(7, s * 0.39, 0.047, 0, 0.12, 0.094, 0.2)
    for end in hands:
        a = [(s * 0.39 + u, y, end * 0.1) for u, y in [(-0.06, 0), (0.06, 0), (0.06, 0.094), (-0.06, 0.094)]]
        b = [(u, y + 0.072, end * 0.3) for u, y, _ in a]
        skin(7, a, b)
        face(7, *b)
    box(6, s * 0.39, 0.77, 0, 0.144, 0.06, 0.54)
    diamond(11, s * 0.39, 0.65, 0.084, 0.16, 0.246)
box(21, 0, 0.44, 0, 0.68, 0.18, 0.42)
box(21, -0.19, 0.56, 0, 0.23, 0.13, 0.35, yaw=0.13)
box(12, 0.12, 0.55, 0.07, 0.35, 0.086, 0.45)


begin('rug', 2.8, 0.03, 1.9)
box(12, 0, 0.012, 0, 2.51, 0.024, 1.9, skip=('-y',))
for s in hands:
    box(11, s * 1.11, 0.027, 0, 0.075, 0.006, 1.734, skip=('-y',))
    box(11, 0, 0.027, s * 0.83, 2.145, 0.006, 0.074, skip=('-y',))
    for i in range(17):
        z = -0.92 + i * 0.108
        face(
            21,
            (s * 1.24, 0.018, z),
            (s * (1.4 - 0.022 * (i % 4)), 0.008, z + 0.018),
            (s * 1.36, 0.01, z + 0.07),
            (s * 1.24, 0.018, z + 0.096),
        )
for r, tag, y in [(1, 11, 0.026), (0.78, 6, 0.028), (0.47, 12, 0.03)]:
    face(tag, (-r, y, 0), (0, y, 0.68 * r), (r, y, 0), (0, y, -0.68 * r))

begin('lamp', 0.6, 1, 0.6)
spun(14, 0, 0, [(0, 0.06), (0.1, 0.23), (0.15, 0.22)], 6)
spun(23, 0, 0, [(0.15, 0.19), (0.54, 0.25)], 6)
spun(14, 0, 0, [(0.54, 0.3), (0.59, 0.3), (0.73, 0.067)], 6)
for i in range(6):
    a = i * tau / 6
    # Uprights splay with the glazing all the way to the hood.
    u, v = cos(a), sin(a)

    def rim(y, r):
        return [(r * u + x, y, r * v + z) for x, z in [(-0.02, -0.02), (-0.02, 0.02), (0.02, 0.02), (0.02, -0.02)]]

    skin(14, rim(0.14, 0.19), rim(0.55, 0.25))
# Bent links and belt break up the luminous pane.
spun(16, 0, 0, [(0.32, 0.225), (0.35, 0.23)], 6, False)
for y in (0.76, 0.85, 0.94):
    for s in hands:
        for end in hands:
            face(
                14,
                (0, y + end * 0.06, 0),
                (s * 0.043, y, 0.015 * s),
                (s * 0.021, y, 0.008 * s),
                (0, y + end * 0.027, 0),
            )

begin('herbs', 1.8, 0.8, 0.4)
box(7, 0, 0.73, 0, 1.8, 0.07, 0.08)
for s in hands:
    box(14, s * 0.83, 0.74, 0, 0.057, 0.12, 0.12)
for i, x in enumerate((-0.65, -0.34, 0.03, 0.32, 0.63)):
    y = (i * 3 % 5) * 0.045
    spun(9, x, 0, [(y + 0.047, 0.038), (y + 0.173, 0.114), (0.62, 0.024)], 4, cap=False)
    box(11, x, 0.66, 0, 0.067, 0.19, 0.08, skip=("-y", "+y"))
    for j in range(6):
        a = j * tau / 6 + i
        u, t = cos(a), sin(a)
        face(
            9,
            (x, 0.58, 0),
            (x + 0.14 * u - 0.061 * t, y + 0.19, 0.14 * t + 0.061 * u),
            (x + 0.21 * u, y + 0.058 * (j % 3), 0.21 * t),
            (x + 0.14 * u + 0.061 * t, y + 0.19, 0.14 * t - 0.061 * u),
        )

begin('tapestry', 1.9, 2.1, 0.12)
box(7, 0, 2.045, 0, 1.9, 0.11, 0.12, skip=('-z',))
for i in range(9):
    u = -0.855 + i * 0.19
    y = 0.15 + abs(i - 4) * 0.096 + 0.04 * sin(i * 1.6)
    face(11 if i in (0, 8) else 12, (u, y, 0), (u + 0.19, y, 0), (u + 0.19, 2.03, 0), (u, 2.03, 0))
    face(11, (u, y + 0.02, 0.01), (u + 0.19, y, 0.01), (u + 0.095, max(0, y - 0.18), 0.01))
for tag, w, h, z in [(11, 1.27, 1.6, 0.016), (6, 1.1, 1.34, 0.022), (21, 0.79, 1, 0.027), (12, 0.51, 0.78, 0.03)]:
    diamond(tag, 0, 1.13, w, h, z)

# Two climbing stems around the house sign.
for s in hands:
    for i in range(4):
        x, y = s * (0.48 - 0.102 * i), 1.66 + 0.085 * i
        face(21, (x, y, 0.036), (x + s * 0.142, y - 0.014, 0.036), (x + s * 0.17, y + 0.153, 0.036))
        diamond(11, s * 0.756, 0.76 + i * 0.34, 0.125, 0.2, 0.043)

for part in parts:
    assert 60 <= len(part.verts) <= 450, (part.name, len(part.verts))
    # Fit the last few millimetres of chamfers and irregular hems to the placement envelope.
    w, h, d = part.norm_scale
    axes = []
    for axis, span, start in zip(zip(*part.verts), (w, d, h), (-w / 2, -d / 2, 0)):
        low = min(axis)
        scale = span / (max(axis) - low)
        axes.append([start + (v - low) * scale for v in axis])
    part.verts = list(zip(*axes))

pack('rooms', parts)
