# The forge: hard things for wide/foes, made in Blender and carried into the street's pen and paint.
# Everything is written the way the game counts: x his left, y up, z ahead, metres. blender -b --factory-startup --python <boss>.py -- <out dir> [round]
import bpy, bmesh, json, math, random, os
from mathutils import Vector as V, Matrix, Euler
from mathutils.bvhtree import BVHTree
BONE, GREY, DARK, STEEL, RED, MASK, LINEN = 'bone', 'grey', 'dark', 'steel', 'red', 'mask', 'linen'
SHOW = dict(bone=(.80, .73, .62), grey=(.46, .42, .50), dark=(.055, .05, .075), steel=(.72, .73, .76), red=(.93, .13, .03), mask=(.92, .87, .77), linen=(.85, .8, .7))
rnd = random.Random(4)
def clamp(v, a=0., b=1.): return max(a, min(b, v))
def lerp(a, b, t): return a + (b - a) * t
def to_blender(p): return V((p[0], -p[2], p[1]))
bpy.ops.wm.read_factory_settings(use_empty=True)
def obj_of(bm, name='x'):
    me = bpy.data.meshes.new(name); bm.to_mesh(me); o = bpy.data.objects.new(name, me); bpy.context.scene.collection.objects.link(o); return o
def boolean(bm, cutters):
    """what is left of bm when the cutters are taken away"""
    if not cutters: return bm
    a = obj_of(bm); c = bmesh.new()
    for k in cutters:
        me = bpy.data.meshes.new('k'); k.to_mesh(me); c.from_mesh(me)
    b = obj_of(c); m = a.modifiers.new('b', 'BOOLEAN'); m.operation = 'DIFFERENCE'; m.object = b; m.solver = 'EXACT'; m.use_self = True
    d = bpy.context.evaluated_depsgraph_get(); me = bpy.data.meshes.new_from_object(a.evaluated_get(d)); out = bmesh.new(); out.from_mesh(me)
    for o in (a, b): bpy.data.objects.remove(o)
    bmesh.ops.remove_doubles(out, verts=out.verts, dist=.0004); return out
def solid(verts, faces):
    bm = bmesh.new(); L = [bm.verts.new(V(v)) for v in verts]
    for f in faces:
        try: bm.faces.new([L[i] for i in f])
        except ValueError: pass
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=.0004); bmesh.ops.recalc_face_normals(bm, faces=bm.faces); return bm
def loft(rings):
    n = len(rings[0]); v = [p for q in rings for p in q]; F = [[i * n + j, i * n + (j + 1) % n, i * n + n + (j + 1) % n, i * n + n + j] for i in range(len(rings) - 1) for j in range(n)]
    return solid(v, F + [list(range(n))[::-1], [(len(rings) - 1) * n + j for j in range(n)]])
def octo(y, w, d, c=.34, z=0, x=0):
    """a ring with cut corners, lying flat at height y"""
    return [(a * w + x, y, b * d + z) for a, b in [(1, 1 - c), (1 - c, 1), (-1 + c, 1), (-1, 1 - c), (-1, -1 + c), (-1 + c, -1), (1 - c, -1), (1, -1 + c)]]
def turn(rings, axis):
    """lay a standing loft along another axis: 'x' or 'z'"""
    return [[(p[1], p[0], p[2]) if axis == 'x' else (p[0], p[2], p[1]) for p in q] for q in rings]
def box(x, y, z, w, h, d, r=(0, 0, 0)):
    M = Euler(r).to_matrix(); return solid([tuple(M @ V((a * w / 2, b * h / 2, c * d / 2)) + V((x, y, z))) for a in (-1, 1) for b in (-1, 1) for c in (-1, 1)], [(0, 1, 3, 2), (4, 6, 7, 5), (0, 4, 5, 1), (2, 3, 7, 6), (0, 2, 6, 4), (1, 5, 7, 3)])
def prism(P, z0, z1):
    """a flat outline [(x, y)] pushed through from z0 to z1"""
    n = len(P); return solid([(x, y, z0) for x, y in P] + [(x, y, z1) for x, y in P], [list(range(n))] + [list(range(n, 2 * n))] + [[i, (i + 1) % n, n + (i + 1) % n, n + i] for i in range(n)])
