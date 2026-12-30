"""CC0. The Vigil: cast, fluted shafts and hanging ironwork in metre space."""

import random
from math import cos, sin, tau, pi, acos
import bmesh
import bpy
from mathutils import Vector as V, noise

r = random.Random(191).uniform
X, Y, Z = [V(p) for p in [(1, 0, 0), (0, 1, 0), (0, 0, 1)]]


def vec(x, y, z):
    return V((x, y, z))


def polar(a):
    return X * cos(a) + Z * sin(a)


# Keep the metric normals of curve sweeps and the level of polish of each material.
P, F, N, ID = [], [], [], []


def geo(ps, fs, k=1, n=None):
    off = len(P)
    P.extend(ps)
    F.extend([[i + off for i in f] for f in fs])
    N.extend(n or [None] * len(ps))
    ID.extend([k] * len(ps))


def mount(part, scale=1, origin=None):
    offset = len(part.verts)
    tags = {1: 1, 4: 16, 7: 2, 8: 14, 9: 24, 11: 23, 17: 25, 18: 26}
    for pos, normal, material in zip(P, N, ID):
        q = pos * scale
        if origin is not None:
            q += origin
        part.add_vert(q, 0, 0, 0, tag=tags[material], normal=normal, tint=0.82 if material == 7 else 0.96)
    part.faces.extend(tuple(offset + i for i in face) for face in F)
    for seq in (P, F, N, ID):
        seq.clear()


def skin(n, h, caps=True, wrap=True):
    fs = []
    for j in range(h - 1):
        for i in range(n if wrap else n - 1):
            a = j * n + i
            b = j * n + (i + 1) % n
            fs.append([a, a + n, b + n, b])
    if caps:
        fs.extend([list(range(n)), list(range(h * n - 1, (h - 1) * n - 1, -1))])
    return fs


def curve(ps, steps=4):
    ps = list(map(V, ps))
    out = []
    for i, (a, b) in enumerate(zip(ps, ps[1:])):
        d = (b - ps[max(0, i - 1)]) * 0.5
        e = (ps[min(i + 2, len(ps) - 1)] - a) * 0.5
        for j in range(steps):
            t = j / steps
            out.append(a + (b - a) * t * t * (3 - 2 * t) + t * (1 - t) * ((1 - t) * d - t * e))
    return out + [ps[-1]]


def tube(ps, w, k=1, n=7, s=1, flat=False):
    ps = list(map(V, ps))
    ws = w if isinstance(w, list) else [w] * len(ps)
    s = min(2, s)
    n = min(n, 8)
    if s > 1:
        line = curve([(*p, v) for p, v in zip(ps, ws)], s)
        ps = [l.xyz for l in line]
        ws = [l.w for l in line]
    e = (ps[1] - ps[0]).normalized().orthogonal().normalized()
    pts = []
    ns = []
    for i, p in enumerate(ps):
        d = (ps[min(i + 1, len(ps) - 1)] - ps[max(0, i - 1)]).normalized()
        u = d.cross(e).normalized()
        e = u.cross(d)
        for j in range(n):
            a = tau * j / n
            g = u * cos(a) + e * sin(a)
            pts.append(p + g * max(ws[i], 0.001))
            ns.append(g)
    geo(pts, skin(n, len(ps)), k, None if flat else ns)


def band(p, a, b, rad, w, k, n=24):
    tube([p + rad * (a * cos(i * tau / n) + b * sin(i * tau / n)) for i in range(n + 1)], w, k, 6)


def lathe(p, profile, k=1, n=12, rough=0):
    ps = []
    for h, w in profile:
        for i in range(n):
            q = p + Y * h + polar((i + 0.5) * tau / n) * w
            ps.append(q + noise.noise_vector(q * 3.1) * rough if rough else q)
    geo(ps, skin(n, len(profile)), k)


def orb(p, w, h, d, k, n=10, bump=0, center=None):
    ps = []
    ns = []
    for i in range(7):
        b = (i / 6 - 0.5) * 3.11
        for j in range(n):
            a = j * tau / n + 0.17 * (i % 2)
            g = polar(a) * cos(b) + Y * sin(b)
            q = p + vec(g.x * w, g.y * h, g.z * d)
            if bump:
                q += noise.noise_vector(q * 3.5) * bump
            ps.append(q)
            ns.append(((q - center) * 0.44 + vec(g.x, 0.92 * g.y, g.z) * 0.73 if center != None else g).normalized())
    geo(ps, skin(n, 7), k, ns)


