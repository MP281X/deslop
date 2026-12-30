"""CC0 Procedural World Kit (4 distinct tree species, boulders, ruins, wrought grapple rings).
Authored in Blender (Z up), packed into the game's Y-up metres (1/1024 quantization)."""
import json
import random
import struct
import sys
import zlib
from math import atan2, copysign, cos, sin, pi, tau
from pathlib import Path

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parent))
from architecture import build_architecture
from geology import quarry
from crowns import crown_mesh
from vigil import flutes, vigil

import bpy
import bmesh
import numpy as np
from mathutils import Vector
from mathutils.bvhtree import BVHTree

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
        self.norm_scale = None
        self.ao_distance = 0.85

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
        # Bevelled courses and architectural parts are already wound with split normal seams.
        if not self.alpha and self.norm_scale is None and self.name not in ('arch', 'column', 'ruin'):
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


def add_leaf_cloud(part, centre, radii, seed, sway, sides=6):
    points, normals, faces = crown_mesh(centre, Vector(radii), seed, sides)
    first = len(part.verts)
    for p, n in zip(points, normals):
        part.add_vert(p, 4, .5, .5, normal=n, sway=sway, tint=.71+.21*n.y)
    part.faces.extend(tuple(first+k for k in face) for face in faces)


def build_oak():
    """Sketchbook gate oak; the two wood LODs share crown tips and bark coordinates."""
    rng = random.Random(43)
    arms = []
    crowns = []

    def bough(points, degree=2):
        arms.append((points, degree, rng.uniform(0, 6.28)))

    def crown(p, r):
        crowns.append((Vector(p[:3]), r))

    bough([
        (0, -.52, 0, 1.05), (-.08, .12, .02, .78), (-.15, .62, .03, .626),
        (-.07, 1.37, .1, .497), (.095, 2.1, 0, .50), (.055, 2.6, -.05, .555),
        (-.28, 3.38, -.14, .42), (-.65, 4.14, -.27, .342), (-.59, 4.9, -.35, .245),
        (-.26, 5.51, -.14, .182), (-.37, 6.46, .03, .098), (-.09, 7.19, .1, .027),
    ], 0)
    for j in range(8):
        a = j * 2.399
        length = rng.uniform(1.7, 2.9)
        bough([(-.09 + d * length * cos(a + off), h, .06 + d * length * sin(a + off), w)
               for d, off, h, w in [(.09, .11, 1.22, .205), (.234, .08, .54, .29), (.45, 0, .32, .257),
                                     (.76, -.147, .09, .136), (1, .043, -.27, .025)]], 1)
    for pts in [
        [(0.015, 2.21, 0, 0.405), (0.56, 2.86, 0.075, 0.36), (1.24, 3.21, 0.02, 0.265),
         (2.12, 3.29, -0.19, 0.193), (2.64, 3.6, -0.37, 0.151), (3.8, 3.97, -0.45, 0.086), (4.5, 4.42, -0.19, 0.021)],
        [(-0.21, 3.08, -0.05, 0.32), (-1.12, 3.61, 0.21, 0.25), (-1.83, 3.78, 0.59, 0.19),
         (-2.39, 4.15, 0.85, 0.155), (-3.31, 4.27, 1.09, 0.102), (-4.54, 4.95, 1.17, 0.012)],
        [(-0.51, 3.81, -0.29, 0.274), (-0.23, 4.51, -0.96, 0.205), (0.83, 4.96, -1.47, 0.16),
         (1.74, 5.38, -1.79, 0.124), (2.32, 6.18, -2.62, 0.02)],
        [(-0.08, 2.45, -0.08, 0.29), (-0.71, 2.96, -0.75, 0.227), (-0.79, 3.43, -1.79, 0.152),
         (-1.32, 3.6, -2.48, 0.105), (-1.51, 4.34, -3.84, 0.022)],
        [(-0.64, 4.62, -0.28, 0.234), (-1.34, 5.04, -0.67, 0.17), (-2.01, 5.83, -0.68, 0.125),
         (-2.89, 6.11, -0.84, 0.074), (-3.86, 6.44, -0.92, 0.025)],
        [(-0.37, 5.25, -0.17, 0.17), (0.57, 5.69, 0.21, 0.132), (1.09, 6.24, 0.381, 0.094),
         (1.97, 6.69, 0.26, 0.048), (2.93, 6.83, 0.07, 0.009)],
        [(-0.44, 3.73, -0.17, 0.232), (-0.46, 4.55, 0.56, 0.165), (-0.1, 5.09, 1.28, 0.138),
         (-0.31, 5.32, 2.39, 0.086), (0.11, 6.15, 3.11, 0.013)],
        [(1.18, 3.18, 0.01, 0.204), (1.56, 3.77, 0.68, 0.141), (2.28, 4.25, 1.41, 0.096),
         (2.9, 4.42, 2.48, 0.051), (3.15, 4.98, 2.98, 0.01)],
        [(-1.57, 3.7, 0.52, 0.157), (-1.65, 4.15, 1.04, 0.123), (-1.33, 4.48, 1.89, 0.092),
         (-1.74, 4.94, 2.81, 0.06), (-2.56, 5.25, 3.67, 0.014)],
    ]:
        bough(pts, 1)
        crown(pts[-1], rng.uniform(1.13, 1.52))
        for j in [2, len(pts) - 2]:
            start = Vector(pts[j][:3])
            a = atan2(start.z, start.x) + (1 if j == 2 else -1) * rng.uniform(.68, 1.57)
            dx, dz = cos(a), sin(a)
            scale = rng.uniform(1.36, 2.13)
            twig = [(*(start + Vector((dx * d * scale - dz * off, h * scale, dz * d * scale + dx * off))), pts[j][3] * r)
                    for d, h, off, r in [(0, 0, 0, .65), (.27, .29, .17, .48), (.46, .51, .025, .36),
                                         (.82, .61, -.085, .19), (1, .79, .016, .046)]]
            bough(twig)
            crown(twig[-1], rng.uniform(1.11, 1.58))
            end = Vector(twig[2][:3])
            side = Vector((-dz, .48, dx)) * rng.uniform(.71, 1.17)
            bough([(*end, .049), (*(end + .46 * side + Vector((0, .24, 0))), .032), (*(end + side), .006)], 3)
    crown((-.29, 7.18, .16), 1.93)
    crown((.12, 6.44, -.61), 1.95)

    # Reference oak1 at arm's length and oak2 over the hills. Carry the
    # distance along the curve in the second UV component, in tens of metres.
    height = 7.5
    near = Part('oak_wood')
    far = Part('oak_far')
    for wood, sides_by_degree, steps in [(near, [17, 9, 5], [2, 1, 1]), (far, [8, 5], [1, 1])]:
        for pts, degree, phase in arms:
            if degree >= len(steps) or (wood is far and degree and pts[0][1] < 1.5):
                continue
            sides = sides_by_degree[degree]
            sub = steps[degree]
            curve = [Vector(p) for p in pts]

            def interp(q):
                q = min(len(pts) - 1.00001, max(0, q))
                k = int(q)
                u = q - k
                aa, a, b, bb = curve[max(0, k - 1)], curve[k], curve[k + 1], curve[min(k + 2, len(pts) - 1)]
                return a + .5 * u * ((b - aa) + u * (2 * aa - 5 * a + 4 * b - bb + u * (3 * (a - b) + bb - aa)))

            cross = Vector((.79, .12, .62))
            arc = 0
            last = None
            for j in range((len(pts) - 1) * sub + 1):
                t = j / sub
                pos = interp(t)
                ctr = pos.xyz
                axis = (interp(t + .005).xyz - interp(t - .005).xyz).normalized()
                bi = axis.cross(cross).normalized()
                cross = bi.cross(axis).normalized()
                if last is not None:
                    arc += (ctr - last).length
                last = ctr
                for i in range(sides + 1):
                    a = tau * i / sides
                    ang = a + .082 * sin(.82 * t + phase)
                    ridge = .069 * cos(7 * a + .26 * t + phase) + .055 * sin(3 * a - .45 * t) + .024 * cos(a * 13 + t * .62)
                    # Keep even a twig end wider than a quantization step.
                    rad = max(.013, pos.w * (1 + ridge * (1.78 if degree == 0 else 1.08)))
                    p = (ctr + rad * (cross * cos(ang) + bi * sin(ang))) / height
                    n = wood.add_vert(p, 0, 0, 0, tint=.83, sway=max(0, p.y - .28) * .70)
                    wood.uvs[n] = (i / sides, arc / 10)
                    if i and j:
                        wood.join(n - sides - 2, n - sides - 1, n, n - 1)

    leaf = Part('oak_leaf', alpha=True)
    for centre, r in crowns:
        p = centre / height
        size = r / height
        sway = max(0, p.y - .28) * .70
        add_leaf_cloud(leaf, p, (size*1.29, size*.67, size*1.12), centre.x, sway, 7)
        # Folded, pointed terminal sprays break the sun-facing contour.
        # They share the bough's wind weight and drop with the near wood.
        for j in range(14):
            a = j * 2.4 + centre.z
            ray = Vector((cos(a), .28 + .36 * sin(j * 7), sin(a)))
            across = Vector((-sin(a), 0, cos(a)))
            start = p + size * (.84 * ray + Vector((0, .08, 0)))
            for side in (-1, 1):
                reach = size * (.49 * ray + .21 * side * across)
                ridge = start + reach * .56 + Vector((0, .013, 0))
                width = size * .118 * across
                first = len(near.verts)
                for q in (start, ridge - width, ridge + Vector((0, .012, 0)), ridge + width, start + reach):
                    near.add_vert(q, 0, 0, 0, normal=ray+Vector((0,.41,0)), tag=9, sway=sway)
                for face in [(0,1,2), (1,4,2), (0,2,3), (2,4,3)]:
                    near.faces.append(tuple(first+k for k in face))

        if p.y > .81:
            continue
        # The moss hangs from the wood. Folded pendants follow its sway.
        for j in range(3):
            start = p + Vector((.018*j, 0, -.012*j))
            length = rng.uniform(.11,.29)
            points = [start + Vector((.006*sin(k+j),-length*k/5,.004*cos(k))) for k in range(6)]
            near.tube(points, [.003,.004,.004,.003,.003,.001], sides=4, tag=9, sway_base=sway, sway_tip=sway)
            for k in [2,3,4]:
                end = points[k] + Vector((.016*cos(k),-.036,.018*sin(k)))
                near.tube([points[k],points[k].lerp(end,.46),end],[.002,.01,.001],sides=3,tag=9,sway_base=sway,sway_tip=sway)

    return near, far, leaf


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
        add_leaf_cloud(leaf, p2 + UP * 0.02, (rx, ry, rx), rng.uniform(0, tau), 0.56)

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
        add_leaf_cloud(leaf, pts[-1] + UP * 0.03, (rx, ry, rx), rng.uniform(0, tau), 0.58)
        mid = pts[-2]
        out = Vector((mid.x, 0.0, mid.z))
        out = Vector((1.0, 0.0, 0.0)) if out.length < 1e-3 else out.normalized()
        twig = mid + out * 0.22 + UP * 0.06
        wood.tube([mid, twig], [0.012, 0.004], sides=5, tile=0, tint=0.88, sway_base=0.22, sway_tip=0.54)
        add_leaf_cloud(leaf, twig, (rx * 0.72, ry * 0.74, rx * 0.72), rng.uniform(0, tau), 0.64)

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
        add_leaf_cloud(leaf, mid, (cr_x, cr_y, cr_x), ang, .20 + .54 * frac, 4)

    spire = bole(0.98)
    add_leaf_cloud(leaf, spire + UP * 0.04, (0.14, 0.16, 0.14), rng.uniform(0, tau), 0.72)
    return wood, leaf


