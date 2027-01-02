"""Splitwater. Metres W x H x D, Y up, bottom centre, +Z to street.

2.8 x 3.4 x .5 bays: wall_a, wall_b (blind), window_a (.9 x 1.5
at 1, mullion), window_b (paired lancets), door (1.7 x 2.6 clear),
arcade (2.2 x 2.9 clear), loft_a (glazed), loft_b, ruin_a/b (1.2–3.4).
quoin .62 x 3.4 x .62; gable 8.4 x 4.2 x .5; roof, roof_broken
2.8 x 4.2 x 4.7 (+Z eave); hip 6 x 5.5 x 6; dormer 1.8 x 2 x 1.8;
chimney .9 x 2.6 x .9; parapet 2.8 x 1 x .42; rail 2.8 x 1.05 x .14.
slab, boards, flags 2.8 x .34 x 2.8; flight 2.4 x 1.7 x 3.2 and steps 1.3 x 1.7 x 2.8
rise to -Z in ten; rampart, rampart_b 2.8 x 3.4 x 1.2; span 8.4 x 4.2
x 3.2 (7.2 wide arch); pier 1.7 x 4.2 x 3.2; crown 5.6 x 7.5 x 5.6
(floor .4, 1.7 x 2.8 clear); wheel 1.1 x 5.2 x 5.2; hoist .5 x 1.7
x 2.8; awning 2.8 x 1 x 2.2. hearth 1.8 x 2.6 x .8; millstone 1.9 x
1.3 x 1.9; table 2.2 x .85 x 1; shelf 2 x 2.1 x .45; barrels 1.5 x
1.2 x 1.2; loom 1.8 x 2 x 1.2; bed 2.1 x .9 x 1.1; anvil 1.4 x 1.1
x .9; sacks 1.3 x .9 x 1; basin 2.4 x 1.1 x 2.4; statue 1.2 x 3.1 x 1.2.

Measured packed bounds, in 1/1024 of each nominal dimension:
X and Z [-512,512], Y [0,1024] except as follows. Front Z maxima:
wall_a 760, wall_b 847, door 840, arcade 792, window_a 868,
window_b 813, loft_a and loft_b 875, ruin_a 820, ruin_b 850,
span 565, rampart_b 623, rampart 658, parapet 917, gable 832, hearth 712.
Rear Z minima: walls, windows, door and arcade -594; lofts -655.
dormer X [-510,510] Y [0,1022]; hoist X [-410,410] Y [1,1024];
barrels X [-512,498] Z [-478,455]; sacks Z [-471,481].
"""

import sys
from math import cos, sin, pi, tau
from pathlib import Path
from random import Random

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parent))
from mathutils import Vector
from architecture import _poly, add_ivy_strand, chamfer_box, plain_box, relief_block, stone_tag
from parcel import Part, pack

parts = []
rng = Random(534)


def begin(name, w=2.8, h=3.4, d=0.5, step=0.17):
    global p
    p = Part(name, step=step)
    p.norm_scale = (w, h, d)
    parts.append(p)


def face(tag, *points, tint=0.93):
    _poly(p, list(map(Vector, points)), tag, tint=tint)


def box(tag, x, y, z, w, h, d, **kw):
    plain_box(p, x, y, z, w, h, d, tag, **kw)


def strip(tag, a, b, width, depth=None):
    a, b = Vector(a), Vector(b)
    axis = (b - a).normalized()
    side = axis.cross(Vector((0, 0, 1)))
    if side.length < 0.01:
        side = Vector((1, 0, 0))
    u = side.normalized() * (width / 2)
    v = axis.cross(u).normalized() * ((depth or width) / 2)
    sweep(tag, [a - u - v, a + u - v, a + u + v, a - u + v], b - a)


def sweep(tag, points, delta, skip=()):
    """Extrude a convex face, CCW seen from the advancing end."""
    a = list(map(Vector, points))
    b = [v + Vector(delta) for v in a]
    if 'back' not in skip:
        face(tag, *reversed(a))
    if 'front' not in skip:
        face(tag, *b)
    for i in range(len(a)):
        if i not in skip:
            j = (i + 1) % len(a)
            face(tag, a[i], a[j], b[j], b[i])


def panel(tag, path, back, front, skip=()):
    sweep(tag, [(x, y, back) for x, y in path], (0, 0, front - back), skip)


def turn(tag, x, z, profile, n=8, phase=0, cap=True):
    """Ring profile in (height, radius), bottom to top, then inward."""

    def ring(y, r):
        return [(x + r * cos(tau * i / n + phase), y, z - r * sin(tau * i / n + phase)) for i in range(n)]

    rows = [ring(*point) for point in profile]
    for a, b in zip(rows, rows[1:]):
        for i in range(n):
            face(tag, a[i - 1], a[i], b[i], b[i - 1])
    if cap:
        face(tag, *rows[-1])


def dress(x, y, z, w, h, depth, tag=None):
    relief_block(p, x, y, z, w, h, depth, tag or stone_tag(rng), 0.045, rng, 0.018)


def ivy(x, y, z, length):
    add_ivy_strand(p, Vector((x, y, z)), (0, -1, 0), (0, 0, 1), length, rng, 0.133, 0.16)


def lining(a, b, height=3.4):
    # Return the dark chair rail into each reveal, never across an opening.
    rail = min(0.9, height)
    count = max(1, round((b - a) / 0.37))
    for i in range(count):
        x, u = (a + (b - a) * j / count for j in (i, i + 1))
        z = -0.25 - (i % 3) * 0.004
        face(6 if i % 3 else 7, (x, 0, -0.25), (x, rail, -0.25), (u, rail, z), (u, 0, z))
        if z < -0.25:
            face(6, (u, 0, z), (u, rail, z), (u, rail, -0.25), (u, 0, -0.25))
    if height > rail:
        face(21, (a, rail, -0.25), (a, height, -0.25), (b, height, -0.25), (b, rail, -0.25))
    box(7, (a + b) / 2, rail - 0.045, -0.27, b - a, 0.09, 0.04, skip=("+z",))