def rod(a, b, r, n=6):
    a, b = V(a), V(b); d = (b - a).normalized(); x = d.orthogonal().normalized(); y = d.cross(x); return loft([[tuple(c + (x * math.cos(i / n * math.tau) + y * math.sin(i / n * math.tau)) * r) for i in range(n)] for c in (a, b)])
def place(bm, M): bm.transform(M); bmesh.ops.recalc_face_normals(bm, faces=bm.faces); return bm
class Part:
    def __init__(s, name): s.name = name; s.L = []; s.pieces = []
    def add(s, bm, paint=BONE, cuts=(), chamfer=.012, chips=0, pen=1., soft=22, tint=1., deep=1.): s.pieces.append(dict(bm=bm, paint=paint, cuts=list(cuts), c=chamfer, chips=chips, pen=pen, soft=soft, tint=tint, deep=deep)); return s
def chip(bm, n, c, deep):
    """small bites out of sharp edges, where a hard thing has been knocked"""
    E = [e for e in bm.edges if len(e.link_faces) == 2 and e.is_convex and e.calc_face_angle(0) > .6 and e.calc_length() > c * 5]
    if not E or not n: return bm
    K = []
    for _ in range(n):
        e = rnd.choices(E, [q.calc_length() for q in E])[0]; t = rnd.uniform(.12, .88); p = e.verts[0].co.lerp(e.verts[1].co, t); o = (e.link_faces[0].normal + e.link_faces[1].normal).normalized(); s = c * rnd.uniform(1.6, 4.2) * deep; k = box(0, 0, 0, s * rnd.uniform(1, 2.2), s, s * rnd.uniform(1, 1.6), (rnd.uniform(0, 3), rnd.uniform(0, 3), rnd.uniform(0, 3))); K.append(place(k, Matrix.Translation(p + o * s * .34)))
    return boolean(bm, K)
def uv(paint, p, n, k):
    """where on the hero's own sheet this corner takes its paint from (look/paint.js, gear 3), in its metres"""
    a = p.z if abs(n.x) > .6 else p.x; b = p.z if abs(n.y) > .7 else p.y; a *= k; b *= k
    if paint == BONE: return 2.1 + clamp(a, -.28, .28), .62 - clamp(b, -.55, .60)
    if paint == GREY: return .9 + clamp(a, -.85, .85), .65 - clamp(b, -.62, .62)
    if paint == MASK: return 2.1 + clamp(p.x * .62, -.28, .28), 1.6 - clamp(p.y * .62, -.28, .28)
    if paint == STEEL: return 1.5 + clamp(p.x + p.z * .2, -.28, .28), 2.32 - ((p.y * .3) % .36)
    if paint in (RED, LINEN): return .9 + clamp(a, -.85, .85), 1.6 - clamp(b, -.28, .28)
    return .9 + clamp(a, -.28, .28), 2.15 - clamp(b, -.23, .23)
