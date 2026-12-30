"""CC0 Procedural World Kit (4 distinct tree species, boulders, ruins, bridge timber & lanterns).
Authored in Blender (Z up), packed into the game's Y-up metres (1/1024 quantization)."""
import json
import random
import struct
import zlib
from math import cos, sin, pi, tau
from pathlib import Path

import bpy
import bmesh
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
        # Ensure all closed/solid meshes have consistent outward-facing normals before Cycles AO baking & packing!
        if not self.alpha:
            bm = bmesh.new()
            bm.from_mesh(mesh)
            bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
            bm.to_mesh(mesh)
            bm.free()
        mesh.update()
        obj = bpy.data.objects.new(self.name, mesh)
        scene.collection.objects.link(obj)
        uv = mesh.uv_layers.new()
        for loop in mesh.loops:
            u, v = self.uvs[loop.vertex_index]
            uv.data[loop.index].uv = (u, 1.0 - v)
        return obj


def add_leaf_cloud(part, centre, rx, ry, rz, rng, count=9, sway_base=0.52, tiles=(4, 5, 6), canopy_centre=None):
    """Billowing Miyazaki-style painterly foliage dome around a bough tip."""
    cc = canopy_centre if canopy_centre is not None else centre
    for i in range(count):
        a = i * 2.399963 + rng.uniform(-0.36, 0.36)
        tile = tiles[0] if i < (count * 5) // 9 else (tiles[1] if i < (count * 7) // 9 else tiles[2])
        elev = rng.uniform(-0.55, 0.88) if tile != tiles[-1] else rng.uniform(0.30, 0.96)
        horiz = max(0.14, (1.0 - elev * elev) ** 0.5)
        dir_v = Vector((horiz * cos(a), elev, horiz * sin(a))).normalized()
        radial = 0.42 if tile == tiles[0] else 0.74
        p = centre + Vector((dir_v.x * rx * radial, dir_v.y * ry * radial, dir_v.z * rz * radial))

        width = rx * rng.uniform(1.18, 1.56) * (1.08 if tile == tiles[0] else 0.92)
        height = ry * rng.uniform(1.12, 1.48)
        yaw = a + pi * 0.5 + rng.uniform(-0.42, 0.42)
        right = Vector((cos(yaw), rng.uniform(-0.18, 0.18), sin(yaw))).normalized() * (width * 0.5)
        tilt = (UP * 0.74 + dir_v * 0.48).normalized() * (height * 0.5)

        corners = [p - right - tilt, p + right - tilt, p + right + tilt, p - right + tilt]
        normals = []
        for c_pt in corners:
            out = c_pt - cc
            out = UP if out.length < 1e-4 else out.normalized()
            n = (out * 0.64 + UP * 0.46).normalized()
            normals.append(n)
        tint = max(0.42, min(1.18, 0.72 + 0.38 * elev + rng.uniform(-0.08, 0.08)))
        sway = min(1.0, sway_base + 0.30 * max(0.0, elev) + rng.uniform(0.0, 0.14))
        tag = 1 if (tile == tiles[-1] and elev > 0.28) else 0
        part.quad(tile, corners[0], corners[1], corners[2], corners[3], tint=tint, sway=sway, tag=tag, normals=normals)