def stack(part, rings, tag, bevel=0):
    """Join profile rings, retaining a hard break in the normals at each dressed edge."""
    count = len(rings[0])
    faces = [tuple(range(count)), tuple(reversed(range((len(rings) - 1) * count, len(rings) * count)))]
    for j in range(len(rings) - 1):
        for i in range(count):
            a = j * count + i
            c = j * count + (i + 1) % count
            faces.append((a, a + count, c + count, c))
    vertices = [p for row in rings for p in row]
    if not bevel:
        base = len(part.verts)
        for p in vertices:
            part.add_vert(p, 1, 0, 0, tag=tag)
        part.faces.extend(tuple(base + i for i in face) for face in faces)
        return

    mesh = bpy.data.meshes.new('cut')
    mesh.from_pydata(vertices, [], faces)
    obj = bpy.data.objects.new('chisel', mesh)
    scene.collection.objects.link(obj)
    wear = obj.modifiers.new('edge wear', 'BEVEL')
    wear.width = bevel
    wear.segments = 1
    wear.angle_limit = .44
    evaluated = obj.evaluated_get(bpy.context.evaluated_depsgraph_get())
    cut = evaluated.to_mesh()
    for poly in cut.polygons:
        part.faces.append(tuple(part.add_vert(cut.vertices[i].co, 1, 0, 0, tag=tag, normal=poly.normal)
                                for i in poly.vertices))
    evaluated.to_mesh_clear()
    bpy.data.objects.remove(obj, do_unlink=True)
    bpy.data.meshes.remove(mesh)