TINT = dict(bone=(1, 1, 1), grey=(1, 1, 1), mask=(1, 1, 1), steel=(1, 1, 1), dark=(.42, .40, .50), red=(1.0, .27, .09), linen=(.93, .87, .77))
def finish(part, scale=1.):
    """bites, pen lines, worn edges, shade in the corners. Answers what the game loads"""
    T, L = [], []
    for q in part.pieces:
        bm = boolean(q['bm'], q['cuts']); bmesh.ops.dissolve_limit(bm, angle_limit=.03, verts=bm.verts, edges=bm.edges); bmesh.ops.recalc_face_normals(bm, faces=bm.faces); bm.normal_update()
        if q['chips']: bm = chip(bm, q['chips'], q['c'], q['deep']); bmesh.ops.dissolve_limit(bm, angle_limit=.03, verts=bm.verts, edges=bm.edges); bmesh.ops.recalc_face_normals(bm, faces=bm.faces); bm.normal_update()
        sharp = []
        for e in bm.edges:
            if len(e.link_faces) != 2: continue
            a = math.degrees(e.calc_face_angle(0)); n1, n2 = e.link_faces[0].normal, e.link_faces[1].normal
            if a > q['soft'] and e.is_convex: sharp.append(e)
            if a < 4 or q['pen'] <= 0: continue
            o = (n1 + n2).normalized() * q['c'] * (.5 if e.is_convex else -.1); A, B = e.verts[0].co - o, e.verts[1].co - o; tiny = clamp((B - A).length / .06, .35, 1); L.append([*A, *B, *n1, *n2, round(rnd.uniform(0, 40), 1), (1 if a > q['soft'] else -1) * q['pen'] * tiny])
        old = set()
        if sharp and q['c'] > 0:
            r = bmesh.ops.bevel(bm, geom=sharp, offset=q['c'], segments=1, affect='EDGES', profile=.5, clamp_overlap=True); old = {f for f in r['faces'] if f.is_valid}
        for f in bm.faces: f.tag = f in old
        bmesh.ops.triangulate(bm, faces=bm.faces); bm.normal_update()
        for f in bm.faces:
            if f.calc_area() < 1e-8: continue
            T.append((q, [v.co.copy() for v in f.verts], f.normal.copy(), 1 if f.tag else 0))
    P = [p for t in T for p in t[1]]; tree = BVHTree.FromPolygons(P, [(i, i + 1, i + 2) for i in range(0, len(P), 3)]); dirs = []
    for i in range(40): y = 1 - (i + .5) / 40; r = math.sqrt(1 - y * y); a = i * 2.39996; dirs.append(V((math.cos(a) * r, math.sin(a) * r, y)))
    size = max(max(abs(c) for c in p) for p in P); out = dict(p=[], n=[], u=[], t=[], e=[], l=[])
    for q, C, n, worn in T:
        m = (C[0] + C[1] + C[2]) / 3; x = n.orthogonal().normalized(); y = n.cross(x); out['n'] += [round(v, 3) for v in n]; out['e'].append(worn)
        for p in C:
            s = p.lerp(m, .12) + n * .003; hid = 0
            for d in dirs:
                w = x * d.x + y * d.y + n * d.z; h = tree.ray_cast(s, w, size * .7)
                if h[0] is not None: hid += d.z * (1 - h[3] / (size * .7)) ** 1.5
            k = (1 - clamp(hid / 20 * 1.15, 0, .62)) * q['tint']; u = uv(q['paint'], p, n, 1 / scale); c = TINT[q['paint']]
            out['p'] += [round(v, 4) for v in p]; out['u'] += [round(v, 3) for v in u]; out['t'] += [round(c[0] * k, 3), round(c[1] * k * .985, 3), round(c[2] * min(1.2, k * 1.02 + .0), 3)]
    out['l'] = [[round(v, 4) for v in l] for l in L]; part.data = out; part.tris = len(T); return out
# ---- looking at it
def mat(name, col, ao=False):
    m = bpy.data.materials.get(name)
    if m: return m
    m = bpy.data.materials.new(name); m.use_nodes = True; b = m.node_tree.nodes['Principled BSDF']; b.inputs['Roughness'].default_value = .9; b.inputs['Base Color'].default_value = (*col, 1); return m
def show(part, M):
    """the finished part at a place, with its pen lines as thin black rods"""
    d = part.data; me = bpy.data.meshes.new(part.name); P = d['p']; n = len(P) // 3; W = [to_blender(M @ V(P[i * 3:i * 3 + 3])) for i in range(n)]; me.from_pydata(W, [], [(i, i + 1, i + 2) for i in range(0, n, 3)]); o = bpy.data.objects.new(part.name, me); bpy.context.scene.collection.objects.link(o)
    col = me.color_attributes.new('c', 'FLOAT_COLOR', 'CORNER')
    for i in range(n): c = d['t'][i * 3:i * 3 + 3]; col.data[i].color = (*[x ** 1.6 * y for x, y in zip(c, (.78, .72, .62))], 1)
    m = bpy.data.materials.get('painted')
    if not m: m = bpy.data.materials.new('painted'); m.use_nodes = True; N = m.node_tree; a = N.nodes.new('ShaderNodeVertexColor'); a.layer_name = 'c'; N.links.new(a.outputs['Color'], N.nodes['Principled BSDF'].inputs['Base Color']); N.nodes['Principled BSDF'].inputs['Roughness'].default_value = .95
    me.materials.append(m); lines([(M @ V(l[:3]), M @ V(l[3:6]), abs(l[13]) * .0065) for l in d['l'] if l[13] > 0])