def build_oak():
    """Ancient pasture oak: collider-centered lower bole (y<=0.34), crooked upper lean, wide cantilevered arm & broken crown."""
    rng = random.Random(107)
    wood = Part('oak_wood')
    leaf = Part('oak_leaf', alpha=True)

    # Lower trunk stays centered within +-0.025 of (0,0) up to y=0.34 to match collision post cleanly!
    bole_pts = [
        Vector((0.0, -0.50, 0.0)),
        Vector((0.005, -0.16, 0.005)),
        Vector((0.012, 0.12, 0.010)),
        Vector((0.020, 0.34, 0.008)),
        Vector((0.10, 0.56, -0.02)),
        Vector((0.14, 0.76, -0.05)),
        Vector((0.09, 0.94, -0.07)),
    ]
    wood.tube(bole_pts, [0.098, 0.084, 0.070, 0.056, 0.042, 0.026, 0.010], sides=11, tile=0, tint=0.75, sway_base=0.0, sway_tip=0.22)

    # Grounded deep root buttresses tucked below grade
    for k in range(4):
        phi = k * tau / 4.0 + rng.uniform(-0.35, 0.35)
        wood.tube(
            [bole_pts[1], Vector((0.085 * cos(phi), -0.05, 0.085 * sin(phi))), Vector((0.16 * cos(phi), -0.46, 0.16 * sin(phi)))],
            [0.032, 0.021, 0.010],
            sides=6,
            tile=0,
            tint=0.65,
        )

    canopy_center = Vector((0.09, 0.76, -0.03))
    boughs = [
        (bole_pts[3], Vector((0.36, 0.48, 0.10)), Vector((0.70, 0.62, 0.16)), 0.38, 0.24, 9),
        (bole_pts[4], Vector((-0.18, 0.64, 0.24)), Vector((-0.42, 0.74, 0.42)), 0.34, 0.24, 8),
        (bole_pts[4], Vector((-0.20, 0.60, -0.22)), Vector((-0.46, 0.68, -0.36)), 0.36, 0.22, 8),
        (bole_pts[5], Vector((0.32, 0.84, -0.18)), Vector((0.50, 0.90, -0.30)), 0.34, 0.24, 8),
    ]
    for p0, p1, p2, rx, ry, cnt in boughs:
        arc = [p0.lerp(p1, t).lerp(p1.lerp(p2, t), t) for t in (0.0, 0.33, 0.67, 1.0)]
        wood.tube(arc, [0.032, 0.022, 0.013, 0.005], sides=7, tile=0, tint=0.73, sway_base=0.10, sway_tip=0.46)
        add_leaf_cloud(leaf, p2 + UP * 0.04, rx, ry, rx * 0.92, rng, count=cnt, sway_base=0.48, canopy_centre=canopy_center)
        # Secondary side twig breaking silhouette cleanly
        side = (p2 - p0).cross(UP).normalized() * 0.22
        twig_end = arc[2] + side + UP * 0.12
        wood.tube([arc[2], twig_end], [0.013, 0.004], sides=5, tile=0, tint=0.71, sway_base=0.22, sway_tip=0.54)
        add_leaf_cloud(leaf, twig_end + UP * 0.02, rx * 0.62, ry * 0.68, rx * 0.62, rng, count=5, sway_base=0.58, canopy_centre=canopy_center)

    # Distinct upper offset crown cap (leaving skylight gap over the lower cantilevered arm!)
    add_leaf_cloud(leaf, bole_pts[-1] + Vector((-0.04, 0.06, -0.02)), 0.36, 0.26, 0.34, rng, count=10, sway_base=0.62, canopy_centre=canopy_center)
    return wood, leaf


def build_orchard():
    """Tall airy woodland tree: slender high-arched trunk, open delicate upper crown clouds (NOT a flat umbrella!)."""
    rng = random.Random(211)
    wood = Part('orchard_wood')
    leaf = Part('orchard_leaf', alpha=True)

    # Tall slender graceful curving trunk rising high before branching
    trunk = [
        Vector((0.0, -0.50, 0.0)),
        Vector((-0.02, -0.10, 0.01)),
        Vector((-0.06, 0.26, 0.04)),
        Vector((-0.04, 0.56, 0.06)),
        Vector((0.04, 0.80, 0.04)),
        Vector((0.10, 1.02, 0.01)),
    ]
    wood.tube(trunk, [0.068, 0.056, 0.046, 0.034, 0.022, 0.008], sides=9, tile=0, tint=0.80, sway_base=0.0, sway_tip=0.34)

    canopy_center = Vector((0.04, 0.90, 0.02))
    # Tall airy staggered vertical crown plumes (varied height & negative space!)
    plumes = [
        (trunk[3], Vector((-0.26, 0.72, 0.14)), 0.24, 0.22, 7),
        (trunk[4], Vector((0.26, 0.88, 0.18)), 0.26, 0.24, 7),
        (trunk[4], Vector((-0.18, 0.94, -0.22)), 0.25, 0.24, 7),
        (trunk[5], Vector((0.18, 1.08, -0.12)), 0.28, 0.26, 8),
        (trunk[5], Vector((-0.06, 1.14, 0.08)), 0.24, 0.24, 7),
    ]
    for p0, p2, rx, ry, cnt in plumes:
        p1 = p0.lerp(p2, 0.5) + UP * 0.04
        wood.tube([p0, p1, p2], [0.019, 0.012, 0.004], sides=6, tile=0, tint=0.78, sway_base=0.16, sway_tip=0.52)
        add_leaf_cloud(leaf, p2 + UP * 0.02, rx, ry, rx, rng, count=cnt, sway_base=0.56, tiles=(5, 6, 4), canopy_centre=canopy_center)

    return wood, leaf


