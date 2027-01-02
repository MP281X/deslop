"""CC0. blender -b --factory-startup --python-exit-code 1 -P apps/signal/src/dev/blender/hero.py

The hero: nobody in a red hood. Stone hangs on his bones, cape and skirt lie on the solved cloth, and between them there
is air. Writes his fine body with its painted sheet, his slimmer one for afar, and how both cloths hang at rest.
Metres, Y up, Z his front, +X his left. Cloth points are (column, row, metres off the cloth)."""
import gzip
import json
import math
import random
import struct
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageFilter

FIGURE = Path(__file__).resolve().parents[2] / 'figure'
SIDE = 1024
TAU = math.tau
# What a surface is made of, as cast-paint.wgsl numbers it.
STONE, MASK, CLOTH, LINING, LEATHER, LACE, STEEL, BRASS, SOLE, SKIRT, VOID = 0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10
RIGID = 2


def lerp(a, b, t):
    return a + (b - a) * t


def smooth(a, b, x):
    t = min(1, max(0, (x - a) / (b - a)))
    return t * t * (3 - 2 * t)


def curve(stops, x):
    """A smooth line through (x, y) stops."""
    xs = [s[0] for s in stops]
    ys = [s[1] for s in stops]
    if x <= xs[0]:
        return ys[0]
    if x >= xs[-1]:
        return ys[-1]
    i = next(i for i in range(len(xs) - 1) if x <= xs[i + 1])
    t = (x - xs[i]) / (xs[i + 1] - xs[i])

    def slope(j):
        if j in (0, len(xs) - 1):
            return 0
        return (ys[j + 1] - ys[j - 1]) / (xs[j + 1] - xs[j - 1])

    d = xs[i + 1] - xs[i]
    return (ys[i] * (1 + 2 * t) * (1 - t) ** 2 + slope(i) * d * t * (1 - t) ** 2
            + ys[i + 1] * t * t * (3 - 2 * t) - slope(i + 1) * d * t * t * (1 - t))


# ---- how the cloths hang at rest, and where they are torn

# Each ring of the cape from collar to hem: half its width, how far back, how far front, and how high at the side, back, front.
CAPE = [(0.095, 0.1, 0.085, 1.5, 1.5, 1.5), (0.235, 0.19, 0.15, 1.478, 1.475, 1.462), (0.338, 0.322, 0.2, 1.408, 1.402, 1.39),
        (0.418, 0.465, 0.232, 1.34, 1.342, 1.332), (0.48, 0.6, 0.256, 1.268, 1.278, 1.27)]
GOWN = [(0.15, 0.118, 0.118, 1.045, 1.045, 1.045), (0.176, 0.145, 0.142, 0.99, 0.99, 0.99),
        (0.226, 0.222, 0.176, 0.92, 0.918, 0.922), (0.284, 0.315, 0.214, 0.845, 0.838, 0.848),
        (0.342, 0.42, 0.25, 0.768, 0.752, 0.775), (0.395, 0.55, 0.28, 0.69, 0.638, 0.702)]


def hang(rings, cols):
    out = []
    for wide, back, front, side, rear, fore in rings:
        for c in range(cols):
            a = TAU * c / cols
            z = math.cos(a)
            deep = front if z > 0 else back
            high = lerp(side, fore if z > 0 else rear, abs(z) ** 1.5)
            out += [wide * math.sin(a), high, deep * z - 0.008]
    return [round(v, 5) for v in out]


class Cut:
    """One cloth: a hem that is torn by hand, and pleats that deepen towards it."""

    def __init__(self, kind, bone, cols, rings, hem, pleats, chart, seed):
        self.kind, self.bone, self.cols, self.rings = kind, bone, cols, rings
        self.hem, self.pleats, self.chart = hem, pleats, chart
        self.rest = np.array(hang(rings, cols)).reshape(len(rings), cols, 3)
        self.rng = random.Random(seed)
        self.rows = len(rings) - 1

    def low(self, u):
        """How far down the cloth reaches at a column: straight from tooth to notch."""
        u %= self.cols
        stops = self.hem + [(self.hem[0][0] + self.cols, self.hem[0][1])]
        for (a, x), (b, y) in zip(stops, stops[1:]):
            if a <= u <= b:
                return lerp(x, y, (u - a) / (b - a))
        return self.hem[0][1]

    def off(self, u, v):
        """Pleats: how far the cloth lies out of its smooth shape."""
        deep = smooth(0.4, self.rows, v)
        return deep * sum(k * math.sin(TAU * n * u / self.cols + p) for n, k, p in self.pleats)

    def size(self, v):
        """Metres of a column and of a row there."""
        r = min(self.rows - 1, int(v))
        t = v - r
        ring = [np.linalg.norm(self.rest[i] - np.roll(self.rest[i], 1, 0), axis=1).mean() for i in (r, r + 1)]
        return lerp(ring[0], ring[1], t), np.linalg.norm(self.rest[r + 1] - self.rest[r], axis=1).mean()

    def uv(self, u, v):
        x0, y0, x1, y1 = self.chart
        return x0 + (x1 - x0) * (u / self.cols), y0 + (y1 - y0) * (v / (self.rows + 0.75))


# Where the hem bites and hangs: column and row. Long tongues beside deep rips, no two alike.
CAPE_HEM = [(0, 2.9), (0.3, 3.9), (0.55, 3.5), (0.95, 4.3), (1.3, 3.9), (1.75, 4.5), (2.0, 4.1), (2.35, 4.75), (2.6, 3.9), (2.75, 2.9),
            (2.95, 3.9), (3.5, 4.7), (3.8, 4.3), (4.3, 5.0), (4.7, 4.2), (4.95, 4.5), (5.2, 3.4), (5.3, 2.5), (5.45, 3.6),
            (5.9, 4.8), (6.15, 4.5), (6.55, 5.15), (6.9, 4.6), (7.2, 4.85), (7.5, 3.9), (7.72, 2.3), (7.9, 3.8), (8.3, 4.6),
            (8.7, 5.1), (9.05, 4.3), (9.4, 4.7), (9.8, 3.7), (9.95, 3.0), (10.1, 4.0), (10.6, 4.9), (11.0, 4.35), (11.3, 4.65),
            (11.7, 3.8), (12.1, 4.4), (12.5, 4.0), (12.9, 4.3), (13.2, 3.5), (13.6, 4.0)]
GOWN_HEM = [(0, 2.5), (0.3, 3.3), (0.6, 4.55), (1.0, 5.0), (1.35, 4.5), (1.8, 5.25), (2.3, 4.75), (2.7, 5.35), (3.1, 4.1),
            (3.3, 3.7), (3.5, 4.6), (4.0, 5.4), (4.45, 4.9), (4.9, 5.5), (5.35, 4.65), (5.8, 5.45), (6.2, 3.9), (6.35, 3.35),
            (6.55, 4.5), (7.1, 5.55), (7.6, 5.0), (8.1, 5.62), (8.6, 4.8), (9.1, 5.5), (9.5, 4.3), (9.65, 3.6), (9.85, 4.6),
            (10.4, 5.5), (10.9, 4.85), (11.3, 5.4), (11.8, 4.6), (12.3, 5.3), (12.7, 4.0), (12.85, 3.6), (13.05, 4.6),
            (13.6, 5.3), (14.1, 4.7), (14.6, 5.15), (15.1, 4.5), (15.45, 4.75), (15.75, 3.4)]
