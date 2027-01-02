"""CC0. blender -b --factory-startup --python-exit-code 1 -P apps/signal/src/dev/blender/hero.py

The hero: a red hood on a body wound of thick ribbons, with air between them. They bend with his joints; mantle and skirt
lie on the solved cloth. His boots and gauntlets, and the paint on them, are kept in hero.npz as they always were.
Writes his fine body with its painted sheet, his slimmer one for afar, and how both cloths hang at rest.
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
STONE, MASK, CLOTH, LINING, LEATHER, LACE, STEEL, BRASS, SOLE, SKIRT, VOID, RIBBON = 0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11
# How a point moves, as cast-skin.wgsl numbers it: with one bone, or between two.
RIGID, BENT = 2, 5
# The sheet: both cloths above, his stone paint at the right, tiles below. A friend's second dye lies on rows 320 to 719.
KEPT = (576, 576, 1024, 1024)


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

# Each ring from collar to hem: half its width, how far back, how far front, and how high at the side, back, front.
CAPE = [(0.1, 0.1, 0.09, 1.53, 1.53, 1.525), (0.19, 0.155, 0.135, 1.52, 1.5, 1.485), (0.25, 0.19, 0.155, 1.475, 1.45, 1.43),
        (0.285, 0.215, 0.176, 1.39, 1.375, 1.355), (0.3, 0.23, 0.186, 1.295, 1.295, 1.275)]
GOWN = [(0.15, 0.118, 0.118, 1.045, 1.045, 1.045), (0.205, 0.172, 0.16, 0.985, 0.985, 0.985), (0.27, 0.23, 0.2, 0.915, 0.915, 0.915),
        (0.325, 0.29, 0.235, 0.845, 0.842, 0.848), (0.36, 0.42, 0.26, 0.71, 0.69, 0.74), (0.39, 0.58, 0.27, 0.55, 0.5, 0.64)]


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


def teeth(cols, step, notch, tooth, seed):
    """A hem cut in points, no two alike."""
    rng = random.Random(seed)
    out, u = [], 0.0
    while u < cols - step * 0.6:
        out.append((round(u, 3), round((notch if len(out) % 2 == 0 else tooth) + rng.uniform(-0.16, 0.16), 3)))
        u += step * rng.uniform(0.75, 1.25)
    return out if len(out) % 2 == 0 else out[:-1]


CAPE_CUT = Cut(0, 2, 14, CAPE, teeth(14, 0.5, 3.15, 3.95, 3), [(6, 0.006, 0.4)], (0.004, 0.006, 0.996, 0.18), 3)
GOWN_CUT = Cut(1, 0, 16, GOWN, teeth(16, 0.56, 3.05, 3.9, 5), [(7, 0.014, 1.2), (13, 0.005, 0.3)], (0.004, 0.32, 0.37, 0.696), 5)
# The long split tails under the skirt: where each begins, where it ends, half its width, and its last row.
TAILS = [(6.4, 5.5, 0.95, 5.65), (9.2, 10.2, 1.0, 5.75), (11.5, 12.3, 0.7, 5.0)]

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
        # Of every point: how it moves, the other bone, and how much it goes with that.
        self.held = []

    def point(self, p, uv, stuff, held=None):
        self.points.append(p)
        self.held.append(held or (self.kind, 0, 0))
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
            self.body.rows.append((p, n, n, 127, self.bone, *self.held[i], self.uvs[i], self.stuffs[i], 0, 77))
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
TILES = {STONE: (136, 728, 256, 840), SOLE: (136, 728, 256, 840), BRASS: (262, 846, 378, 958), LEATHER: (262, 728, 378, 840),
         LACE: (136, 846, 256, 900), VOID: (136, 906, 256, 958), LINING: (136, 906, 256, 958)}
HOOD_CHART = (4, 196, 500, 316)
MASK_CHART = (4, 728, 130, 958)
BLADE_CHART = (4, 964, 380, 1020)
RIBBON_CHART = (508, 196, 1020, 376)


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
    step = 1 / 3 if body.fine else 0.5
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
        part.body.rows.append((p, light / np.linalg.norm(light), n, 127, part.bone, part.kind, 0, 0, part.uvs[i], part.stuffs[i], 0, 77))
    part.body.faces += [tuple(base + i for i in face) for face in part.faces]
    part.body.few += [tuple(base + i for i in face) for face in part.few]


# ---- the pieces

# Hood, from its brow to its tip: how far front, how high its ridge and its hem are, half its width, how far the hem closes.
HOOD = [(0.17, 1.755, 1.494, 0.112, 0.75), (0.105, 1.814, 1.468, 0.148, 0.85), (0.025, 1.838, 1.455, 0.164, 0.97),
        (-0.06, 1.835, 1.451, 0.166, 0.95), (-0.13, 1.818, 1.462, 0.141, 0.85), (-0.18, 1.802, 1.55, 0.1, 0.6),
        (-0.235, 1.806, 1.672, 0.066, 0.1), (-0.3, 1.832, 1.75, 0.041, 0.0), (-0.365, 1.846, 1.797, 0.023, 0.0),
        (-0.42, 1.79, 1.778, 0.004, 0.0)]


def hood_at(t, f):
    """A place on the hood: t from brow to tip, f from -1 over the ridge to 1."""
    n = len(HOOD) - 1
    z, top, low, wide, shut = (curve([(i / n, row[k]) for i, row in enumerate(HOOD)], t) for k in range(5))
    s = abs(f)
    x = wide * math.sin(math.pi / 2 * min(1, 1.28 * s)) ** 0.78
    x *= lerp(1, shut, smooth(0.52, 1, s))
    y = top - (top - low) * s ** 1.6
    # The opening is cut back below the brow, so that an eye shows from the side; the tip hangs to one side.
    z -= (0.118 * smooth(0.12, 0.5, s) + 0.02 * s) * (1 - smooth(0, 0.35, t))
    lean = 0.23 * smooth(0.45, 1, t) ** 1.2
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
        front = curve([(0, 0.128), (0.25, 0.165), (0.42, 0.176), (0.6, 0.222), (0.82, 0.262), (1, 0.258)], v)
        face.append([np.array([1.1 * half * u, 1.762 - 0.325 * v, front - 0.018 - 0.07 * abs(u) ** 2.1 * (1 - 0.35 * v)]) for u in wide])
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
    # Two deep sockets and the slit of a nose lie on it as dark as what is behind.
    def at(u, v):
        half = curve([(0, 0.07), (0.2, 0.09), (0.42, 0.083), (0.6, 0.06), (0.8, 0.036), (1, 0.006)], v)
        front = curve([(0, 0.128), (0.25, 0.165), (0.42, 0.176), (0.6, 0.222), (0.82, 0.262), (1, 0.258)], v)
        return np.array([1.1 * half * u, 1.762 - 0.325 * v, front - 0.014 - 0.07 * abs(u) ** 2.1 * (1 - 0.35 * v)])
    for side in (1, -1):
        for hole in ([(0.17, 0.44), (0.28, 0.33), (0.5, 0.275), (0.74, 0.29), (0.86, 0.37), (0.76, 0.47), (0.52, 0.53), (0.3, 0.52)], [(0.04, 0.56), (0.16, 0.63), (0.05, 0.655)]):
            ring = [part.point(at(side * u, v), (0.18, 0.91), VOID) for u, v in hole]
            middle = at(side * sum(u for u, _ in hole) / len(hole), sum(v for _, v in hole) / len(hole))
            for deep in (0.001, -0.03):
                hub = part.point(middle + np.array([0, 0, deep]), (0.18, 0.91), VOID)
                for i in range(len(hole)):
                    face = (hub, ring[i], ring[(i + 1) % len(hole)])
                    part.faces.append(face)
                    part.few.append(face)
    part.done()


def dark(body):
    """What fills the hood behind the mask: nobody looks through his head."""
    n = 10 if body.fine else 6
    rings = [oval(y, x, z, n, (0, -0.01)) for y, x, z in ((1.47, 0.07, 0.07), (1.56, 0.1, 0.095), (1.68, 0.105, 0.1), (1.77, 0.06, 0.06))]
    hewn(body, 4, rings, VOID, flip=True)


# ---- the ribbons he is made of


def tube(body, rings, size, sides):
    """One thick ribbon, flat on the limb it winds round. A ring: its middle, which way is out, how large, and who holds it."""
    part = body.part(0, hard=False)
    x0, y0, x1, y1 = (n / SIDE for n in RIBBON_CHART)
    wide, thick = size
    spots = [np.array(r[0], float) for r in rings]
    band = body.rng.random() * 0.4
    rows = []
    for k, (at, out, big, _) in enumerate(rings):
        along = spots[min(k + 1, len(spots) - 1)] - spots[max(k - 1, 0)]
        along = along / np.linalg.norm(along)
        out = np.array(out, float) - along * (along @ np.array(out, float))
        out = out / np.linalg.norm(out)
        over = np.cross(along, out)
        ring = []
        for i in range(sides):
            a = TAU * i / sides
            ring.append(spots[k] + over * (wide * big * math.cos(a)) + out * (thick * big * math.sin(a)))
        rows.append(ring)
    ids = []
    for k, ring in enumerate(rows):
        bone, other, share = rings[k][3]
        ids.append([part.point(ring[i % sides], (lerp(x0, x1, (band + 0.6 * k / len(rows)) % 1), lerp(y0, y1, i / sides)), RIBBON,
                               (BENT, bone * 256 + other, round(255 * share))) for i in range(sides + 1)])
    for few in (False, True):
        levels = list(range(len(rows))) if not few else sorted({*range(0, len(rows), 3), len(rows) - 1})
        for p, q in zip(levels, levels[1:]):
            for i in range(sides):
                part.quad(ids[p][i], ids[p][i + 1], ids[q][i + 1], ids[q][i], few=few)
    for ring, flip in ((ids[0], False), (ids[-1], True)):
        for i in range(1, sides - 1):
            face = (ring[0], ring[i], ring[i + 1])
            part.faces.append(tuple(reversed(face)) if flip else face)
            part.few.append(tuple(reversed(face)) if flip else face)
    part.done()


def between(stops, x):
    """Who holds a place: bones from one stop to the next, and how far on it is."""
    for (a, one), (b, two) in zip(stops, stops[1:]):
        if x <= b:
            return one, two, smooth(a, b, x)
    return stops[-1][1], stops[-1][1], 0


def trunk(body):
    """Six ribbons, three each way, over and under each other. Broad at the chest, narrow over the belt, air between them."""
    shape = [(0, 0.125, 0.09), (0.16, 0.172, 0.125), (0.34, 0.188, 0.14), (0.56, 0.162, 0.122), (0.8, 0.13, 0.102), (1, 0.13, 0.102)]
    steps, turn = (18, 0.62) if body.fine else (10, 0.62)
    for way in (1, -1):
        for n in range(3):
            rings = []
            for k in range(steps + 1):
                t = k / steps
                wound = TAU * turn * t
                a = TAU * n / 3 + way * wound + math.pi
                off = way * 0.014 * math.cos(3 * wound)
                x, z = curve([(s[0], s[1]) for s in shape], t) + off, curve([(s[0], s[2]) for s in shape], t) + off
                y = lerp(1.5, 0.97, t)
                spot = (x * math.sin(a), y, z * math.cos(a) - 0.008)
                rings.append((spot, (math.sin(a) / x, 0, math.cos(a) / z), 1, between([(-1.34, 2), (-1.16, 1), (-1.02, 0)], -y)))
            tube(body, rings, (0.054, 0.021), 6 if body.fine else 5)


def limb(body, axis, held, strands, turn, size, steps, phase=0.0):
    """Ribbons twisted round each other along an axis of (place, how thick it is there)."""
    for n in range(strands):
        rings = []
        for k in range(steps + 1):
            t = k / steps
            at = np.array([curve([(s[0], s[1][i]) for s in axis], t) for i in range(3)])
            ahead = np.array([curve([(s[0], s[1][i]) for s in axis], min(1, t + 0.01)) - curve([(s[0], s[1][i]) for s in axis], max(0, t - 0.01)) for i in range(3)])
            ahead /= np.linalg.norm(ahead)
            big = curve([(s[0], s[2]) for s in axis], t)
            front = np.array([0, 0, 1.0]) - ahead * ahead[2]
            front /= np.linalg.norm(front)
            side = np.cross(ahead, front)
            a = TAU * (n / strands + turn * t + phase)
            out = front * math.cos(a) + side * math.sin(a)
            rings.append((at + out * size[2] * big, out, big, held(t, at)))
        tube(body, rings, size[:2], 6 if body.fine else 5)


def arm(body, side):
    fore, upper = (7, 5) if side > 0 else (8, 6)
    axis = [(0, (0.085 * side, 1.455, -0.02), 1.05), (0.22, (0.172 * side, 1.452, -0.022), 1.15), (0.42, (0.192 * side, 1.39, -0.022), 1.15),
            (0.72, (0.19 * side, 1.25, -0.022), 1.0), (1, (0.19 * side, 1.06, -0.022), 0.82)]

    def held(t, at):
        return between([(0.1, 2), (0.3, upper)], t) if t < 0.5 else between([(-1.24, upper), (-1.11, fore)], -at[1])
    limb(body, axis, held, 2, 1.15 * side, (0.054, 0.039, 0.036), 14 if body.fine else 8, 0.1)


def leg(body, side):
    shin, thigh = (13, 11) if side > 0 else (14, 12)
    axis = [(0, (0.07 * side, 1.07, 0), 0.95), (0.2, (0.095 * side, 0.94, 0), 1.0), (0.45, (0.095 * side, 0.76, 0.004), 1.12),
            (0.72, (0.095 * side, 0.545, 0.006), 1.0), (1, (0.095 * side, 0.3, -0.004), 0.68)]

    def held(t, at):
        return between([(-1.05, 0), (-0.92, thigh)], -at[1]) if at[1] > 0.75 else between([(-0.63, thigh), (-0.46, shin)], -at[1])
    limb(body, axis, held, 2, 1.3 * side, (0.064, 0.044, 0.049), 19 if body.fine else 10, 0.05)


def neck(body):
    limb(body, [(0, (0, 1.4, -0.02), 1.1), (1, (0, 1.66, -0.02), 1)], lambda t, at: between([(0.3, 2), (0.8, 4)], t), 2, 0.7, (0.055, 0.04, 0.035),
         8 if body.fine else 4)


def cowl(body):
    """The thick fold of the hood that lies round his neck, half with the head and half with the shoulders."""
    part = body.part(4, hard=False)
    x0, y0, x1, y1 = (n / SIDE for n in HOOD_CHART)
    around, sides = (20, 8) if body.fine else (10, 5)
    rows = []
    for k in range(around):
        a = TAU * k / around
        out = np.array([math.sin(a), 0, math.cos(a)])
        at = np.array([0.128 * math.sin(a), 1.508 - 0.022 * math.cos(a) + 0.008 * math.sin(3 * a + 1), 0.112 * math.cos(a) + 0.004])
        big = 1 + 0.12 * math.sin(2 * a + 0.7)
        rows.append([at + out * 0.046 * big * math.cos(TAU * i / sides) + np.array([0, 0.038 * big * math.sin(TAU * i / sides), 0]) for i in range(sides)])
    ids = [[part.point(rows[k % around][i % sides], (lerp(x0, x1, 0.3 + 0.35 * abs(1 - 2 * k / around)), lerp(y0, y1, 0.38 + 0.2 * abs(1 - 2 * i / sides))), CLOTH,
                       (BENT, 2 * 256 + 4, 128)) for i in range(sides + 1)] for k in range(around + 1)]
    for few in (False, True):
        ks = list(range(0, around + 1, 2 if few else 1))
        for p, q in zip(ks, ks[1:]):
            for i in range(sides):
                part.quad(ids[p][i], ids[p][i + 1], ids[q][i + 1], ids[q][i], few=few)
    part.done()


def tails(body):
    """Long tongues of the skirt's own cloth, split from it, that come out under its hem."""
    cut = GOWN_CUT
    levels = [0, 0.14, 0.3, 0.45, 0.6, 0.74, 0.87, 1] if body.fine else [0, 0.35, 0.7, 1]
    x0, y0, x1, y1 = GOWN_CUT.chart
    for a, b, wide, end in TAILS:
        part = body.part(cut.bone, cut.kind, hard=False, scale=cut.size(4))
        sides = []
        for side in (1, -1):
            ids = []
            for t in levels:
                half = wide * (1 - 0.35 * t) * (1 - smooth(0.62, 1.04, t))
                row = []
                for i, f in enumerate((-1, -0.45, 0.1, 0.55, 1)):
                    # A ragged end: two tips, the one longer than the other.
                    v = lerp(2.0, end, t) - smooth(0.7, 1, t) * (0, 0.45, 0.16, 0.5, 0.85)[i]
                    u = lerp(a, b, t * t) + half * f + 0.07 * math.sin(7 * t + i)
                    row.append(part.point((u, v, -0.024 + side * 0.006 + 0.02 * math.sin(2.2 * f + 3 * t) * t), (lerp(x0, x1, 0.1 + 0.15 * (f + 1)), lerp(y0, y1, 0.76 + 0.2 * t)), SKIRT))
                ids.append(row)
            sides.append(ids)
        for few in (False, True):
            down = list(range(len(levels))) if not few else sorted({*range(0, len(levels), 2), len(levels) - 1})
            for ids, flip in ((sides[0], False), (sides[1], True)):
                for p, q in zip(down, down[1:]):
                    for i in range(4):
                        face = (ids[q][i], ids[q][i + 1], ids[p][i + 1], ids[p][i])
                        part.quad(*(reversed(face) if flip else face), few=few)
            for p, q in zip(down, down[1:]):
                part.quad(sides[0][p][0], sides[0][q][0], sides[1][q][0], sides[1][p][0], few=few)
                part.quad(sides[0][q][4], sides[0][p][4], sides[1][p][4], sides[1][q][4], few=few)
        finish(part, part.points)