def link(A, B, bow, w, count, k=4):
    D = (B - A).normalized()
    u = D.cross(Y).normalized() if abs(D.y) < 0.99 else X
    for i in range(count):
        t = (i + 0.5) / count
        p = A.lerp(B, t) - Y * bow * 4 * t * (1 - t)
        a = B - A - Y * 4 * bow * (1 - 2 * t)
        b = u if i % 2 else a.normalized().cross(u)
        band(p, a / count * 0.77, b * w * 2.7, 1, w, k, 6)


def drape(rows, k, fold, amp, phase=0, op=0, sub=1, n=32):
    # Open hems, folded ridges and valley compression before Catmull-Clark.
    pts = []
    for i, (x, y, z, w, d, sag) in enumerate(rows):
        for j in range(n):
            a = op + (tau - 2 * op) * j / (n - 1 if op else n)
            t = sin(fold * a + phase + i * 0.23 + sin(a * 3 + i * 0.3)) + 0.48 * cos(fold * 2 * a - i * 0.38)
            f = amp * t * (0.3 + 0.7 * (1 - i / len(rows)))
            q = vec(x + (w + f) * sin(a), y - sag * cos(a) + 0.21 * f, z + (d + f) * cos(a))
            pts.append(q)
    bm = bmesh.new()
    vs = [bm.verts.new(p) for p in pts]
    for face in skin(n, len(rows), not op, not op):
        bm.faces.new([vs[j] for j in reversed(face)])
    bmesh.ops.recalc_face_normals(bm, faces=list(bm.faces))
    m = bpy.data.meshes.new("Drape")
    bm.to_mesh(m)
    bm.free()
    o = bpy.data.objects.new("Drape", m)
    bpy.context.collection.objects.link(o)
    mod = o.modifiers.new("Tension", "SUBSURF")
    mod.levels = sub
    if op:
        mod = o.modifiers.new("Hem", "SOLIDIFY")
        mod.thickness = 0.039
    ev = o.evaluated_get(bpy.context.evaluated_depsgraph_get())
    m1 = ev.to_mesh()
    ps = [v.co.copy() + noise.noise_vector(v.co * 9) * 0.006 for v in m1.vertices]
    geo(ps, [list(f.vertices) for f in m1.polygons], k, [v.normal.copy() for v in m1.vertices])
    ev.to_mesh_clear()
    bpy.data.objects.remove(o, do_unlink=True)
    bpy.data.meshes.remove(m)