def build_birch():
    """Graceful birch/alder: collider-aligned shared lower bole splitting above head height into 3 curving pale stems."""
    rng = random.Random(419)
    wood = Part('birch_wood')
    leaf = Part('birch_leaf', alpha=True)

    # Shared compact root/lower trunk centered at (0,0) up to y=0.34 to align with collision post cleanly!
    base_bole = [
        Vector((0.0, -0.50, 0.0)),
        Vector((0.005, -0.10, 0.005)),
        Vector((0.010, 0.22, 0.008)),
        Vector((0.012, 0.36, 0.006)),
    ]
    wood.tube(base_bole, [0.068, 0.058, 0.048, 0.040], sides=9, tile=0, tint=0.92, sway_base=0.0, sway_tip=0.08)

    canopy_center = Vector((0.02, 0.82, 0.0))
    fork = base_bole[-1]
    stems = [
        (
            [fork, Vector((0.08, 0.56, 0.04)), Vector((0.18, 0.82, 0.08)), Vector((0.24, 1.04, 0.06))],
            [0.032, 0.024, 0.016, 0.006],
            0.28,
            0.24,
        ),
        (
            [fork, Vector((-0.10, 0.52, -0.06)), Vector((-0.24, 0.74, -0.11)), Vector((-0.34, 0.90, -0.10))],
            [0.028, 0.021, 0.014, 0.005],
            0.26,
            0.22,
        ),
        (
            [fork, Vector((-0.02, 0.48, 0.14)), Vector((-0.08, 0.64, 0.26)), Vector((-0.14, 0.76, 0.34))],
            [0.025, 0.018, 0.012, 0.005],
            0.24,
            0.20,
        ),
    ]
    for pts, rads, rx, ry in stems:
        wood.tube(pts, rads, sides=8, tile=0, tint=0.92, sway_base=0.0, sway_tip=0.40)
        # Feathery side sprays along upper half of each slender stem
        add_leaf_cloud(leaf, pts[-1] + UP * 0.03, rx, ry, rx, rng, count=8, sway_base=0.58, tiles=(5, 6, 4), canopy_centre=canopy_center)
        mid = pts[-2]
        out = Vector((mid.x, 0.0, mid.z))
        out = Vector((1.0, 0.0, 0.0)) if out.length < 1e-3 else out.normalized()
        twig = mid + out * 0.22 + UP * 0.06
        wood.tube([mid, twig], [0.012, 0.004], sides=5, tile=0, tint=0.88, sway_base=0.22, sway_tip=0.54)
        add_leaf_cloud(leaf, twig, rx * 0.72, ry * 0.74, rx * 0.72, rng, count=5, sway_base=0.64, tiles=(6, 5, 4), canopy_centre=canopy_center)

    return wood, leaf