# ---- what he always had


def kept(body, old):
    """His boots and gauntlets. Hands and cuffs are a fifth larger round the grip and the wrist; the boots are as they were."""
    name = 'fine' if body.fine else 'slim'
    grows = {7: (1.07, 1, 0.9), 8: (1.07, 1, 0.9), 9: (1.2, 1.2, 0.81), 10: (1.2, 1.2, 0.81)}

    def grown(p, bone):
        wide, high, at = grows.get(int(bone), (1, 1, 0))
        x = 0.19 * (1 if p[0] > 0 else -1) if wide > 1 else 0
        z = -0.022 if wide > 1 else 0
        return np.array([x + (p[0] - x) * wide, at + (p[1] - at) * high, z + (p[2] - z) * wide])
    base = len(body.rows)
    x0, y0, x1, y1 = KEPT
    for v, f in zip(old[name + '_points'], old[name + '_flat']):
        u, w = f['uv'] / 65535
        uv = (lerp(x0, x1, u * 2 - 1) / SIDE, lerp(y0, y1, w) / SIDE)
        body.rows.append((grown(v['p'], v['bone']), v['n'][:3] / 127, v['h'][:3] / 127, int(v['h'][3]), int(v['bone']), RIGID, 0, 0, uv, int(f['stuff']), int(f['edge']), int(f['seed'])))
    body.faces += [tuple(base + int(i) for i in face) for face in old[name + '_faces']]
    body.few += [tuple(base + int(i) for i in face) for face in old[name + '_few']]
    for s in old[name + '_strokes']:
        body.strokes.append((*(grown(p, s['bone']) for p in s['ends']), *s['sides'], s['seed'], s['weight'], int(s['bone'])))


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
    for degrees, size in ((212, (0.165, 0.15, 0.085)), (52, (0.115, 0.125, 0.07))):
        a = math.radians(degrees)
        spot = np.array([math.sin(a) * 0.214, 0.965, math.cos(a) * 0.19])
        turn = about('y', degrees)
        block(body, 0, spot, size, LEATHER, 0.016, turn)
        flap = spot + turn @ np.array([0, size[1] * 0.24, 0.008])
        block(body, 0, flap, (size[0] * 1.1, size[1] * 0.56, size[2] * 1.12), LEATHER, 0.014, turn)
        block(body, 0, spot + turn @ np.array([0, -0.005, size[2] * 0.62]), (0.026, 0.036, 0.016), BRASS, 0.005, turn, detail=True)