CAPE_CUT = Cut(0, 2, 14, CAPE, CAPE_HEM, [(6, 0.016, 0.4), (11, 0.009, 2.1)], (0.004, 0.006, 0.996, 0.306), 3)
GOWN_CUT = Cut(1, 0, 16, GOWN, GOWN_HEM, [(7, 0.017, 1.2), (13, 0.008, 0.3)], (0.004, 0.32, 0.996, 0.696), 5)

# ---- bodies


class Body:
    def __init__(self, fine):
        self.fine = fine
        self.rows = []
        # Corners of every face, those that are left from afar, and the sharp edges of stone.
        self.faces, self.few, self.strokes = [], [], []
        self.rng = random.Random(11)

    def part(self, bone, kind=RIGID, hard=True, scale=(1, 1), detail=False, weld=True):
        return Part(self, bone, kind, hard, scale, detail, weld)


def outwards(faces, group, points):
    """However a piece was put together, neighbours agree on which side is out, and the whole of it holds something."""
    sides = {}
    for i, face in enumerate(faces):
        for a, b in ((0, 1), (1, 2), (2, 0)):
            sides.setdefault(frozenset((group[face[a]], group[face[b]])), []).append((i, group[face[a]]))
    turned, left = {}, []
    for first in range(len(faces)):
        if first in turned:
            continue
        turned[first] = False
        piece, left = [], [first]
        while left:
            i = left.pop()
            piece.append(i)
            face = [group[k] for k in faces[i]]
            for a, b in ((face[0], face[1]), (face[1], face[2]), (face[2], face[0])):
                for k, start in sides[frozenset((a, b))]:
                    if k not in turned:
                        # Two neighbours walk their common edge in opposite ways.
                        turned[k] = turned[i] != (start == a)
                        left.append(k)
        middle = np.mean([points[k] for i in piece for k in faces[i]], 0)
        held = 0
        for i in piece:
            p, q, r = (points[k] - middle for k in faces[i])
            held += p @ np.cross(q, r) * (-1 if turned[i] else 1)
        if held < 0:
            for i in piece:
                turned[i] = not turned[i]
    return [(f[0], f[2], f[1]) if turned[i] else f for i, f in enumerate(faces)]


class Part:
    """One closed piece. Its outline and its light come from its own faces alone, so neighbours keep an inked edge."""

    def __init__(self, body, bone, kind, hard, scale, detail, weld):
        self.body, self.bone, self.kind, self.hard, self.scale, self.detail = body, bone, kind, hard, scale, detail
        self.weld = weld
        self.points, self.uvs, self.stuffs, self.faces, self.few = [], [], [], [], []

    def point(self, p, uv, stuff):
        self.points.append(p)
        self.uvs.append(uv)
        self.stuffs.append(stuff)
        return len(self.points) - 1

    def quad(self, a, b, c, d, few=False):
        for face in ((a, b, c), (a, c, d)):
            if len({tuple(np.round(self.points[i], 5)) for i in face}) == 3:
                (self.few if few else self.faces).append(face)

    def grid(self, rows, stuff, uv, closed=True, flip=False, skip=(2, 1)):
        """Rings of points, one after the other. `uv` is told ring and place, 0 to 1."""
        high, wide = len(rows), len(rows[0])
        span = wide + 1 if closed else wide
        ids = []
        for j, row in enumerate(rows):
            ids.append([self.point(row[i % wide], uv(i / (span - 1), j / max(1, high - 1)),
                                   stuff(i / (span - 1), j / max(1, high - 1)) if callable(stuff) else stuff)
                        for i in range(span)])
        for few, (a, b) in ((False, (1, 1)), (True, skip)):
            columns = list(range(0, span, a))
            levels = list(range(0, high, b))
            columns += [span - 1] if columns[-1] != span - 1 else []
            levels += [high - 1] if levels[-1] != high - 1 else []
            for p, q in zip(levels, levels[1:]):
                for i, k in zip(columns, columns[1:]):
                    face = (ids[p][i], ids[p][k], ids[q][k], ids[q][i])
                    self.quad(*(reversed(face) if flip else face), few=few)
        return ids

    def cap(self, ring, stuff, uv, flip=False):
        """A flat end."""
        middle = np.mean(ring, 0)
        ids = [self.point(p, uv(p), stuff) for p in ring]
        hub = self.point(middle, uv(middle), stuff)
        for few in (False, True):
            for i in range(len(ring)):
                face = (hub, ids[i], ids[(i + 1) % len(ring)])
                (self.few if few else self.faces).append(tuple(reversed(face)) if flip else face)

    def done(self):
        """Light by the face for what is hewn, smooth for cloth; the outline always by what the piece is as a whole."""
        points = np.array(self.points, float)
        metric = points * np.array([self.scale[0], -self.scale[1], 1]) if self.kind != RIGID else points
        place = {}
        group = np.array([place.setdefault(tuple(np.round(p, 4)) if self.weld else i, len(place))
                          for i, p in enumerate(metric)])
        self.faces, self.few = outwards(self.faces, group, metric), outwards(self.few, group, metric)
        sums = np.zeros((len(place), 3))
        flats = []
        for face in self.faces:
            a, b, c = metric[list(face)]
            flat = np.cross(b - a, c - a)
            far = np.linalg.norm(flat)
            flats.append(flat / far if far > 1e-12 else np.zeros(3))
            for i, k, l in ((0, 1, 2), (1, 2, 0), (2, 0, 1)):
                p, q, r = metric[face[i]], metric[face[k]], metric[face[l]]
                x, y = q - p, r - p
                turn = math.acos(np.clip(x @ y / max(1e-12, np.linalg.norm(x) * np.linalg.norm(y)), -1, 1))
                sums[group[face[i]]] += flats[-1] * turn
        normals = sums / np.maximum(np.linalg.norm(sums, axis=1, keepdims=True), 1e-9)
        base = len(self.body.rows)
        for i, p in enumerate(points):
            n = normals[group[i]]
            self.body.rows.append((p, n, n, self.bone, self.kind, self.uvs[i], self.stuffs[i], self.body.rng.randrange(256)))
        self.body.faces += [tuple(base + i for i in face) for face in self.faces]
        if not self.detail:
            self.body.few += [tuple(base + i for i in face) for face in self.few]
        if self.hard:
            self.creases(points, group, flats)

    def creases(self, points, group, flats):
        edges = {}
        for face, flat in zip(self.faces, flats):
            for a, b in ((face[0], face[1]), (face[1], face[2]), (face[2], face[0])):
                edges.setdefault(tuple(sorted((group[a], group[b]))), []).append((a, b, flat, self.stuffs[a]))
        for sides in edges.values():
            if len(sides) < 2:
                continue
            (a, b, one, _), (_, _, two, _) = sides[:2]
            if one @ two < 0.76 and np.linalg.norm(points[a] - points[b]) > 0.021:
                self.body.strokes.append((points[a], points[b], one, two, self.body.rng.uniform(0, 40),
                                          self.body.rng.choice([0.5, 0.62, 0.74]), self.bone))


# Where each stuff is painted, in pixels of the sheet.
TILES = {STONE: (520, 724, 780, 956), SOLE: (520, 724, 780, 956), BRASS: (782, 724, 900, 838), LEATHER: (902, 724, 1020, 838),
         LACE: (782, 842, 900, 956), VOID: (902, 842, 1020, 956), LINING: (902, 842, 1020, 956)}