def build_pine():
    """Rugged alpine spruce/cedar: irregular drooping organic boughs, windswept gaps, jagged spire."""
    rng = random.Random(303)
    wood = Part('pine_wood')
    leaf = Part('pine_leaf', alpha=True)

    def bole(t):
        return Vector((0.032 * sin(t * 3.0), -0.50 + t * 1.50, 0.024 * cos(t * 2.4) - 0.024))

    ts = (0.0, 0.16, 0.32, 0.48, 0.65, 0.82, 1.0)
    rs = (0.064, 0.054, 0.044, 0.034, 0.024, 0.015, 0.005)
    wood.tube([bole(t) for t in ts], rs, sides=8, tile=0, tint=0.64, sway_base=0.0, sway_tip=0.26)
    canopy_center = Vector((0.0, 0.62, 0.0))

    # Irregular windswept spiral boughs (skip occasional bough for organic negative-space gaps!)
    for idx in range(38):
        if idx in (5, 13, 22):
            continue
        frac = idx / 37.0
        h_frac = 0.34 + frac * 0.62 + rng.uniform(-0.026, 0.026)
        ang = idx * 2.399963 + rng.uniform(-0.32, 0.32)
        taper = (1.0 - frac * 0.78) ** 0.85
        reach = (0.37 * taper) * rng.uniform(0.74, 1.28)
        cr_x = 0.24 * taper + 0.05
        cr_y = 0.14 * taper + 0.04
        p0 = bole(max(0.30, min(0.98, h_frac)))
        dx, dz = cos(ang), sin(ang)
        droop = -0.10 * taper + rng.uniform(-0.03, 0.015)
        p_tip = p0 + Vector((dx * reach, droop, dz * reach))
        if idx < 12 and idx % 2 == 0:
            wood.tube([p0, p0.lerp(p_tip, 0.72)], [0.013, 0.005], sides=5, tile=0, tint=0.58, sway_base=0.05, sway_tip=0.35)

        mid = p0.lerp(p_tip, 0.64)
        side = Vector((-dz, 0.0, dx)) * (cr_x * rng.uniform(0.84, 1.18))
        up_v = UP * (cr_y * rng.uniform(0.86, 1.18))
        rad_v = Vector((dx, -0.34 * taper, dz)).normalized() * (cr_x * 0.88)
        n_top = Vector((dx * 0.42, 0.86, dz * 0.42)).normalized()
        n_out = Vector((dx * 0.78, 0.42, dz * 0.78)).normalized()
        n_low = Vector((dx * 0.55, -0.32, dz * 0.55)).normalized()
        tint = 0.60 + 0.42 * frac + rng.uniform(-0.07, 0.07)
        sway = 0.20 + 0.54 * frac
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

    spire = bole(0.98)
    add_leaf_cloud(leaf, spire + UP * 0.04, 0.14, 0.16, 0.14, rng, count=6, sway_base=0.72, tiles=(4, 5, 6), canopy_centre=canopy_center)
    return wood, leaf


def build_rock(name, seed, flat_top=False):
    """Chiseled faceted Miyazaki boulder with broad flat grounded base (matches A/B foreground rocks)."""
    rng = random.Random(seed)
    part = Part(name)
    rings = [
        (-0.55, 1.05, 0.45),
        (-0.14, 1.20, 0.60),
        (0.24, 1.06, 0.78),
        (0.64, 0.78 if flat_top else 0.72, 0.94),
        (0.90 if flat_top else 0.96, 0.40 if flat_top else 0.28, 1.00),
    ]
    sides = 8
    ring_verts = []
    for r_idx, (y, rad, tint) in enumerate(rings):
        row = []
        for s in range(sides):
            ang = tau * s / sides + (0.28 if r_idx % 2 == 1 else 0.0)
            wob = 0.82 + 0.34 * rng.random()
            px = cos(ang) * rad * wob
            pz = sin(ang) * rad * wob * (0.86 + 0.24 * rng.random())
            py = y + rng.uniform(-0.04, 0.04) * (1.0 if r_idx > 0 else 0.15)
            row.append(part.add_vert(Vector((px, py, pz)), 1, s / sides, r_idx / 4.0, tint=tint))
        ring_verts.append(row)

    for r_idx in range(len(ring_verts) - 1):
        r0, r1 = ring_verts[r_idx], ring_verts[r_idx + 1]
        for s in range(sides):
            s2 = (s + 1) % sides
            part.join(r0[s], r0[s2], r1[s2], r1[s])

    top = part.add_vert(Vector((0.0, 0.98 if flat_top else 1.06, 0.0)), 1, 0.5, 1.0, tint=1.0)
    last = ring_verts[-1]
    for s in range(sides):
        part.faces.append((last[s], last[(s + 1) % sides], top))
    return part


