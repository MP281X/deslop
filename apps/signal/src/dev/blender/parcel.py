"""Common Y-up mesh authoring, Cycles vertex AO and quantized parcel writer."""
import struct
import zlib
from math import cos, sin, tau
from pathlib import Path

from glb import container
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


class Part:
    """Builds one mesh in game Y-up coords, stored as Blender (x, -z, y)."""

    def __init__(self, name, alpha=False, step=None):
        self.step = step
        self.name = name
        self.alpha = alpha
        self.verts = []
        self.faces = []
        self.uvs = []
        self.tints = []
        self.normals = {}
        self.sways = {}
        self.weld = {}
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
        if hasattr(part, "dip"):
            u, tv = part.dip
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
    # A parcel may reuse a local name (bed, pier, arcade) with a different scale.
    step = part.step or {'oak_leaf': .18, 'pine_leaf': .16, 'vigil': .139, 'stele': .184,
            'tower': .265, 'abbey': .225, 'arcade': .215, 'chalet': .25, 'pier': .235}.get(part.name)
    if step:
        cells = {}
        remap = []
        for v in mesh.vertices:
            tag = part.tags.get(v.index, 0)
            if tag in (11, 12):
                remap.append(v.index)
                continue
            # A taper may instead nominate a vertex along its own branch.
            if v.index in part.weld:
                target = part.weld[v.index]
                assert part.tags.get(target, 0) == tag
                remap.append(target)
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
    if part.step is None and part.name in ('rock_a', 'rock_b', 'bed', 'column', 'ruin', 'pier', 'arcade', 'altar'):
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
        'asset': {'version': '2.0', 'generator': 'signal-quarter.py' if name == 'quarter' else 'signal-grove.py'},
        'extensionsUsed': ['KHR_mesh_quantization'],
        'buffers': [{'byteLength': len(blob)}],
        'bufferViews': buffer_views,
        'accessors': accessors,
        'meshes': [{'primitives': primitives}],
        'extras': {'names': names},
    }

    glb = container(gltf, blob)
    gz = zlib.compress(glb, level=9, wbits=31)
    dest = Path('apps/signal/src/bin') / (name + '.bin')
    dest.write_bytes(gz)
    print(f'{name} parcel bytes: {len(gz)}')
