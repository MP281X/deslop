"""CC0. blender -b --factory-startup --python-exit-code 1 -P apps/signal/src/dev/blender/keepers.py"""
import gzip
import json
import random
import struct
import sys
from pathlib import Path

import bpy

HERE = Path(__file__).resolve().parent
sys.dont_write_bytecode = True
sys.path.insert(0, str(HERE))
import sentinel
import stalker

# Smooth cloth rows in the shared paint pass, with a different dye table for exposed stone and fur.
DYES = dict(ink=3, iron=12, slate=17, moss=11, lime=24, brass=13, water=30, bone=25, gold=9, fur=18)


def snorm(v):
    return [round(127 * n) for n in v]


def pack(module):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    module.sculpt()
    graph = bpy.context.evaluated_depsgraph_get()
    points, corners, strokes = [], [], []
    for obj in bpy.context.scene.objects:
        if obj.type != 'MESH':
            continue
        bone = obj['bone']
        shape = obj.evaluated_get(graph)
        mesh = shape.to_mesh()
        mesh.transform(shape.matrix_world)
        mesh.calc_loop_triangles()
        visited, edges = {}, {}
        for face in mesh.loop_triangles:
            dye = DYES[mesh.materials[face.material_index].name]
            for i in face.vertices:
                if (i, dye) not in visited:
                    v = mesh.vertices[i]
                    visited[i, dye] = len(points)
                    points.append(struct.pack('<3h3bBB', *(round(n * 2048) for n in v.co), *snorm(v.normal), bone, dye))
                corners.append(visited[i, dye])
            # Draw cuts in the sculpture, not the diagonals inside its faces.
            for edge in face.edge_keys:
                a, b = edge
                prior = edges.get(edge)
                if prior is None:
                    edges[edge] = (face.normal.copy(), dye)
                elif prior[0].dot(face.normal) < 0.53 or prior[1] != dye:
                    length = (mesh.vertices[a].co - mesh.vertices[b].co).length
                    if length > 0.068:
                        strokes.append(struct.pack('<HH6b', visited[a, dye], visited[b, dye],
                                                   *snorm(prior[0]), *snorm(face.normal)))
        shape.to_mesh_clear()
    # Broad, dry, dragged daubs. Reuse this little wash across the whole body.
    wash = bytearray([128] * (128 * 64))
    rng = random.Random(137)
    for _ in range(600):
        x, y = rng.randrange(128), rng.randrange(64)
        w, h = rng.randrange(3, 32), rng.randrange(1, 6)
        tone = rng.randrange(46, 218)
        for i in range(w):
            for j in range(h):
                if rng.random() < 0.82 - 0.4 * i / w:
                    wash[((y + j - i // 7) % 64) * 128 + (x + i) % 128] = tone
    data = b''.join(points) + struct.pack(f'<{len(corners)}H', *corners) + b''.join(strokes) + wash
    out = HERE.parents[1] / 'figure' / (module.__name__ + '.bin')
    out.write_bytes(gzip.compress(data, mtime=0))
    print(out.name, 'points', len(points), 'corners', len(corners), 'strokes', len(strokes), 'bytes', out.stat().st_size)
    return dict(corners=len(corners), points=len(points), strokes=len(strokes))


told = HERE.parents[1] / 'figure' / 'carvings.json'
counts = json.loads(told.read_text()) | {module.__name__: pack(module) for module in (sentinel, stalker)}
told.write_text(json.dumps(counts, indent="\t") + "\n")