def build_rock(name, seed, bed=False):
    """Rounded river cores and split, sheared bedding with narrowing fissures."""
    part = Part(name)
    uniform = random.Random(seed).uniform
    exponent = uniform(.38, .60) if bed else uniform(.43, .73)
    tilt, incline = uniform(-.12, .12), uniform(-.12, .12)
    phase, bias = uniform(0, tau), uniform(-.14, .14)
    sides = 20 if bed else 9
    angles = [(tau * (j + uniform(.06, .68)) / sides, 0) for j in range(sides)]
    if bed:
        for i in range(5):
            a = tau * (i + uniform(.18, .84)) / 5
            width, depth = uniform(.047, .128), uniform(.13, .36)
            angles = [(b, r) for b, r in angles if abs(b - a) > width * 1.12 or r]
            angles.extend([(a - width, 0), (a, depth), (a + width * .62, 0)])
        angles.sort()
    profile = ([(-.35, .76), (-.21, .96), (.04, 1), (.26, .97), (.42, 1.01), (.49, .99), (.535, .90),
                (.588, .97), (.72, .975), (.873, .944), (.962, .84), (1, .64), (.998, .28)] if bed else
               [(-.45, .64), (-.27, .91), (.12, 1), (.6, .95), (.68, .84), (.73, .93), (.93, .86), (1, .62)])
    outline = [uniform(.95, 1.05) for _ in angles]

    def shape(t):
        return copysign(abs(t) ** exponent, t)

    rows = []
    for y, r in profile:
        row = []
        for i, (a, cut) in enumerate(angles):
            u = a + .042 * sin(4 * y + phase + 2 * a) + .074 * y
            x, z = shape(cos(u)), shape(sin(u))
            scale = r * (outline[i] + .063 * sin(3 * a + phase) + .039 * sin(6 * a + phase + y * 2)
                         + .034 * sin(y * 5 + a * 3) + uniform(-.023, .024) - cut * (.7 + .3 * sin(5 * y + a)))
            h = y + r * (incline * x + tilt * z + .04 * sin(3 * a + phase + y) + .018 * cos(7 * a + phase)
                         + uniform(-.017, .017))
            row.append((scale * x + bias * y, y if not rows else h, scale * z + tilt * y))
        rows.append(row)
    # The outcrop's highest point coincides with the existing standable top.
    high = max(y for row in rows for x, y, z in row)
    stack(part, [[(x, y / high, z) for x, y, z in row] for row in rows], 4)
    if not bed:
        # Keep the split basalt shelf, rather than a smooth pebble normal.
        flat = Part(name)
        for face in part.faces:
            points = [Vector(part.verts[i]) for i in face]
            n = (points[1]-points[0]).cross(points[2]-points[0]).normalized()
            flat.faces.append(tuple(flat.add_vert((x,z,-y), 1, 0, 0, tag=4, normal=(n.x,n.z,-n.y))
                                    for x,y,z in points))
        return flat
    return part