def opening(
    width,
    spring,
    rise,
    sill=0,
    half=1.4,
    height=3.4,
    depth=0.25,
    centre=0,
    stops=None,
    pointed=False,
    rim=0.18,
    n=8,
    cap=False,
    ends=False,
):
    """Arch cut through the entire bay. Spandrel strips meet at radial joints."""
    r = width / 2
    back = -depth if stops is None else stops
    inside = back == -0.25
    omit = ('back',) if inside else ()
    if depth == 0.25 and stops is not None:
        lining(-half, half)
    if stops is not None:
        box(
            3,
            centre,
            height / 2,
            (back - depth) / 2,
            half * 2,
            height,
            depth + back,
            skip=("-y",) if ends else ("+x", "-x", "-y") + (("-z",) if depth == 0.25 else ()),
        )
    for s in (-1, 1):
        a, b = sorted((centre + s * r, centre + s * half))
        panel(
            2,
            [(a, 0), (b, 0), (b, height), (a, height)],
            back,
            depth,
            omit + (0, 3 if s == 1 else 1) + (() if ends else (1 if s == 1 else 3,)) + (() if cap else (2,)),
        )
        if inside:
            lining(a, b)
        x = centre + s * r
        u, v = (back, depth) if s == 1 else (depth, back)
        if inside and sill:
            # Leave the outer stone return intact; limewash only the room side.
            z = -0.04
            for tag, start, end in [(21, back, z), (2, z, depth)]:
                u, v = (start, end) if s == 1 else (end, start)
                face(tag, (x, sill, u), (x, sill, v), (x, spring, v), (x, spring, u))
        else:
            face(2, (x, sill, u), (x, sill, v), (x, spring, v), (x, spring, u))
        dress(centre + s * (r + rim / 2), spring - 0.075, depth, rim, 0.15, 0.12, 3)
    if sill:
        panel(
            2,
            [(centre - r, 0), (centre + r, 0), (centre + r, sill), (centre - r, sill)],
            back,
            depth,
            omit + (0, 1, 3),
        )
        if inside:
            lining(centre - r, centre + r, sill)

    def point(i, offset):
        a = i * pi / n
        return centre - (r + offset) * cos(a), spring + (rise + offset) * sin(a) ** (1.7 if pointed else 1)

    for i in range(n):
        a, b = point(i, 0), point(i + 1, 0)
        path = [a, b, (b[0], height), (a[0], height)]
        panel(1, path, back, depth, omit + ((1, 3) if cap else (1, 2, 3)))
        if inside:
            face(21, *((x, y, back) for x, y in reversed(path)))
        t = rim * (1.23 if i == n // 2 else rng.uniform(0.86, 1))
        panel(
            stone_tag(rng),
            [a, b, point(i + 1, t), point(i, t)],
            depth,
            depth + rng.uniform(0.065, 0.135),
            ('back',),
        )


def jambs(radius, spring, band):
    for sign in (-1, 1):
        for y, h, w, d in [
            (0.2, 0.4, band + 0.06, 0.13),
            (0.46, 0.12, band + 0.04, 0.105),
            ((spring + 0.37) / 2, spring - 0.67, band - 0.04, 0.075),
            (spring - 0.23, 0.16, band, 0.11),
        ]:
            dress(sign * (radius + w / 2), y, 0.25, w, h, d, 3)


def wall():
    begin('wall_a')
    lining(-1.4, 1.4)
    box(2, 0, 1.7, 0, 2.8, 3.4, 0.5, skip=("+x", "-x", "-y", "+y", "-z"))
    for y, h, cuts in [
        (0.21, 0.42, [-1.4, -0.59, 0.66, 1.4]),
        (0.57, 0.3, [-1.4, 0.16, 1.4]),
        (2.93, 0.26, [-1.4, -0.85, 0.57, 1.4]),
    ]:
        for a, b in zip(cuts, cuts[1:]):
            dress((a + b) / 2, y, 0.25, b - a, h, rng.uniform(0.05, 0.115))
    ivy(-0.63, 3.33, 0.212, 1.96)
    ivy(-0.94, 3.28, 0.224, 0.98)
    begin('wall_b')
    opening(1.46, 1.89, 0.78, 0.43, stops=-0.12)
    dress(0, 0.34, 0.25, 1.96, 0.18, 0.16)
    for sign in (-1, 1):
        dress(sign * 0.826, 1.12, 0.25, 0.19, 1.38, 0.094)
        strip(3, (sign * 0.69, 0.51, -0.04), (sign * 0.22, 1.26, -0.04), 0.115, 0.15)
    dress(0, 1.59, -0.12, 0.18, 1.87, 0.14, 3)
    dress(0, 1.31, -0.12, 1.45, 0.17, 0.13, 3)
    begin('door')
    opening(1.704, 2.604, 0.55, n=9)
    jambs(0.852, 2.604, 0.29)
    panel(3, [(-0.095, 3.159), (0.095, 3.159), (0.166, 3.4), (-0.166, 3.4)], 0.25, 0.41, ('back',))
    ivy(-1.07, 3.34, 0.235, 1.05)
    begin('arcade')
    opening(2.204, 2.904, 0.31, rim=0.14, n=9)
    jambs(1.102, 2.904, 0.212)
    begin('window_a')
    opening(0.9, 2.05, 0.45, 1)
    box(3, 0, 1.75, 0.1, 0.105, 1.5, 0.26)
    dress(0, 0.91, 0.25, 1.41, 0.18, 0.17)
    panel(7, [(0.55, 1.06), (1.03, 0.97), (1.18, 2.27), (0.7, 2.33)], 0.26, 0.344)
    for y in (1.19, 2.06):
        strip(14, (0.48, y, 0.36), (1.05, y - 0.07, 0.36), 0.07, 0.04)
    strip(7, (0.62, 1.19, 0.35), (1.08, 2.06, 0.35), 0.094, 0.04)
    dress(0, 2.55, 0.25, 0.28, 0.16, 0.152, 3)
    begin('window_b')
    for s in (-1, 1):
        opening(0.49, 2.03, 0.77, 0.87, 0.7, centre=0.7 * s, pointed=True, n=6, rim=0.14)
        dress(0.7 * s, 0.79, 0.25, 0.92, 0.16, 0.14)
    for glazed in (True, False):
        begin('loft_a' if glazed else 'loft_b')
        for s in (-1, 1):
            box(6, s * 1.14, 1.7, -0.285, 0.155, 3.4, 0.07, skip=("+z", "+y", "-y"))
        if glazed:
            for s in (-1, 1):
                box(21, s * 0.995, 1.7, 0, 0.81, 3.4, 0.5, skip=("-y", "+y", "+x" if s == 1 else "-x"))
            for y, h in ((0.52, 1.04), (3, 0.8)):
                box(21, 0, y, 0, 1.18, h, 0.5, skip=("+x", "-x", "-y" if y < 1 else "+y"))
            box(22, 0, 1.82, -0.07, 1.18, 1.56, 0.04)
            for x in (-0.59, -0.19, 0.19, 0.59):
                box(7, x, 1.82, 0.13, 0.08, 1.56, 0.36)
            box(6, 0, 2.09, 0.12, 1.18, 0.085, 0.33)
        else:
            box(21, 0, 1.7, 0, 2.8, 3.4, 0.5, skip=("+x", "-x", "-y", "+y"))
            for x in (-0.32, 0, 0.32):
                panel(
                    6,
                    [(x - 0.082, 0.42), (x + 0.082, 0.42), (x + 0.082, 0.68), (x, 0.79), (x - 0.082, 0.68)],
                    0.25,
                    0.285,
                    ('back',),
                )
            strip(6, (-1.19, 2.59, 0.292), (0.97, 1.12, 0.292), 0.11, 0.105)
            # A furled red guild mark on the blind bays; clear of the diagonal brace.
            box(14, -0.738, 2.673, 0.383, 0.714, 0.055, 0.084)
            pleats = [
                (-1.01, 1.42, 0.383),
                (-0.873, 1.57, 0.412),
                (-0.69, 1.31, 0.381),
                (-0.574, 1.48, 0.411),
                (-0.50, 1.18, 0.39),
            ]
            for (a, y, z), (b, h, v) in zip(pleats, pleats[1:]):
                face(12, (a, y, z), (b, h, v), (b, 2.657, v), (a, 2.657, z))
                face(
                    11,
                    (a, 2.36, z + 0.004),
                    (b, 2.36, v + 0.004),
                    (b, 2.445, v + 0.004),
                    (a, 2.445, z + 0.004),
                )
            face(11, (-0.78, 1.75, 0.419), (-0.64, 1.99, 0.419), (-0.78, 2.24, 0.419), (-0.91, 1.99, 0.419))
        for y in (0.16, 1.01, 2.65, 3.29):
            box(6, 0, y, 0.3, 2.8, 0.2, 0.12, skip=("+x", "-x", "-z"))
        for s in (-1, 1):
            box(6, 1.28 * s, 1.7, 0.31, 0.19, 3.4, 0.14)
            dress(s * 1.22, 0.25, 0.25, 0.36, 0.5, 0.17)
            panel(
                7,
                [(s * 1.1, 0.48), (s * 1.31, 0.48), (s * 1.31, 0.96), (s * 0.68, 0.96)],
                0.25,
                0.397,
                ('back',),
            )
            strip(7, (s * 1.22, 1.09, 0.29), (s * (0.65 if glazed else 0.06), 2.61, 0.29), 0.14, 0.09)
    for name, tops in [
        ('ruin_a', [3.4, 3.4, 2.61, 2.47, 1.52, 1.73, 1.2]),
        ('ruin_b', [1.32, 1.2, 1.87, 2.5, 2.32, 3.4, 3.26]),
    ]:
        begin(name)
        ivy(-0.925 if name == 'ruin_a' else 0.94, 2.28, 0.241, 1.65)
        for i, (a, b) in enumerate(zip(tops, tops[1:])):
            x = -1.4 + i * 2.8 / 6
            cap = [
                (x, a),
                (x + 0.16, a * 0.67 + b * 0.33 - 0.081),
                (x + 0.31, a * 0.33 + b * 0.67 - 0.102),
                (x + 2.8 / 6, b),
            ]
            for (u, m), (v, n) in zip(cap, cap[1:]):
                panel(stone_tag(rng), [(u, 0), (v, 0), (v, n), (u, m)], -0.25, 0.25, (0, 1, 3))
            dress(x + 0.23, min(a, b) - 0.2, 0.25, 0.46, 0.38, rng.uniform(0.06, 0.16))


def pier(name, w, h, d, count):
    begin(name, w, h, d)
    for i in range(count):
        y = h * i / count
        r, z = w / 2, d / 2
        b = rng.uniform(0.035, 0.116)

        # The same small chamfer at every bed; projecting corners vary by course.
        def ring(level, cut):
            return [
                (x, level, v)
                for x, v in [
                    (-r + cut, z),
                    (r - cut, z),
                    (r, z - cut),
                    (r, -z + cut),
                    (r - cut, -z),
                    (-r + cut, -z),
                    (-r, -z + cut),
                    (-r, z - cut),
                ]
            ]

        a = ring(y, 0.076)
        mid = ring(y + h / count * 0.77, b)
        c = ring(y + h / count, 0.076)
        tag = stone_tag(rng, i == 0)
        for k in range(8):
            face(tag, a[k - 1], a[k], mid[k], mid[k - 1])
            face(tag, mid[k - 1], mid[k], c[k], c[k - 1], tint=0.82)
        if i == count - 1:
            face(tag, *c)


wall()
pier('quoin', 0.62, 3.4, 0.62, 8)
pier('pier', 1.7, 4.2, 3.2, 7)
begin('span', 8.4, 4.2, 3.2, 0.28)
opening(7.2, 0.61, 2.87, half=4.2, height=3.96, depth=1.6, rim=0.38, n=15)
box(3, 0, 4.08, 0, 8.4, 0.24, 3.2, skip=("-x", "+x", "-y"))
for x in (-3.81, -2.16, -0.33, 1.48, 3.5):
    dress(x, 3.82, 1.6, 0.4, 0.28, 0.16)
for x in (-3.38, -3.02, 2.11):
    ivy(x, 4.14, 1.59, rng.uniform(1, 1.65))
begin('rampart_b', 2.8, 3.4, 1.2)
opening(1.95, 1.94, 0.94, 0.22, depth=0.6, stops=-0.4, cap=True)
box(4, 0, 1.69, 0.1, 0.38, 0.31, 1)
box(16, 0, 1.69, 0.61, 0.21, 0.18, 0.03)
for name, h, d, count in [('rampart', 3.4, 1.2, 5), ('parapet', 1, 0.42, 2)]:
    begin(name, 2.8, h, d)
    box(2, 0, h / 2, 0, 2.8, h, d, skip=("-x", "+x", "-y"))
    for i in range(count):
        k = rng.uniform(-0.75, 0.75)
        for a, b in [(-1.4, k), (k, 1.4)]:
            dress(
                (a + b) / 2,
                (i + 0.5) * (h - 0.22) / count,
                d / 2,
                b - a,
                (h - 0.22) / count,
                0.13 - 0.016 * i,
            )
    for a, b in [(-1.4, -0.54), (-0.54, 0.87), (0.87, 1.4)]:
        dress((a + b) / 2, h - 0.11, d / 2, b - a, 0.22, rng.uniform(0.134, 0.168))
    if name == 'rampart':
        ivy(0.88, 3.39, 0.616, 1.43)
begin('rail', 2.8, 1.05, 0.14, 0.09)
for y in (0.19, 0.99):
    box(14, 0, y, 0, 2.8, 0.12, 0.14)
for i in range(9):
    box(14, (i - 4) * 0.337, 0.48, 0, 0.08 if i % 4 == 0 else 0.045, 0.96, 0.08)
for x in (-0.85, 0.85):
    for sign in (-1, 1):
        strip(14, (x, 0.3, 0), (x + 0.14 * sign, 0.56, 0), 0.046)
        strip(14, (x + 0.14 * sign, 0.56, 0), (x, 0.82, 0), 0.046)
def deck(name):
    begin(name, 2.8, 0.34, 2.8)
    for x in (-1.12, 0, 1.12):
        box(6, x, 0.085, 0, 0.22, 0.17, 2.8)


deck('boards')
for i, joint in enumerate((None, -0.56, None, 0.73, None, -0.07, None)):
    edges = [-1.4, 1.4] if joint is None else [-1.4, joint, 1.4]
    for a, b in zip(edges, edges[1:]):
        z = (i - 3) * 0.4
        tag = 6 if i in (1, 5) else 7
        hidden = ["+y"]
        if i > 0:
            hidden.append("-z")
        if i < 6:
            hidden.append("+z")
        box(tag, (a + b) / 2, 0.246, z, b - a, 0.152, 0.4, skip=hidden)
        # Uneven adze bevel around a flat walking plane; full width below the seam.
        rim = [(a, z - 0.2), (a, z + 0.2), (b, z + 0.2), (b, z - 0.2)]
        top = [(x + (0.012 if x == a else -0.018), 0.34, t + (0.01 if t < z else -0.016)) for x, t in rim]
        face(tag, *top, tint=0.97 - (i % 3) * 0.076)
        for j, (x, t) in enumerate(rim):
            u, v = rim[j - 1]
            face(tag, (u, 0.322, v), (x, 0.322, t), top[j], top[j - 1])

deck('slab')
for i in range(3):
    key = rng.uniform(-0.63, 0.63)
    for a, b in [(-1.4, key), (key, 1.4)]:
        z = (i - 1) * 2.8 / 3
        tag = stone_tag(rng)
        face(
            tag,
            (a, 0.17, z - 2.8 / 6),
            (b, 0.17, z - 2.8 / 6),
            (b, 0.17, z + 2.8 / 6),
            (a, 0.17, z + 2.8 / 6),
        )
        # Eroded corners around a level walking face.
        half = 2.8 / 6
        base = [(a, 0.17, z + half), (b, 0.17, z + half), (b, 0.17, z - half), (a, 0.17, z - half)]
        high = [
            (x + rng.uniform(0.016, 0.052) * sx, 0.34, v + rng.uniform(0.014, 0.037) * sz)
            for (x, y, v), (sx, sz) in zip(base, [(1, -1), (-1, -1), (-1, 1), (1, 1)])
        ]
        face(tag, *high)
        for j in range(4):
            face(tag, base[j - 1], base[j], high[j], high[j - 1], tint=0.74)
for name, w, d in [('flight', 2.4, 3.2), ('steps', 1.3, 2.8)]:
    begin(name, w, 1.7, d, 0.12)
    for i in range(10):
        y = (i + 1) * 0.17
        z = d * (0.5 - i / 10)
        tag = stone_tag(rng) if name == 'flight' else 7
        bevel = rng.uniform(0.021, 0.048)
        sweep(
            tag,
            [
                (-w / 2, a, b)
                for a, b in [(0, z), (0, z - d / 10), (y, z - d / 10), (y, z - bevel), (y - 0.026, z)]
            ],
            (w, 0, 0),
            (0, 4) if i == 9 else (0, 1, 4),
        )
        face(tag, (-w / 2, y - 0.17, z), (w / 2, y - 0.17, z), (w / 2, y - 0.026, z), (-w / 2, y - 0.026, z))

begin('gable', 8.4, 4.2, 0.5)
for s in (-1, 1):
    a, b = sorted((s * 0.78, s * 4.2))
    panel(21, [(a, 0), (b, 0), (s * 0.78, 3.42)], -0.25, 0.25, (0,))
    strip(6, (s * 4, 0.075, 0.31), (0, 4.04, 0.31), 0.19, 0.12)
    strip(7, (s * 2.35, 0.04, 0.3), (s * 2.35, 1.71, 0.3), 0.16, 0.1)
panel(21, [(-0.78, 0), (0.78, 0), (0.78, 1.04), (-0.78, 1.04)], -0.25, 0.25, (0, 1, 2, 3))
panel(21, [(-0.78, 2.6), (0.78, 2.6), (0.78, 3.42), (0, 4.2), (-0.78, 3.42)], -0.25, 0.25, (0, 1, 4))
for i in range(12):

    def eye(k, r):
        a = (k + 0.5) * tau / 12
        scale = r or 0.78 / max(abs(cos(a)), abs(sin(a)))
        return scale * cos(a), 1.82 + scale * sin(a)

    for r, t, z, tag in [(0.42, None, 0.25, 21), (0.42, 0.61, 0.38, 3)]:
        panel(
            tag,
            [eye(i, r), eye(i, t), eye(i + 1, t), eye(i + 1, r)],
            -0.25 if not t else 0.25,
            z,
            (0, 1, 2) if not t else (0, 2, 'back'),
        )
box(6, 0, 0.142, 0.314, 8.4, 0.284, 0.128, skip=("-x", "+x", "-z"))
for sign in (-1, 1):
    for a, b, w in [
        ((0.23, 0.25), (1.82, 2.15), 0.17),
        ((1.22, 0.19), (1.22, 2.78), 0.16),
        ((2.29, 0.2), (3.19, 0.91), 0.125),
        ((0.08, 2.52), (0.91, 3.1), 0.124),
    ]:
        strip(6, (a[0] * sign, a[1], 0.316), (b[0] * sign, b[1], 0.316), w, 0.125)
    for i in range(3):
        dress(sign * (0.85 + 0.22 * i), 0.32, 0.256, 0.2, 0.44, 0.144, 7)
strip(6, (0, 2.37, 0.317), (0, 4.04, 0.317), 0.19, 0.14)
strip(7, (0, 0.22, 0.316), (0, 1.26, 0.316), 0.15, 0.121)
for angle in (0, pi / 3, 2 * pi / 3):
    dx, dy = 0.43 * cos(angle), 0.43 * sin(angle)
    strip(14, (-dx, 1.82 - dy, 0.04), (dx, 1.82 + dy, 0.04), 0.049, 0.069)
ivy(-2.51, 1.41, 0.23, 1.14)
for name in ('roof', 'roof_broken'):
    begin(name, 2.8, 4.2, 4.7, 0.23)

    def slope(a, b, u, v, tag, low, high):
        def pt(t, h):
            return a, t * 3.86 - 0.12 * sin(pi * t) + h, 2.35 - 4.7 * t

        skip = []
        if u > 0 and (tag == 6 or name == 'roof' or u not in (2 / 6, 3 / 6, 4 / 6, 5 / 6)):
            skip.append(0)
        if v < 1 and (tag == 6 or name == 'roof' or v not in (2 / 6, 3 / 6, 4 / 6, 5 / 6)):
            skip.append(2)
        if tag == 6 and (name == 'roof' or not 2 / 6 <= u < 5 / 6):
            skip.append(1)
        sweep(tag, [pt(u, low), pt(u, high), pt(v, high), pt(v, low)], (b - a, 0, 0), skip)

    for i in range(6):
        u, v = i / 6, (i + 1) / 6
        if name == 'roof_broken' and i in (2, 3, 4):
            slope(-1.4, -0.66 + 0.09 * i, u, v, 20, 0.12, 0.34)
            slope(1.09 - 0.12 * i, 1.4, u, v, 20, 0.12, 0.34)
        else:
            slope(-1.4, 1.4, u, v, 20, 0.12, 0.34)
        for x in (-1.13, -0.25, 0.67):
            slope(x - 0.08, x + 0.08, u, v, 6, 0, 0.12)
    box(7, 0, 0.1, 2.28, 2.8, 0.2, 0.14, skip=("-x", "+x"))
    for i in range(7):
        a = -1.4 + i * 0.4
        panel(
            20,
            [(a, 0.3), (a + 0.36, 0.3), (a + 0.4, 0.329), (a + 0.4, 0.39), (a, 0.4)],
            2.185,
            2.35,
            ('back',),
        )


def spire(width, base, height):
    r = width / 2
    rings = []
    for h, k, dx in [(0, 1, 0), (0.07, 0.82, 0), (0.58, 0.34, 0.1), (0.89, 0.042, 0.28)]:
        rings.append(
            [(x * r * k + dx, base + h * height, z * r * k) for x, z in [(-1, 1), (1, 1), (1, -1), (-1, -1)]]
        )
    for a, b in zip(rings, rings[1:]):
        for i in range(4):
            face(20, a[i - 1], a[i], b[i], b[i - 1])
            if a != rings[0]:
                strip(14, a[i], b[i], 0.076)
    for i in range(4):
        # Slashed edge to the low, flared skirt.
        a, b = map(Vector, (rings[0][i - 1], rings[0][i]))
        for j in range(5):
            u, v = a.lerp(b, j / 5), a.lerp(b, (j + 1) / 5)
            tip = u.lerp(v, rng.uniform(0.18, 0.69))
            tip.y += rng.uniform(0.06, 0.17)
            face(6, u, v, tip)
    face(6, *reversed(rings[0]))
    face(20, *rings[-1])
    turn(
        14,
        0.28,
        0,
        [(base + height * h, k) for h, k in [(0.88, 0.16), (0.92, 0.09), (0.94, 0.15), (1, 0.013)]],
    )


begin('hip', 6, 5.5, 6)
spire(6, 0, 5.5)
begin('crown', 5.6, 7.5, 5.6, 0.24)
box(3, 0, 0.2, 0, 5.6, 0.4, 5.6)
for s in (-1, 1):
    for t in (-1, 1):
        for y, h, w in [(0.56, 0.32, 1.94), (1.965, 2.49, 1.27), (3.365, 0.31, 1.94)]:
            box(
                2,
                s * 1.825,
                y,
                t * 1.825,
                w,
                h,
                w,
                skip=("-y",) if y < 1 else (("+y",) if y > 3 else ("-y", "+y")),
            )
        for x, z in [(s * 2.52, t * 1.21), (s * 1.21, t * 2.52)]:
            turn(3, x, z, [(0.72, 0.21), (2.93, 0.155), (3.21, 0.26)], 6, cap=False)
        box(4, s * 2.16, 1.965, t * 2.16, 1.04, 2.49, 1.04, skip=("-y", "+y"))
# Bronze bell lip above the crossing.
turn(14, 0, 0, [(3.24, 0.68), (3.33, 0.49), (3.52, 0.41)], 10, cap=False)
box(6, 0, 3.62, 0, 5.4, 0.2, 5.4)
spire(5.6, 3.72, 3.78)
begin('dormer', 1.8, 2, 1.8)
box(21, 0, 0.56, -0.1, 1.56, 1.12, 1.6)
panel(21, [(-0.78, 1.12), (0.78, 1.12), (0, 1.88)], -0.9, 0.7)
for s in (-1, 1):
    strip(20, (s * 0.84, 1.09, 0), (0, 1.94, 0), 0.16, 1.8)
    box(6, s * 0.56, 0.6, 0.77, 0.13, 1.2, 0.14)
box(22, 0, 0.62, 0.72, 1, 0.95, 0.04)
box(7, 0, 0.62, 0.8, 0.08, 1, 0.14)
box(7, 0, 1.21, 0.785, 1.55, 0.12, 0.15)
box(6, 0, 0.108, 0.8, 1.58, 0.216, 0.2)
box(7, 0, 0.864, 0.815, 1, 0.07, 0.095)
for sign in (-1, 1):
    strip(6, (sign * 0.61, 1.16, 0.802), (0, 1.8, 0.802), 0.086, 0.164)
begin('chimney', 0.9, 2.6, 0.9)
for y, h, w in [(1.08, 2.16, 0.69), (2.21, 0.1, 0.84), (2.34, 0.16, 0.74)]:
    box(2, 0, y, 0, w, h, w, skip=("-y",))
for j in range(4):
    dress((-1) ** j * 0.142, 1.87 - j * 0.25, 0.345, 0.317, 0.188, 0.07)

for sign in (-1, 1):
    box(3, sign * 0.358, 2.51, 0, 0.184, 0.18, 0.9)
    box(3, 0, 2.51, sign * 0.358, 0.532, 0.18, 0.184, skip=("-x", "+x"))
box(16, 0, 2.432, 0, 0.532, 0.024, 0.532)
begin('wheel', 1.1, 5.2, 5.2, 0.19)
for i in range(16):

    def radial(r, angle):
        return 2.6 + r * sin(angle), r * cos(angle)

    a = tau * i / 16
    for x, w, r, R, b in [
        (-0.55, 1.1, 2.04, 2.6, 0.023),
        (-0.42, 0.14, 1.91, 2.23, pi / 16),
        (0.28, 0.14, 1.91, 2.23, pi / 16),
    ]:
        sweep(
            7 if w > 1 else 6,
            [(x, *radial(k, t)) for k, t in [(r, a - b), (r, a + b), (R, a + b), (R, a - b)]],
            (w, 0, 0),
            () if w > 1 else (1, 3),
        )
    if i % 2 == 0:
        sweep(
            6,
            [
                (-0.32, *radial(k, a + s * b))
                for k, b, s in [(0.12, 0.32, -1), (0.12, 0.32, 1), (2, 0.04, 1), (2, 0.04, -1)]
            ],
            (0.64, 0, 0),
        )
for x, w, r in [(-0.55, 1.1, 0.29), (-0.39, 0.78, 0.62)]:
    sweep(14 if w > 1 else 7, [(x, *radial(r, -i * tau / 10)) for i in range(10)], (w, 0, 0))
begin('hoist', 0.5, 1.7, 2.8)
box(6, 0, 1.55, 0, 0.32, 0.3, 2.8)
strip(7, (0, 0.57, -1.3), (0, 1.49, 0.47), 0.24)
for z in (-1.18, 0.44, 1.17):
    box(14, 0, 1.5, z, 0.4, 0.4, 0.12)
# Irons alternate face-on and edge-on down the drop.
for i in range(6):
    y = 1.325 - i * 0.186
    for side in (-1, 1):
        a, b = (0.066 * side, 0) if i % 2 else (0, 0.066 * side)
        strip(14, (a, y - 0.095, 1.17 + b), (a, y + 0.095, 1.17 + b), 0.036)
    strip(14, (-abs(a), y - 0.094, 1.17 - abs(b)), (abs(a), y - 0.094, 1.17 + abs(b)), 0.042)
hook = [(1.17, 0.302), (1.13, 0.124), (0.978, 0.034), (0.835, 0.091), (0.783, 0.259)]
for a, b in zip(hook, hook[1:]):
    strip(14, (0, a[1], a[0]), (0, b[1], b[0]), 0.071)
begin('awning', 2.8, 1, 2.2)


def fold(i):
    x = -1.4 + i * 2.8 / 18
    lift = 0.045 * cos(i * 2.7)
    return [
        (x, 1, -1.1),
        (x, 0.692 + lift, -0.47),
        (x, 0.478 + lift, 0.36),
        (x, 0.415 + lift, 1.04),
        (x, 0 if i == 14 else rng.uniform(0.055, 0.302), 1.1),
    ]


a = fold(0)
for i in range(18):
    b = fold(i + 1)
    for j in range(4):
        if j == 3 and i in (4, 15):
            continue
        face(11 if i % 6 == 0 else 12, a[j], a[j + 1], b[j + 1], b[j])
    a = b
for x in (-1.31, 1.31):
    strip(6, (x, 0.87, -1.03), (x, 0.33, 1.02), 0.09)
box(6, 0, 0.34, 1, 2.8, 0.11, 0.11)
begin('hearth', 1.8, 2.6, 0.8)
opening(1.14, 0.86, 0.46, half=0.9, height=1.6, depth=0.4, stops=-0.24, n=7, ends=True)
box(16, 0, 0.45, -0.22, 1.14, 0.9, 0.04)
box(3, 0, 1.66, 0, 1.8, 0.12, 0.8)
box(2, 0, 2.16, 0, 1.48, 0.88, 0.78, taper_top=0.47)
for x in (-0.68, 0.68):
    dress(x, 1.38, 0.4, 0.24, 0.31, 0.149, 3)
for sign in (-1, 1):
    strip(6, (-0.47, 0.085, sign * 0.146), (0.47, 0.153, -sign * 0.146), 0.144)
box(14, 0, 0.22, 0.337, 1.14, 0.083, 0.086)
# Short coals behind a grate, with a split tongue drawn up into the hood.
for x in (-0.43, -0.19, 0.07, 0.29, 0.45):
    strip(14, (x, 0.051, 0.348), (x, 0.345, 0.33), 0.045)
for i in range(7):
    x = -0.42 + i * 0.14
    y = rng.uniform(0.15, 0.31)
    strip(23, (x, y, 0.193), (x + 0.11, y + 0.039, 0.175), 0.068)
for x, height in [(-0.31, 0.448), (-0.157, 0.62), (-0.02, 0.52), (0.145, 0.735), (0.238, 0.392)]:
    z = rng.uniform(-0.04, 0.127)
    face(23, (x - 0.113, 0.17, z), (x + 0.082, 0.189, z), (x + 0.133, 0.329, z), (x - 0.075, 0.392, z))
    face(
        23,
        (x - 0.075, 0.392, z),
        (x + 0.133, 0.329, z),
        (x + 0.039, height - 0.062, z),
        (x - 0.084, height, z),
    )
begin('millstone', 1.9, 1.3, 1.9)
for y in (0, 0.48):
    turn(2, 0, 0, [(y, 0.89), (y + 0.04, 0.95), (y + 0.38, 0.95), (y + 0.43, 0.9)], 12)
turn(6, 0, 0, [(0.43, 0.16), (1.3, 0.16)])
box(14, 0.36, 1.15, 0, 1, 0.1, 0.12)
begin('table', 2.2, 0.85, 1)
for x in (-0.83, 0.83):
    for z in (-0.34, 0.34):
        box(6, x, 0.37, z, 0.15, 0.74, 0.15)
    box(7, x, 0.29, 0, 0.13, 0.14, 0.93)
box(6, 0, 0.29, 0, 1.7, 0.1, 0.14)
for i in range(3):
    chamfer_box(p, 0, 0.795, (i - 1) / 3, 2.2, 0.11, 1 / 3, 7, bevel=0.014, skip=("-y",))
begin('shelf', 2, 2.1, 0.45)
for s in (-1, 1):
    box(6, s * 0.94, 1.05, 0, 0.12, 2.1, 0.45)
for i in range(5):
    box(7, 0, 0.06 + 0.5 * i, 0, 1.76, 0.08, 0.44)
for x, y in [(-0.62, 0.1), (-0.24, 0.1), (0.52, 1.1), (0.21, 1.1), (-0.63, 1.6)]:
    turn(3 if y < 1 else 7, x, 0, [(y, 0.1), (y + 0.21, 0.16), (y + 0.3, 0.07), (y + 0.36, 0.08)], 5)
for i in range(5):
    box(6 if i % 2 else 12, 0.21 + i * 0.108, 0.735, 0, 0.1, 0.266, 0.246)
begin('barrels', 1.5, 1.2, 1.2)
for x, z, h, r in [(-0.35, -0.18, 1.2, 0.4), (0.38, 0.2, 0.92, 0.35)]:
    turn(7, x, z, [(0, r * 0.8), (h * 0.5, r), (h, r * 0.8)], 10)
    for a in (0.16, 0.8):
        turn(14, x, z, [(h * a, r * 0.93), (h * a + 0.06, r * 0.93)], 10, cap=False)
begin('loom', 1.8, 2, 1.2)
for s in (-1, 1):
    box(6, s * 0.79, 1, 0, 0.15, 2, 0.17)
    box(6, s * 0.79, 0.09, 0, 0.22, 0.18, 1.2)
for y in (0.39, 1.9):
    box(7, 0, y, 0, 1.8, 0.15, 0.19)
for i in range(10):
    box(11, (i - 4.5) * 0.13, 1.48, 0, 0.018, 0.82, 0.02)
box(12, 0, 0.73, 0, 1.3, 0.75, 0.06)
box(7, 0, 1.08, 0.06, 1.54, 0.08, 0.1)
begin('bed', 2.1, 0.9, 1.1)
for s in (-1, 1):
    box(6, s * 0.98, 0.3, 0, 0.14, 0.6, 1.1)
box(6, 0, 0.34, 0, 1.82, 0.16, 1.03)
box(11, 0, 0.51, 0, 1.82, 0.18, 1)
box(12, 0.3, 0.6, 0, 1.2, 0.13, 1.08)
chamfer_box(p, -0.64, 0.75, 0, 0.47, 0.3, 0.8, 21, bevel=0.097, taper_top=0.74)
for z in (-0.5, 0.5):
    box(12, 0.3, 0.479, z, 1.2, 0.25, 0.08)
    box(11, -0.19, 0.556, z, 0.068, 0.236, 0.093)
box(11, -0.19, 0.67, 0, 0.068, 0.016, 1.08)
begin('anvil', 1.4, 1.1, 0.9)
turn(6, 0, 0, [(0, 0.45), (0.61, 0.39)], 12)
turn(14, 0, 0, [(0.44, 0.419), (0.52, 0.419)], 12, cap=False)
box(14, 0, 0.74, 0, 0.76, 0.26, 0.45, taper_top=0.52)
panel(14, [(-0.67, 0.88), (-0.25, 0.86), (0.25, 0.86), (0.7, 1.06), (0.7, 1.1), (-0.7, 1.1)], -0.21, 0.21)
begin('sacks', 1.3, 0.9, 1)
for x, z, h in [(-0.32, -0.13, 0.9), (0.32, 0.14, 0.68)]:
    turn(11, x, z, [(0, 0.22), (0.19, 0.33), (h * 0.64, 0.31), (h * 0.86, 0.068), (h, 0.13)], 8)
    turn(6, x, z, [(h * 0.83, 0.115), (h * 0.89, 0.093)], 8, cap=False)
begin('basin', 2.4, 1.1, 2.4)
turn(
    3,
    0,
    0,
    [(0, 0.81), (0.16, 0.86), (0.31, 0.58), (0.52, 0.58), (0.91, 1.2), (1.1, 1.2), (1.1, 1), (0.7, 0.57)],
    12,
)
turn(2, 0, 0, [(0.256, 0.72), (0.32, 0.68), (0.42, 0.695)], 12, cap=False)
begin('statue', 1.2, 3.1, 1.2)
turn(4, 0, 0, [(0, 0.6), (0.37, 0.6), (0.48, 0.51)], 8)
turn(2, 0, 0, [(0.48, 0.5), (1.65, 0.31), (2.22, 0.47), (2.47, 0.22)], 9)
turn(3, 0, 0, [(2.4, 0.25), (2.91, 0.32), (3.1, 0.13)], 7)
panel(4, [(-0.19, 2.84), (-0.126, 2.56), (0.048, 2.45), (0.19, 2.84)], 0.18, 0.311)
panel(2, [(-0.295, 2.78), (0, 2.916), (0.295, 2.78), (0, 3.062)], 0.13, 0.359)
for side in (-1, 1):
    panel(3, [(side * 0.08, 0.5), (side * 0.46, 0.5), (side * 0.29, 1.31), (side * 0.11, 1.71)], 0.09, 0.361)
    strip(4, (side * 0.38, 2.31, 0.11), (side * 0.104, 2.01, 0.31), 0.142)
for s in (-1, 1):
    strip(2, (s * 0.41, 2.27, 0), (s * 0.39, 1.83, 0.22), 0.29)
    strip(3, (s * 0.39, 1.83, 0.22), (s * 0.07, 1.94, 0.44), 0.23)
box(3, 0, 1.28, 0.47, 0.14, 1.6, 0.14)
box(3, 0, 1.77, 0.47, 0.65, 0.1, 0.14)

# Paving under the sky: one level face. Its stones are painted, so that their joints can thin out with distance.
# Keep the top face flush to the tile edge so adjacent flagstones never coplanar-overlap; the recessed stone skirt seals seams underneath.
begin('flags', 2.8, 0.34, 2.8)
box(27, 0, 0.17, 0, 2.8, 0.34, 2.8, skip=('-x', '+x', '-y', '-z', '+z'))
box(3, 0, 0.167, 0, 2.8, 0.334, 2.8, skip=('-y',))

for part in parts:
    w, h, d = part.norm_scale
    assert len(part.verts) <= 1500, part.name
    trim = 0
    if part.name.startswith("loft_"):
        trim = 0.07
    elif part.name.startswith(("wall_", "window_", "door", "arcade")):
        trim = 0.04
    for x, back, y in part.verts:
        assert (
            abs(x) <= w / 2 + 0.0081
            and -0.0001 <= y <= h + 0.0001
            and -d / 2 - trim - 0.0081 <= -back <= d / 2 + 0.18
        ), (part.name, x, y, -back)

pack('quarter', parts)