def saint():
    # The dead king, one bent knee, head bowed into a broken solar monstrance.
    lathe(
        vec(0, 0.37, 0), [(0, 1.56), (0.16, 1.59), (0.19, 1.47), (0.26, 1.42), (0.31, 1.49), (0.36, 1.43)], 1, 12, 0.023
    )
    drape(
        [
            (0, 0.68, -0.25, 1.37, 1.1, 0.02),
            (0, 0.74, -0.23, 1.37, 1.08, 0.04),
            (0, 0.89, -0.27, 1.21, 0.93, 0.06),
            (-0.1, 1.23, -0.33, 1.06, 0.78, 0.08),
            (-0.05, 1.74, -0.28, 0.88, 0.57, 0.11),
            (0, 2.4, -0.17, 0.77, 0.44, 0.21),
            (0, 2.81, -0.12, 0.91, 0.49, 0.21),
            (0, 2.96, -0.12, 0.73, 0.47, 0.12),
            (0, 3.03, -0.08, 0.41, 0.35, 0.08),
        ],
        7,
        14,
        0.118,
        0.3,
        0.53,
    )
    drape(
        [
            (0, 1.03, 0, 0.8, 0.46, 0),
            (0, 1.52, 0, 0.63, 0.54, 0),
            (0, 2.39, 0.12, 0.74, 0.48, 0.13),
            (0, 2.91, 0.1, 0.76, 0.44, 0.07),
            (0, 3.12, 0.14, 0.29, 0.26, 0.05),
        ],
        1,
        12,
        0.055,
    )
    for s in [-1, 1]:
        y = 1.09 if s < 0 else 1.57
        orb(vec(0.535 * s, y, 0.48), 0.43, 0.44, 0.53, 7, 16, 0.028)
        drape(
            [
                (0.55 * s, 0.71, 0.37, 0.47, 0.66, 0),
                (0.56 * s, 0.82, 0.39, 0.49, 0.66, 0),
                (0.56 * s, y, 0.47, 0.43, 0.54, 0.06),
                (0.56 * s, y + 0.26, 0.43, 0.39, 0.47, 0.04),
                (0.53 * s, y + 0.4, 0.32, 0.27, 0.39, 0.02),
                (0.51 * s, y + 0.43, 0.29, 0.09, 0.19, 0),
            ],
            7,
            9,
            0.046,
            s,
        )
        for j in range(3):
            yy = y + 0.18 - j * 0.124
            tube(
                [
                    (s * 0.24, yy + 0.08, 0.73),
                    (s * 0.39, yy, 0.92),
                    (s * 0.58, yy - 0.12, 1.025),
                    (s * 0.77, yy, 0.91),
                    (s * 0.87, yy + 0.08, 0.69),
                ],
                [0.016, 0.054, 0.072, 0.054, 0.012],
                1,
                8,
                3,
            )
        for j in range(3):
            tube(
                [
                    (s * (0.47 + 0.12 * j), 2.95 - 0.05 * j, 0.12),
                    (s * (0.74 + 0.12 * j), 2.39, 0.12 - j * 0.21),
                    (s * (0.69 + 0.14 * j), 1.69, 0.13 - j * 0.21),
                    (s * (0.94 + 0.076 * j), 1.09, 0.29 - j * 0.25),
                    (s * (1.17 + 0.12 * j), 0.76, 0.49 - j * 0.23),
                ],
                [0.08, 0.109, 0.084, 0.144, 0.04],
                7,
                9,
                4,
            )
        tube(
            [
                (s * 0.58, 2.79, 0),
                (s * 0.87, 2.59, 0.18),
                (s * 0.92, 2.04, 0.45),
                (s * 0.68, 2.03, 0.83),
                (s * 0.23, 2.2 + 0.1 * s, 1.09),
            ],
            [0.32, 0.305, 0.217, 0.19, 0.139],
            7,
            12,
            4,
        )
        for j in range(3):
            xx = s * (0.88 - 0.059 * j)
            yy = 2.39 + 0.169 * j
            drape(
                [
                    (xx, yy, 0.175, 0.332, 0.392, 0.11),
                    (xx, yy + 0.056, 0.175, 0.361, 0.42, 0.11),
                    (xx, yy + 0.206, 0.17, 0.315, 0.38, 0.077),
                    (xx * 0.91, yy + 0.319, 0.16, 0.214, 0.26, 0.045),
                    (xx * 0.87, yy + 0.375, 0.16, 0.078, 0.081, 0),
                ],
                7,
                8,
                0.014,
                0,
                0,
                1,
                20,
            )
            tube(
                [
                    (xx + 0.346 * sin(a), yy + 0.036 - 0.11 * cos(a), 0.175 + 0.417 * cos(a))
                    for a in [i * tau / 24 for i in range(25)]
                ],
                0.026,
                8,
            )
        for j in range(4):
            a = vec(s * (0.85 - 0.137 * j), 2.014 + j * (0.04 + s * 0.024), 0.64 + j * 0.118)
            b = vec(s * (0.65 - 0.135 * j), 2.067 + j * (0.04 + s * 0.024), 0.806 + j * 0.111)
            tube([a, b], [0.23 - j * 0.014, 0.157 - j * 0.01], 1, 10)
            tube([a, a.lerp(b, 0.21)], 0.24 - j * 0.014, 8, 10)
        p = vec(s * 0.11, 2.21 + s * 0.094, 1.132)
        orb(p, 0.211, 0.119, 0.146, 7)
        for j in range(4):
            a = p + vec(s * (0.088 - 0.06 * j), 0.042, 0.017)
            tube(
                [
                    a,
                    a + vec(-s * 0.041, 0.053, 0.092),
                    a + vec(-s * 0.086, -0.013, 0.16),
                    a + vec(-s * 0.109, -0.086, 0.13),
                ],
                [0.043, 0.051, 0.041, 0.028],
                7,
                7,
                3,
            )
        for j in range(4):
            tube(
                [
                    (s * 0.68, 2.991 - j * 0.049, 0.19),
                    (s * 0.42, 2.81 - j * 0.061, 0.541),
                    (s * 0.22, 2.69 - j * 0.07, 0.611),
                    (0, 2.62 - j * 0.061, 0.641),
                ],
                [0.04, 0.079, 0.077, 0.055],
                7 if j != 2 else 8,
                8,
                4,
            )
        for j in range(9):
            t = j * pi / 9
            q = vec(s * (0.797 + 0.325 * cos(t)), 2.827 - 0.12 * sin(t), 0.168 + 0.398 * sin(t))
            tube(
                [q, q + Y * 0.114 + vec(0.026 * s * cos(t), 0, 0.026 * sin(t)), q + Y * 0.177],
                [0.006, 0.032, 0.001],
                8,
                5,
            )
        q = vec(0.516 * s, 2.489, 0.538)
        tube(
            [q + vec(0.214 * s * cos(a), 0.18 * sin(a), 0.017 * sin(a)) for a in [t * pi / 8 for t in range(17)]],
            0.018,
            8,
            6,
        )
        for j in range(11):
            t = j / 10
            q = vec(s * (0.577 - 0.535 * t), 2.884 - 0.421 * sin(t * 1.52), 0.481 + 0.221 * t)
            band(q, X if j % 2 else X + Z, Y, 0.04, 0.011, 8, 8)
    band(vec(0, 2.553, 0.687), X, Y, 0.132, 0.029, 8)
    orb(vec(0, 2.553, 0.688), 0.101, 0.102, 0.056, 4, 10)
    for j in range(8):
        a = j * pi / 4
        tube([vec(0, 2.554, 0.758), vec(0.08 * cos(a), 2.554 + 0.08 * sin(a), 0.747)], [0.024, 0.001], 8, 5)
    for side in [-1, 1]:
        for j in range(2):
            tube(
                [
                    vec(
                        side * 0.586 * (1 - t),
                        2.784 - 0.276 * sin(t * 1.57) + 0.02 * sin(t * 18 + j * pi),
                        0.546 + 0.178 * t + 0.014 * cos(t * 18 + j * pi),
                    )
                    for t in [a / 21 for a in range(22)]
                ],
                0.018,
                8,
                6,
            )
    # Hollow cowl, pointed central ridge, masked face and embroidered selvedge
    drape(
        [
            (0, 2.71, 0.12, 0.61, 0.613, 0.063),
            (0, 2.87, 0.14, 0.637, 0.663, 0.07),
            (0, 3.1, 0.21, 0.537, 0.62, 0.06),
            (0, 3.36, 0.271, 0.464, 0.579, -0.02),
            (0, 3.61, 0.269, 0.432, 0.527, -0.092),
            (0, 3.827, 0.209, 0.35, 0.475, -0.149),
            (0, 3.97, 0.168, 0.226, 0.399, -0.091),
            (0, 4.027, 0.142, 0.08, 0.28, -0.026),
            (0, 4.019, 0.13, 0.01, 0.05, 0),
        ],
        7,
        9,
        0.044,
        1,
        0.62,
        1,
    )
    orb(vec(0, 3.287, 0.475), 0.358, 0.466, 0.331, 4, 16)
    for s in [-1, 1]:
        arc = [
            (s * 0.48, 2.79, 0.477),
            (s * 0.326, 3.064, 0.745),
            (s * 0.303, 3.438, 0.783),
            (s * 0.242, 3.703, 0.793),
            (s * 0.116, 3.833, 0.805),
            (0, 3.869, 0.855),
        ]
        tube(arc, [0.068, 0.076, 0.059, 0.067, 0.067, 0.022], 7, 9, 4)
        tube([(x, y, z + 0.055) for x, y, z in arc], [0.026, 0.018, 0.02, 0.016, 0.018, 0.013], 8, 6, 4)
        tube([(0, 3.375, 0.84), (s * 0.112, 3.406, 0.825), (s * 0.21, 3.44, 0.773)], [0.006, 0.021, 0.002], 11, 6, 3)
        for i in range(3):
            tube(
                [
                    (s * (0.19 - 0.054 * i), 3.29, 0.775 + i * 0.018),
                    (s * (0.14 - 0.041 * i), 3.13, 0.778 + i * 0.017),
                    (s * (0.09 - 0.03 * i), 2.986, 0.729 + i * 0.013),
                ],
                [0.018, 0.016, 0.002],
                8,
                5,
                3,
            )
    tube(
        [(0, 3.815, 0.769), (0, 3.58, 0.871), (0, 3.394, 0.88), (0, 3.072, 0.831)],
        [0.014, 0.078, 0.039, 0.006],
        8,
        6,
        4,
        flat=True,
    )
    p = vec(0, 3.44, -0.197)
    for radius, w in [(0.816, 0.036), (0.885, 0.041), (1.05, 0.021)]:
        band(p, X, Y, radius, w, 8, 64)
    for j in range(37):
        a = tau * j / 36
        if 3.64 < a < 5.64 or j in [5, 14, 25]:
            continue
        d = X * cos(a) + Y * sin(a)
        tube(
            [p + 0.794 * d, p + 0.949 * d, p + (1.13 + (0.244 if j % 3 == 0 else 0.03) + r(-0.047, 0.062)) * d],
            [0.023, 0.074, 0.002],
            8,
            5,
            flat=True,
        )
    # Fullered blade, chape and split quillons
    p = vec(0, 0.482, 1.184)

    geo(
        [
            p + vec(x * w, h, z * 0.065)
            for h, w in [(0, 0.019), (0.196, 0.127), (1.097, 0.143), (1.22, 0.184), (1.358, 0.098)]
            for x, z in [(-1, 0), (0, -1), (1, 0), (0, 1)]
        ],
        skin(4, 5),
        7,
    )
    lathe(p, [(1.31, 0.102), (1.39, 0.067), (1.94, 0.065), (2.036, 0.138), (2.14, 0.073), (2.21, 0.005)], 8)
    for s in [-1, 1]:
        tube(
            [
                p + vec(s * x, h, 0)
                for x, h in [(0, 1.376), (0.29, 1.352), (0.46, 1.405), (0.623, 1.534), (0.68, 1.519), (0.74, 1.425)]
            ],
            [0.105, 0.056, 0.06, 0.076, 0.048, 0.004],
            8,
            7,
            3,
            flat=True,
        )
        tube([p + vec(s * x, h, 0.093) for x, h in [(0, 1.157), (0.128, 1.373), (0, 1.552)]], 0.031, 8)
    tube([p + vec(0, h, 0.067) for h in [0.22, 1.22]], [0.004, 0.018], 9)
    orb(p + vec(0, 1.369, 0.115), 0.056, 0.099, 0.037, 9)
    # Hammered knuckle lames, teardrop filigree and worn gold borders.
    for side in (-1, 1):
        for m in range(4):
            q = vec(side * (0.168 - 0.061 * m), 2.245 + side * 0.094, 1.291)
            tube(
                [
                    q + vec(0.029 * side, 0.065, -0.076),
                    q + vec(0, 0.026, -0.012),
                    q + vec(-side * 0.053, -0.031, 0.006),
                    q + vec(-side * 0.074, -0.068, -0.031),
                ],
                [0.031, 0.035, 0.034, 0.017],
                1,
                7,
                3,
            )
            tube(
                [
                    q + vec(0.028 * side, 0.057, -0.039),
                    q + vec(-0.004 * side, 0.031, 0.023),
                    q + vec(-0.046 * side, -0.018, 0.034),
                ],
                [0.009, 0.013, 0.004],
                8,
                5,
                3,
            )
        for m in range(3):
            q = vec(side * (0.815 - 0.122 * m), 2.041 + 0.045 * m, 0.794 + 0.116 * m)
            orb(q, 0.061, 0.061, 0.052, 8, 7)
            orb(q + Z * 0.047, 0.032, 0.031, 0.021, 4, 7)
        for m in range(5):
            h = 0.873 + 0.098 * m
            tube(
                [
                    vec(x * side, h + y, z)
                    for x, y, z in [
                        (0.29, 0.187, 0.812),
                        (0.437, 0.019, 1.011),
                        (0.671, -0.129, 1.062),
                        (0.845, -0.073, 0.966),
                        (1.046, 0.072, 0.624),
                    ]
                ],
                [0.003, 0.023, 0.052, 0.04, 0.004],
                7,
                7,
                4,
            )
        tube(
            [
                vec(side * x, y, z)
                for x, y, z in [
                    (0.52, 1.938, 0.832),
                    (0.28, 1.62, 0.927),
                    (0.259, 1.238, 0.833),
                    (0.187, 0.971, 0.922),
                    (0.271, 0.745, 1.042),
                ]
            ],
            [0.034, 0.095, 0.063, 0.078, 0.054],
            7,
            9,
            4,
        )
        tube(
            [
                p + vec(side * x, y, z)
                for x, y, z in [(0, 1.262, 0.065), (0.29, 1.313, 0.064), (0.566, 1.413, 0.054), (0.704, 1.48, 0.021)]
            ],
            [0.038, 0.017, 0.024, 0.004],
            7,
            6,
            3,
        )
        for j in range(5):
            y = 1.106 - 0.169 * j
            tube(
                [
                    p + vec(side * x, y + v, z)
                    for x, v, z in [(0.009, -0.058, 0.064), (0.064, 0, 0.044), (0.023, 0.059, 0.068)]
                ],
                0.009,
                8,
                5,
            )
        for j in range(8):
            a = j * 0.134 + 0.031
            q = vec(side * (0.313 * sin(a) + 0.517), 2.872 - 0.049 * j, 0.496 + 0.123 * sin(a))
            orb(q, 0.032, 0.033, 0.031, 8, 6)
    # Carve a recessed blade channel & remove the stiffness of the standing head.
    for j, q in enumerate(P):
        x, y, z = q
        z = -z
        if y > 2.9 and abs(x) < 0.68 and z < -0.03:
            tilt = min(1.0, (y - 2.9) * 3.0) * 0.194
            P[j] = vec(
                x - 0.072 * tilt,
                3.1 + (z + 0.27) * sin(tilt) + (y - 3.1) * cos(tilt),
                0.27 - (z + 0.27) * cos(tilt) + (y - 3.1) * sin(tilt),
            )


