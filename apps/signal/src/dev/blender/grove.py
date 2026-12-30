"""CC0 Procedural World Kit (groves, pines, boulders, ruins, bridge timber & lanterns).
Authored in Blender (Z up), packed into the game's Y-up metres (1/1024 quantization)."""
import json
import random
import struct
import zlib
from math import cos, sin, pi, tau
from pathlib import Path

import bpy
import numpy as np
from mathutils import Vector

out_dir = Path('.scratch/signal/grove')
out_dir.mkdir(exist_ok=True, parents=True)

bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
scene.render.engine = 'CYCLES'
scene.cycles.samples = 16
scene.cycles.use_denoising = False

UP = Vector((0.0, 1.0, 0.0))


class Part:
    """Builds one mesh in game Y-up coords, stored as Blender (x, -z, y)."""

    def __init__(self, name, alpha=False):
        self.name = name
        self.alpha = alpha
        self.verts = []
        self.faces = []
        self.uvs = []
        self.tints = []
        self.normals = {}
        self.sways = {}
        self.tags = {}

    def add_vert(self, p, tile, u, v, tint=1.0, sway=0.0, tag=0, normal=None):
        idx = len(self.verts)
        self.verts.append((float(p[0]), float(-p[2]), float(p[1])))
        tu = (tile % 4 + 0.015 + 0.97 * u) / 4.0
        tv = (tile // 4 + 0.015 + 0.97 * v) / 4.0
        self.uvs.append((tu, tv))
        self.tints.append(float(tint))
        if sway != 0.0:
            self.sways[idx] = float(sway)
        if tag != 0:
            self.tags[idx] = int(tag)
        if normal is not None:
            self.normals[idx] = Vector(normal).normalized()
        return idx

    def join(self, a, b, c, d):
        self.faces.append((a, b, c))
        self.faces.append((a, c, d))

    def quad(self, tile, a, b, c, d, tint=1.0, sway=0.0, tag=0, normals=None):
        ns = normals if normals is not None else (None, None, None, None)
        i = self.add_vert(a, tile, 0.0, 1.0, tint, sway, tag, ns[0])
        self.add_vert(b, tile, 1.0, 1.0, tint, sway, tag, ns[1])
        self.add_vert(c, tile, 1.0, 0.0, tint, sway, tag, ns[2])
        self.add_vert(d, tile, 0.0, 0.0, tint, sway, tag, ns[3])
        self.join(i, i + 1, i + 2, i + 3)

    def tube(self, points, radii, sides=9, tile=0, tint=0.82, sway_base=0.0, sway_tip=0.25, tag=0):
        u_axis = (points[1] - points[0]).orthogonal().normalized()
        n_pts = len(points)
        for j, (pt, rad) in enumerate(zip(points, radii)):
            t = j / max(1, n_pts - 1)
            tang = (points[min(n_pts - 1, j + 1)] - points[max(0, j - 1)]).normalized()
            v_axis = tang.cross(u_axis).normalized()
            u_axis = v_axis.cross(tang).normalized()
            sway = sway_base + (sway_tip - sway_base) * (t * t)
            for i in range(sides + 1):
                ang = tau * i / sides
                d = u_axis * cos(ang) + v_axis * sin(ang)
                flute = 1.0 + 0.055 * sin(ang * 3.0 + t * 4.5)
                m = self.add_vert(
                    pt + d * (rad * flute),
                    tile,
                    i / sides,
                    t * 2.2,
                    tint * (0.84 + 0.16 * t),
                    sway=sway,
                    tag=tag,
                )
                if i > 0 and j > 0:
                    self.join(m - sides - 2, m - sides - 1, m, m - 1)

    def to_object(self):
        mesh = bpy.data.meshes.new(self.name)
        mesh.from_pydata(self.verts, [], self.faces)
        mesh.update()
        obj = bpy.data.objects.new(self.name, mesh)
        scene.collection.objects.link(obj)
        uv = mesh.uv_layers.new()
        for loop in mesh.loops:
            u, v = self.uvs[loop.vertex_index]
            uv.data[loop.index].uv = (u, 1.0 - v)
        return obj


def add_leaf_cloud(part, centre, rx, ry, rz, rng, count=10, sway_base=0.52, tiles=(4, 5, 6), canopy_centre=None):
    """Billowing Miyazaki-style painterly foliage dome around a bough tip."""
    cc = canopy_centre if canopy_centre is not None else centre
    for i in range(count):
        a = i * 2.399963 + rng.uniform(-0.32, 0.32)
        tile = tiles[0] if i < (count * 5) // 9 else (tiles[1] if i < (count * 7) // 9 else tiles[2])
        elev = rng.uniform(-0.62, 0.88) if tile != tiles[-1] else rng.uniform(0.32, 0.96)
        horiz = max(0.14, (1.0 - elev * elev) ** 0.5)
        dir_v = Vector((horiz * cos(a), elev, horiz * sin(a))).normalized()
        radial = 0.40 if tile == tiles[0] else 0.72
        p = centre + Vector((dir_v.x * rx * radial, dir_v.y * ry * radial, dir_v.z * rz * radial))

        width = rx * rng.uniform(1.26, 1.62) * (1.10 if tile == tiles[0] else 0.94)
        height = ry * rng.uniform(1.18, 1.52)
        yaw = a + pi * 0.5 + rng.uniform(-0.38, 0.38)
        right = Vector((cos(yaw), rng.uniform(-0.16, 0.16), sin(yaw))).normalized() * (width * 0.5)
        tilt = (UP * 0.76 + dir_v * 0.46).normalized() * (height * 0.5)

        corners = [p - right - tilt, p + right - tilt, p + right + tilt, p - right + tilt]
        normals = []
        for c_pt in corners:
            out = c_pt - cc
            out = UP if out.length < 1e-4 else out.normalized()
            n = (out * 0.62 + UP * 0.48).normalized()
            normals.append(n)
        tint = max(0.42, min(1.18, 0.74 + 0.36 * elev + rng.uniform(-0.07, 0.07)))
        sway = min(1.0, sway_base + 0.30 * max(0.0, elev) + rng.uniform(0.0, 0.14))
        tag = 1 if (tile == tiles[-1] and elev > 0.28) else 0
        part.quad(tile, corners[0], corners[1], corners[2], corners[3], tint=tint, sway=sway, tag=tag, normals=normals)


def build_oak():
    """Heroic windswept broadleaf meadow oak: smooth sinuous bole, asymmetric reaching boughs, broken canopy."""
    rng = random.Random(101)
    wood = Part('oak_wood')
    leaf = Part('oak_leaf', alpha=True)

    # Smooth continuous curving trunk tapering naturally into upper leader (no flat stub at mid-height!)
    def bole(t):
        return Vector((0.11 * sin(t * 2.4) + 0.08 * t * t, -0.48 + t * 1.44, 0.06 * cos(t * 2.1) - 0.06))

    ts = (0.0, 0.14, 0.28, 0.42, 0.56, 0.70, 0.84, 1.0)
    rs = (0.098, 0.084, 0.070, 0.056, 0.044, 0.032, 0.020, 0.008)
    wood.tube([bole(t) for t in ts], rs, sides=12, tile=0, tint=0.76, sway_base=0.0, sway_tip=0.28)

    # Grounded organic root buttresses tucked below grade (no peg-like spikes above grass)
    for k in range(4):
        phi = k * tau / 4.0 + rng.uniform(-0.28, 0.28)
        p0 = bole(0.32)
        p1 = Vector((0.08 * cos(phi), -0.04, 0.08 * sin(phi)))
        p2 = Vector((0.15 * cos(phi), -0.42, 0.15 * sin(phi)))
        wood.tube([p0, p1, p2], [0.032, 0.022, 0.010], sides=6, tile=0, tint=0.66)

    canopy_center = Vector((0.09, 0.80, -0.02))
    # Asymmetric sweeping boughs with natural skylight gaps (like B.png overhanging branch!)
    bough_specs = [
        (0.18, 0.48, 0.58, 0.72, 0.40, 0.28),
        (1.52, 0.58, 0.46, 0.86, 0.35, 0.28),
        (2.74, 0.45, 0.42, 0.68, 0.34, 0.26),
        (4.10, 0.64, 0.52, 0.90, 0.38, 0.28),
        (5.28, 0.54, 0.44, 0.78, 0.33, 0.26),
    ]
    for idx, (ang, t_start, reach, tip_y, cr_x, cr_y) in enumerate(bough_specs):
        p0 = bole(t_start)
        dx, dz = cos(ang), sin(ang)
        p1 = p0 + Vector((dx * reach * 0.45, (tip_y - p0.y) * 0.32 - 0.03, dz * reach * 0.45))
        p2 = p0 + Vector((dx * reach * 0.84, (tip_y - p0.y) * 0.80 + 0.03, dz * reach * 0.84))
        p3 = Vector((p0.x + dx * reach, tip_y, p0.z + dz * reach))
        arc = [
            (1 - t) ** 3 * p0 + 3 * (1 - t) ** 2 * t * p1 + 3 * (1 - t) * t ** 2 * p2 + t ** 3 * p3
            for t in (0.0, 0.25, 0.52, 0.78, 1.0)
        ]
        wood.tube(arc, [0.028, 0.021, 0.015, 0.010, 0.005], sides=8, tile=0, tint=0.74, sway_base=0.10, sway_tip=0.45)

        ang2 = ang + (0.66 if idx % 2 == 0 else -0.62)
        f0 = arc[2]
        f2 = f0 + Vector((cos(ang2) * 0.24, 0.14, sin(ang2) * 0.24))
        wood.tube([f0, f0.lerp(f2, 0.5) + UP * 0.04, f2], [0.014, 0.009, 0.004], sides=6, tile=0, tint=0.72, sway_base=0.22, sway_tip=0.52)

        add_leaf_cloud(leaf, p3 + UP * 0.02, cr_x, cr_y, cr_x, rng, count=10, sway_base=0.48, canopy_centre=canopy_center)
        add_leaf_cloud(leaf, f2 + UP * 0.02, cr_x * 0.66, cr_y * 0.66, cr_x * 0.66, rng, count=5, sway_base=0.58, canopy_centre=canopy_center)

    add_leaf_cloud(leaf, bole(1.0) + UP * 0.03, 0.40, 0.29, 0.40, rng, count=11, sway_base=0.60, canopy_centre=canopy_center)
    return wood, leaf


def build_orchard():
    """Distinct valley grove tree: graceful leaning twin-trunk silhouette with wide sunlit parasol crown."""
    rng = random.Random(202)
    wood = Part('orchard_wood')
    leaf = Part('orchard_leaf', alpha=True)

    # Primary sweeping leaning trunk (distinct from oak's upright curved bole!)
    trunk_a = [
        Vector((0.0, -0.48, 0.0)),
        Vector((0.04, -0.10, 0.02)),
        Vector((0.12, 0.24, 0.05)),
        Vector((0.22, 0.54, 0.06)),
        Vector((0.30, 0.78, 0.04)),
    ]
    wood.tube(trunk_a, [0.076, 0.062, 0.048, 0.032, 0.014], sides=10, tile=0, tint=0.80, sway_base=0.0, sway_tip=0.30)

    # Companion secondary leaning stem branching low for natural twin-stem grove silhouette
    trunk_b = [
        Vector((0.02, -0.22, 0.0)),
        Vector((-0.07, 0.12, -0.05)),
        Vector((-0.18, 0.44, -0.10)),
        Vector((-0.28, 0.68, -0.12)),
    ]
    wood.tube(trunk_b, [0.050, 0.038, 0.024, 0.011], sides=8, tile=0, tint=0.78, sway_base=0.0, sway_tip=0.34)

    canopy_center = Vector((0.04, 0.74, 0.0))
    stems = [
        (trunk_a[3], 0.15, 0.42, 0.86, 0.40, 0.22),
        (trunk_a[2], 1.35, 0.40, 0.82, 0.36, 0.21),
        (trunk_b[2], 3.30, 0.42, 0.76, 0.38, 0.22),
        (trunk_b[2], 4.75, 0.36, 0.80, 0.34, 0.21),
    ]
    for idx, (p0, ang, reach, tip_y, cr_x, cr_y) in enumerate(stems):
        dx, dz = cos(ang), sin(ang)
        p1 = p0 + Vector((dx * reach * 0.52, (tip_y - p0.y) * 0.62, dz * reach * 0.52))
        p2 = Vector((p0.x + dx * reach, tip_y, p0.z + dz * reach))
        arc = [p0.lerp(p1, t).lerp(p1.lerp(p2, t), t) for t in (0.0, 0.33, 0.67, 1.0)]
        wood.tube(arc, [0.024, 0.017, 0.011, 0.005], sides=7, tile=0, tint=0.80, sway_base=0.12, sway_tip=0.45)
        add_leaf_cloud(leaf, p2 + UP * 0.02, cr_x, cr_y, cr_x, rng, count=10, sway_base=0.52, tiles=(4, 5, 6), canopy_centre=canopy_center)

        ang2 = ang + (0.68 if idx % 2 == 0 else -0.68)
        f0 = arc[2]
        f2 = f0 + Vector((cos(ang2) * 0.22, 0.08, sin(ang2) * 0.22))
        wood.tube([f0, f2], [0.011, 0.004], sides=5, tile=0, tint=0.78, sway_base=0.24, sway_tip=0.54)
        add_leaf_cloud(leaf, f2, cr_x * 0.62, cr_y * 0.62, cr_x * 0.62, rng, count=5, sway_base=0.62, tiles=(5, 6, 4), canopy_centre=canopy_center)

    add_leaf_cloud(leaf, trunk_a[-1] + UP * 0.06, 0.38, 0.23, 0.38, rng, count=9, sway_base=0.62, tiles=(4, 5, 6), canopy_centre=canopy_center)
    add_leaf_cloud(leaf, trunk_b[-1] + UP * 0.05, 0.32, 0.21, 0.32, rng, count=7, sway_base=0.60, tiles=(5, 6, 4), canopy_centre=canopy_center)
    return wood, leaf


def build_pine():
    """Majestic alpine mountain spruce/cedar: staggered drooping organic boughs (not flat stacked discs!)."""
    rng = random.Random(303)
    wood = Part('pine_wood')
    leaf = Part('pine_leaf', alpha=True)

    def bole(t):
        return Vector((0.028 * sin(t * 3.0), -0.48 + t * 1.48, 0.022 * cos(t * 2.4) - 0.022))

    ts = (0.0, 0.16, 0.32, 0.48, 0.65, 0.82, 1.0)
    rs = (0.064, 0.054, 0.044, 0.034, 0.024, 0.015, 0.005)
    wood.tube([bole(t) for t in ts], rs, sides=8, tile=0, tint=0.64, sway_base=0.0, sway_tip=0.26)
    canopy_center = Vector((0.0, 0.62, 0.0))

    # Staggered spiral whorls with organic height jitter & downward sweeping droop (never horizontal rings!)
    for idx in range(36):
        frac = idx / 35.0
        h_frac = 0.36 + frac * 0.60 + rng.uniform(-0.022, 0.022)
        ang = idx * 2.399963 + rng.uniform(-0.28, 0.28)
        taper = (1.0 - frac * 0.78) ** 0.85
        reach = (0.36 * taper) * rng.uniform(0.80, 1.22)
        cr_x = 0.24 * taper + 0.05
        cr_y = 0.14 * taper + 0.04
        p0 = bole(max(0.32, min(0.98, h_frac)))
        dx, dz = cos(ang), sin(ang)
        droop = -0.095 * taper + rng.uniform(-0.025, 0.015)
        p_tip = p0 + Vector((dx * reach, droop, dz * reach))
        if idx < 10 and idx % 2 == 0:
            wood.tube([p0, p0.lerp(p_tip, 0.70)], [0.013, 0.005], sides=5, tile=0, tint=0.58, sway_base=0.05, sway_tip=0.35)

        mid = p0.lerp(p_tip, 0.64)
        side = Vector((-dz, 0.0, dx)) * (cr_x * rng.uniform(0.85, 1.15))
        up_v = UP * (cr_y * rng.uniform(0.88, 1.18))
        rad_v = Vector((dx, -0.34 * taper, dz)).normalized() * (cr_x * 0.88)
        n_top = Vector((dx * 0.42, 0.86, dz * 0.42)).normalized()
        n_out = Vector((dx * 0.78, 0.42, dz * 0.78)).normalized()
        n_low = Vector((dx * 0.55, -0.32, dz * 0.55)).normalized()
        tint = 0.60 + 0.42 * frac + rng.uniform(-0.07, 0.07)
        sway = 0.20 + 0.54 * frac
        # Drooping layered bough spray catching alpine snow
        leaf.quad(
            4 if frac < 0.55 else 5,
            mid - side * 0.85 - rad_v * 0.55 + up_v * 0.45,
            mid + side * 0.85 - rad_v * 0.55 + up_v * 0.45,
            mid + side * 1.05 + rad_v * 0.90 - up_v * 0.45,
            mid - side * 1.05 + rad_v * 0.90 - up_v * 0.45,
            tint=tint * 1.04,
            sway=sway,
            tag=2,
            normals=(n_top, n_top, n_out, n_out),
        )
        # Angled vertical frond for dense ragged conifer silhouette from every side
        leaf.quad(
            4 if idx % 2 == 0 else 5,
            mid - side * 0.78 - up_v * 0.85,
            mid + side * 0.78 - up_v * 0.85,
            mid + side * 0.58 + up_v * 0.95,
            mid - side * 0.58 + up_v * 0.95,
            tint=tint * 0.92,
                sway=sway,
                tag=2,
                normals=(n_low, n_low, n_top, n_top),
            )

    # Full feathered conifer crown spire
    spire = bole(0.99)
    add_leaf_cloud(leaf, spire + UP * 0.04, 0.14, 0.16, 0.14, rng, count=6, sway_base=0.72, tiles=(4, 5, 6), canopy_centre=canopy_center)
    return wood, leaf


def build_rock(name, seed, craggy=False):
    """Broad, heavy, chiseled planar boulder (like A.png & B.png foreground rocks)."""
    rng = random.Random(seed)
    part = Part(name)
    corners = [(-1.0, -0.52), (-0.54, -1.0), (0.48, -0.96), (1.0, -0.62), (0.96, 0.58), (0.60, 1.0), (-0.68, 0.96), (-1.0, 0.48)]
    rim = [(a * rng.uniform(0.86, 1.12), b * rng.uniform(0.86, 1.10), rng.uniform(-0.06, 0.06)) for a, b in corners]
    tilt_x = rng.uniform(-0.14, 0.14)
    tilt_z = rng.uniform(-0.12, 0.12)
    lean_x = rng.uniform(-0.16, 0.16)
    lean_z = rng.uniform(-0.12, 0.12)
    beds = [(-0.58, 1.18), (0.0, 1.08), (0.44, 0.96), (0.50, 0.88 if craggy else 0.95), (0.85, 0.78), (1.0, 0.62)]

    for j, (t, s) in enumerate(beds):
        split = craggy and j == 3
        for i, (a, b, chip) in enumerate(rim):
            swell = sin(pi * max(0.0, t))
            wear = 0.09 * sin(3.0 * a + 4.0 * b + seed) + 0.06 * cos(seed + 4.0 * t + a)
            taper = s * (1.0 + wear * swell) / max(1.0, (a * a + b * b) ** 0.30)
            px = taper * a + lean_x * max(0.0, t)
            pz = taper * b + lean_z * max(0.0, t)
            py = t + (chip * 0.75 + a * tilt_x + b * tilt_z) * (0.20 if t < 0 else 0.32)
            tint = 0.64 if split else (1.12 if j == len(beds) - 1 else 0.96)
            m = part.add_vert((px, py, pz), 1, i / 8.0, 1.0 - max(0.0, t), tint=tint)
            if j > 0:
                last = m - 1 if i > 0 else m + 7
                part.join(last - 8, last, m, m - 8)
        if split:
            for _ in range(8):
                v = part.verts[-8]
                u, tv = part.uvs[-8]
                part.verts.append(v)
                part.uvs.append((u, tv))
                part.tints.append(part.tints[-8])

    top_end = len(part.verts) - 1
    for i in range(1, 7):
        part.faces.append((top_end, top_end - i, top_end - i - 1))
    return part


def build_box_craft(name, tile, bevel=0.14, fluted=False, broken_top=False):
    """Crafted beveled weathered ruin / fluted column / cedar timber normalized to [-1, 1]^3."""
    part = Part(name)
    sides = 8 if fluted else 4
    rings = [(-1.0, 0.94), (-1.0 + bevel, 1.0), (0.0, 0.98 if fluted else 1.0), (1.0 - bevel, 1.0), (1.0, 0.88 if not fluted else 0.92)]
    for j, (y, s) in enumerate(rings):
        for i in range(sides):
            ang = tau * (i + 0.5) / sides
            r = (1.0 if fluted else 1.414214) * s
            if fluted:
                r *= 1.0 + 0.035 * cos(i * 4.0)
            px = cos(ang) * r
            pz = sin(ang) * r
            py = y
            if broken_top and j >= 3:
                # Gentle weathered diagonal break (never sharp V-notches!)
                py += 0.07 * sin(ang + 0.5) - 0.03
            m = part.add_vert((px, py, pz), tile, i / sides, (y + 1.0) * 0.5, tint=0.92 + 0.10 * (y > 0.5))
            if j > 0:
                last = m - 1 if i > 0 else m + sides - 1
                part.join(last - sides, last, m, m - sides)
    for i in range(1, sides - 1):
        part.faces.append((0, i + 1, i))
        end = len(part.verts) - 1
        part.faces.append((end, end - i, end - i - 1))
    return part


def build_lantern():
    """Crafted hexagonal wooden bridge lantern with glowing inner glass (tag=6)."""
    part = Part('lantern')

    def ring_pts(y, r):
        return [Vector((r * cos(a * pi / 3.0), y, r * sin(a * pi / 3.0))) for a in range(6)]

    tiers = [
        (0.95, 0.55, 0.18, 1.0, 0, 0),
        (0.55, 0.44, 1.0, 0.98, 0, 0),
        (0.44, -0.58, 0.72, 0.50, 3, 6),
        (-0.58, -0.78, 0.66, 0.64, 0, 0),
        (-0.78, -1.0, 0.62, 0.14, 0, 0),
    ]
    for top, bot, rt, rb, tile, tag in tiers:
        a = ring_pts(top, rt)
        b = ring_pts(bot, rb)
        for i in range(6):
            part.quad(tile, a[i - 1], a[i], b[i], b[i - 1], tint=1.0 if tag == 6 else 0.75, tag=tag)
    return part


oak_w, oak_l = build_oak()
orch_w, orch_l = build_orchard()
pine_w, pine_l = build_pine()
rock_a = build_rock('rock_a', 404, craggy=False)
rock_b = build_rock('rock_b', 505, craggy=True)
col_m = build_box_craft('column', tile=1, bevel=0.08, fluted=True, broken_top=True)
ruin_m = build_box_craft('ruin', tile=1, bevel=0.10, fluted=False, broken_top=True)
timber_m = build_box_craft('timber', tile=0, bevel=0.08, fluted=False, broken_top=False)
lantern_m = build_lantern()

ALL_PARTS = [oak_w, oak_l, orch_w, orch_l, pine_w, pine_l, rock_a, rock_b, col_m, ruin_m, timber_m, lantern_m]


def bake_ao(part):
    if part.alpha:
        return None
    obj = part.to_object()
    bpy.context.view_layer.objects.active = obj
    obj.select_set(True)
    mesh = obj.data
    col = mesh.color_attributes.new(name='AO', type='FLOAT_COLOR', domain='POINT')
    mesh.color_attributes.active_color = col
    bpy.ops.object.bake(type='AO', target='VERTEX_COLORS')
    ao = [v.color[0] for v in col.data]
    bpy.data.objects.remove(obj, do_unlink=True)
    return ao


views, accessors, primitives = [], [], []
binary = bytearray()


def add_view(data, **opts):
    views.append(dict(buffer=0, byteOffset=len(binary), byteLength=len(data), **opts))
    binary.extend(data)
    binary.extend(bytes(-len(data) % 4))
    return len(views) - 1


def add_accessor(chunk, offset, fmt, kind, count, **opts):
    accessors.append(dict(bufferView=chunk, byteOffset=offset, componentType=fmt, type=kind, count=count, **opts))
    return len(accessors) - 1


names = []
for part in ALL_PARTS:
    ao = bake_ao(part)
    obj = part.to_object()
    points = obj.data.vertices
    count = len(points)
    assert count < 65536
    coords = np.rint(np.array(part.verts)[:, [0, 2, 1]] * [1024, 1024, -1024]).astype(int)
    buf = bytearray()
    for i, (u, v) in enumerate(part.uvs):
        if i in part.normals:
            nx, ny, nz = part.normals[i]
        else:
            bx, by, bz = points[i].normal
            nx, ny, nz = bx, bz, -by
        shade = 1.0 if ao is None else (0.58 + 0.42 * ao[i])
        val = min(255, max(0, round(200 * part.tints[i] * shade)))
        sway = min(127, max(0, round(part.sways.get(i, 0.0) * 127)))
        tag = part.tags.get(i, 0)
        buf.extend(
            struct.pack(
                '<4h4b2H4B',
                int(coords[i][0]),
                int(coords[i][1]),
                int(coords[i][2]),
                tag,
                max(-127, min(127, round(nx * 127))),
                max(-127, min(127, round(ny * 127))),
                max(-127, min(127, round(nz * 127))),
                sway,
                max(0, min(65535, round(u * 65535))),
                max(0, min(65535, round(v * 65535))),
                val,
                val,
                val,
                255 if part.alpha else 0,
            )
        )
    chunk = add_view(buf, byteStride=20, target=34962)
    attributes = dict(
        POSITION=add_accessor(chunk, 0, 5122, 'VEC3', count, min=coords.min(0).tolist(), max=coords.max(0).tolist()),
        NORMAL=add_accessor(chunk, 8, 5120, 'VEC3', count, normalized=True),
        TEXCOORD_0=add_accessor(chunk, 12, 5123, 'VEC2', count, normalized=True),
        COLOR_0=add_accessor(chunk, 16, 5121, 'VEC4', count, normalized=True),
    )
    indices = add_view(np.array(part.faces, dtype='<u2').tobytes(), target=34963)
    primitives.append(
        dict(
            attributes=attributes,
            indices=add_accessor(indices, 0, 5123, 'SCALAR', len(part.faces) * 3),
        )
    )
    names.append(part.name)
    print(f'{part.name:14s} verts={count:4d} tris={len(part.faces):4d}')
    bpy.data.objects.remove(obj, do_unlink=True)

model = dict(
    asset=dict(version='2.0', copyright='CC0'),
    extensionsUsed=['KHR_mesh_quantization'],
    extensionsRequired=['KHR_mesh_quantization'],
    buffers=[dict(byteLength=len(binary))],
    bufferViews=views,
    accessors=accessors,
    meshes=[dict(primitives=primitives)],
    scene=0,
    scenes=[dict(nodes=[0])],
    nodes=[dict(mesh=0, scale=[1 / 1024] * 3)],
    extras=dict(names=names),
)
header = json.dumps(model, separators=(',', ':')).encode()
header += b' ' * (-len(header) % 4)
glb = struct.pack('<4sIII4s', b'glTF', 2, 28 + len(header) + len(binary), len(header), b'JSON') + header
glb += struct.pack('<I4s', len(binary), b'BIN\0') + binary
(out_dir / 'grove.glb').write_bytes(glb)
compressor = zlib.compressobj(level=9, wbits=31, memLevel=6)
parcel = compressor.compress(glb) + compressor.flush()
print('Grove parcel bytes:', len(parcel))
assert len(parcel) < 250_000
(Path(__file__).parents[2] / 'bin/grove.bin').write_bytes(parcel)