HOOD_CHART = (4, 724, 404, 956)
MASK_CHART = (408, 724, 516, 956)
BLADE_CHART = (4, 962, 1020, 1020)


def tile(stuff, rng, size=0.3):
    """Hewn things take their paint from a tile, flat on whichever side they face most."""
    x0, y0, x1, y1 = TILES[stuff]
    a, b = rng.random(), rng.random()

    def uv(p):
        s = (a + (p[0] + 0.7 * p[2]) / size) % 2
        t = (b + (p[1] + 0.3 * p[2]) / size) % 2
        s, t = 1 - abs(s - 1), 1 - abs(t - 1)
        return (lerp(x0 + 3, x1 - 3, s) / SIDE, lerp(y0 + 3, y1 - 3, t) / SIDE)
    return uv


def hewn(body, bone, rings, stuff, caps=(True, True), detail=False, flip=False, hollow=None):
    """A stone: rings from end to end. `hollow` sinks its first end into the dark."""
    part = body.part(bone, detail=detail)
    uv = tile(stuff, body.rng)
    wide = len(rings[0])
    for a, b in zip(rings, rings[1:]):
        for i in range(wide):
            k = (i + 1) % wide
            ids = [part.point(p, uv(p), stuff) for p in (a[i], a[k], b[k], b[i])]
            part.quad(*(reversed(ids) if flip else ids))
            part.quad(*(reversed(ids) if flip else ids), few=True)
    if hollow is not None:
        lip, deep = hollow
        dark = tile(VOID, body.rng)
        for a, b, what in ((lip, rings[0], stuff), (deep, lip, VOID)):
            for i in range(wide):
                k = (i + 1) % wide
                ids = [part.point(p, (dark if what == VOID else uv)(p), what) for p in (a[i], a[k], b[k], b[i])]
                part.quad(*(reversed(ids) if flip else ids))
                part.quad(*(reversed(ids) if flip else ids), few=True)
        part.cap(deep, VOID, dark, flip=not flip)
    elif caps[0]:
        part.cap(rings[0], stuff, uv, flip=not flip)
    if caps[1]:
        part.cap(rings[-1], stuff, uv, flip=flip)
    part.done()


def oval(y, rx, rz, n=8, at=(0, 0), turn=0.5, rng=None, rough=0.0):
    out = []
    for i in range(n):
        a = -TAU * (i + turn) / n
        k = 1 + (rng.uniform(-rough, rough) if rng else 0)
        out.append(np.array([at[0] + rx * math.sin(a) * k, y, at[1] + rz * math.cos(a) * k]))
    return out


def block(body, bone, middle, size, stuff, bevel=0.012, turn=None, detail=False, rng=None):
    """A bevelled stone box, plain on a friend; `turn` is a 3x3 matrix."""
    rng = rng or body.rng
    hx, hy, hz = (s / 2 for s in size)
    b = min(bevel, hx * 0.8, hy * 0.8, hz * 0.8)
    rings = []
    for y, cut in ((-hy, b), (-hy + b, 0), (hy - b, 0), (hy, b)):
        x, z = hx - cut, hz - cut
        ring = [(x - b, z), (x, z - b), (x, -z + b), (x - b, -z), (-x + b, -z), (-x, -z + b), (-x, z - b), (-x + b, z)]
        if not body.fine:
            if cut == 0:
                continue
            ring = [(hx, hz), (hx, -hz), (-hx, -hz), (-hx, hz)]
        rings.append([np.array([p, y, q]) for p, q in ring])
    m = np.eye(3) if turn is None else turn
    rings = [[m @ p + np.array(middle) for p in ring] for ring in rings]
    hewn(body, bone, rings, stuff, detail=detail, flip=True)


def about(axis, degrees):
    a = math.radians(degrees)
    c, s = math.cos(a), math.sin(a)
    return {'x': np.array([[1, 0, 0], [0, c, -s], [0, s, c]]), 'y': np.array([[c, 0, s], [0, 1, 0], [-s, 0, c]]),
            'z': np.array([[c, -s, 0], [s, c, 0], [0, 0, 1]])}[axis]


def cloth(body, cut):
    """Outer and inner side and the torn edge between them, all one piece."""
    step = 0.25 if body.fine else 0.5
    # A tooth and a notch each get a point of their own.
    marks = sorted({round(u, 3) for u, _ in cut.hem} | {round(i * step, 3) for i in range(int(cut.cols / step))})
    kept = []
    sharp = {round(u, 3) for u, _ in cut.hem}
    for u in marks:
        if kept and u - kept[-1] < step * 0.45 and u not in sharp:
            continue
        if kept and u - kept[-1] < step * 0.45 and kept[-1] not in sharp:
            kept.pop()
        kept.append(u)
    columns = kept + [cut.cols]
    levels = [0, 0.14, 0.3, 0.46, 0.62, 0.77, 0.9, 1] if body.fine else [0, 0.3, 0.62, 1]
    part = body.part(cut.bone, cut.kind, hard=False, scale=cut.size(cut.rows * 0.7))
    thick = 0.007
    stuff = CLOTH if cut.kind == 0 else SKIRT
    sides = []
    for side in (1, -1):
        ids = []
        for level in levels:
            row = []
            for u in columns:
                v = level * cut.low(u)
                pleat = cut.off(u, v)
                x0, y0, x1, y1 = (n / SIDE for n in TILES[LINING])
                uv = cut.uv(u, v) if side > 0 else (lerp(x0, x1, 0.1 + 0.8 * (u / cut.cols * 5 % 1)), lerp(y0, y1, 0.1 + 0.8 * level))
                row.append(part.point((u, v, pleat + side * thick * (0.35 if level == 1 else 1)), uv, stuff if side > 0 else LINING))
            ids.append(row)
        sides.append(ids)
    stride = 2
    for few in (False, True):
        across = list(range(len(columns))) if not few else sorted(set(range(0, len(columns), stride)) | {len(columns) - 1})
        down = list(range(len(levels))) if not few else list(range(0, len(levels), 3)) + [len(levels) - 1]
        down = sorted(set(down))
        for ids, flip in ((sides[0], False), (sides[1], True)):
            for p, q in zip(down, down[1:]):
                for i, k in zip(across, across[1:]):
                    face = (ids[q][i], ids[q][k], ids[p][k], ids[p][i])
                    part.quad(*(reversed(face) if flip else face), few=few)
        for p, flip in ((down[-1], False), (0, True)):
            for i, k in zip(across, across[1:]):
                face = (sides[1][p][i], sides[1][p][k], sides[0][p][k], sides[0][p][i])
                part.quad(*(reversed(face) if flip else face), few=few)
    # The seam at the first column is one line, though it is painted at both ends of the sheet.
    part.points = [(0.0 if p[0] == cut.cols else p[0], p[1], p[2]) for p in part.points]
    done_points = part.points
    last = len(columns) - 1
    spots = list(done_points)
    for ids in sides:
        for row in ids:
            spots[row[last]] = (float(cut.cols), *done_points[row[last]][1:])
    finish(part, spots)