def arch(p, D, R, w, depth, N=10, broken=(1, 1), k=1):
    # Equilateral lancets struck from two centres, separate radial joints
    F = D.cross(Y)
    for side, last in zip([-1, 1], broken):

        def pt(u, off=0, front=0):
            ang = u * acos(R / (2 * R + off))
            return p + D * (side * ((2 * R + off) * cos(ang) - R)) + Y * ((2 * R + off) * sin(ang)) + F * front

        for i in range(round(N * last)):
            t = (i + 0.018) / N
            b = (i + 0.99) / N
            if i == round(N * last) - 1 and last < 1:
                b -= 0.041
            for a, l, d in [(0, 0.145, 0.92), (0.12, 0.286, 1.05), (0.265, 0.79, 0.87), (0.761, 1, 1.04)]:
                if depth < 0.3 and a:
                    continue
                if depth < 0.3:
                    l = 1
                e = 0.05 * w
                ps = []
                for f, edge in [(-depth * d, e), (-depth * d + e, 0), (depth * d - e, 0), (depth * d, e)]:
                    for u, v in [(t, a * w + edge), (b, a * w + edge), (b, l * w - edge), (t, l * w - edge)]:
                        q = pt(u, v, f)
                        ps.append(q + noise.noise_vector(q * 3.1) * w * 0.022)
                geo(ps, skin(4, 4), k)