def build_column():
    """Weathered fluted stone ruin pillar with carved stepped capital and chipped top."""
    rng = random.Random(505)
    part = Part('column')
    profile = [(-1.0, 1.02), (-0.86, 0.94), (-0.78, 0.82), (0.68, 0.78), (0.78, 0.96), (0.94, 0.98), (1.0, 0.84)]
    sides = 8
    rows = []
    for j, (y, rad) in enumerate(profile):
        row = []
        for s in range(sides):
            ang = tau * s / sides
            flute = 1.0 - (0.06 if (2 <= j <= 3 and s % 2 == 1) else 0.0)
            chip = rng.uniform(-0.05, 0.04) if j >= 5 else rng.uniform(-0.02, 0.02)
            row.append(part.add_vert(Vector((cos(ang) * rad * flute, y + chip, sin(ang) * rad * flute)), 1, s / sides, (y + 1.0) * 0.5, tint=0.72 + 0.24 * (y + 1.0) * 0.5))
        rows.append(row)
    for j in range(len(rows) - 1):
        for s in range(sides):
            s2 = (s + 1) % sides
            part.join(rows[j][s], rows[j][s2], rows[j + 1][s2], rows[j + 1][s])
    top = part.add_vert(Vector((0.0, 1.0, 0.0)), 1, 0.5, 1.0, tint=0.98)
    for s in range(sides):
        part.faces.append((rows[-1][s], rows[-1][(s + 1) % sides], top))
    return part


def build_bevel_block(name, tile=0, taper_top=0.94, chamfer=0.10):
    """Chamfered unit block [-1..1]^3 for crafted cedar bridge timbers and hewn stone ruins."""
    part = Part(name)
    c = 1.0 - chamfer
    top_s = taper_top
    levels = [(-1.0, c, c, 0.68), (-c, 1.0, 1.0, 0.82), (c, top_s, top_s, 0.94), (1.0, c * top_s, c * top_s, 1.0)]
    ring_idx = []
    for lv_i, (y, sx, sz, tint) in enumerate(levels):
        pts = [(-sx, y, -sz), (sx, y, -sz), (sx, y, sz), (-sx, y, sz)]
        ring_idx.append([part.add_vert(Vector(p), tile, k / 4.0, lv_i / 3.0, tint=tint) for k, p in enumerate(pts)])
    for j in range(len(ring_idx) - 1):
        for k in range(4):
            k2 = (k + 1) % 4
            part.join(ring_idx[j][k], ring_idx[j][k2], ring_idx[j + 1][k2], ring_idx[j + 1][k])
    t = ring_idx[-1]
    part.join(t[0], t[1], t[2], t[3])
    return part


def build_lantern():
    """Hanging wooden bridge lantern with pitched cap and warm glowing parchment panes (tag=6)."""
    part = Part('lantern')
    cap_top = Vector((0.0, 1.05, 0.0))
    cap_rim = [Vector((x, 0.52, z)) for x, z in [(-1.18, -1.18), (1.18, -1.18), (1.18, 1.18), (-1.18, 1.18)]]
    for k in range(4):
        k2 = (k + 1) % 4
        i0 = part.add_vert(cap_rim[k], 0, 0.0, 0.0, tint=0.70, tag=0)
        i1 = part.add_vert(cap_rim[k2], 0, 1.0, 0.0, tint=0.70, tag=0)
        i2 = part.add_vert(cap_top, 0, 0.5, 1.0, tint=0.88, tag=0)
        part.faces.append((i0, i1, i2))
    p_top = [Vector((x, 0.50, z)) for x, z in [(-0.78, -0.78), (0.78, -0.78), (0.78, 0.78), (-0.78, 0.78)]]
    p_bot = [Vector((x, -0.75, z)) for x, z in [(-0.62, -0.62), (0.62, -0.62), (0.62, 0.62), (-0.62, 0.62)]]
    for k in range(4):
        k2 = (k + 1) % 4
        part.quad(3, p_bot[k], p_bot[k2], p_top[k2], p_top[k], tint=1.0, tag=6)
    base_b = [Vector((x, -0.95, z)) for x, z in [(-0.72, -0.72), (0.72, -0.72), (0.72, 0.72), (-0.72, 0.72)]]
    for k in range(4):
        k2 = (k + 1) % 4
        part.quad(0, base_b[k], base_b[k2], p_bot[k2], p_bot[k], tint=0.62, tag=0)
    return part