def finish(part, spots):
    """Close the ring for the normals, then put the last column back where the solver counts it."""
    wrapped = part.points
    metric = np.array(spots, float) * np.array([part.scale[0], -part.scale[1], 1])
    place = {}
    group = [place.setdefault((round(p[0], 4), round(p[1], 4), round(p[2], 5)), len(place)) for p in wrapped]
    sums = np.zeros((len(place), 3))
    for face in part.faces:
        a, b, c = metric[list(face)]
        flat = np.cross(b - a, c - a)
        for i in face:
            sums[group[i]] += flat / max(1e-12, np.linalg.norm(flat)) ** 0.5
    normals = sums / np.maximum(np.linalg.norm(sums, axis=1, keepdims=True), 1e-9)
    base = len(part.body.rows)
    for i, p in enumerate(spots):
        n = normals[group[i]]
        # Light lies on the cloth; the torn edge only turns the outline.
        light = np.array([n[0] * 0.6, n[1] * 0.35, math.copysign(max(abs(n[2]), 0.5), 1 if part.stuffs[i] != LINING else -1)])
        part.body.rows.append((p, light / np.linalg.norm(light), n, part.bone, part.kind, part.uvs[i], part.stuffs[i], 0))
    part.body.faces += [tuple(base + i for i in face) for face in part.faces]
    part.body.few += [tuple(base + i for i in face) for face in part.few]


# ---- the pieces

# Hood, from its brow to its tip: how far front, how high its ridge and its hem are, half its width, how far the hem closes.
HOOD = [(0.165, 1.795, 1.53, 0.094, 0.72), (0.105, 1.85, 1.5, 0.126, 0.8), (0.03, 1.87, 1.485, 0.143, 0.94),
        (-0.06, 1.862, 1.48, 0.146, 0.92), (-0.145, 1.834, 1.505, 0.127, 0.76), (-0.23, 1.808, 1.59, 0.09, 0.4),
        (-0.315, 1.8, 1.682, 0.055, 0.1), (-0.395, 1.81, 1.745, 0.034, 0.0), (-0.47, 1.8, 1.762, 0.019, 0.0),
        (-0.52, 1.742, 1.728, 0.004, 0.0)]


def hood_at(t, f):
    """A place on the hood: t from brow to tip, f from -1 over the ridge to 1."""
    n = len(HOOD) - 1
    z, top, low, wide, shut = (curve([(i / n, row[k]) for i, row in enumerate(HOOD)], t) for k in range(5))
    s = abs(f)
    x = wide * math.sin(math.pi / 2 * min(1, 1.28 * s)) ** 0.86
    x *= lerp(1, shut, smooth(0.52, 1, s))
    y = top - (top - low) * s ** 1.22
    # The opening is cut back below the brow, so that an eye shows from the side; the tip hangs to one side.
    z -= (0.118 * smooth(0.12, 0.5, s) + 0.02 * s) * (1 - smooth(0, 0.35, t))
    lean = 0.055 * smooth(0.55, 1, t) ** 1.4
    fold = 0.006 * math.sin(9 * t + 4 * s) * smooth(0.15, 0.4, t) * (1 - smooth(0.8, 1, t))
    return np.array([math.copysign(x, f) + lean + (fold if f > 0 else -fold), y, z])


def hood_low(t):
    """The ragged lower edge."""
    teeth = [(0, 0.97), (0.06, 0.9), (0.11, 1.03), (0.17, 0.93), (0.23, 1.06), (0.29, 0.92), (0.35, 1.04), (0.41, 0.95),
             (0.48, 1.05), (0.54, 0.94), (0.6, 1), (1, 1)]
    for (a, x), (b, y) in zip(teeth, teeth[1:]):
        if a <= t <= b:
            return lerp(x, y, (t - a) / (b - a))
    return 1


def hood(body):
    long = [0, 0.05, 0.11, 0.17, 0.23, 0.29, 0.35, 0.41, 0.48, 0.54, 0.62, 0.7, 0.78, 0.87, 0.94, 1]
    wide = [-1, -0.82, -0.62, -0.42, -0.22, 0, 0.22, 0.42, 0.62, 0.82, 1]
    if not body.fine:
        long, wide = [0, 0.11, 0.23, 0.35, 0.48, 0.62, 0.8, 1], [-1, -0.7, -0.35, 0, 0.35, 0.7, 1]
    part = body.part(4, hard=False)
    x0, y0, x1, y1 = (n / SIDE for n in HOOD_CHART)
    a0, b0, a1, b1 = (n / SIDE for n in TILES[VOID])
    outer = [[hood_at(t, f * (1 if abs(f) < 1 else hood_low(t))) for f in wide] for t in long]
    middle = [np.mean(row, 0) for row in outer]
    inner = []
    for j, row in enumerate(outer):
        hub = middle[j] + np.array([0, 0, 0.0])
        inner.append([p + (hub - p) / max(1e-6, np.linalg.norm(hub - p)) * min(0.013, 0.5 * np.linalg.norm(hub - p)) for p in row])
    out = part.grid(outer, CLOTH, lambda i, j: (lerp(x0, x1, long[round(j * (len(long) - 1))]), lerp(y0, y1, i)), closed=False, flip=True, skip=(2, 3))
    ins = part.grid(inner, VOID, lambda i, j: (lerp(a0, a1, 0.1 + 0.8 * j), lerp(b0, b1, 0.1 + 0.8 * i)), closed=False, skip=(2, 3))
    last = len(wide) - 1
    for few in (False, True):
        ts = list(range(len(long))) if not few else sorted({*range(0, len(long), 3), len(long) - 1})
        ws = list(range(len(wide))) if not few else sorted({*range(0, len(wide), 2), last})
        for p, q in zip(ts, ts[1:]):
            part.quad(out[p][0], ins[p][0], ins[q][0], out[q][0], few=few)
            part.quad(out[q][last], ins[q][last], ins[p][last], out[p][last], few=few)
        for i, k in zip(ws, ws[1:]):
            part.quad(out[0][k], ins[0][k], ins[0][i], out[0][i], few=few)
    part.done()


def mask(body):
    """A long bone face, all of it painted but its shape."""
    part = body.part(4, hard=False)
    x0, y0, x1, y1 = (n / SIDE for n in MASK_CHART)
    wide = [-1, -0.72, -0.42, 0, 0.42, 0.72, 1] if body.fine else [-1, -0.5, 0, 0.5, 1]
    high = [0, 0.14, 0.28, 0.42, 0.55, 0.68, 0.8, 0.91, 1] if body.fine else [0, 0.25, 0.5, 0.75, 1]
    face = []
    for v in high:
        half = curve([(0, 0.07), (0.2, 0.09), (0.42, 0.083), (0.6, 0.06), (0.8, 0.036), (1, 0.006)], v)
        front = curve([(0, 0.128), (0.25, 0.16), (0.42, 0.166), (0.6, 0.208), (0.82, 0.232), (1, 0.212)], v)
        face.append([np.array([half * u, 1.805 - 0.325 * v, front - 0.022 - 0.07 * abs(u) ** 2.1 * (1 - 0.35 * v)]) for u in wide])
    back = [[p * np.array([0.94, 1, 1]) + np.array([0, 0, -0.016]) for p in row] for row in face]
    front = part.grid(face, MASK, lambda i, j: (lerp(x0, x1, i), lerp(y0, y1, high[round(j * (len(high) - 1))])), closed=False, flip=True, skip=(2, 2))
    a0, b0, a1, b1 = (n / SIDE for n in TILES[VOID])
    rear = part.grid(back, VOID, lambda i, j: (lerp(a0, a1, 0.1 + 0.8 * i), lerp(b0, b1, 0.1 + 0.8 * j)), closed=False, skip=(2, 2))
    last, low = len(wide) - 1, len(high) - 1
    for p, q in zip(range(low), range(1, low + 1)):
        part.quad(front[p][0], front[q][0], rear[q][0], rear[p][0])
        part.quad(front[q][last], front[p][last], rear[p][last], rear[q][last])
    for i, k in zip(range(last), range(1, last + 1)):
        part.quad(front[0][k], front[0][i], rear[0][i], rear[0][k])
        part.quad(front[low][i], front[low][k], rear[low][k], rear[low][i])
    part.done()