def brazier():
    lathe(vec(0, 0, 0), [(0, 0.626), (0.11, 0.65), (0.146, 0.51), (0.21, 0.56), (0.249, 0.496), (0.31, 0.339)], 1)
    lathe(
        Y * 0.299,
        [
            (0, 0.273),
            (0.085, 0.301),
            (0.127, 0.178),
            (0.305, 0.103),
            (0.355, 0.227),
            (0.429, 0.206),
            (0.534, 0.377),
            (0.686, 0.458),
            (0.71, 0.492),
            (0.777, 0.493),
            (0.789, 0.437),
            (0.667, 0.338),
        ],
        4,
        24,
    )
    for y, w in [(0.372, 0.297), (0.668, 0.239), (0.857, 0.396), (0.968, 0.463), (1.059, 0.493)]:
        band(Y * y, X, Z, w, 0.019, 8)
    for j in range(8):
        a = j * pi / 4
        d = polar(a)
        b = d.cross(Y)

        def q(t, y):
            return d * t + Y * y

        tube(
            [
                q(t, y)
                for t, y in [
                    (0.358, 0.276),
                    (0.414, 0.34),
                    (0.377, 0.491),
                    (0.211, 0.634),
                    (0.329, 0.815),
                    (0.505, 0.948),
                    (0.537, 1.213),
                    (0.493, 1.358),
                ]
            ],
            [0.017, 0.055, 0.041, 0.046, 0.039, 0.037, 0.021, 0.001],
            4,
            7,
            3,
        )
        tube(
            [
                q(t, y)
                for t, y in [(0.287, 0.801), (0.45, 0.746), (0.527, 0.803), (0.5, 0.884), (0.437, 0.863), (0.441, 0.817)]
            ],
            [0.043, 0.032, 0.029, 0.026, 0.017, 0.007],
            8,
            6,
            3,
        )
        link(q(0.495, 1.026), polar(a + pi / 4) * 0.495 + Y * 1.026, 0.218, 0.009, 7, 8)
        for i in range(4):
            orb(polar(a + i * 0.181) * r(0.11, 0.398) + Y * 1.042, 0.084, 0.063, 0.089, 9 if i % 2 else 4, 6, 0.026)