def lines(L):
    cu = bpy.data.curves.new('pen', 'CURVE'); cu.dimensions = '3D'; cu.bevel_depth = 1; cu.bevel_resolution = 0
    for a, b, w in L:
        s = cu.splines.new('POLY'); s.points.add(1)
        for q, p in zip(s.points, (a, b)): q.co = (*to_blender(p), 1); q.radius = w
    o = bpy.data.objects.new('pen', cu); bpy.context.scene.collection.objects.link(o); cu.materials.append(mat('ink', (.01, .008, .015)))
def sheet(rows, paint, wrap=False, back=None):
    """a stiff cloth, only to look at: in the game it hangs and moves"""
    n = len(rows[0]); v = [to_blender(p) for q in rows for p in q]; F = [(i * n + j, i * n + (j + 1) % n, (i + 1) * n + (j + 1) % n, (i + 1) * n + j) for i in range(len(rows) - 1) for j in range(n if wrap else n - 1)]; me = bpy.data.meshes.new('cloth'); me.from_pydata(v, [], F); o = bpy.data.objects.new('cloth', me); bpy.context.scene.collection.objects.link(o); me.materials.append(mat('c' + paint, SHOW[paint])); lines([(V(rows[i][j]), V(rows[i + 1][j]), .004) for i in range(len(rows) - 1) for j in range(n)] + [(V(q[j]), V(q[(j + 1) % n]), .007) for q in (rows[0], rows[-1]) for j in range(n if wrap else n - 1)])
def limb(P, r, n=6):
    P = [V(p) for p in P]; R = []
    for i, p in enumerate(P): d = ((P[min(i + 1, len(P) - 1)]) - P[max(0, i - 1)]).normalized(); x = V((1, .1, 0)).cross(d).normalized(); y = d.cross(x); R.append([tuple(p + (x * math.cos((j + .5) / n * math.tau) + y * math.sin((j + .5) / n * math.tau)) * r[i]) for j in range(n)])
    sheet(R, DARK, True)
def hold(o, z, up=(0, 1, 0)):
    """a place: at o, its z looking along z"""
    z = V(z).normalized(); x = V(up).cross(z).normalized(); y = z.cross(x); return Matrix(((x.x, y.x, z.x, o[0]), (x.y, y.y, z.y, o[1]), (x.z, y.z, z.z, o[2]), (0, 0, 0, 1)))
def along(o, y, front=(0, 0, 1)):
    """a place: at o, its y looking along y"""
    y = V(y).normalized(); x = y.cross(V(front)).normalized(); z = x.cross(y); return Matrix(((x.x, y.x, z.x, o[0]), (x.y, y.y, z.y, o[1]), (x.z, y.z, z.z, o[2]), (0, 0, 0, 1)))