def block(part, bottom, top, radius, tag, bevel, rng):
    rings = []
    for y in [bottom, top]:
        rings.append([(x * radius + rng.uniform(-.015, .015), y, z * radius + rng.uniform(-.015, .015))
                      for x, z in [(-1, -1), (1, -1), (1, 1), (-1, 1)]])
    stack(part, rings, tag, bevel)


def build_column():
    """Settled courses between a slightly projecting plinth and capital."""
    rng = random.Random(505)
    part = Part('column')
    block(part, -1, -.80, 1, 2, .043, rng)
    for j in range(8):
        block(part, -.80 + j * .21, -.80 + (j + 1) * .21, rng.uniform(.84, .93), rng.choice([1, 1, 2]), .027, rng)
    block(part, .88, 1, 1, 3, .035, rng)
    return part


def build_arch():
    """The spring line follows the two existing column tops, across local Z."""
    rng = random.Random(339)
    part = Part('arch')
    count, radius, thickness = 11, 1.38, .62
    for i in range(count):
        key = i == count // 2
        a, c = pi * i / count + .001, pi * (i + 1) / count - .001
        rings = []
        for r in [radius - (.14 * thickness if key else 0), radius + thickness * (1.19 if key else rng.uniform(.955, 1.04))]:
            rings.append([(side * .40 * (1.16 if key else rng.uniform(1, 1.05)), r * sin(ang), -r * cos(ang))
                          for ang, side in [(c, -1), (a, -1), (a, 1), (c, 1)]])
        stack(part, rings, 3 if key else rng.choice([1, 1, 2]), .05)
    # Ivy hangs from both faces; every leaf is folded about its midrib.
    leaf = [(0, 0, 0), (.28, .29, .2), (1.21, .35, .3), (1.03, -.21, .41), (1.81, -1.34, .32),
            (.65, -.84, .46), (.15, -1.12, .28), (-.12, -.28, .19), (.69, -.32, .7)]
    for side in (-1, 1):
        for start, y, length, direction in [(-1.58, 1.17, 2.15, 1), (-1.33, 1.46, 1, 1), (.41, 1.93, 1.2, -1),
                                            (1.54, 1.24, 2.61, 1), (-.58, 1.77, .68, -1)]:
            points = []
            radii = []
            for j in range(int(length * 10) + 1):
                u = j * .1
                z = start + direction * (.14 * sin(u * 3.1) + .09 * u)
                p = Vector((side * (.38 + .092 * min(1, u * 4) + .049 * sin(u * 4)), y - u, side * z))
                points.append(p)
                radii.append(.016 * (1 - u / length) + .005)
                w = rng.uniform(.097, .154) * (1 - .43 * u / length)
                first = len(part.verts)
                for dx, dy, dz in leaf:
                    pos = p + Vector((side * dz, dy, (-1) ** j * dx)) * w
                    part.add_vert(pos, 1, 0, 0, tag=9)
                for k in range(8):
                    part.faces.append((first + k, first + (k + 1) % 8, first + 8))
            part.tube(points, radii, sides=4, tag=6, sway_tip=0)
    return part