def bake_ao_for_object(obj):
    """Bake Cycles ambient occlusion into a vertex color attribute on solid meshes."""
    mesh = obj.data
    col_attr = mesh.color_attributes.new(name='AO', type='FLOAT_COLOR', domain='CORNER')
    mesh.color_attributes.active_color = col_attr
    mat = bpy.data.materials.new(name=f'ao_{obj.name}')
    mat.use_nodes = True
    nt = mat.node_tree
    nt.nodes.clear()
    ao_node = nt.nodes.new('ShaderNodeAmbientOcclusion')
    ao_node.samples = 8
    ao_node.inputs['Distance'].default_value = 0.85
    emit = nt.nodes.new('ShaderNodeEmission')
    out = nt.nodes.new('ShaderNodeOutputMaterial')
    nt.links.new(ao_node.outputs['AO'], emit.inputs['Color'])
    nt.links.new(emit.outputs['Emission'], out.inputs['Surface'])
    obj.data.materials.append(mat)

    bpy.ops.object.select_all(action='DESELECT')
    obj.select_set(True)
    bpy.context.view_layer.objects.active = obj
    scene.render.bake.target = 'VERTEX_COLORS'
    bpy.ops.object.bake(type='EMIT')

    vert_ao = [0.0] * len(mesh.vertices)
    vert_cnt = [0] * len(mesh.vertices)
    for loop in mesh.loops:
        v = loop.vertex_index
        vert_ao[v] += col_attr.data[loop.index].color[0]
        vert_cnt[v] += 1
    return [vert_ao[i] / max(1, vert_cnt[i]) for i in range(len(mesh.vertices))]


def pack_part(part, obj, ao_values):
    """Pack a Part into Signal's 20-byte interleaved KHR_mesh_quantization VERTEX format."""
    mesh = obj.data
    mesh.calc_loop_triangles()

    n_verts = len(mesh.vertices)
    v_norm = [Vector((0.0, 0.0, 0.0)) for _ in range(n_verts)]
    for poly in mesh.polygons:
        fn = Vector(poly.normal)
        for vi in poly.vertices:
            v_norm[vi] += fn

    verts_bytes = bytearray()
    for i, v in enumerate(mesh.vertices):
        gx, gy, gz = v.co.x, v.co.z, -v.co.y
        tag = part.tags.get(i, 0)
        px = max(-32767, min(32767, int(round(gx * 1024.0))))
        py = max(-32767, min(32767, int(round(gy * 1024.0))))
        pz = max(-32767, min(32767, int(round(gz * 1024.0))))

        if i in part.normals:
            n = part.normals[i]
            nx, ny, nz = n.x, n.y, n.z
        else:
            bn = v_norm[i]
            bn = Vector((0.0, 0.0, 1.0)) if bn.length < 1e-6 else bn.normalized()
            nx, ny, nz = bn.x, bn.z, -bn.y
        sway = part.sways.get(i, 0.0)
        snx = max(-127, min(127, int(round(nx * 127.0))))
        sny = max(-127, min(127, int(round(ny * 127.0))))
        snz = max(-127, min(127, int(round(nz * 127.0))))
        snw = max(0, min(127, int(round(sway * 127.0))))

        u, tv = part.uvs[i]
        u16 = max(0, min(65535, int(round(u * 65535.0))))
        v16 = max(0, min(65535, int(round(tv * 65535.0))))

        ao = ao_values[i] if ao_values is not None else 1.0
        shade = max(0.0, min(1.0, part.tints[i] * (0.48 + 0.52 * ao)))
        cr = max(0, min(255, int(round(shade * 255.0))))
        cg = max(0, min(255, int(round(part.tints[i] * 255.0))))
        cb = 255 if part.alpha else 128

        verts_bytes += struct.pack('<hhhhbbbbHHBBBB', px, py, pz, tag, snx, sny, snz, snw, u16, v16, cr, cg, cb, 255)

    idx_list = []
    for tri in mesh.loop_triangles:
        idx_list.extend((tri.vertices[0], tri.vertices[1], tri.vertices[2]))
    idx_bytes = np.asarray(idx_list, dtype='<u2').tobytes()
    # Verify outward normals on closed solid meshes so rock/timber/ruin tops NEVER point inward (-Y)!
    if part.name in ('rock_a', 'rock_b', 'column', 'ruin', 'timber'):
        max_y = max(v.co.z for v in mesh.vertices)
        top_nys = [(v_norm[i].normalized().z) for i, v in enumerate(mesh.vertices) if v.co.z >= max_y - 0.05]
        avg_ny = sum(top_nys) / max(1, len(top_nys))
        assert avg_ny > 0.5, f'{part.name} top normal inverted! avg_ny={avg_ny:.3f}'

    return bytes(verts_bytes), idx_bytes, len(mesh.vertices), len(idx_list)