def boot(body, side):
    x = 0.095 * side
    rng = random.Random(21 + side)
    foot, shin, toe = (15, 13, 17) if side > 0 else (16, 14, 18)
    n = 8

    def section(z, half, top, low=0.02, lean=0.0):
        """Across the foot: flat below, arched above."""
        mid = (top + low) / 2
        ring = [(-half, low), (half, low), (half * 1.06, lerp(low, top, 0.42)), (half * 0.74, lerp(low, top, 0.84)),
                (half * 0.3, top), (-half * 0.3, top), (-half * 0.74, lerp(low, top, 0.84)), (-half * 1.06, lerp(low, top, 0.42))]
        return [np.array([x + p * (1 + rng.uniform(-0.02, 0.02)), y, z + lean * (y - mid)]) for p, y in ring]

    hewn(body, foot, [section(-0.083, 0.036, 0.083), section(-0.066, 0.05, 0.112), section(0.0, 0.054, 0.126),
                      section(0.055, 0.056, 0.108), section(0.112, 0.06, 0.082)], STONE)
    hewn(body, toe, [section(0.088, 0.062, 0.09), section(0.1, 0.067, 0.095), section(0.155, 0.066, 0.08),
                     section(0.195, 0.053, 0.06), section(0.212, 0.032, 0.042)], STONE)

    def sole(z, half):
        ring = [(-half, 0.0), (half, 0.0), (half * 1.05, 0.012), (half, 0.026), (-half, 0.026), (-half * 1.05, 0.012)]
        return [np.array([x + p, y, z]) for p, y in ring]

    hewn(body, foot, [sole(-0.092, 0.036), sole(-0.07, 0.054), sole(0.02, 0.057), sole(0.108, 0.064)], SOLE)
    hewn(body, toe, [sole(0.1, 0.066), sole(0.165, 0.066), sole(0.205, 0.05), sole(0.222, 0.03)], SOLE)
    # A shaft of two slabs, a strap between them, and a wide cuff that the ink of his leg sinks into.
    at = (x, -0.004)
    hewn(body, shin, [oval(0.2, 0.05, 0.056, n, at), oval(0.1, 0.05, 0.056, n, at)], STONE)
    hewn(body, shin, [oval(0.262, 0.062, 0.067, 6, at, rng=rng, rough=0.05), oval(0.25, 0.073, 0.079, 6, at, rng=rng, rough=0.05),
                      oval(0.2, 0.071, 0.078, 6, at, rng=rng, rough=0.05), oval(0.19, 0.06, 0.066, 6, at)], STONE)
    top = [oval(0.366, 0.1, 0.106, 6, at, rng=rng, rough=0.07), oval(0.356, 0.108, 0.114, 6, at, rng=rng, rough=0.05),
           oval(0.285, 0.092, 0.098, 6, at, rng=rng, rough=0.05), oval(0.27, 0.07, 0.076, 6, at)]
    hewn(body, shin, top, STONE, caps=(False, True), hollow=sunk(top[0], x, -0.004))
    hewn(body, shin, [oval(0.178, 0.06, 0.066, n, at), oval(0.152, 0.06, 0.066, n, at)], LACE, detail=True)
    block(body, shin, (x + 0.07 * side, 0.165, 0), (0.016, 0.04, 0.038), LEATHER, 0.005, detail=True)
    # A plate over the instep.
    block(body, foot, (x, 0.109, 0.062), (0.074, 0.026, 0.062), STONE, 0.01, about('x', 24), rng=rng)


def sunk(ring, x, z):
    """The inner lip of a cuff, and how deep one sees into it."""
    def drawn(points, share, down):
        return [(p - np.array([x, p[1], z])) * np.array([share, 1, share]) + np.array([x, p[1] - down, z]) for p in points]
    lip = drawn(ring, 0.8, 0.004)
    return lip, drawn(lip, 0.92, 0.05)


def gauntlet(body, side):
    x, z = 0.19 * side, -0.022
    rng = random.Random(41 + side)
    fore, hand = (7, 9) if side > 0 else (8, 10)
    n = 8
    top = [oval(1.1, 0.087, 0.091, 6, (x, z), rng=rng, rough=0.07), oval(1.088, 0.094, 0.098, 6, (x, z), rng=rng, rough=0.05),
           oval(0.995, 0.07, 0.075, 6, (x, z), rng=rng, rough=0.04), oval(0.98, 0.056, 0.06, 6, (x, z))]
    hewn(body, fore, top, STONE, caps=(False, True), hollow=sunk(top[0], x, z))
    hewn(body, fore, [oval(0.985, 0.05, 0.054, n, (x, z)), oval(0.92, 0.046, 0.05, n, (x, z))], STONE)
    hewn(body, fore, [oval(0.968, 0.056, 0.06, n, (x, z)), oval(0.944, 0.055, 0.059, n, (x, z))], LACE, detail=True)
    # The fist closes round a grip that runs along Z, .085 under the wrist.
    grip = 0.895 - 0.085
    block(body, hand, (x, 0.872, z), (0.082, 0.05, 0.094), STONE, 0.016, rng=rng)
    block(body, hand, (x - 0.026 * side, grip + 0.012, z), (0.036, 0.085, 0.098), STONE, 0.012, rng=rng)
    for i in range(4):
        at = z + (i - 1.5) * 0.0255
        big = (1, 1.07, 1.04, 0.92)[i]
        block(body, hand, (x + 0.027 * side * big, grip + 0.006, at), (0.036, 0.088 * big, 0.0235), STONE, 0.007, rng=rng)
        block(body, hand, (x + 0.002 * side, grip - 0.036 * big, at), (0.072, 0.026, 0.0225), STONE, 0.007, rng=rng, detail=True)
    block(body, hand, (x + 0.014 * side, 0.853, z + 0.05), (0.06, 0.03, 0.028), STONE, 0.009, about('z', 24 * side), rng=rng, detail=True)


def belt(body):
    n = 14
    rings = [oval(1.05, 0.168, 0.134, n), oval(1.045, 0.176, 0.142, n), oval(1.0, 0.184, 0.15, n), oval(0.994, 0.177, 0.143, n)]
    inside = [oval(1.05, 0.155, 0.121, n), oval(1.0, 0.16, 0.126, n)]
    part = body.part(0)
    uv = tile(LEATHER, body.rng)
    for a, b in zip([inside[1], inside[0], *rings], [inside[0], *rings]):
        for i in range(n):
            k = (i + 1) % n
            ids = [part.point(p, uv(p), LEATHER) for p in (a[i], a[k], b[k], b[i])]
            part.quad(*ids)
            part.quad(*ids, few=True)
    part.done()
    block(body, 0, (0, 1.022, 0.15), (0.074, 0.074, 0.022), BRASS, 0.008)
    block(body, 0, (0, 1.022, 0.16), (0.036, 0.036, 0.014), LEATHER, 0.005, detail=True)
    # Loops that hold it.
    for degrees in (38, 82, 175, 278, 322):
        a = math.radians(degrees)
        block(body, 0, (math.sin(a) * 0.184, 1.022, math.cos(a) * 0.15), (0.034, 0.07, 0.018), BRASS, 0.006, about('y', degrees), detail=True)
    # Two pouches, one on each side of his back, so that he has them from wherever he is seen.
    for degrees, size in ((232, (0.15, 0.14, 0.074)), (130, (0.1, 0.104, 0.058))):
        a = math.radians(degrees)
        spot = np.array([math.sin(a) * 0.214, 0.978, math.cos(a) * 0.184])
        turn = about('y', degrees)
        block(body, 0, spot, size, LEATHER, 0.012, turn)
        flap = spot + turn @ np.array([0, size[1] * 0.27, 0.007])
        block(body, 0, flap, (size[0] * 1.09, size[1] * 0.5, size[2] * 1.1), LEATHER, 0.011, turn)
        block(body, 0, spot + turn @ np.array([0, 0.0, size[2] * 0.6]), (0.022, 0.032, 0.014), BRASS, 0.004, turn, detail=True)


