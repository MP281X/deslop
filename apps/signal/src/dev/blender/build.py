"""Run inside Blender; see apps/signal/README.md."""
from array import array
import json
from math import pi
from pathlib import Path
import random
import runpy
import struct
import sys
import tempfile
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo

import bmesh
import bpy
from mathutils import Vector, noise

context = bpy.context
ops = bpy.ops
scene = context.scene
LIMIT = 1_000_000


def clay(name, rgb):
    material = bpy.data.materials.new(name)
    material.use_nodes = True
    shader = material.node_tree.nodes["Principled BSDF"]
    shader.inputs["Base Color"].default_value = (*rgb, 1)
    shader.inputs["Roughness"].default_value = 0.78
    return material


def bevel(obj, width):
    cut = obj.modifiers.new("Worn edges", "BEVEL")
    cut.width = width
    cut.segments = 2
    cut.harden_normals = True


def sculpt(material, points, faces, lip=0):
    mesh = bpy.data.meshes.new(material.name)
    mesh.from_pydata(points, [], faces)
    mesh.materials.append(material)
    obj = bpy.data.objects.new(material.name, mesh)
    scene.collection.objects.link(obj)
    if lip:
        bevel(obj, lip)
    return obj


def check(ok, message):
    if not ok:
        raise ValueError(message)


def snapshot():
    # Keep the animated source in glTF; the town format carries a static pose.
    meshes = [obj for obj in scene.objects if obj.type == "MESH" and obj.visible_get() and not obj.hide_render]
    check(meshes, "Recipe produced no meshes")
    ops.object.select_all(action="DESELECT")
    for obj in meshes:
        obj.select_set(True)
    context.view_layer.objects.active = meshes[0]
    ops.object.convert(target="MESH")
    ops.object.parent_clear(type="CLEAR_KEEP_TRANSFORM")
    for part in context.selected_objects:
        if part.matrix_world.is_negative:
            part.data.flip_normals()
    if len(meshes) > 1:
        ops.object.join()
    obj = context.object
    ops.object.transform_apply(location=True, rotation=True, scale=True)
    obj.animation_data_clear()
    for other in list(scene.objects):
        if other != obj:
            bpy.data.objects.remove(other, do_unlink=True)
    return obj


def inspect(mesh):
    check(not mesh.validate(), "Invalid mesh data")
    bm = bmesh.new()
    bm.from_mesh(mesh)
    check(bm.faces and all(v.is_manifold for v in bm.verts)
          and all(e.is_contiguous for e in bm.edges), "Open or non-manifold mesh / inconsistent winding")
    check(all(f.calc_area() > 1e-12 for f in bm.faces), "Degenerate face")
    # A large pedestal must not disguise a smaller inside-out shell.
    for face in bm.faces:
        if face.tag:
            continue
        shell = [face]
        face.tag = True
        for current in shell:
            for edge in current.edges:
                for neighbor in edge.link_faces:
                    if not neighbor.tag:
                        neighbor.tag = True
                        shell.append(neighbor)
        check(sum(f.calc_area() * f.normal.dot(f.verts[0].co) for f in shell) > 0,
              "Inverted shell")
    bm.free()
    mesh.calc_loop_triangles()
    count = len(mesh.loop_triangles)
    check(count <= 12000, f"{count} triangles exceeds 12000")
    bounds = [(min(axis), max(axis)) for axis in zip(*(v.co for v in mesh.vertices))]
    check(abs(bounds[2][0]) < .001 and all(lo <= 0 <= hi for lo, hi in bounds[:2]),
          f"Place the pivot at ground origin; bounds {bounds}")
    print(mesh.name, count, "triangles; XYZ metres", [round(hi-lo, 3) for lo, hi in bounds])
    return count