def build_ring():
    """Hammered bronze hoop in the YZ plane; a riveted shoe sinks into the cap."""
    part = Part('ring')
    for radius, tube, y, sides in [(0.306, 0.057, 0, 32), (0.108, 0.035, -0.365, 16)]:
        rows = []
        for j in range(sides):
            a = tau * j / sides
            radial = Vector((0, cos(a), sin(a))) if y == 0 else Vector((cos(a), 0, sin(a)))
            axis = Vector((1, 0, 0)) if y == 0 else UP
            centre = radial * radius + UP * y
            row = []
            for k in range(8):
                b = tau * k / 8
                n = radial * cos(b) + axis * sin(b)
                row.append(part.add_vert(centre + n * tube, 1, j / sides, k / 8, normal=n))
            rows.append(row)
        for j, row in enumerate(rows):
            prev = rows[j - 1]
            for k in range(8):
                part.join(row[k - 1], row[k], prev[k], prev[k - 1])
    return part


def bake_ao_for_object(obj, ao_distance=0.85):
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
    ao_node.inputs['Distance'].default_value = ao_distance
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


def check_banners(name, data, triangles):
    # Smallest site dimensions on each axis, including the shallow shrine
    # arcade. Check after quantization, before outward-only wind displacement.
    extent = {'tower': (5.6, 20, 5.6), 'abbey': (5, 5.8, 5),
              'chalet': (5, 5.8, 5.5), 'arcade': (8, 4, 1.36)}.get(name)
    if extent is None:
        return
    vertices = list(struct.iter_unpack('<hhhhbbbbHHBBBB', data))
    positions = [Vector([v[k] * extent[k] / 1024 for k in range(3)]) for v in vertices]
    solid = [face for face in triangles if vertices[face[0]][3] in (1, 2, 3, 4, 6, 20)]
    masonry = BVHTree.FromPolygons(positions, solid, all_triangles=True)
    for face in triangles:
        if vertices[face[0]][3] not in (11, 12):
            continue
        a, b, c = [positions[k] for k in face]
        for j in range(5):
            for k in range(5-j):
                sample = (a * j + b * k + c * (4-j-k)) / 4
                gap = masonry.find_nearest(sample)[3]
                assert gap >= .13, f'{name}: banner only {gap:.3f} m from masonry at {sample}'