def sword(body):
    bone = 19
    # Two flat planes that meet in a ridge, as broad as the wall that stops them is long.
    part = body.part(bone)
    x0, y0, x1, y1 = (n / SIDE for n in BLADE_CHART)
    stops = [(0.235, 0.064, 0.014), (0.27, 0.072, 0.014), (0.62, 0.07, 0.0135), (1.0, 0.066, 0.013), (1.27, 0.062, 0.012), (1.43, 0.002, 0.002)]
    nick = random.Random(7)
    for side in (1, -1):
        for (a, wa, ta), (b, wb, tb) in zip(stops, stops[1:]):
            for edge in (1, -1):
                spots = [(0, a, ta, 0), (edge * wa, a, 0.002, edge), (edge * wb, b, 0.002, edge), (0, b, tb, 0)]
                ids = [part.point(np.array([side * t, y, z]), (lerp(x0, x1, (y - 0.235) / 1.2), lerp(y0, y1, 0.5 + 0.48 * s)), STEEL)
                       for z, y, t, s in spots]
                turned = (side > 0) == (edge > 0)
                part.quad(*(reversed(ids) if turned else ids))
                part.quad(*(reversed(ids) if turned else ids), few=True)
    part.done()
    # Guard, grip and pommel.
    rng = nick
    block(body, bone, (0, 0.228, 0), (0.05, 0.05, 0.3), BRASS, 0.012, rng=rng)
    for s in (1, -1):
        block(body, bone, (0, 0.232, s * 0.14), (0.058, 0.066, 0.05), BRASS, 0.014, rng=rng)
    grip = [oval(y, r, r * 1.1, 6) for y, r in ((0.215, 0.021), (-0.02, 0.019), (-0.27, 0.021))]
    hewn(body, bone, grip, LACE, caps=(False, False))
    if body.fine:
        for i in range(9):
            y = -0.235 + i * 0.05
            hewn(body, bone, [oval(y + 0.014, 0.0235, 0.0255, 6), oval(y - 0.004, 0.0235, 0.0255, 6)], LACE, caps=(True, True), detail=True)
    block(body, bone, (0, -0.302, 0), (0.082, 0.078, 0.112), STONE, 0.022, rng=rng)


def neck(body):
    """Ink, so that nobody sees through him between the hood and the cape."""
    hewn(body, 3, [oval(y, r, r, 6, at=(0, z)) for y, r, z in ((1.43, 0.075, -0.03), (1.52, 0.058, -0.03), (1.66, 0.062, -0.035))], VOID)


def build(fine):
    body = Body(fine)
    cloth(body, CAPE_CUT)
    cloth(body, GOWN_CUT)
    hood(body)
    mask(body)
    neck(body)
    for side in (1, -1):
        boot(body, side)
        gauntlet(body, side)
    belt(body)
    sword(body)
    return body


# ---- the painted sheet: red is drawn ink, green the brush, blue old stains, alpha pale hems and worn edges


class Sheet:
    def __init__(self):
        self.k = 2
        self.planes = {n: Image.new('L', (SIDE * self.k, SIDE * self.k), 128 if n == 'tone' else 0) for n in ('ink', 'tone', 'stain', 'pale')}
        self.pens = {n: ImageDraw.Draw(p) for n, p in self.planes.items()}

    def fill(self, plane, spots, value):
        self.pens[plane].polygon([(x * self.k, y * self.k) for x, y in spots], fill=value)

    def stroke(self, plane, spots, widths, value=255):
        """A brush line that swells and lifts."""
        for i, (a, b) in enumerate(zip(spots, spots[1:])):
            for t in np.linspace(0, 1, 2 + int(math.dist(a, b) * self.k)):
                u = (i + t) / (len(spots) - 1)
                r = curve(widths, u) * self.k / 2
                x, y = lerp(a[0], b[0], t) * self.k, lerp(a[1], b[1], t) * self.k
                if r > 0.2:
                    self.pens[plane].ellipse((x - r, y - r, x + r, y + r), fill=value)

    def bytes(self):
        out = [np.array(self.planes[n].filter(ImageFilter.GaussianBlur(0.6)).resize((SIDE, SIDE), Image.LANCZOS)) for n in ('ink', 'tone', 'stain', 'pale')]
        return np.stack(out)