def vigil(Part):
    part = Part("vigil")
    part.norm_scale = (2.8, 4, 2.8)
    part.ao_distance = 0.61
    lathe(V(), [(-0.21, 1.51), (0.145, 1.51), (0.18, 1.427), (0.25, 1.39), (0.28, 1.483), (0.34, 1.47)], 1, 8, 0.014)
    saint()
    mount(part, 0.84)
    # One high tongue and two split tongues, a narrower hot core proud of the skin.
    brazier()
    for x, z, h, lean, width in [(0, 0, 1.31, 1, 0.356), (-0.21, 0.04, 0.68, -1, 0.17), (0.21, 0.036, 0.55, 1, 0.14)]:
        for k, depth, size in [(17, 0, 1), (18, 0.137, 0.61)]:
            tube(
                [
                    vec(x + lean * dx, 1.054 + h * t * size, z + depth)
                    for dx, t in [(0, 0), (0.03, 0.24), (0.124, 0.49), (0.069, 0.78), (-0.065, 1)]
                ],
                [size * width * w for w in [0.76, 1, 0.56, 0.27, 0.005]],
                k,
                8,
                2,
            )
    mount(part, 0.77, vec(0.925, 0.302, 1.03))
    return part


def flutes(part):
    # Bundle of attached shafts; the broken ribs spring out above head height.
    for j in range(8):
        q = polar((j + 0.5) * pi / 4) * 0.626
        lathe(
            q,
            [(1.5, 0.18), (1.72, 0.21), (1.87, 0.14), (5.26, 0.112), (5.31, 0.16), (5.41, 0.148), (5.54, 0.21)],
            1,
            7,
            0.009,
        )
        lathe(
            q * 0.83,
            [(6.42, 0.156), (6.54, 0.15), (6.6, 0.105), (10.37, 0.091), (10.44, 0.151), (10.61, 0.189)],
            1,
            7,
            0.009,
        )
    arch(Y * 10.57 + X * 2.72, X, 2.72, 0.267, 0.344, 10, (0.35, 0))
    arch(Y * 10.57 - X * 2.72, X, 2.72, 0.267, 0.344, 10, (0, 0.24))
    mount(part)