def sword(body):
    bone = 19
    # Two flat planes that meet in a ridge, as broad as the wall that stops them is long.
    part = body.part(bone)
    x0, y0, x1, y1 = (n / SIDE for n in BLADE_CHART)
    stops = [(0.235, 0.096, 0.021), (0.27, 0.105, 0.021), (0.62, 0.105, 0.02), (1.0, 0.103, 0.019), (1.2, 0.1, 0.018), (1.43, 0.002, 0.003)]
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
    block(body, bone, (0, 0.222, 0), (0.072, 0.064, 0.36), BRASS, 0.016, rng=rng)
    for s in (1, -1):
        block(body, bone, (0, 0.226, s * 0.163), (0.082, 0.084, 0.06), BRASS, 0.018, rng=rng)
    grip = [oval(y, r, r * 1.1, 6) for y, r in ((0.215, 0.021), (-0.02, 0.019), (-0.27, 0.021))]
    hewn(body, bone, grip, LACE, caps=(False, False))
    if body.fine:
        for i in range(9):
            y = -0.235 + i * 0.05
            hewn(body, bone, [oval(y + 0.014, 0.0235, 0.0255, 6), oval(y - 0.004, 0.0235, 0.0255, 6)], LACE, caps=(True, True), detail=True)
    hewn(body, bone, [oval(y, r, r, 8) for y, r in ((-0.262, 0.034), (-0.278, 0.05), (-0.325, 0.05), (-0.342, 0.032))], STONE)