def pack_part(part, obj, ao_values):
    """Pack a Part into Signal's 20-byte interleaved KHR_mesh_quantization VERTEX format."""
    mesh = obj.data
    mesh.calc_loop_triangles()

    verts_bytes = bytearray()
    ns = part.norm_scale
    for i, v in enumerate(mesh.vertices):
        gx, gy, gz = v.co.x, v.co.z, -v.co.y
        if ns is not None:
            gx /= ns[0]
            gy /= ns[1]
            gz /= ns[2]
        tag = part.tags.get(i, 0)
        px = max(-32767, min(32767, int(round(gx * 1024.0))))
        py = max(-32767, min(32767, int(round(gy * 1024.0))))
        pz = max(-32767, min(32767, int(round(gz * 1024.0))))

        if i in part.normals:
            n = part.normals[i]
            nx, ny, nz = n.x, n.y, n.z
        else:
            bn = v.normal
            nx, ny, nz = bn.x, bn.z, -bn.y
        if ns is not None:
            # Pre-scale normal so propNormal's normalize(v.n.xyz / scaleSeed.xyz) recovers metric world normal!
            nn = Vector((nx * ns[0], ny * ns[1], nz * ns[2]))
            if nn.length > 1e-6:
                nn.normalize()
                nx, ny, nz = nn.x, nn.y, nn.z
        sway = part.sways.get(i, 0.0)
        snx = max(-127, min(127, int(round(nx * 127.0))))
        sny = max(-127, min(127, int(round(ny * 127.0))))
        snz = max(-127, min(127, int(round(nz * 127.0))))
        snw = max(0, min(127, int(round(sway * 127.0))))

        u, tv = part.uvs[i] if part.name in ("oak_wood", "oak_far") else (0, 0)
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
    assert len(mesh.vertices) < 65535, f'{part.name} exceeds uint16 vertex limit ({len(mesh.vertices)})!'
    # Keep one vertex stream. The optional second index run welds subpixel
    # detail in metres, never across material or moving banner seams.
    distant = []
    step = {'oak_leaf': .18, 'pine_leaf': .16, 'vigil': .139, 'stele': .184,
            'tower': .265, 'abbey': .225, 'arcade': .215, 'chalet': .25, 'pier': .235}.get(part.name)
    if step:
        cells = {}
        remap = []
        for v in mesh.vertices:
            tag = part.tags.get(v.index, 0)
            if tag in (11, 12):
                remap.append(v.index)
                continue
            key = (tag, *(round(t / step) for t in v.co))
            remap.append(cells.setdefault(key, v.index))
        seen = set()
        for tri in mesh.loop_triangles:
            face = tuple(remap[j] for j in tri.vertices)
            if len(set(face)) == 3 and face not in seen:
                seen.add(face)
                distant.extend(face)
        print(part.name, "distant", len(distant)//3)
    if part.norm_scale is not None:
        for indices in (idx_list, distant):
            if indices:
                check_banners(part.name, verts_bytes, list(zip(*[iter(indices)] * 3)))
    idx_bytes = np.asarray(idx_list + distant, dtype='<u2').tobytes()
    # On a dressed block the bevel and top share positions, not normals.
    # Check the packed normals on the cap itself, excluding vertical seams.
    if part.name in ('rock_a', 'rock_b', 'bed', 'column', 'ruin', 'pier', 'arcade', 'altar'):
        high = max(v.co.z for v in mesh.vertices)
        top = []
        for v in mesh.vertices:
            if v.co.z >= high - .005:
                bx, by, bz = struct.unpack_from('<bbb', verts_bytes, 20 * v.index + 8)
                if ns is not None:
                    wn = Vector((bx / ns[0], by / ns[1], bz / ns[2]))
                    top.append(wn.normalized().y if wn.length > 1e-6 else 0.0)
                else:
                    top.append(by / 127.0)
        assert sum(top) / len(top) > .5, f'{part.name} top normal inverted ({sum(top) / len(top):.2f})!'

    return bytes(verts_bytes), idx_bytes, len(mesh.vertices), len(idx_list)


oak_w, oak_far, oak_l = build_oak()
orchard_w, orchard_l = build_orchard()
birch_w, birch_l = build_birch()
pine_w, pine_l = build_pine()
rock_a = build_rock('rock_a', 601)
rock_b = build_rock('rock_b', 607)
bed = build_rock('bed', 339, bed=True)
arch = build_arch()
column = build_column()
ruin = Part('ruin')
block(ruin, -1, 1, 1, 1, .06, random.Random(961))
ring = build_ring()

arch_parts = build_architecture(Part)
flutes(next(part for part in arch_parts if part.name == "stele"))

all_parts = [
    oak_w, oak_l, orchard_w, orchard_l, birch_w, birch_l, pine_w, pine_l,
    rock_a, rock_b, column, ruin, ring, oak_far, bed, arch,
    *arch_parts, vigil(Part),
    *quarry(Part),
]
def pack(name, parts):
    buffer_views = []
    accessors = []
    primitives = []
    names = []
    blob = bytearray()


    def pad4():
        while len(blob) % 4 != 0:
            blob.append(0)


    for part in parts:
        obj = part.to_object()
        ao_vals = None if part.alpha else bake_ao_for_object(obj, part.ao_distance)
        vb, ib, v_count, i_count = pack_part(part, obj, ao_vals)
        obj.hide_render = True  # Do not let other kit pieces darken a later AO bake.
        if part.norm_scale is not None:
            xs = [v.co.x / part.norm_scale[0] for v in obj.data.vertices]
            ys = [v.co.z / part.norm_scale[1] for v in obj.data.vertices]
            zs = [-v.co.y / part.norm_scale[2] for v in obj.data.vertices]
            print(f'{part.name:14s} verts={v_count:5d} tris={i_count // 3:5d}  norm=x[{min(xs):+.2f},{max(xs):+.2f}] y[{min(ys):+.2f},{max(ys):+.2f}] z[{min(zs):+.2f},{max(zs):+.2f}]')
        else:
            print(f'{part.name:14s} verts={v_count:5d} tris={i_count // 3:5d}')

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
    dest = Path('apps/signal/src/bin') / (name + '.bin')
    dest.write_bytes(gz)
    print(f'{name} parcel bytes: {len(gz)}')

shrine = {'altar','stele','lantern','vigil','tower'}
pack('grove', [p for p in all_parts if p.name not in shrine])
pack('sanctuary', [p for p in all_parts if p.name in shrine])