def paint():
    sheet = Sheet()
    rng = random.Random(97)
    for cut in (CAPE_CUT, GOWN_CUT):
        x0, y0, x1, y1 = (n * SIDE for n in cut.chart)

        def at(u, v, cut=cut):
            a, b = cut.uv(u, v)
            return a * SIDE, b * SIDE
        # Broad dry strokes down the cloth, close in tone.
        for _ in range(70):
            u, v = rng.uniform(0, cut.cols), rng.uniform(0, cut.rows)
            long = rng.uniform(0.8, 2.4)
            sheet.stroke('tone', [at(u, v), at(u + rng.uniform(-0.15, 0.15), v + long)], [(0, 2), (0.3, rng.uniform(8, 22)), (1, 3)], rng.choice([108, 116, 142, 150]))
        # The pale hem, as deep as a hand, with a border torn like the edge itself.
        deep = 0.5 if cut.kind == 0 else 0.6
        border, k = [], 0.0
        while k < cut.cols:
            near = min(cut.low(k + d) for d in (-0.16, 0, 0.16))
            wide = deep * (0.66 + 0.4 * math.sin(k * 1.9 + cut.kind) + 0.2 * math.sin(k * 4.3))
            # Short teeth, and now and then a thread of the red that runs down through it, or of the pale that runs up.
            tooth = rng.choice([0.05, 0.1, 0.16, 0.34, -0.14]) if len(border) % 2 else 0
            border.append(at(k, near - max(0.16, wide) - tooth))
            k += rng.uniform(0.09, 0.2)
        border = [(x0, border[0][1]), *border[1:], (x1, border[0][1])]
        sheet.fill('pale', [*border, (x1, y1 + 2), (x0, y1 + 2)], 255)
        for i in range(0, len(border) - 1):
            w = 2.2 + 1.5 * math.sin(i * 0.37) + rng.uniform(-0.5, 0.5)
            sheet.stroke('ink', [border[i], border[i + 1]], [(0, w), (1, w)])
        # Dirt and threads on the pale.
        for _ in range(cut.cols * 5):
            u = rng.uniform(0, cut.cols)
            low = cut.low(u)
            sheet.stroke('tone', [at(u, low - 0.45), at(u + 0.05, low)], [(0, 1), (0.6, rng.uniform(3, 9)), (1, 2)], rng.choice([70, 88, 100]))
            if rng.random() < 0.3:
                sheet.stroke('ink', [at(u, low - rng.uniform(0.2, 0.36)), at(u + 0.03, low)], [(0, 0.4), (1, 2.2)])
        # Few folds, each drawn once from the seam down.
        folds = ((0.9, 3.1), (2.2, 3.0), (3.5, 3.4), (4.7, 2.9), (6.1, 3.3), (7.5, 3.2), (8.5, 2.6), (9.7, 3.1), (11.0, 3.2), (12.4, 2.7), (13.3, 2.9)) if cut.kind == 0 else \
            ((1.2, 3.9), (2.6, 4.1), (3.9, 3.7), (5.1, 4.3), (6.8, 4.0), (7.9, 4.3), (9.3, 3.6), (10.7, 4.2), (12.0, 3.8), (13.5, 4.0), (14.9, 3.7))
        for u, v in folds:
            start = rng.uniform(0.5, 1.5)
            bend = rng.uniform(-0.25, 0.25)
            line = [at(u, start), at(u + bend * 0.4, lerp(start, v, 0.5)), at(u + bend, v)]
            sheet.stroke('ink', line, [(0, 0.5), (0.35, rng.uniform(3.2, 4.8)), (0.75, 2.6), (1, 0.4)])
            shade = [(x + 9, y) for x, y in line]
            sheet.stroke('tone', shade, [(0, 3), (0.5, 17), (1, 4)], 82)
        # Rips that show the dark inside.
        rips = ((1.9, 2.3, 0.5, 0.35), (4.2, 2.0, 0.75, -0.3), (6.7, 2.4, 0.95, 0.5), (8.3, 1.9, 0.6, -0.45), (10.5, 2.3, 0.8, 0.3), (12.9, 2.2, 0.5, -0.2)) if cut.kind == 0 else \
            ((1.7, 3.0, 0.7, 0.3), (4.5, 2.7, 1.0, -0.35), (5.7, 3.4, 0.7, 0.3), (8.4, 2.9, 1.15, 0.45), (10.1, 3.3, 0.8, -0.3), (11.6, 2.5, 0.8, 0.35), (14.3, 3.0, 0.7, -0.3))
        for u, v, long, lean in rips:
            long, half = 1.35 * long, 0.2 + 0.11 * long
            spots = [at(u - lean * long / 2, v - long / 2), at(u + half * 0.7, v - long * 0.12), at(u + half * 0.45, v + long * 0.08),
                     at(u + lean * long / 2, v + long / 2), at(u - half * 0.55, v + long * 0.14), at(u - half * 0.8, v - long * 0.1)]
            sheet.fill('ink', spots, 255)
            sheet.stroke('pale', [spots[3], spots[2], spots[1]], [(0, 0.5), (0.5, 2.4), (1, 0.5)])
    # Hood: a seam along its ridge, folds that run from the brow to the tip, and a pale ragged edge.
    x0, y0, x1, y1 = HOOD_CHART

    def on(t, f):
        return lerp(x0, x1, t), lerp(y0, y1, (f + 1) / 2)
    for _ in range(40):
        t, f = rng.uniform(0, 1), rng.uniform(-1, 1)
        sheet.stroke('tone', [on(t, f), on(t + rng.uniform(0.1, 0.3), f * 0.9)], [(0, 2), (0.4, rng.uniform(7, 17)), (1, 2)], rng.choice([108, 116, 142, 150]))
    for s in (1, -1):
        sheet.stroke('tone', [on(0.2, s * 0.5), on(0.5, s * 0.42), on(0.85, s * 0.3)], [(0, 4), (0.5, 24), (1, 6)], 84)
        sheet.stroke('ink', [on(0.24, s * 0.66), on(0.42, s * 0.5), on(0.62, s * 0.36), on(0.8, s * 0.2)], [(0, 0.5), (0.35, 5.4), (0.8, 3), (1, 0.5)])
        sheet.stroke('ink', [on(0.1, s * 0.36), on(0.2, s * 0.3), on(0.34, s * 0.16)], [(0, 0.5), (0.5, 4.4), (1, 0.5)])
        sheet.stroke('ink', [on(0.4, s * 0.92), on(0.52, s * 0.72), on(0.68, s * 0.55)], [(0, 3.6), (0.5, 4), (1, 0.5)])
        edge = [on(t, s * (hood_low(t) * 0.88 - 0.06 * abs(((t * 11) % 1) * 2 - 1))) for t in np.linspace(0, 0.6, 30)]
        sheet.fill('pale', [*edge, (lerp(x0, x1, 0.6), y1 if s > 0 else y0), (x0, y1 if s > 0 else y0)], 255)
        sheet.stroke('ink', edge, [(0, 2.4), (0.5, 3.4), (1, 1.6)])
    # A rip on one side of the hood, seen from behind.
    sheet.fill('ink', [on(0.5, 0.3), on(0.58, 0.18), on(0.7, 0.2), on(0.6, 0.3)], 255)
    sheet.fill('ink', [on(0.36, -0.36), on(0.44, -0.25), on(0.56, -0.24), on(0.47, -0.36)], 255)
    # Mask: two deep sockets, a slit for a nose, one crack.
    x0, y0, x1, y1 = MASK_CHART

    def bone(u, v):
        return lerp(x0, x1, (u + 1) / 2), lerp(y0, y1, v)
    for s in (1, -1):
        sheet.fill('ink', [bone(s * 0.16, 0.44), bone(s * 0.3, 0.335), bone(s * 0.66, 0.285), bone(s * 0.84, 0.35), bone(s * 0.74, 0.475), bone(s * 0.4, 0.52)], 255)
        sheet.stroke('ink', [bone(s * 0.5, 0.56), bone(s * 0.42, 0.7), bone(s * 0.5, 0.86)], [(0, 0.5), (0.3, 3), (1, 0.5)])
        sheet.stroke('tone', [bone(s * 0.85, 0.5), bone(s * 0.7, 0.75), bone(s * 0.5, 0.95)], [(0, 8), (0.5, 18), (1, 6)], 78)
        sheet.fill('ink', [bone(s * 0.05, 0.56), bone(s * 0.17, 0.64), bone(s * 0.05, 0.655)], 255)
    sheet.stroke('ink', [bone(0.28, 0.0), bone(0.2, 0.09), bone(0.36, 0.17), bone(0.3, 0.27)], [(0, 3.4), (1, 1)])
    for v in (0.79, 0.85, 0.91):
        sheet.stroke('ink', [bone(-0.3, v), bone(0.3, v + 0.006)], [(0, 0.5), (0.5, 2.4), (1, 0.5)])
    # Stone: a few cracks, chips that caught the light, one old red smear.
    x0, y0, x1, y1 = TILES[STONE]
    for _ in range(26):
        x, y = rng.uniform(x0 + 8, x1 - 40), rng.uniform(y0 + 8, y1 - 24)
        sheet.stroke('tone', [(x, y), (x + rng.uniform(20, 52), y + rng.uniform(-6, 6))], [(0, 2), (0.4, rng.uniform(8, 22)), (1, 2)], rng.choice([66, 84, 104, 146, 156]))
    for _ in range(9):
        x, y = rng.uniform(x0 + 8, x1 - 40), rng.uniform(y0 + 8, y1 - 34)
        for i in range(rng.randrange(3, 6)):
            sheet.stroke('ink', [(x + i * 6, y + i * 1.5), (x + i * 6 - 5, y + rng.uniform(11, 20))], [(0, 2), (1, 0.4)])
    for _ in range(15):
        x, y = rng.uniform(x0 + 12, x1 - 60), rng.uniform(y0 + 12, y1 - 50)
        line = [(x, y)]
        for _ in range(3):
            x, y = x + rng.uniform(5, 15), y + rng.uniform(2, 15)
            line.append((x, y))
        sheet.stroke('ink', line, [(0, 3.6), (0.5, 2.4), (1, 0.4)])
    for _ in range(14):
        x, y = rng.uniform(x0 + 8, x1 - 14), rng.uniform(y0 + 8, y1 - 10)
        sheet.fill('pale', [(x, y), (x + rng.uniform(4, 11), y + rng.uniform(-3, 2)), (x + rng.uniform(2, 8), y + rng.uniform(3, 7))], 210)
    sheet.stroke('stain', [(x0 + 60, y0 + 60), (x0 + 90, y0 + 66), (x0 + 124, y0 + 60)], [(0, 2), (0.5, 11), (1, 2)], 150)
    for stuff in (BRASS, LEATHER, LACE):
        x0, y0, x1, y1 = TILES[stuff]
        for _ in range(12):
            x, y = rng.uniform(x0 + 6, x1 - 40), rng.uniform(y0 + 8, y1 - 8)
            sheet.stroke('tone', [(x, y), (x + rng.uniform(14, 34), y + rng.uniform(-3, 3))], [(0, 2), (0.5, rng.uniform(5, 12)), (1, 2)], rng.choice([96, 108, 150, 160]))
        if stuff == LEATHER:
            for _ in range(4):
                x, y = rng.uniform(x0 + 8, x1 - 30), rng.uniform(y0 + 10, y1 - 10)
                sheet.stroke('ink', [(x, y), (x + 14, y + rng.uniform(-5, 5))], [(0, 0.5), (0.5, 2), (1, 0.5)])
    # Blade: one long flat, the ridge drawn, nicks at the edge and two dragged scratches.
    x0, y0, x1, y1 = BLADE_CHART
    middle = (y0 + y1) / 2
    sheet.fill('tone', [(x0, y0), (x1, y0), (x1, middle), (x0, middle)], 64)
    sheet.fill('tone', [(x0, middle), (x1, middle), (x1, y1), (x0, y1)], 158)
    for a, b in ((x0 + 6, x0 + 380), (x0 + 404, x0 + 720), (x0 + 735, x1 - 60)):
        sheet.stroke('ink', [(a, middle), (b, middle)], [(0, 1.4), (0.3, 3.6), (1, 1.4)])
    for _ in range(9):
        x = rng.uniform(x0 + 90, x1 - 120)
        for s in (1, -1):
            if rng.random() < 0.6:
                edge = middle + s * 27
                sheet.fill('ink', [(x, edge), (x + rng.uniform(5, 12), edge), (x + 4, edge - s * rng.uniform(4, 9))], 255)
        sheet.stroke('tone', [(x, middle + rng.uniform(-18, 18)), (x + rng.uniform(40, 110), middle + rng.uniform(-18, 18))], [(0, 1), (0.5, 6), (1, 1)], rng.choice([100, 150]))
    sheet.stroke('ink', [(x0 + 210, middle + 10), (x0 + 290, middle + 16)], [(0, 0.5), (0.5, 2), (1, 0.5)])
    sheet.stroke('ink', [(x0 + 560, middle - 15), (x0 + 610, middle - 9)], [(0, 0.5), (0.5, 2), (1, 0.5)])
    return sheet.bytes()