def build(fine, old):
    body = Body(fine)
    cloth(body, CAPE_CUT)
    cloth(body, GOWN_CUT)
    tails(body)
    hood(body)
    cowl(body)
    mask(body)
    dark(body)
    neck(body)
    trunk(body)
    for side in (1, -1):
        arm(body, side)
        leg(body, side)
    belt(body)
    sword(body)
    kept(body, old)
    return body


# ---- the painted sheet: green the brush, alpha pale hems and worn edges


class Sheet:
    def __init__(self):
        self.k = 2
        self.planes = {n: Image.new('L', (SIDE * self.k, SIDE * self.k), 128 if n == 'tone' else 0) for n in ('tone', 'pale')}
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

    def bytes(self, old):
        out = {n: np.array(p.filter(ImageFilter.GaussianBlur(0.6)).resize((SIDE, SIDE), Image.LANCZOS)) for n, p in self.planes.items()}
        x0, y0, x1, y1 = KEPT
        for n in ('tone', 'pale'):
            out[n][y0:y1, x0:x1] = np.array(Image.fromarray(old[n]).resize((x1 - x0, y1 - y0), Image.NEAREST))
        none = np.zeros((SIDE, SIDE), np.uint8)
        return np.stack([none, out['tone'], none, out['pale']])


def paint(old):
    """Few broad planes, close in tone. Light and shade come from the shape of him, never from the sheet."""
    sheet = Sheet()
    rng = random.Random(97)

    def brushed(chart, along, count, size, tones):
        x0, y0, x1, y1 = chart
        for _ in range(count):
            x, y, long = rng.uniform(x0, x1), rng.uniform(y0, y1), rng.uniform(0.5, 1) * size[0]
            dx, dy = (long, rng.uniform(-3, 3)) if along else (rng.uniform(-3, 3), long)
            ends = [(min(x1, max(x0, a)), min(y1, max(y0, b))) for a, b in ((x, y), (x + dx, y + dy))]
            sheet.stroke('tone', ends, [(0, 2), (0.4, rng.uniform(0.5, 1) * size[1]), (1, 2)], rng.choice(tones))
    for cut in (CAPE_CUT, GOWN_CUT):
        x0, y0, x1, y1 = (n * SIDE for n in cut.chart)

        def at(u, v, cut=cut):
            a, b = cut.uv(u, v)
            return a * SIDE, b * SIDE
        brushed((x0, y0, x1, y1), False, 46, (60, 15), (118, 122, 134, 138))
        # The pale hem: a band of points that answer those of the edge.
        border, n = [], 0
        k = 0.0
        while k < cut.cols:
            near = min(cut.low(k + d) for d in (-0.2, 0, 0.2))
            border.append(at(k, near - (0.34 if n % 2 else 0.86) - rng.uniform(0, 0.12)))
            k += rng.uniform(0.2, 0.32)
            n += 1
        border = [(x0, border[0][1]), *border[1:], (x1, border[0][1])]
        # Below it the tails are red again.
        end = at(0, 4.05)[1]
        sheet.fill('pale', [*border, (x1, end), (x0, end)], 255)
    brushed(HOOD_CHART, True, 30, (70, 13), (118, 122, 134, 138))
    brushed(RIBBON_CHART, True, 90, (90, 9), (104, 114, 142, 152))
    for stuff in (STONE, LEATHER, LACE, BRASS):
        brushed(TILES[stuff], True, 12, (34, 9), (112, 118, 138, 146))
    # Blade: one side of the ridge takes the light.
    x0, y0, x1, y1 = BLADE_CHART
    middle = (y0 + y1) / 2
    sheet.fill('tone', [(x0, y0), (x1, y0), (x1, middle), (x0, middle)], 92)
    sheet.fill('tone', [(x0, middle), (x1, middle), (x1, y1), (x0, y1)], 150)
    return sheet.bytes(old)


# ---- as the page reads them


def record(body):
    """Counts, four word-aligned buffers, and what is left of the faces in the mirror, in a group and from afar."""
    def snorm(v):
        return [max(-127, min(127, round(127 * n))) for n in v]
    # Equal points are one; the last one that nothing uses is none.
    place, rows, turn = {}, [], []
    for p, n, h, weight, bone, kind, other, share, uv, stuff, edge, seed in body.rows:
        # Between two bones: the first stands over the second.
        bone, other = (other // 256, other % 256) if kind == BENT else (bone, other)
        row = struct.pack('<3f3bx3bbBBBB', *(round(float(v), 4) for v in p), *snorm(n), *snorm(h), weight, bone, kind, other, share)
        row += struct.pack('<HHBBH', *(round(65535 * min(1, max(0, c))) for c in uv), stuff, edge, seed)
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
    old = np.load(Path(__file__).with_suffix('.npz'))
    fine, slim = build(True, old), build(False, old)
    counts, parts, few = record(fine)
    # Thirty-two tones of a colour are more than gouache has.
    art = np.minimum(255, np.round(paint(old) / 8) * 8).astype(np.uint8)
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