def unwrap(mesh):
    # Keep authored UVs for the material. Bake into a separate packed atlas.
    atlas = mesh.uv_layers.new(name="Signal", do_init=False)
    mesh.uv_layers.active = atlas
    ops.object.mode_set(mode="EDIT")
    ops.mesh.select_all(action="SELECT")
    ops.uv.smart_project(angle_limit=pi/3, island_margin=.004, margin_method="FRACTION", scale_to_bounds=True)
    ops.uv.select_all(action="DESELECT")
    ops.uv.select_overlap()
    ops.object.mode_set(mode="OBJECT")
    check(not any(p.select for p in mesh.uv_layers.active.data), "Overlapping UV islands")
    check_uv(mesh)


def check_uv(mesh):
    uv = mesh.uv_layers.active.data
    coverage = 0
    for tri in mesh.loop_triangles:
        a, b, c = [uv[i].uv for i in tri.loops]
        area = abs((b-a).cross(c-a)) / 2
        check(area > 1e-13, "Collapsed UV triangle")
        coverage += area
    check(all(-1e-5 <= x <= 1.00001 for p in uv for x in p.uv), "UV outside atlas")
    check(.1 < coverage <= 1.0001, f"UV coverage {coverage:.1%}")
    print(f"UV coverage {coverage:.1%}")


def form(mesh, file):
    # Parcel sections consumed by formsOf in src/stretch/town.ts.
    vertices, indices = {}, array("H")
    normals = mesh.corner_normals
    uv = mesh.uv_layers.active.data
    for tri in mesh.loop_triangles:
        for i in tri.loops:
            x, y, z = mesh.vertices[mesh.loops[i].vertex_index].co
            a, b, c = normals[i].vector
            u, v = uv[i].uv
            key = (x, z, -y, a, c, -b, u, 1-v)
            indices.append(vertices.setdefault(key, len(vertices)))
    section(file, array("f", (x for v in vertices for x in v)))
    section(file, indices)
    section(file, b"")


def section(file, data):
    raw = bytes(data)
    file.write(struct.pack("<Q", len(raw)))
    file.write(raw)
    file.write(bytes(-len(raw) % 8))


def bake(mesh, folder, pixels):
    # Kit models share their original materials. Keep bake targets and
    # metallic overrides out of the next model's glTF and lit views.
    for i, original in enumerate(mesh.materials):
        material = original.copy()
        mesh.materials[i] = material
        # A metallic shader has no diffuse lobe.
        tree = material.node_tree
        for node in tree.nodes:
            if node.type == "BSDF_PRINCIPLED":
                metal = node.inputs["Metallic"]
                for link in list(metal.links):
                    tree.links.remove(link)
                metal.default_value = 0
    bm = bmesh.new()
    bm.from_mesh(mesh)
    colors = mesh.color_attributes.new("Brush", "FLOAT_COLOR", "POINT")
    for v in bm.verts:
        bend = max((e.calc_face_angle_signed() for e in v.link_edges), key=abs) / pi
        wear = max(0, bend) * (1 + noise.noise(v.co * 13))
        colors.data[v.index].color = (min(1, wear * 3), .5 + bend / 2, min(1, abs(bend)*2), 1)
    bm.free()
    brush = clay("Brush", (0, 0, 0))
    tree = brush.node_tree
    attribute = tree.nodes.new("ShaderNodeVertexColor")
    attribute.layer_name = colors.name
    emission = tree.nodes.new("ShaderNodeEmission")
    tree.links.new(attribute.outputs[0], emission.inputs[0])
    tree.links.new(emission.outputs[0], tree.nodes["Material Output"].inputs[0])
    for name, kind in [("paint", "DIFFUSE"), ("ao", "AO"), ("brush", "EMIT")]:
        if name == "brush":
            mesh.materials.clear()
            mesh.materials.append(brush)
        image = bpy.data.images.new(name, pixels, pixels, alpha=False, is_data=name != "paint")
        for material in set(mesh.materials):
            nodes = material.node_tree.nodes
            target = nodes.new("ShaderNodeTexImage")
            target.image = image
            nodes.active = target
        ops.object.bake(type=kind, uv_layer=mesh.uv_layers.active.name,
                        pass_filter={"COLOR"} if kind == "DIFFUSE" else set(), margin=2)
        image.filepath_raw = str(folder / (name + ".png"))
        image.save()