def pictures(path, views, mid=(0, 1.8, 0), tall=4.2, size=(460, 620)):
    """from several sides at once, in one strip"""
    S = bpy.context.scene; S.render.engine = 'CYCLES'; S.cycles.samples = 24; S.cycles.use_denoising = False; S.cycles.device = 'CPU'; S.render.threads_mode = 'FIXED'; S.render.threads = 5; S.render.resolution_x, S.render.resolution_y = size; S.view_settings.view_transform = 'Standard'; w = bpy.data.worlds.new('w'); w.use_nodes = True; w.node_tree.nodes['Background'].inputs[0].default_value = (.62, .55, .62, 1); w.node_tree.nodes['Background'].inputs[1].default_value = .75; S.world = w
    l = bpy.data.lights.new('sun', 'SUN'); l.energy = 3.2; l.angle = .01; l.color = (1, .93, .8); lo = bpy.data.objects.new('sun', l); lo.rotation_euler = Euler((math.radians(48), 0, math.radians(-38))); S.collection.objects.link(lo); me = bpy.data.meshes.new('floor'); me.from_pydata([(-9, -9, 0), (9, -9, 0), (9, 9, 0), (-9, 9, 0)], [], [(0, 1, 2, 3)]); f = bpy.data.objects.new('floor', me); me.materials.append(mat('floor', (.62, .55, .45))); S.collection.objects.link(f)
    cam = bpy.data.cameras.new('c'); cam.type = 'PERSP'; cam.lens = 60; co = bpy.data.objects.new('c', cam); S.collection.objects.link(co); S.camera = co; files = []
    for i, v in enumerate(views):
        a, h = v[0], v[1]; m, t = (v[2], v[3]) if len(v) > 2 else (mid, tall); d = t * 60 / 36 * (size[1] / max(size)) * 1.03; p = V((m[0] + math.sin(a) * math.cos(h) * d, m[1] + math.sin(h) * d, m[2] + math.cos(a) * math.cos(h) * d)); co.location = to_blender(p); co.rotation_euler = (to_blender(m) - co.location).to_track_quat('-Z', 'Y').to_euler(); S.render.filepath = f'{path}-{i}.png'; bpy.ops.render.render(write_still=True); files.append(S.render.filepath)
    return files
# ---- hands of blocks: y along the knuckles, z the way they point
def finger(p, pts, w, h, paint=BONE):
    """square blocks from joint to joint, a hair of dark between them"""
    for a, b in zip(pts, pts[1:]): a, b = V(a), V(b); d = b - a; l = d.length; p.add(place(loft([[(x * w * k, y * h * k, z) for x, y in ((1, 1), (-1, 1), (-1, -1), (1, -1))] for z, k in ((.004, .92), (l - .005, .88))]), hold(a, d)), paint, chamfer=.008, pen=.62, soft=40)
def fist(p, s=1):
    p.add(loft([[(x + .0, y, z) for x, z in ((.062, -.075), (.078, -.03), (.072, .05), (.035, .062), (.02, -.075))] for y in (-.098, .098)]), BONE, chamfer=.010, chips=2, pen=.9)
    for i in range(4): y = .072 - i * .048; k = (.95, 1.04, 1, .88)[i]; finger(p, [(.062, y, .048), (.022, y, .098 * k), (-.048, y, .070 * k), (-.052, y, .008), (-.008, y, -.024)], .0225, .023)
    finger(p, [(.045, .085, -.035), (-.015, .108, .005), (-.055, .098, .055)], .027, .025)
    p.add(place(loft([octo(-.03, .05, .045, .4), octo(.05, .058, .052, .4)]), Matrix.Translation((.045, 0, -.115)) @ Euler((math.pi / 2, 0, 0)).to_matrix().to_4x4()), DARK, chamfer=0, pen=.5)
import struct
def save(path, parts):
    """one small file: a line of JSON (what is where), then the numbers. foes/kit.js reads it"""
    H, B = {}, b''
    for k, q in parts.items():
        d = q.data; n = len(d['e']); at = len(B); B += struct.pack(f'<{len(d["l"]) * 14}f', *[v for l in d['l'] for v in l]) + struct.pack(f'<{n * 9}h', *[int(round(v * 8000)) for v in d['p']]) + struct.pack(f'<{n * 6}h', *[int(round(v * 8000)) for v in d['u']]) + struct.pack(f'<{n * 3}b', *[int(round(v * 127)) for v in d['n']]) + struct.pack(f'<{n * 9}B', *[int(clamp(v * 200, 0, 255)) for v in d['t']]) + struct.pack(f'<{n}B', *d['e']); B += b'\0' * (-len(B) % 4); H[k] = [at, n, len(d['l'])]
    h = json.dumps(H, separators=(',', ':')).encode(); h += b' ' * (-(len(h) + 4) % 4); open(path, 'wb').write(struct.pack('<I', len(h)) + h + B); print('saved', path, (len(h) + len(B)) // 1024, 'KB')