# ---- as the page reads them


def record(body):
    """Counts, four word-aligned buffers, and what is left of the faces in the mirror, in a group and from afar."""
    def snorm(v):
        return [max(-127, min(127, round(127 * n))) for n in v]
    # Equal points are one; the last one that nothing uses is none.
    place, rows, turn = {}, [], []
    for p, n, h, bone, kind, uv, stuff, seed in body.rows:
        row = struct.pack('<3f3bx3bxBBxx', *(round(float(v), 4) for v in p), *snorm(n), *snorm(h), bone, kind)
        row += struct.pack('<HHBBH', *(round(65535 * min(1, max(0, c))) for c in uv), stuff, 0, 77)
        if row not in place:
            place[row] = len(rows)
            rows.append(row)
        turn.append(place[row])

    def corners(faces):
        flat = [[turn[i] for i in face] for face in faces]
        return struct.pack(f'<{3 * len(flat)}H', *(i for face in flat for i in face))
    full, few = corners(body.faces), corners(body.few)
    lines = b''.join(struct.pack('<14fI', *map(float, [*a, *b, *m, *n, seed, weight]), bone) for a, b, m, n, seed, weight, bone in body.strokes)
    parts = [b''.join(r[:24] for r in rows), b''.join(r[24:] for r in rows), full, lines]
    return dict(points=len(rows), corners=len(full) // 2, few=len(few) // 2, strokes=len(body.strokes)), parts, few


def told(data, stride):
    """Column by column, every byte told by the one above it: alike records pack small. figure/sewn.ts reads it back."""
    columns = np.frombuffer(data, np.uint8).reshape(-1, stride).T
    return np.diff(columns.astype(np.int16), axis=1, prepend=0).astype(np.uint8).tobytes()


def joined(parts):
    return b''.join(p + b'\0' * (-len(p) % 4) for p in parts)


def sewn(parts):
    points, flat, index, strokes = parts
    return joined([told(flat, 8), told(index, 2), strokes, told(points, 24)])


def main():
    fine, slim = build(True), build(False)
    counts, parts, few = record(fine)
    # Thirty-two tones of a colour are more than gouache has.
    art = np.minimum(255, np.round(paint() / 8) * 8).astype(np.uint8)
    (FIGURE / 'hero.bin').write_bytes(gzip.compress(sewn(parts) + told(art.transpose(1, 2, 0).tobytes(), SIDE * 4), mtime=0))
    less, thin, least = record(slim)
    old = gzip.decompress((FIGURE / 'slim.bin').read_bytes())
    # The foe's own slimmer body stays as it is.
    head = struct.unpack_from('<6I', old)
    sizes = (head[0] * 24, head[0] * 8, head[1] * 2, head[2] * 60, head[3] * 2, head[4] * 2, head[5] * 2)
    foe = old[24 + sum(size + -size % 4 for size in sizes):]
    mine = struct.pack('<6I', less['points'], less['corners'], less['strokes'], counts['few'], less['few'], less['corners'])
    mine += sewn(thin) + joined([told(few, 2), told(least, 2), told(thin[2], 2)])
    (FIGURE / 'slim.bin').write_bytes(gzip.compress(mine + foe, mtime=0))
    carvings = json.loads((FIGURE / 'carvings.json').read_text())
    carvings['hero'] = {name: counts[name] for name in ('corners', 'points', 'strokes')}
    (FIGURE / 'carvings.json').write_text(json.dumps(carvings, indent='\t') + '\n')
    rest = json.loads((FIGURE / 'rest.json').read_text())
    rest['hero']['mantle'] = CAPE_CUT.rest.reshape(-1).tolist()
    rest['hero']['skirt'] = GOWN_CUT.rest.reshape(-1).tolist()
    (FIGURE / 'rest.json').write_text(json.dumps(rest, indent='\t') + '\n')
    print('fine', counts, 'slim', less, 'bytes', (FIGURE / 'hero.bin').stat().st_size, (FIGURE / 'slim.bin').stat().st_size)


main()