oak_w, oak_l = build_oak()
orchard_w, orchard_l = build_orchard()
birch_w, birch_l = build_birch()
pine_w, pine_l = build_pine()
rock_a = build_rock('rock_a', 601, flat_top=True)
rock_b = build_rock('rock_b', 607, flat_top=False)
column = build_column()
ruin = build_bevel_block('ruin', tile=1, taper_top=0.95, chamfer=0.09)
timber = build_bevel_block('timber', tile=0, taper_top=0.98, chamfer=0.08)
lantern = build_lantern()

all_parts = [oak_w, oak_l, orchard_w, orchard_l, birch_w, birch_l, pine_w, pine_l, rock_a, rock_b, column, ruin, timber, lantern]
buffer_views = []
accessors = []
primitives = []
names = []
blob = bytearray()


def pad4():
    while len(blob) % 4 != 0:
        blob.append(0)


for part in all_parts:
    obj = part.to_object()
    ao_vals = None if part.alpha else bake_ao_for_object(obj)
    vb, ib, v_count, i_count = pack_part(part, obj, ao_vals)
    print(f'{part.name:14s} verts={v_count:4d} tris={i_count // 3:4d}')

    pad4()
    v_off = len(blob)
    blob += vb
    v_bv = len(buffer_views)
    buffer_views.append({'buffer': 0, 'byteOffset': v_off, 'byteLength': len(vb), 'byteStride': 20})

    pad4()
    i_off = len(blob)
    blob += ib
    i_bv = len(buffer_views)
    buffer_views.append({'buffer': 0, 'byteOffset': i_off, 'byteLength': len(ib)})

    pos_acc = len(accessors)
    accessors.append({'bufferView': v_bv, 'componentType': 5122, 'count': v_count, 'type': 'VEC4'})
    idx_acc = len(accessors)
    accessors.append({'bufferView': i_bv, 'componentType': 5123, 'count': i_count, 'type': 'SCALAR'})

    primitives.append({'attributes': {'POSITION': pos_acc}, 'indices': idx_acc})
    names.append(part.name)

pad4()
gltf = {
    'asset': {'version': '2.0', 'generator': 'signal-grove.py'},
    'extensionsUsed': ['KHR_mesh_quantization'],
    'buffers': [{'byteLength': len(blob)}],
    'bufferViews': buffer_views,
    'accessors': accessors,
    'meshes': [{'primitives': primitives}],
    'extras': {'names': names},
}

json_bytes = json.dumps(gltf, separators=(',', ':')).encode('utf-8')
while len(json_bytes) % 4 != 0:
    json_bytes += b' '

total = 12 + 8 + len(json_bytes) + 8 + len(blob)
glb = (
    struct.pack('<III', 0x46546C67, 2, total)
    + struct.pack('<II', len(json_bytes), 0x4E4F534A)
    + json_bytes
    + struct.pack('<II', len(blob), 0x004E4942)
    + bytes(blob)
)

gz = zlib.compress(glb, level=9, wbits=31)
dest = Path('apps/signal/src/bin/grove.bin')
dest.write_bytes(gz)
print(f'Grove parcel bytes: {len(gz)}')