def sheet(obj, low, folder):
    wire = clay("Topology", (.48, .63, .63))
    tree = wire.node_tree
    lines = tree.nodes.new("ShaderNodeWireframe")
    lines.use_pixel_size = True
    lines.inputs[0].default_value = .7
    mix = tree.nodes.new("ShaderNodeMixRGB")
    mix.inputs[1].default_value = (.58, .76, .74, 1)
    mix.inputs[2].default_value = (.005, .008, .015, 1)
    tree.links.new(lines.outputs[0], mix.inputs[0])
    tree.links.new(mix.outputs[0], tree.nodes["Principled BSDF"].inputs[0])
    width = max(obj.dimensions.length, obj.dimensions.x * 1.15, 2.1 - obj.dimensions.z)
    center = sum((Vector(v) for v in obj.bound_box), Vector()) / 8
    for i, angle in enumerate([20, 110, 200, 290, 0, 0]):
        tile = bpy.data.objects.new("View", low if i == 5 else obj.data)
        scene.collection.objects.link(tile)
        if i >= 4:
            for slot in tile.material_slots:
                slot.link = "OBJECT"
                slot.material = wire
        tile.rotation_mode = "ZXY"
        tile.rotation_euler = (0 if i >= 4 else .28, 0, angle*pi/180)
        tile.location = Vector(((i % 3 - 1)*width, 0, (.5 - i//3)*width)) - tile.rotation_euler.to_matrix() @ center
    # Alternating 10 cm bars start at ground level in the full mesh panel.
    bars = [clay("Chalk", (.9, .8, .6)), clay("Ochre", (.8, .13, .02))]
    for i in range(10):
        ops.mesh.primitive_cube_add(size=1, location=(-obj.dimensions.x/2 - width*.04, 0, -.5*width-center.z+.05+i*.1))
        context.object.dimensions = (width*.018, .02, .1)
        context.object.data.materials.append(bars[i % 2])
    obj.hide_render = True
    ops.object.camera_add(location=(0, -width*3, 0), rotation=(pi/2, 0, 0))
    camera = scene.camera = context.object
    camera.data.type = "ORTHO"
    camera.data.ortho_scale = width*3
    camera.data.clip_end = width*6
    ops.object.light_add(type="SUN", rotation=(.7, -.6, 0))
    context.object.data.energy = 4
    context.object.data.color = (1, .82, .62)
    scene.world.use_nodes = True
    scene.world.node_tree.nodes["Background"].inputs[0].default_value = (.085, .075, .14, 1)
    scene.render.resolution_x = 1200
    scene.render.resolution_y = 800
    scene.render.resolution_percentage = 100
    scene.render.filepath = str(folder / "sheet.png")
    ops.render.render(write_still=True)


def distance_mesh(obj, count, kit_asset):
    # Kit recipes mark whole relief shells, keeping their supporting surfaces
    # (and the exact same UVs and contact points) at distance.
    if kit_asset:
        low = obj.data.copy()
        bm = bmesh.new()
        bm.from_mesh(low)
        layer = bm.verts.layers.int.get("detail")
        check(layer, "Mark relief shells for the kit distance mesh")
        bmesh.ops.delete(bm, geom=[v for v in bm.verts if v[layer]], context="VERTS")
        bm.to_mesh(low)
        bm.free()
        check(inspect(low) < count, "No triangle reduction")
        check_uv(low)
        return low
    # Small closed shells can collapse before reaching the target ratio.
    decimate = obj.modifiers.new("Distance", "DECIMATE")
    for ratio in (.45, .7, .9):
        decimate.ratio = ratio
        low = bpy.data.meshes.new_from_object(obj.evaluated_get(context.evaluated_depsgraph_get()))
        try:
            check(inspect(low) < count, "No triangle reduction")
            check_uv(low)
        except ValueError as error:
            print(f"Skipping LOD at {ratio}: {error}")
            bpy.data.meshes.remove(low)
            continue
        obj.modifiers.remove(decimate)
        return low
    obj.modifiers.remove(decimate)
    return None


def reset():
    ops.object.select_all(action="SELECT")
    ops.object.delete()
    random.seed(17)
    noise.seed_set(17)


def build(folder, anchors=None, pixels=384):
    scene.frame_set(scene.frame_start)
    glb = folder / "source.glb"
    ops.export_scene.gltf(filepath=str(glb), export_yup=True, export_apply=True,
                          use_visible=True, use_renderable=True)
    obj = snapshot()
    mesh = obj.data
    count = inspect(mesh)
    if not mesh.materials:
        mesh.materials.append(clay("Stone", (.5, .5, .5)))
    for i, material in enumerate(mesh.materials):
        if not material:
            mesh.materials[i] = clay("Stone", (.5, .5, .5))
        elif not material.use_nodes:
            mesh.materials[i] = clay(material.name, material.diffuse_color[:3])
    unwrap(mesh)
    low = distance_mesh(obj, count, anchors is not None)
    if anchors is not None:
        # Measure the evaluated mesh, not a nominal pad or an unapplied transform.
        axes = list(zip(*((v.co.x, v.co.z, -v.co.y) for v in mesh.vertices)))
        anchors["bounds"] = [[bound(axis) for axis in axes] for bound in (min, max)]
        (folder / "anchors.json").write_text(json.dumps(anchors, separators=(",", ":")) + "\n")
    pack = folder / "town.bin"
    with pack.open("wb") as file:
        section(file, array("I", [1, 2 if low else 1]))
        section(file, array("I", [0, 0, 0] + ([0, 1, 96] if low else [])))
        section(file, array("I", [0, 0] if low else [0]))
        form(mesh, file)
        if low:
            form(low, file)
    scene.render.engine = "CYCLES"
    scene.cycles.samples = 48
    scene.cycles.use_denoising = False
    scene.cycles.max_bounces = 2
    sheet(obj, low or mesh, folder)
    for other in list(scene.objects):
        if other != obj:
            bpy.data.objects.remove(other, do_unlink=True)
    obj.hide_render = False
    context.view_layer.objects.active = obj
    obj.select_set(True)
    bake(mesh, folder, pixels)
    size = sum(p.stat().st_size for p in folder.iterdir() if p != glb and p.name != "sheet.png")
    print(f"Town + maps: {size} bytes; glTF: {glb.stat().st_size} bytes")
    check(max(size, glb.stat().st_size) < LIMIT, "Over 1 MB")


def kit(folder, assets):
    archive = folder / "kit.zip"
    with ZipFile(archive, "w") as pack:
        for name, make in assets.items():
            reset()
            print(f"Building {name}", flush=True)
            target = folder / name
            target.mkdir()
            anchors, pixels = make()
            build(target, anchors, pixels)
            for part in sorted(target.iterdir()):
                if part.name not in ("source.glb", "sheet.png"):
                    pack.writestr(ZipInfo(f"{name}/{part.name}"), part.read_bytes(), ZIP_DEFLATED, 9)
    print(folder.parent.name, archive.stat().st_size, "packed bytes")
    check(archive.stat().st_size < LIMIT, "Kit over 1 MB")


args = sys.argv[sys.argv.index("--") + 1:]
recipe = Path(args[0]).resolve()
output = Path(".scratch/signal") / recipe.stem
reset()
kits = runpy.run_path(str(recipe), init_globals=dict(clay=clay, sculpt=sculpt, bevel=bevel),
                      run_name="__main__").get("kits")
places = {name: kits[name] for name in args[1:]} if kits and args[1:] else kits
for name, assets in (places or {"": None}).items():
    dest = output / name
    dest.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=dest.resolve()) as tmp:
        if assets:
            kit(Path(tmp), assets)
        else:
            build(Path(tmp))
        for path in Path(tmp).rglob("*"):
            if path.is_file():
                target = dest / path.relative_to(tmp)
                target.parent.mkdir(exist_ok=True)
                path.replace(target)
    print(dest)
