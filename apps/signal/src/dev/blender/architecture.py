"""Procedural architectural kit for Signal's Sketchbook highlands.

All 8 pieces are authored in true metric Y-up coordinates (metres), baked for
Cycles AO in metric space, and normalized on pack via `part.norm_scale = (W, H, D)`
so local vertices map to x,z in [-0.5, 0.5] and y in [0, 1] (base at y = 0).

Material tags (stored in vertex `p.w`, consumed by `propPaint` in highlands.wgsl):
  1, 2, 3  Varied warm weathered limestone ashlar blocks
  4        Moss-touched limestone base / weathered ledges
  6        Dark weathered timber beams, doors, shutters, roof framing
  7        Lighter warm cedar trim, mullions, gable boarding
  9        3D folded ivy foliage leaves
  12       Bright vermilion cloth wraps, banners & wind-swaying ribbons
  14       Hammered bronze / wrought iron stanchions & hardware
  16       Deep recessed interior / unlit firebox charcoal
  20       Muted steep shingled roof (seeded variant + hand-inked courses + snow)
  21       Weathered warm lime plaster infill panels (chalet half-timber)
  22       Window panes (dark twilight glass unlit -> glowing warm amber on lit)
  23       Lantern brazier flame & ember core (charcoal unlit -> glowing amber + bloom on lit)
  24       Carved 3D shrine rune diamonds & spirals (deep stone groove unlit -> radiant rune on lit)
"""
import random
from math import cos, pi, sin, sqrt, tau

from mathutils import Vector

UP = Vector((0.0, 1.0, 0.0))


# ---------------------------------------------------------------------------
# Core beveled masonry & craft primitives (metric Y-up coordinates)
# ---------------------------------------------------------------------------

def _rot_y(v, yaw):
    if abs(yaw) < 1e-6:
        return v
    c, s = cos(yaw), sin(yaw)
    return Vector((c * v.x + s * v.z, v.y, -s * v.x + c * v.z))


def _poly(part, pts, tag, normal=None, tint=1.0, sway=0.0, uv_scale=0.5):
    """Add a convex polygon with explicit outward normal and clean world-like UVs."""
    if len(pts) < 3:
        return
    p0, p1, p2 = pts[0], pts[1], pts[2]
    calc = (p1 - p0).cross(p2 - p0)
    if calc.length < 1e-8:
        return
    calc.normalize()
    if normal is not None:
        n = Vector(normal).normalized()
        if calc.dot(n) < 0.0:
            pts = list(reversed(pts))
            if isinstance(sway, (list, tuple)):
                sway = list(reversed(sway))
    else:
        n = calc
    # Planar projection UVs along dominant face axes
    ax, ay, az = abs(n.x), abs(n.y), abs(n.z)
    idxs = []
    for idx_p, p in enumerate(pts):
        if ay >= ax and ay >= az:
            u, v = p.x * uv_scale, p.z * uv_scale
        elif ax >= az:
            u, v = p.z * uv_scale, p.y * uv_scale
        else:
            u, v = p.x * uv_scale, p.y * uv_scale
        u = u % 1.0
        v = v % 1.0
        sw = sway[idx_p] if isinstance(sway, (list, tuple)) else sway
        idxs.append(part.add_vert(p, 1, u, v, tint=tint, sway=sw, tag=tag, normal=n))
    for k in range(1, len(idxs) - 1):
        part.faces.append((idxs[0], idxs[k], idxs[k + 1]))


def chamfer_box(
    part,
    cx,
    cy,
    cz,
    sx,
    sy,
    sz,
    tag,
    bevel=0.035,
    rng=None,
    jitter=0.0,
    yaw=0.0,
    tint=0.92,
    skip=(),
    taper_top=1.0,
):
    """Analytic chamfered ashlar block / timber beam with crisp per-face normals.

    Generates the 6 main faces + 12 beveled edge strips (skipped when adjacent
    faces are both culled) with optional organic chiseled corner wobble.
    """
    hx, hy, hz = sx * 0.5, sy * 0.5, sz * 0.5
    b = min(bevel, hx * 0.42, hy * 0.42, hz * 0.42)
    skip_set = set(skip)
    center = Vector((cx, cy, cz))

    # Optional subtle per-corner organic hand-chiseled variation
    corner_jit = {}
    if rng is not None and jitter > 0.0:
        for sx_i in (-1, 1):
            for sy_i in (-1, 1):
                for sz_i in (-1, 1):
                    corner_jit[(sx_i, sy_i, sz_i)] = Vector((
                        rng.uniform(-jitter, jitter),
                        rng.uniform(-jitter * 0.6, jitter * 0.6),
                        rng.uniform(-jitter, jitter),
                    ))

    def pt(x, y, z, key):
        scale_xz = taper_top if y > 0.0 else 1.0
        v = Vector((x * scale_xz, y, z * scale_xz))
        if key in corner_jit:
            v = v + corner_jit[key]
        return center + _rot_y(v, yaw)

    ix, iy, iz = hx - b, hy - b, hz - b

    # 6 main recessed-by-bevel faces (inset on their 2 tangent axes by b)
    # Each entry: name, outward_dir, 4 corners as (x, y, z, corner_key) in CCW order
    main_faces = {
        '+x': (
            Vector((1, 0, 0)),
            [
                (hx, -iy, iz, (1, -1, 1)),
                (hx, -iy, -iz, (1, -1, -1)),
                (hx, iy, -iz, (1, 1, -1)),
                (hx, iy, iz, (1, 1, 1)),
            ],
        ),
        '-x': (
            Vector((-1, 0, 0)),
            [
                (-hx, -iy, -iz, (-1, -1, -1)),
                (-hx, -iy, iz, (-1, -1, 1)),
                (-hx, iy, iz, (-1, 1, 1)),
                (-hx, iy, -iz, (-1, 1, -1)),
            ],
        ),
        '+y': (
            Vector((0, 1, 0)),
            [
                (-ix, hy, iz, (-1, 1, 1)),
                (ix, hy, iz, (1, 1, 1)),
                (ix, hy, -iz, (1, 1, -1)),
                (-ix, hy, -iz, (-1, 1, -1)),
            ],
        ),
        '-y': (
            Vector((0, -1, 0)),
            [
                (-ix, -hy, -iz, (-1, -1, -1)),
                (ix, -hy, -iz, (1, -1, -1)),
                (ix, -hy, iz, (1, -1, 1)),
                (-ix, -hy, iz, (-1, -1, 1)),
            ],
        ),
        '+z': (
            Vector((0, 0, 1)),
            [
                (-ix, -iy, hz, (-1, -1, 1)),
                (ix, -iy, hz, (1, -1, 1)),
                (ix, iy, hz, (1, 1, 1)),
                (-ix, iy, hz, (-1, 1, 1)),
            ],
        ),
        '-z': (
            Vector((0, 0, -1)),
            [
                (ix, -iy, -hz, (1, -1, -1)),
                (-ix, -iy, -hz, (-1, -1, -1)),
                (-ix, iy, -hz, (-1, 1, -1)),
                (ix, iy, -hz, (1, 1, -1)),
            ],
        ),
    }

    face_pts = {}
    for name, (ndir, corners) in main_faces.items():
        pts = [pt(x, y, z, key) for (x, y, z, key) in corners]
        face_pts[name] = pts
        if name not in skip_set:
            _poly(part, pts, tag, normal=_rot_y(ndir, yaw), tint=tint)

    if b < 1e-4:
        return

    # 12 edge chamfers connecting pairs of main faces
    # Each edge: (faceA, idxA0, idxA1, faceB, idxB0, idxB1, approx_outward)
    edges = [
        ('+y', 0, 1, '+z', 3, 2, Vector((0, 1, 1))),
        ('+y', 1, 2, '+x', 3, 2, Vector((1, 1, 0))),
        ('+y', 2, 3, '-z', 3, 2, Vector((0, 1, -1))),
        ('+y', 3, 0, '-x', 3, 2, Vector((-1, 1, 0))),
        ('-y', 3, 2, '+z', 0, 1, Vector((0, -1, 1))),
        ('-y', 2, 1, '+x', 0, 1, Vector((1, -1, 0))),
        ('-y', 1, 0, '-z', 0, 1, Vector((0, -1, -1))),
        ('-y', 0, 3, '-x', 0, 1, Vector((-1, -1, 0))),
        ('+z', 1, 2, '+x', 0, 3, Vector((1, 0, 1))),
        ('+x', 1, 2, '-z', 0, 3, Vector((1, 0, -1))),
        ('-z', 1, 2, '-x', 0, 3, Vector((-1, 0, -1))),
        ('-x', 1, 2, '+z', 0, 3, Vector((-1, 0, 1))),
    ]
    for fa, a0, a1, fb, b0, b1, out in edges:
        if fa in skip_set and fb in skip_set:
            continue
        q = [face_pts[fa][a0], face_pts[fb][b0], face_pts[fb][b1], face_pts[fa][a1]]
        _poly(part, q, tag, normal=_rot_y(out, yaw), tint=tint * 0.96)

    # 8 corner triangles (only if at least two adjacent faces are visible)
    corners_tri = [
        (('+x', '+y', '+z'), face_pts['+x'][3], face_pts['+y'][1], face_pts['+z'][2], Vector((1, 1, 1))),
        (('+x', '+y', '-z'), face_pts['+x'][2], face_pts['-z'][3], face_pts['+y'][2], Vector((1, 1, -1))),
        (('-x', '+y', '-z'), face_pts['-x'][3], face_pts['+y'][3], face_pts['-z'][2], Vector((-1, 1, -1))),
        (('-x', '+y', '+z'), face_pts['-x'][2], face_pts['+z'][3], face_pts['+y'][0], Vector((-1, 1, 1))),
        (('+x', '-y', '+z'), face_pts['+x'][0], face_pts['+z'][1], face_pts['-y'][2], Vector((1, -1, 1))),
        (('+x', '-y', '-z'), face_pts['+x'][1], face_pts['-y'][1], face_pts['-z'][0], Vector((1, -1, -1))),
        (('-x', '-y', '-z'), face_pts['-x'][0], face_pts['-z'][1], face_pts['-y'][0], Vector((-1, -1, -1))),
        (('-x', '-y', '+z'), face_pts['-x'][1], face_pts['-y'][3], face_pts['+z'][0], Vector((-1, -1, 1))),
    ]
    for fset, p0, p1, p2, out in corners_tri:
        if sum(1 for f in fset if f not in skip_set) >= 2:
            _poly(part, [p0, p1, p2], tag, normal=_rot_y(out, yaw), tint=tint * 0.95)


def plain_box(part, cx, cy, cz, sx, sy, sz, tag, yaw=0.0, tint=0.90, skip=(), taper_top=1.0):
    """Lightweight sharp-edged box (zero bevel strips) for cores, recesses & fine trim."""
    chamfer_box(part, cx, cy, cz, sx, sy, sz, tag, bevel=0.0, yaw=yaw, tint=tint, skip=skip, taper_top=taper_top)


def stone_tag(rng, mossy=False, bright=False):
    if mossy and rng.random() < 0.62:
        return 4
    if bright:
        return rng.choice((1, 3, 3, 2))
    return rng.choice((1, 1, 2, 3, 1, 2))


def relief_block(part, cx, cy, cz, sx, sy, depth, tag, bevel=0.032, rng=None, jitter=0.008, yaw=0.0, tint=0.92, flip_z=False):
    """Lightweight wall-mounted beveled ashlar block (5 quads = 20 verts, 10 tris).

    Front face sits proud by `depth` along +Z (or -Z if flip_z) with 4 angled
    bevel skirts tapering smoothly back into the supporting wall core.
    """
    hx, hy = sx * 0.5, sy * 0.5
    b = min(bevel, hx * 0.35, hy * 0.35, depth * 0.85)
    sgn = -1.0 if flip_z else 1.0
    center = Vector((cx, cy, cz))

    def jv():
        if rng is None or jitter <= 0.0:
            return Vector((0.0, 0.0, 0.0))
        return Vector((rng.uniform(-jitter, jitter), rng.uniform(-jitter * 0.6, jitter * 0.6), rng.uniform(-jitter * 0.4, jitter * 0.4)))

    # Front inset rectangle & back base rectangle (in local space)
    f_pts = [
        center + _rot_y(Vector((-hx + b, -hy + b, sgn * depth)) + jv(), yaw),
        center + _rot_y(Vector((hx - b, -hy + b, sgn * depth)) + jv(), yaw),
        center + _rot_y(Vector((hx - b, hy - b, sgn * depth)) + jv(), yaw),
        center + _rot_y(Vector((-hx + b, hy - b, sgn * depth)) + jv(), yaw),
    ]
    b_pts = [
        center + _rot_y(Vector((-hx, -hy, 0.0)), yaw),
        center + _rot_y(Vector((hx, -hy, 0.0)), yaw),
        center + _rot_y(Vector((hx, hy, 0.0)), yaw),
        center + _rot_y(Vector((-hx, hy, 0.0)), yaw),
    ]
    n_front = _rot_y(Vector((0.0, 0.0, sgn)), yaw)
    _poly(part, f_pts, tag, normal=n_front, tint=tint)
    edge_dirs = (
        _rot_y(Vector((0.0, -1.0, sgn * 0.65)), yaw),
        _rot_y(Vector((1.0, 0.0, sgn * 0.65)), yaw),
        _rot_y(Vector((0.0, 1.0, sgn * 0.65)), yaw),
        _rot_y(Vector((-1.0, 0.0, sgn * 0.65)), yaw),
    )
    for k in range(4):
        kn = (k + 1) % 4
        _poly(part, [b_pts[k], b_pts[kn], f_pts[kn], f_pts[k]], tag, normal=edge_dirs[k], tint=tint * 0.94)


def ashlar_strip(
    part,
    p0,
    p1,
    y0,
    y1,
    depth,
    out_normal,
    rng,
    block_len=0.72,
    stagger=0.0,
    mossy=False,
    bevel=0.032,
    protrusion=0.03,
    gap=0.015,
    skip_back=True,
):
    """Lay one horizontal course of individual beveled limestone relief blocks along p0->p1."""
    import math
    seg = p1 - p0
    total = seg.length
    if total < 0.08:
        return
    tang = seg / total
    out = Vector(out_normal).normalized()
    yaw = math.atan2(-tang.z, tang.x)
    z_rot = Vector((sin(yaw), 0.0, cos(yaw)))
    flip_z = z_rot.dot(out) < 0.0

    cursor = -stagger
    while cursor < total - 0.04:
        w = block_len * rng.uniform(0.76, 1.28)
        a = max(0.0, cursor)
        b = min(total, cursor + w)
        cursor += w
        span = b - a
        if span < 0.14:
            continue
        mid = p0 + tang * ((a + b) * 0.5)
        d = max(0.045, depth * 0.55 + rng.uniform(0.0, protrusion))
        h = (y1 - y0) - gap * rng.uniform(0.4, 1.0)
        tag = stone_tag(rng, mossy=mossy)
        relief_block(
            part,
            mid.x,
            (y0 + y1) * 0.5,
            mid.z,
            max(0.08, span - gap),
            max(0.08, h),
            d,
            tag,
            bevel=min(bevel, span * 0.18, h * 0.2),
            rng=rng,
            jitter=0.007,
            yaw=yaw,
            tint=rng.uniform(0.84, 0.98),
            flip_z=flip_z,
        )


def add_ivy_strand(part, start, direction_down, out_normal, length, rng, leaf_scale=0.14, step=0.22):
    """Draping 3D vine stem (tag 6) with folded spade-shaped ivy leaves (tag 9)."""
    out = Vector(out_normal).normalized()
    down = Vector(direction_down).normalized()
    side = out.cross(down)
    if side.length < 1e-4:
        side = Vector((1, 0, 0))
    else:
        side.normalize()

    n_steps = max(3, int(length / step))
    pts = []
    rads = []
    phase = rng.uniform(0.0, tau)
    for j in range(n_steps + 1):
        t = j / n_steps
        u = t * length
        sway_s = 0.14 * sin(u * 2.8 + phase) + 0.06 * cos(u * 5.1)
        lift = 0.055 + 0.03 * sin(u * 3.7 + phase)
        p = start + down * u + side * sway_s + out * lift
        pts.append(p)
        rads.append(0.014 * (1.0 - 0.65 * t) + 0.005)
        # Lush folded 2-triangle spade ivy leaves alternating left/right along stem (with secondary cluster leaf)
        if j > 0 and (j < n_steps or rng.random() < 0.85):
            for sub_i, sgn in enumerate((1.0 if (j % 2 == 0) else -1.0, -1.0 if (j % 2 == 0) else 1.0)):
                if sub_i == 1 and rng.random() > 0.45:
                    continue
                ls = leaf_scale * rng.uniform(0.95, 1.42) * (1.0 - 0.30 * t) * (0.78 if sub_i == 1 else 1.0)
                base_l = p + side * (sgn * 0.025) + out * (0.015 + 0.01 * sub_i)
                tip = base_l + down * (ls * 1.18) + side * (sgn * ls * 0.72) + out * (ls * 0.32)
                wing_a = base_l + down * (ls * 0.36) + side * (sgn * ls * 0.96) + out * (ls * 0.12)
                wing_b = base_l + down * (ls * 0.50) - side * (sgn * ls * 0.18) + out * (ls * 0.26)
                mid = base_l.lerp(tip, 0.48) + out * (ls * 0.24)
                _poly(part, [base_l, wing_a, tip, mid], 9, normal=(out * 0.75 + side * sgn * 0.35 - down * 0.25), tint=rng.uniform(0.76, 1.0))
                _poly(part, [base_l, mid, tip, wing_b], 9, normal=(out * 0.75 - side * sgn * 0.35 - down * 0.25), tint=rng.uniform(0.68, 0.92))
    # Slender dark woody vine stem
    part.tube(pts, rads, sides=4, tile=1, tint=0.72, sway_base=0.0, sway_tip=0.0, tag=6)


def add_moss_tuft(part, center, rx, ry, rz, rng, yaw=0.0):
    """Low organic moss cushion clinging to a stone ledge or plinth shoulder (tag 4 / 9)."""
    chamfer_box(
        part,
        center.x,
        center.y + ry * 0.42,
        center.z,
        rx * 2.0,
        ry,
        rz * 2.0,
        4 if rng.random() < 0.65 else 9,
        bevel=min(rx, ry, rz) * 0.42,
        rng=rng,
        jitter=min(rx, rz) * 0.12,
        yaw=yaw,
        tint=rng.uniform(0.78, 0.95),
        skip=('-y',),
    )


def add_carved_rune_diamond(part, center, out_normal, up_dir, size, depth=0.065, frame=True):
    """Visibly carved 3D diamond-within-diamond rune sigil (tag 24) on a stone face.

    Directly echoes the deeply chiseled shrine stele & bridge keystone sigils in
    the reference sketches: recessed stone bezel -> chiseled outer diamond groove
    -> raised center diamond island -> glowing inner diamond heart.
    """
    n = Vector(out_normal).normalized()
    u_vec = Vector(up_dir).normalized()
    r_vec = u_vec.cross(n).normalized()
    # Ensure r_vec x u_vec aligns with n
    if r_vec.cross(u_vec).dot(n) < 0.0:
        r_vec = -r_vec

    def diamond_ring(rad_x, rad_y, z_off):
        return [
            center + u_vec * rad_y + n * z_off,
            center + r_vec * rad_x + n * z_off,
            center - u_vec * rad_y + n * z_off,
            center - r_vec * rad_x + n * z_off,
        ]

    # Outward edge normals in the face plane for each of the 4 diamond sides
    edge_out = [
        (u_vec + r_vec).normalized(),
        (r_vec - u_vec).normalized(),
        (-u_vec - r_vec).normalized(),
        (-r_vec + u_vec).normalized(),
    ]

    rx, ry = size * 0.56, size * 0.82
    # Seat the recessed channel floor cleanly proud of the backing stone face so zero wall occlusion occurs!
    floor_z = 0.010
    if frame:
        # Raised stone border bezel framing the carved recess
        outer_f = diamond_ring(rx * 1.16, ry * 1.14, floor_z + depth * 0.85)
        outer_b = diamond_ring(rx * 1.24, ry * 1.20, -0.006)
        inner_f = diamond_ring(rx * 0.94, ry * 0.94, floor_z + depth * 0.85)
        for k in range(4):
            kn = (k + 1) % 4
            _poly(part, [outer_b[k], outer_b[kn], outer_f[kn], outer_f[k]], 3, normal=(edge_out[k] * 0.8 + n * 0.6), tint=0.95)
            _poly(part, [outer_f[k], outer_f[kn], inner_f[kn], inner_f[k]], 3, normal=n, tint=0.98)
        r0 = inner_f
    else:
        r0 = diamond_ring(rx, ry, floor_z + depth * 0.45)

    # Outer carved rune channel (tag 24): slopes inward into recessed channel cleanly above stone face
    r1 = diamond_ring(rx * 0.84, ry * 0.84, floor_z)
    r2 = diamond_ring(rx * 0.60, ry * 0.60, floor_z)
    for k in range(4):
        kn = (k + 1) % 4
        _poly(part, [r0[k], r0[kn], r1[kn], r1[k]], 24, normal=(-edge_out[k] * 0.7 + n * 0.7), tint=0.86)
        _poly(part, [r1[k], r1[kn], r2[kn], r2[k]], 24, normal=n, tint=0.98)

    # Raised middle stone diamond island (tag 3)
    r3 = diamond_ring(rx * 0.48, ry * 0.48, floor_z + depth * 0.62)
    r4 = diamond_ring(rx * 0.34, ry * 0.34, floor_z + depth * 0.62)
    for k in range(4):
        kn = (k + 1) % 4
        _poly(part, [r2[k], r2[kn], r3[kn], r3[k]], 2, normal=(edge_out[k] * 0.7 + n * 0.7), tint=0.84)
        _poly(part, [r3[k], r3[kn], r4[kn], r4[k]], 3, normal=n, tint=0.98)

    # Glowing inner diamond heart (tag 24)
    r5 = diamond_ring(rx * 0.24, ry * 0.24, floor_z + depth * 0.08)
    for k in range(4):
        kn = (k + 1) % 4
        _poly(part, [r4[k], r4[kn], r5[kn], r5[k]], 24, normal=(-edge_out[k] * 0.7 + n * 0.7), tint=0.92)
    _poly(part, r5, 24, normal=n, tint=1.0)


def add_carved_glyph_bars(part, center, out_normal, up_dir, width, height, depth=0.045):
    """Chiseled geometric spiral-and-stem lower rune glyph (tag 24) for the shrine stele."""
    n = Vector(out_normal).normalized()
    u = Vector(up_dir).normalized()
    r = u.cross(n).normalized()
    if r.cross(u).dot(n) < 0.0:
        r = -r

    # Stylized angular spiral + vertical runic stem (echoing reference PNG's stele carving)
    w, h = width * 0.5, height * 0.5
    thick = max(0.055, width * 0.12)
    # Segments as (x0, y0, x1, y1) in local (r, u) space
    segs = [
        # Upper spiral hook
        (-w * 0.72, h * 0.42, w * 0.68, h * 0.42),
        (w * 0.68, h * 0.42, w * 0.68, -h * 0.08),
        (w * 0.68, -h * 0.08, -w * 0.52, -h * 0.08),
        (-w * 0.52, -h * 0.08, -w * 0.52, h * 0.22),
        (-w * 0.52, h * 0.22, w * 0.22, h * 0.22),
        # Descending runic stem with chevron foot
        (0.0, -h * 0.08, 0.0, -h * 0.85),
        (-w * 0.48, -h * 0.52, 0.0, -h * 0.85),
        (w * 0.48, -h * 0.52, 0.0, -h * 0.85),
    ]
    for x0, y0, x1, y1 in segs:
        dx, dy = x1 - x0, y1 - y0
        seg_l = sqrt(dx * dx + dy * dy)
        if seg_l < 1e-4:
            continue
        px, py = -dy / seg_l * (thick * 0.5), dx / seg_l * (thick * 0.5)
        p_a = center + r * (x0 + px) + u * (y0 + py) + n * 0.024
        p_b = center + r * (x1 + px) + u * (y1 + py) + n * 0.024
        p_c = center + r * (x1 - px) + u * (y1 - py) + n * 0.024
        p_d = center + r * (x0 - px) + u * (y0 - py) + n * 0.024
        _poly(part, [p_a, p_b, p_c, p_d], 24, normal=n, tint=0.98)
        # Beveled dark side lip with explicit outward normals
        t_dir = (r * (dx / seg_l) + u * (dy / seg_l)).normalized()
        p_dir = (r * (-dy / seg_l) + u * (dx / seg_l)).normalized()
        off = -n * depth
        _poly(part, [p_a, p_d, p_d + off, p_a + off], 24, normal=-t_dir, tint=0.82)
        _poly(part, [p_b, p_a, p_a + off, p_b + off], 24, normal=p_dir, tint=0.82)
        _poly(part, [p_c, p_b, p_b + off, p_c + off], 24, normal=t_dir, tint=0.82)
        _poly(part, [p_d, p_c, p_c + off, p_d + off], 24, normal=-p_dir, tint=0.82)


def add_vermilion_ribbon(part, anchor, flow_dir, width, length, segs=7, droop=0.22, wave_amp=0.08, seed=0.0):
    """Double-sided sculpted vermilion cloth ribbon (tag 12) with wind-sway tip gradient."""
    fwd = Vector(flow_dir).normalized()
    side = UP.cross(fwd)
    if side.length < 1e-4:
        side = Vector((1, 0, 0))
    else:
        side.normalize()
    thickness = 0.016
    top_f, bot_f, top_b, bot_b = [], [], [], []
    for i in range(segs + 1):
        t = i / segs
        w = width * (1.0 - 0.55 * (t ** 1.6))
        y_off = -droop * (t ** 1.35) + wave_amp * sin(t * 5.2 + seed)
        s_off = wave_amp * 0.85 * sin(t * 4.1 + seed * 1.7) * t
        ctr = anchor + fwd * (t * length) + UP * y_off + side * s_off
        sway = min(1.0, (t ** 1.25))
        u_t = UP * (w * 0.5)
        n_off = side * (thickness * 0.5)
        top_f.append((ctr + u_t + n_off, sway))
        bot_f.append((ctr - u_t + n_off, sway))
        top_b.append((ctr + u_t - n_off, sway))
        bot_b.append((ctr - u_t - n_off, sway))

    for i in range(segs):
        sw0 = top_f[i][1]
        sw1 = top_f[i + 1][1]
        sw_avg = 0.5 * (sw0 + sw1)
        # Front face
        _poly(part, [bot_f[i][0], bot_f[i + 1][0], top_f[i + 1][0], top_f[i][0]], 12, normal=side, tint=0.96, sway=sw_avg)
        # Back face
        _poly(part, [top_b[i][0], top_b[i + 1][0], bot_b[i + 1][0], bot_b[i][0]], 12, normal=-side, tint=0.88, sway=sw_avg)
        # Top edge
        _poly(part, [top_f[i][0], top_f[i + 1][0], top_b[i + 1][0], top_b[i][0]], 12, normal=UP, tint=1.0, sway=sw_avg)
        # Bottom edge
        _poly(part, [bot_b[i][0], bot_b[i + 1][0], bot_f[i + 1][0], bot_f[i][0]], 12, normal=-UP, tint=0.84, sway=sw_avg)


def add_vermilion_banner(part, top_center, out_normal, width, drop, seed=0.0):
    """Hanging vermilion cloth pennant draped vertically from a parapet or beam (tag 12)."""
    n = Vector(out_normal).normalized()
    r = UP.cross(n).normalized()
    segs = 6
    thick = 0.018
    rows_f, rows_b = [], []
    for j in range(segs + 1):
        t = j / segs
        hw = width * 0.5 * (1.0 - 0.16 * t)
        # Keep billow strictly outward (>= 0) so cloth never bows back toward masonry.
        billow = 0.032 * (1.0 - cos(t * pi * 1.8)) * (0.75 + 0.25 * sin(seed)) + 0.04 * (t ** 1.6)
        sway = min(1.0, (t ** 1.4) * 0.85)
        y = top_center.y - t * drop
        c = Vector((top_center.x, y, top_center.z)) + n * billow
        rows_f.append((c - r * hw + n * (thick * 0.5), c + r * hw + n * (thick * 0.5), sway))
        rows_b.append((c - r * hw - n * (thick * 0.5), c + r * hw - n * (thick * 0.5), sway))
    for j in range(segs):
        sw0 = rows_f[j][2]
        sw1 = rows_f[j + 1][2]
        sw_q = (sw0, sw0, sw1, sw1)
        _poly(part, [rows_f[j][0], rows_f[j][1], rows_f[j + 1][1], rows_f[j + 1][0]], 12, normal=n, tint=0.98, sway=sw_q)
        _poly(part, [rows_b[j][1], rows_b[j][0], rows_b[j + 1][0], rows_b[j + 1][1]], 12, normal=-n, tint=0.86, sway=sw_q)
        _poly(part, [rows_f[j][1], rows_b[j][1], rows_b[j + 1][1], rows_f[j + 1][1]], 12, normal=r, tint=0.92, sway=sw_q)
        _poly(part, [rows_b[j][0], rows_f[j][0], rows_f[j + 1][0], rows_b[j + 1][0]], 12, normal=-r, tint=0.92, sway=sw_q)
    # Swallowtail pointed tip at bottom
    tip = Vector((top_center.x, top_center.y - drop - width * 0.35, top_center.z)) + n * 0.08
    sw_end = rows_f[-1][2]
    sw_tip = (sw_end, sw_end, 0.92)
    _poly(part, [rows_f[-1][0], rows_f[-1][1], tip + n * (thick * 0.5)], 12, normal=n, tint=0.96, sway=sw_tip)
    _poly(part, [rows_b[-1][1], rows_b[-1][0], tip - n * (thick * 0.5)], 12, normal=-n, tint=0.86, sway=sw_tip)


def add_round_arch_voussoirs(
    part,
    center,
    axis_along,
    axis_depth,
    r_in,
    r_out,
    depth,
    count,
    rng,
    bevel=0.032,
    keystone_boost=0.14,
    keystone_depth_boost=0.10,
    rune_on_keystone=False,
):
    """Build a semicircular ring of individually beveled wedge voussoirs + projecting keystone."""
    along = Vector(axis_along).normalized()
    d_vec = Vector(axis_depth).normalized()
    hd = depth * 0.5

    for i in range(count):
        is_key = i == count // 2
        a0 = pi * i / count + 0.004
        a1 = pi * (i + 1) / count - 0.004
        r0 = r_in - (0.06 if is_key else 0.0)
        r1 = r_out + (keystone_boost if is_key else rng.uniform(-0.025, 0.045))
        d_extra = keystone_depth_boost if is_key else rng.uniform(0.0, 0.035)
        h_d = hd + d_extra
        tag = 3 if is_key else stone_tag(rng)
        tint = 0.98 if is_key else rng.uniform(0.84, 0.96)

        # 8 corners of the wedge in metric space
        def wp(r, ang, z_s):
            return center + along * (-r * cos(ang)) + UP * (r * sin(ang)) + d_vec * z_s

        # Inset slightly along tangent/radial/depth for crisp edge chamfers
        b = min(bevel, (r1 - r0) * 0.18, h_d * 0.2)
        da = b / max(0.3, (r0 + r1) * 0.5)
        a0i, a1i = a0 + da, a1 - da
        r0i, r1i = r0 + b, r1 - b
        hdi = h_d - b

        # Front (+d_vec) and Back (-d_vec) inset faces
        pf = [wp(r0i, a0i, h_d), wp(r0i, a1i, h_d), wp(r1i, a1i, h_d), wp(r1i, a0i, h_d)]
        pb = [wp(r0i, a1i, -h_d), wp(r0i, a0i, -h_d), wp(r1i, a0i, -h_d), wp(r1i, a1i, -h_d)]
        # Intrados (inner curve), Extrados (outer curve), Left (a0), Right (a1)
        pin = [wp(r0, a0i, -hdi), wp(r0, a1i, -hdi), wp(r0, a1i, hdi), wp(r0, a0i, hdi)]
        pex = [wp(r1, a1i, -hdi), wp(r1, a0i, -hdi), wp(r1, a0i, hdi), wp(r1, a1i, hdi)]
        pl = [wp(r0i, a0, -hdi), wp(r0i, a0, hdi), wp(r1i, a0, hdi), wp(r1i, a0, -hdi)]
        pr = [wp(r0i, a1, hdi), wp(r0i, a1, -hdi), wp(r1i, a1, -hdi), wp(r1i, a1, hdi)]

        mid_a = 0.5 * (a0 + a1)
        n_ex = along * (-cos(mid_a)) + UP * sin(mid_a)
        n_in = -n_ex
        n_l = -(along * sin(a0) + UP * cos(a0))
        n_r = along * sin(a1) + UP * cos(a1)

        _poly(part, pf, tag, normal=d_vec, tint=tint)
        _poly(part, pb, tag, normal=-d_vec, tint=tint)
        _poly(part, pin, tag, normal=n_in, tint=tint * 0.88)
        _poly(part, pex, tag, normal=n_ex, tint=tint * 0.96)
        _poly(part, pl, tag, normal=n_l, tint=tint * 0.90)
        _poly(part, pr, tag, normal=n_r, tint=tint * 0.90)

        # Front & back bevel strips around the wedge (where sketch ink catches!)
        _poly(part, [pf[0], pf[1], pin[2], pin[3]], tag, normal=(d_vec + n_in), tint=tint * 0.92)
        _poly(part, [pf[2], pf[3], pex[3], pex[2]], tag, normal=(d_vec + n_ex), tint=tint * 0.94)
        _poly(part, [pf[3], pf[0], pl[1], pl[2]], tag, normal=(d_vec + n_l), tint=tint * 0.92)
        _poly(part, [pf[1], pf[2], pr[3], pr[0]], tag, normal=(d_vec + n_r), tint=tint * 0.92)

        _poly(part, [pb[0], pb[1], pin[0], pin[1]], tag, normal=(-d_vec + n_in), tint=tint * 0.92)
        _poly(part, [pb[2], pb[3], pex[1], pex[0]], tag, normal=(-d_vec + n_ex), tint=tint * 0.94)
        _poly(part, [pb[1], pb[2], pl[3], pl[0]], tag, normal=(-d_vec + n_l), tint=tint * 0.92)
        _poly(part, [pb[3], pb[0], pr[1], pr[2]], tag, normal=(-d_vec + n_r), tint=tint * 0.92)

        if is_key and rune_on_keystone:
            mid_r = 0.5 * (r0 + r1)
            k_size = min(0.36, (r1 - r0) * 0.44)
            add_carved_rune_diamond(part, center + UP * mid_r + d_vec * h_d, d_vec, UP, k_size, depth=0.04, frame=False)
            add_carved_rune_diamond(part, center + UP * mid_r - d_vec * h_d, -d_vec, UP, k_size, depth=0.04, frame=False)


# ---------------------------------------------------------------------------
# 1. TOWER (kind 8) — Ruined Crenellated Square Watchtower (6 x 17 x 6 m)
# ---------------------------------------------------------------------------

def build_tower(PartCls):
    rng = random.Random(801)
    part = PartCls('tower')
    part.norm_scale = (6.0, 17.0, 6.0)
    part.ao_distance = 1.35

    # Grounding foundation skirt below y = 0 (for sloped hillsides)
    plain_box(part, 0.0, -0.45, 0.0, 5.75, 0.95, 5.75, 4, tint=0.82, skip=('+y', '-y'))

    # Battered stepped limestone plinth (y = 0 .. 3.0 m)
    chamfer_box(part, 0.0, 0.55, 0.0, 5.88, 1.10, 5.88, 4, bevel=0.06, rng=rng, jitter=0.015, tint=0.88, skip=('-y',), taper_top=0.96)
    chamfer_box(part, 0.0, 1.85, 0.0, 5.42, 1.55, 5.42, 2, bevel=0.05, rng=rng, jitter=0.012, tint=0.90, skip=('-y',), taper_top=0.94)
    # Beveled plinth cap / drip molding at y = 2.6..2.95 m
    chamfer_box(part, 0.0, 2.78, 0.0, 5.26, 0.34, 5.26, 3, bevel=0.045, rng=rng, jitter=0.01, tint=0.95)

    # 4 heavy stepped corner buttresses (y = 0 .. 6.2 m)
    for sx in (-1, 1):
        for sz in (-1, 1):
            bx, bz = sx * 2.48, sz * 2.48
            chamfer_box(part, bx, 1.25, bz, 0.96, 2.50, 0.96, 4 if sz < 0 else 2, bevel=0.045, rng=rng, jitter=0.012, tint=0.89, skip=('-y',))
            chamfer_box(part, sx * 2.38, 3.60, sz * 2.38, 0.84, 2.25, 0.84, stone_tag(rng), bevel=0.04, rng=rng, jitter=0.01, tint=0.91, taper_top=0.86)
            chamfer_box(part, sx * 2.28, 5.35, sz * 2.28, 0.68, 1.35, 0.68, 3, bevel=0.04, rng=rng, jitter=0.008, tint=0.94, taper_top=0.72)

    # Main solid recessed stone core shaft (y = 2.9 .. 14.35 m) — zero light leaks
    plain_box(part, 0.0, 8.62, 0.0, 4.56, 11.45, 4.56, 1, tint=0.86, skip=('-y',), taper_top=0.94)

    # Horizontal stringcourses breaking the 17m vertical shaft
    for sy, sw in ((6.85, 4.96), (10.65, 4.82), (13.85, 4.88)):
        chamfer_box(part, 0.0, sy, 0.0, sw, 0.30, sw, 3, bevel=0.04, rng=rng, jitter=0.008, tint=0.95)

    # Alternating projecting corner quoins climbing all 4 corners (y = 2.95 .. 13.7 m)
    q_y = 2.98
    q_row = 0
    while q_y < 13.55:
        qh = rng.uniform(1.05, 1.28)
        if q_y + qh > 13.70:
            qh = 13.70 - q_y
        t = (q_y - 2.9) / 11.0
        half = 2.34 * (1.0 - 0.05 * t)
        for sx in (-1, 1):
            for sz in (-1, 1):
                long_x = (q_row + (0 if sx > 0 else 1)) % 2 == 0
                qx = 1.04 if long_x else 0.62
                qz = 0.62 if long_x else 1.04
                skip_in = ('-x' if sx > 0 else '+x', '-z' if sz > 0 else '+z')
                chamfer_box(
                    part,
                    sx * (half - qx * 0.42),
                    q_y + qh * 0.5,
                    sz * (half - qz * 0.42),
                    qx,
                    qh - 0.03,
                    qz,
                    stone_tag(rng, bright=(q_row % 3 == 0)),
                    bevel=0.045,
                    rng=rng,
                    jitter=0.010,
                    tint=rng.uniform(0.86, 0.98),
                    skip=skip_in,
                )
        q_y += qh
        q_row += 1

    # Varied dressed ashlar facade stones on each mid-wall panel (bold courses reading cleanly from near & far)
    for face_idx in range(4):
        yaw = face_idx * (pi * 0.5)
        n_out = _rot_y(Vector((0, 0, 1)), yaw)
        r_vec = _rot_y(Vector((1, 0, 0)), yaw)
        for band_y0, band_y1 in ((3.1, 6.65), (7.05, 10.45), (10.85, 13.65)):
            t = (band_y0 - 2.9) / 11.0
            hw = 2.32 * (1.0 - 0.05 * t)
            rows = 2
            rh = (band_y1 - band_y0) / rows
            for r_i in range(rows):
                ry0 = band_y0 + r_i * rh
                ry1 = ry0 + rh
                for side_s in (-1, 1):
                    p0 = n_out * hw + r_vec * (side_s * 0.65)
                    p1 = n_out * hw + r_vec * (side_s * (hw - 0.68))
                    if side_s < 0:
                        p0, p1 = p1, p0
                    ashlar_strip(part, p0, p1, ry0, ry1, 0.16, n_out, rng, block_len=1.08, stagger=(r_i % 2) * 0.4, bevel=0.036, protrusion=0.034)

    # Arched entrance portal on +Z face (y = 0 .. 3.0 m)
    chamfer_box(part, 0.0, 0.10, 2.92, 1.85, 0.22, 0.55, 3, bevel=0.03, tint=0.92, skip=('-y',))  # Threshold step
    plain_box(part, 0.0, 1.40, 2.58, 1.24, 2.55, 0.32, 16, tint=0.75)  # Deep shadow recess
    plain_box(part, 0.0, 1.28, 2.66, 1.08, 2.28, 0.10, 6, tint=0.80)   # Heavy plank door
    # Door iron bands
    for dy in (0.65, 1.75):
        plain_box(part, 0.0, dy, 2.72, 1.04, 0.08, 0.05, 14, tint=0.85)
    # Stone door jambs & round voussoir arch
    for sx in (-1, 1):
        chamfer_box(part, sx * 0.72, 1.20, 2.74, 0.36, 2.15, 0.38, 3, bevel=0.03, rng=rng, jitter=0.008)
    add_round_arch_voussoirs(part, Vector((0.0, 2.22, 2.76)), Vector((1, 0, 0)), Vector((0, 0, 1)), 0.54, 0.90, 0.38, 7, rng, bevel=0.025, keystone_boost=0.09, rune_on_keystone=True)

    # Upper arched watch-windows (y = 11.2 .. 13.1 m, glowing amber when lit!) & mid arrow-slits
    for face_idx in range(4):
        yaw = face_idx * (pi * 0.5)
        n_out = _rot_y(Vector((0, 0, 1)), yaw)
        r_vec = _rot_y(Vector((1, 0, 0)), yaw)
        # Upper lancet window (all 4 sides)
        dist_u = 2.22
        win_c = n_out * dist_u + UP * 12.15
        chamfer_box(part, (win_c - UP * 0.92).x, 11.15, (win_c - UP * 0.92).z, 1.28, 0.22, 0.38, 3, bevel=0.03, yaw=yaw, tint=0.95)  # Sill
        for sx in (-1, 1):
            jp = win_c + r_vec * (sx * 0.56)
            chamfer_box(part, jp.x, 12.05, jp.z, 0.28, 1.65, 0.30, 3, bevel=0.025, yaw=yaw, tint=0.94)
        # Recessed window pane (tag 22 -> warm glowing amber on lit!)
        pane_p = n_out * (dist_u - 0.04) + UP * 12.08
        plain_box(part, pane_p.x, pane_p.y, pane_p.z, 0.84, 1.56, 0.14, 22, yaw=yaw, tint=0.95)
        # Cross timber mullion in front of glass
        mul_p = n_out * (dist_u + 0.04) + UP * 12.08
        plain_box(part, mul_p.x, mul_p.y, mul_p.z, 0.08, 1.56, 0.08, 6, yaw=yaw, tint=0.82)
        plain_box(part, mul_p.x, mul_p.y + 0.15, mul_p.z, 0.84, 0.08, 0.08, 6, yaw=yaw, tint=0.82)
        # Small stone arch head
        add_round_arch_voussoirs(part, n_out * (dist_u + 0.03) + UP * 12.84, r_vec, n_out, 0.38, 0.66, 0.30, 5, rng, bevel=0.02, keystone_boost=0.06)

        # Mid-shaft tall narrow arrow-slit (y = 7.7 .. 9.6 m)
        dist_m = 2.28
        slit_p = n_out * dist_m + UP * 8.65
        plain_box(part, slit_p.x, slit_p.y, slit_p.z, 0.26, 1.68, 0.18, 16, yaw=yaw, tint=0.72)
        chamfer_box(part, slit_p.x, 7.76, slit_p.z, 0.62, 0.20, 0.28, 3, bevel=0.025, yaw=yaw)
        chamfer_box(part, slit_p.x, 9.54, slit_p.z, 0.62, 0.22, 0.28, 3, bevel=0.025, yaw=yaw)

    # Corbelled machicolation parapet collar (y = 14.0 .. 15.25 m)
    for face_idx in range(4):
        yaw = face_idx * (pi * 0.5)
        n_out = _rot_y(Vector((0, 0, 1)), yaw)
        r_vec = _rot_y(Vector((1, 0, 0)), yaw)
        for k in range(5):
            u = (k - 2) * 0.96
            cp = n_out * 2.38 + r_vec * u
            plain_box(part, cp.x, 14.22, cp.z, 0.34, 0.58, 0.52, 2, yaw=yaw, tint=0.88, skip=('-z', '+y'))
    # Overhanging parapet walk deck & solid parapet ring
    chamfer_box(part, 0.0, 14.68, 0.0, 5.18, 0.42, 5.18, 2, bevel=0.04, rng=rng, jitter=0.01, tint=0.92)
    # Recessed rooftop interior floor (dark weathered stone)
    plain_box(part, 0.0, 14.88, 0.0, 4.10, 0.16, 4.10, 4, tint=0.82)

    # RUINED CRENELLATIONS (y = 14.9 .. 17.0 m) — asymmetrical broken silhouette!
    # Low parapet walls with jagged breach on the +X/-Z corner
    parapet_segs = [
        # (cx, cz, sx, sz, h_top, tag)
        # Intact NW/NE tall battlements & corner merlons reaching 16.95-17.0 m
        (-2.12, 2.12, 0.94, 0.94, 17.00, 3),   # Tall SW corner merlon
        (0.0, 2.18, 1.08, 0.72, 16.65, 1),     # S middle merlon
        (2.12, 2.12, 0.94, 0.94, 16.88, 2),    # Tall SE corner merlon
        (-2.18, 0.0, 0.72, 1.08, 16.55, 2),    # W middle merlon
        (-2.12, -2.12, 0.94, 0.94, 16.96, 1),  # Tall NW corner merlon
        (0.0, -2.18, 1.05, 0.72, 16.10, 3),    # N middle weathered merlon (chipped lower)
        (2.18, 0.0, 0.72, 0.98, 15.85, 2),     # E middle broken merlon
        # NE corner (+X, -Z) is ruined/collapsed down to stepped jagged teeth!
        (2.05, -2.05, 0.86, 0.86, 15.32, 4),
    ]
    # Continuous low breastwork between merlons (broken at NE breach)
    breastworks = [
        (0.0, 2.18, 4.95, 0.68, 15.55),
        (-2.18, 0.0, 0.68, 4.95, 15.55),
        (-0.55, -2.18, 3.65, 0.68, 15.42),
        (2.18, 0.55, 0.68, 3.65, 15.42),
    ]
    for cx, cz, sx, sz, top_y in breastworks:
        h = top_y - 14.88
        chamfer_box(part, cx, 14.88 + h * 0.5, cz, sx, h, sz, stone_tag(rng), bevel=0.04, rng=rng, jitter=0.012)
    for cx, cz, sx, sz, top_y, t_tag in parapet_segs:
        # Build each merlon in 2 stacked courses + coping cap stone for crisp sketchbook silhouette
        base_y = 14.88
        mid_y = base_y + (top_y - base_y) * 0.58
        chamfer_box(part, cx, (base_y + mid_y) * 0.5, cz, sx, mid_y - base_y, sz, t_tag, bevel=0.04, rng=rng, jitter=0.015)
        if top_y > 15.6:
            chamfer_box(part, cx, (mid_y + top_y - 0.16) * 0.5, cz, sx * 0.96, top_y - 0.16 - mid_y, sz * 0.96, stone_tag(rng), bevel=0.038, rng=rng, jitter=0.015)
            chamfer_box(part, cx, top_y - 0.08, cz, sx * 1.05, 0.16, sz * 1.05, 3, bevel=0.03, rng=rng, jitter=0.008)

    # Vermilion cloth banner draped proud of the front parapet & corbels (+Z)
    add_vermilion_banner(part, Vector((-1.15, 15.48, 2.76)), Vector((0, 0, 1)), 0.78, 2.95, seed=1.3)

    # Cascading 3D ivy vines & moss cushions
    add_ivy_strand(part, Vector((-2.35, 14.9, 1.4)), Vector((0.08, -1, 0.05)), Vector((-1, 0, 0.2)), 6.2, rng, leaf_scale=0.22, step=0.34)
    add_ivy_strand(part, Vector((2.32, 15.1, -1.6)), Vector((-0.05, -1, -0.06)), Vector((0.8, 0, -0.6)), 5.8, rng, leaf_scale=0.21, step=0.34)
    add_ivy_strand(part, Vector((-1.4, 5.6, 2.52)), Vector((0.12, -1, 0)), Vector((0, 0, 1)), 4.6, rng, leaf_scale=0.20, step=0.32)
    add_ivy_strand(part, Vector((1.65, 6.2, -2.50)), Vector((-0.08, -1, 0)), Vector((0, 0, -1)), 5.0, rng, leaf_scale=0.20, step=0.34)
    add_moss_tuft(part, Vector((2.05, 15.30, -2.05)), 0.42, 0.18, 0.42, rng)
    add_moss_tuft(part, Vector((-2.52, 2.50, 2.48)), 0.36, 0.16, 0.36, rng)
    add_moss_tuft(part, Vector((2.48, 2.50, -2.48)), 0.38, 0.15, 0.38, rng)

    return part


# ---------------------------------------------------------------------------
# 2. CHALET (kind 9) — Alpine House (6 x 7 x 6 m)
# ---------------------------------------------------------------------------

def build_chalet(PartCls):
    rng = random.Random(902)
    part = PartCls('chalet')
    part.norm_scale = (6.0, 7.0, 6.0)
    part.ao_distance = 1.0

    # Grounding stone foundation skirt below y = 0
    plain_box(part, 0.0, -0.32, 0.0, 4.92, 0.68, 4.72, 4, tint=0.80, skip=('+y', '-y'))

    # Stone ground story core (y = 0 .. 2.55 m, 4.84 x 4.64 m)
    plain_box(part, 0.0, 1.28, 0.0, 4.76, 2.55, 4.56, 1, tint=0.86, skip=('-y',))
    # Mossy plinth footing + beveled ground stone ashlar courses
    chamfer_box(part, 0.0, 0.24, 0.0, 5.02, 0.48, 4.82, 4, bevel=0.04, rng=rng, jitter=0.01, tint=0.86, skip=('-y',))
    for row_i, (ry0, ry1) in enumerate(((0.48, 1.15), (1.15, 1.85), (1.85, 2.52))):
        stag = (row_i % 2) * 0.34
        # Front (+Z) & Back (-Z) walls
        ashlar_strip(part, Vector((-2.38, 0, 2.28)), Vector((2.38, 0, 2.28)), ry0, ry1, 0.14, Vector((0, 0, 1)), rng, block_len=0.74, stagger=stag, mossy=(row_i == 0), bevel=0.028)
        ashlar_strip(part, Vector((2.38, 0, -2.28)), Vector((-2.38, 0, -2.28)), ry0, ry1, 0.14, Vector((0, 0, -1)), rng, block_len=0.74, stagger=stag, mossy=(row_i == 0), bevel=0.028)
        # Left (-X) & Right (+X) walls
        ashlar_strip(part, Vector((2.38, 0, 2.28)), Vector((2.38, 0, -2.28)), ry0, ry1, 0.14, Vector((1, 0, 0)), rng, block_len=0.72, stagger=stag, mossy=(row_i == 0), bevel=0.028)
        ashlar_strip(part, Vector((-2.38, 0, -2.28)), Vector((-2.38, 0, 2.28)), ry0, ry1, 0.14, Vector((-1, 0, 0)), rng, block_len=0.72, stagger=stag, mossy=(row_i == 0), bevel=0.028)

    # Corner stone quoins on ground floor
    for sx in (-1, 1):
        for sz in (-1, 1):
            for k in range(4):
                chamfer_box(part, sx * 2.36, 0.45 + k * 0.56, sz * 2.26, 0.44, 0.52, 0.44, 3 if k % 2 == 0 else 2, bevel=0.032, rng=rng, jitter=0.008)

    # Heavy timber belt beam / jetty support (y = 2.52 .. 2.74 m)
    plain_box(part, 0.0, 2.63, 0.0, 5.14, 0.22, 4.94, 6, tint=0.82)
    # Corbel timber brackets supporting the jettied upper floor on +Z/-Z
    for sz in (-1, 1):
        for bx in (-2.05, -0.75, 0.75, 2.05):
            plain_box(part, bx, 2.38, sz * 2.36, 0.18, 0.36, 0.28, 6, tint=0.80, skip=('+y',))

    # Half-timbered upper story (y = 2.74 .. 4.28 m, jettied 5.04 x 4.84 m)
    # Warm lime plaster infill core (tag 21)
    plain_box(part, 0.0, 3.51, 0.0, 4.96, 1.54, 4.76, 21, tint=0.94, skip=('+y', '-y'))

    # Gable triangles (y = 4.28 .. 6.72 m on +Z and -Z faces, tag 21 plaster)
    ridge_y = 6.78
    eave_y = 4.28
    ghw = 2.48
    for sz in (-1, 1):
        gz = sz * 2.38
        n_g = Vector((0, 0, sz))
        _poly(part, [Vector((-ghw, eave_y, gz)), Vector((ghw, eave_y, gz)), Vector((0.0, ridge_y, gz))], 21, normal=n_g, tint=0.95)
        # Gable timber framing: king post, collar beam & diagonal braces
        plain_box(part, 0.0, (eave_y + ridge_y) * 0.5, gz + sz * 0.04, 0.18, ridge_y - eave_y - 0.1, 0.14, 6, tint=0.82)
        plain_box(part, 0.0, eave_y + 0.92, gz + sz * 0.04, 3.10, 0.16, 0.14, 6, tint=0.82)
        # Upper horizontal beam
        plain_box(part, 0.0, eave_y, gz + sz * 0.04, 5.08, 0.18, 0.16, 6, tint=0.80)
        # Vertical wall posts on upper story
        for px in (-2.44, -1.22, 0.0, 1.22, 2.44):
            plain_box(part, px, 3.51, gz + sz * 0.04, 0.17, 1.56, 0.14, 6, tint=0.82)
        # Diagonal half-timber struts in outer bays
        for sx in (-1, 1):
            p_a = Vector((sx * 2.40, 2.82, gz + sz * 0.05))
            p_b = Vector((sx * 1.28, 4.18, gz + sz * 0.05))
            d_v = (p_b - p_a).normalized()
            side_b = n_g.cross(d_v).normalized() * 0.065
            _poly(part, [p_a - side_b, p_a + side_b, p_b + side_b, p_b - side_b], 6, normal=n_g, tint=0.82)

    # Side upper-story timber posts & horizontal rail (on ±X)
    for sx in (-1, 1):
        gx = sx * 2.48
        plain_box(part, gx + sx * 0.04, eave_y, 0.0, 0.16, 0.18, 4.88, 6, tint=0.80)
        for pz in (-2.34, -1.16, 0.0, 1.16, 2.34):
            plain_box(part, gx + sx * 0.04, 3.51, pz, 0.14, 1.56, 0.17, 6, tint=0.82)

    # Front wooden arched door (+Z ground floor) + small porch canopy
    chamfer_box(part, -0.78, 0.12, 2.52, 1.38, 0.24, 0.56, 3, bevel=0.03, skip=('-y',))  # Doorstep
    plain_box(part, -0.78, 1.18, 2.36, 1.16, 2.02, 0.20, 6, tint=0.78, skip=('-z',))       # Frame
    plain_box(part, -0.78, 1.14, 2.43, 0.88, 1.84, 0.08, 7, tint=0.84, skip=('-z',))       # Cedar plank door
    plain_box(part, -0.78, 1.55, 2.48, 0.82, 0.07, 0.04, 14, tint=0.86, skip=('-z',))      # Iron hinge strap
    plain_box(part, -0.78, 0.72, 2.48, 0.82, 0.07, 0.04, 14, tint=0.86, skip=('-z',))
    # Small timber awning roof over door
    plain_box(part, -0.78, 2.34, 2.66, 1.58, 0.14, 0.74, 20, tint=0.90)

    # Helper for charming recessed alpine windows with mullions, sill, lintel & wooden shutters!
    def add_window(cx, cy, cz, w, h, yaw, shutters=True):
        n_out = _rot_y(Vector((0, 0, 1)), yaw)
        r_vec = _rot_y(Vector((1, 0, 0)), yaw)
        c = Vector((cx, cy, cz))
        # Timber sill & lintel
        plain_box(part, (c - UP * (h * 0.5 + 0.08) + n_out * 0.08).x, cy - h * 0.5 - 0.08, (c - UP * (h * 0.5 + 0.08) + n_out * 0.08).z, w + 0.26, 0.14, 0.26, 7, yaw=yaw, tint=0.88, skip=('-z',))
        plain_box(part, (c + UP * (h * 0.5 + 0.07) + n_out * 0.05).x, cy + h * 0.5 + 0.07, (c + UP * (h * 0.5 + 0.07) + n_out * 0.05).z, w + 0.24, 0.14, 0.22, 6, yaw=yaw, tint=0.82, skip=('-z',))
        # Window glass (tag 22 -> glows warm amber when lit!)
        gp = c + n_out * 0.06
        plain_box(part, gp.x, gp.y, gp.z, w, h, 0.08, 22, yaw=yaw, tint=0.96, skip=('-z',))
        # Cross mullions
        mp = c + n_out * 0.11
        plain_box(part, mp.x, mp.y, mp.z, 0.06, h, 0.06, 6, yaw=yaw, tint=0.82, skip=('-z',))
        plain_box(part, mp.x, mp.y, mp.z, w, 0.06, 0.06, 6, yaw=yaw, tint=0.82, skip=('-z',))
        if shutters:
            for s_s in (-1, 1):
                sp = c + r_vec * (s_s * (w * 0.5 + 0.20)) + n_out * 0.11
                plain_box(part, sp.x, sp.y, sp.z, 0.34, h + 0.04, 0.07, 6, yaw=yaw, tint=0.85, skip=('-z',))

    # Ground-floor windows (+Z right, +X, -X, -Z)
    add_window(1.05, 1.48, 2.30, 0.78, 0.86, 0.0, shutters=True)
    add_window(2.40, 1.48, 0.0, 0.82, 0.88, -pi * 0.5, shutters=True)
    add_window(-2.40, 1.48, 0.0, 0.82, 0.88, pi * 0.5, shutters=True)
    add_window(0.0, 1.48, -2.30, 0.88, 0.88, pi, shutters=True)
    # Upper-floor & gable attic windows (make town glow warmly at dusk!)
    add_window(0.62, 3.55, 2.40, 0.76, 0.84, 0.0, shutters=True)
    add_window(-0.62, 3.55, 2.40, 0.76, 0.84, 0.0, shutters=False)
    add_window(0.0, 5.18, 2.40, 0.56, 0.66, 0.0, shutters=False)
    add_window(0.0, 3.55, -2.40, 0.86, 0.84, pi, shutters=True)
    add_window(2.50, 3.55, 0.58, 0.74, 0.80, -pi * 0.5, shutters=False)
    add_window(-2.50, 3.55, -0.58, 0.74, 0.80, pi * 0.5, shutters=False)

    # STEEP MUTED SHINGLED GABLE ROOF (tag 20, overhanging cleanly to x=±3.0, z=±2.98, peak y=7.0 m!)
    roof_z = 2.96
    eave_x = 2.98
    eave_low_y = 3.74
    peak_y = 6.96
    roof_thick = 0.22
    # Build each roof slope in 3 stepped overlapping shingle tiers for rich silhouette & ink catch!
    for sx in (-1, 1):
        # Slope vector from peak (0, peak_y) down to eave (sx*eave_x, eave_low_y)
        slope_v = Vector((sx * eave_x, eave_low_y - peak_y, 0.0))
        slope_l = slope_v.length
        slope_dir = slope_v / slope_l
        # Outward roof normal
        n_roof = Vector((sx * (peak_y - eave_low_y), eave_x, 0.0)).normalized()
        tiers = 4
        for ti in range(tiers):
            t0 = ti / tiers
            t1 = (ti + 1) / tiers
            # Slight overlap step at each shingle course band
            step_out = 0.032 * (tiers - ti)
            p_top = Vector((0.0, peak_y, 0.0)) + slope_v * max(0.0, t0 - 0.015) + n_roof * step_out
            p_bot = Vector((0.0, peak_y, 0.0)) + slope_v * t1 + n_roof * (step_out - 0.01)
            th = roof_thick
            # Top shingled surface
            _poly(
                part,
                [
                    p_top + Vector((0, 0, -roof_z)),
                    p_top + Vector((0, 0, roof_z)),
                    p_bot + Vector((0, 0, roof_z)),
                    p_bot + Vector((0, 0, -roof_z)),
                ],
                20,
                normal=n_roof,
                tint=0.96 - 0.03 * ti,
            )
            # Bottom soffit surface
            _poly(
                part,
                [
                    p_top - n_roof * th + Vector((0, 0, roof_z)),
                    p_top - n_roof * th + Vector((0, 0, -roof_z)),
                    p_bot - n_roof * th + Vector((0, 0, -roof_z)),
                    p_bot - n_roof * th + Vector((0, 0, roof_z)),
                ],
                6,
                normal=-n_roof,
                tint=0.72,
            )
            # Stepped shingle lip facing downslope
            _poly(
                part,
                [
                    p_bot + Vector((0, 0, roof_z)),
                    p_bot - n_roof * (0.08 if ti < tiers - 1 else th) + Vector((0, 0, roof_z)),
                    p_bot - n_roof * (0.08 if ti < tiers - 1 else th) + Vector((0, 0, -roof_z)),
                    p_bot + Vector((0, 0, -roof_z)),
                ],
                20 if ti < tiers - 1 else 6,
                normal=slope_dir,
                tint=0.80,
            )
            # Gable bargeboard fascia ends (+Z and -Z)
            for sz in (-1, 1):
                _poly(
                    part,
                    [
                        p_top + Vector((0, 0, sz * roof_z)),
                        p_bot + Vector((0, 0, sz * roof_z)),
                        p_bot - n_roof * th + Vector((0, 0, sz * roof_z)),
                        p_top - n_roof * th + Vector((0, 0, sz * roof_z)),
                    ],
                    6,
                    normal=Vector((0, 0, sz)),
                    tint=0.84,
                )

    # Continuous clean sloping timber bargeboards covering tier seams along ±Z gable edges
    for sx in (-1, 1):
        p_pk = Vector((0.0, peak_y + 0.06, 0.0))
        p_ev = Vector((sx * (eave_x + 0.04), eave_low_y + 0.02, 0.0))
        n_r = Vector((sx * (peak_y - eave_low_y), eave_x, 0.0)).normalized()
        for sz in (-1, 1):
            z0 = sz * (roof_z - 0.06)
            z1 = sz * (roof_z + 0.04)
            # Front/back bargeboard trim face + top edge + soffit
            _poly(part, [p_pk + Vector((0, 0, z1)), p_ev + Vector((0, 0, z1)), p_ev - n_r * 0.24 + Vector((0, 0, z1)), p_pk - n_r * 0.24 + Vector((0, 0, z1))], 6, normal=Vector((0, 0, sz)), tint=0.82)
            _poly(part, [p_pk + Vector((0, 0, z0)), p_pk + Vector((0, 0, z1)), p_ev + Vector((0, 0, z1)), p_ev + Vector((0, 0, z0))], 6, normal=n_r, tint=0.86)

    # Capped roof ridge beam (y = 7.0 m!) & exposed purlin tails under gable eaves
    plain_box(part, 0.0, 6.92, 0.0, 0.30, 0.16, roof_z * 2.04, 6, tint=0.85)
    for sz in (-1, 1):
        for px, py in ((0.0, 6.62), (-1.45, 5.10), (1.45, 5.10), (-2.42, 4.08), (2.42, 4.08)):
            plain_box(part, px, py, sz * 2.74, 0.16, 0.18, 0.62, 6, tint=0.80)

    # Weathered stone chimney rising through the -X roof slope (y = 4.5 .. 6.98 m)
    chamfer_box(part, -1.35, 5.85, -1.15, 0.88, 1.95, 0.88, 2, bevel=0.04, rng=rng, jitter=0.012)
    chamfer_box(part, -1.35, 6.86, -1.15, 1.04, 0.24, 1.04, 3, bevel=0.035, rng=rng, jitter=0.008)

    # Vermilion alpine cloth pennant hanging cleanly on right side under eaves + climbing ivy & grounded moss
    add_vermilion_banner(part, Vector((1.78, 4.18, 2.66)), Vector((0, 0, 1)), 0.38, 1.18, seed=2.4)
    add_ivy_strand(part, Vector((-2.42, 3.65, 2.05)), Vector((0.04, -1, 0.03)), Vector((-1, 0, 0.3)), 3.3, rng, leaf_scale=0.18, step=0.26)
    add_ivy_strand(part, Vector((2.42, 3.15, -1.80)), Vector((0, -1, 0.05)), Vector((1, 0, -0.2)), 2.9, rng, leaf_scale=0.17, step=0.26)
    add_moss_tuft(part, Vector((-2.28, 0.02, 2.26)), 0.28, 0.14, 0.24, rng)

    return part


# ---------------------------------------------------------------------------
# 3. ABBEY (kind 10) — Rectangular Ruined Limestone House (6 x 8 x 5 m)
# ---------------------------------------------------------------------------

def build_abbey(PartCls):
    rng = random.Random(1003)
    part = PartCls('abbey')
    part.norm_scale = (6.0, 8.0, 5.0)
    part.ao_distance = 1.2

    # Grounding stone foundation skirt below y = 0
    plain_box(part, 0.0, -0.35, 0.0, 5.80, 0.72, 4.76, 4, tint=0.80, skip=('+y', '-y'))

    # Flagstone floor & mossy stepped perimeter plinth (y = 0 .. 0.65 m)
    chamfer_box(part, 0.0, 0.26, 0.0, 5.92, 0.52, 4.90, 4, bevel=0.05, rng=rng, jitter=0.015, tint=0.86, skip=('-y',))
    # Inner stone floor paving
    plain_box(part, 0.0, 0.48, 0.0, 4.90, 0.12, 3.90, 2, tint=0.84)

    # Thick hollow ruined masonry walls (wall thickness ~0.58 m)
    # 4 corner stepped coursed pilaster buttresses (3 stepped tiers each for rich coursed stonework)
    for sx in (-1, 1):
        for sz in (-1, 1):
            top_b = 4.65 if sx < 0 else 3.95
            y_m1 = top_b * 0.36
            y_m2 = top_b * 0.72
            chamfer_box(part, sx * 2.74, y_m1 * 0.5, sz * 2.26, 0.68, y_m1, 0.68, 4 if sz < 0 else 2, bevel=0.04, rng=rng, jitter=0.012, skip=('-y',))
            chamfer_box(part, sx * 2.72, (y_m1 + y_m2) * 0.5, sz * 2.24, 0.60, y_m2 - y_m1 - 0.02, 0.60, stone_tag(rng), bevel=0.038, rng=rng, jitter=0.012)
            chamfer_box(part, sx * 2.70, (y_m2 + top_b) * 0.5, sz * 2.22, 0.54, top_b - y_m2 - 0.02, 0.54, stone_tag(rng), bevel=0.036, rng=rng, jitter=0.010, taper_top=0.88)
            chamfer_box(part, sx * 2.70, top_b + 0.12, sz * 2.22, 0.54, 0.24, 0.54, 3, bevel=0.032, rng=rng)

    # WEST GABLE WALL (x = -2.65 m) — Tall ruined cathedral gable peaking at y = 8.0 m!
    # Lower wall flanking tall lancet arch (z in [-2.2, -0.68] and [0.68, 2.2])
    for sz in (-1, 1):
        chamfer_box(part, -2.65, 2.45, sz * 1.44, 0.58, 3.95, 1.54, 1, bevel=0.04, rng=rng, jitter=0.012)
        ashlar_strip(part, Vector((-2.94, 0, sz * 0.72)), Vector((-2.94, 0, sz * 2.18)) if sz > 0 else Vector((-2.94, 0, -2.18)), 0.55, 1.25, 0.12, Vector((-1, 0, 0)), rng, block_len=0.62, mossy=True)
    # Below lancet sill
    chamfer_box(part, -2.65, 1.05, 0.0, 0.58, 1.15, 1.46, 2, bevel=0.035, rng=rng, jitter=0.01)
    chamfer_box(part, -2.65, 1.68, 0.0, 0.72, 0.18, 1.58, 3, bevel=0.03)  # Window sill
    # Lancet arch voussoirs (open sky visible through the ruined stone arch!)
    add_round_arch_voussoirs(part, Vector((-2.65, 3.72, 0.0)), Vector((0, 0, 1)), Vector((-1, 0, 0)), 0.64, 1.04, 0.64, 9, rng, bevel=0.03, keystone_boost=0.10, rune_on_keystone=True)
    # Upper stepped gable courses rising asymmetrically to y = 8.0 m!
    gable_courses = [
        (4.42, 5.12, -2.15, 2.15),
        (5.12, 5.82, -1.78, 1.82),
        (5.82, 6.52, -1.35, 1.42),
        (6.52, 7.22, -0.95, 0.92),
        (7.22, 7.98, -0.52, 0.44),
    ]
    for ci, (y0, y1, z0, z1) in enumerate(gable_courses):
        chamfer_box(part, -2.65, (y0 + y1) * 0.5, (z0 + z1) * 0.5, 0.56, y1 - y0 - 0.02, z1 - z0, stone_tag(rng, bright=(ci == 4)), bevel=0.038, rng=rng, jitter=0.014)
        # Exterior relief blocks
        ashlar_strip(part, Vector((-2.94, 0, z0 + 0.08)), Vector((-2.94, 0, z1 - 0.08)), y0, y1, 0.10, Vector((-1, 0, 0)), rng, block_len=0.72, stagger=(ci % 2) * 0.3)

    # EAST GABLE WALL (x = +2.65 m) — Arched doorway & lower broken gable peaking around y = 6.35 m
    for sz in (-1, 1):
        chamfer_box(part, 2.65, 2.15, sz * 1.46, 0.58, 3.35, 1.48, stone_tag(rng), bevel=0.04, rng=rng, jitter=0.012)
    add_round_arch_voussoirs(part, Vector((2.65, 2.55, 0.0)), Vector((0, 0, 1)), Vector((1, 0, 0)), 0.72, 1.12, 0.64, 9, rng, bevel=0.03, keystone_boost=0.10)
    # Jagged ruined upper east gable courses
    for y0, y1, z0, z1 in ((3.65, 4.35, -2.05, 1.88), (4.35, 5.05, -1.55, 1.32), (5.05, 5.75, -1.02, 0.62), (5.75, 6.38, -0.58, 0.12)):
        chamfer_box(part, 2.65, (y0 + y1) * 0.5, (z0 + z1) * 0.5, 0.56, y1 - y0 - 0.02, z1 - z0, stone_tag(rng), bevel=0.038, rng=rng, jitter=0.014)

    # LONG NAVE SIDE WALLS (z = ±2.18 m) — broken open roofline with arched windows!
    for sz in (-1, 1):
        wz = sz * 2.18
        n_w = Vector((0, 0, sz))
        # Lower continuous wall up to window sill y = 1.65 m
        chamfer_box(part, 0.0, 1.08, wz, 5.05, 1.18, 0.54, 2, bevel=0.035, rng=rng, jitter=0.012)
        ashlar_strip(part, Vector((-2.45, 0, wz + sz * 0.27)), Vector((2.45, 0, wz + sz * 0.27)), 0.54, 1.12, 0.12, n_w, rng, block_len=0.76, mossy=True)
        ashlar_strip(part, Vector((-2.45, 0, wz + sz * 0.27)), Vector((2.45, 0, wz + sz * 0.27)), 1.12, 1.68, 0.12, n_w, rng, block_len=0.74, stagger=0.35)
        # Piers between the two arched nave windows (windows centered at x = -1.15 and x = +1.15)
        pier_specs = [
            (-2.18, 0.72, 4.45),
            (0.0, 0.86, 4.25 if sz > 0 else 3.85),
            (2.18, 0.72, 3.65 if sz > 0 else 4.10),
        ]
        for px, pw, p_top in pier_specs:
            h = p_top - 1.64
            chamfer_box(part, px, 1.64 + h * 0.5, wz, pw, h, 0.54, stone_tag(rng), bevel=0.038, rng=rng, jitter=0.012)
        # Window arches & sills on intact western bay (and broken half-arch on eastern bay for authentic ruin look!)
        for wx, intact in ((-1.12, True), (1.12, sz < 0)):
            chamfer_box(part, wx, 1.68, wz, 1.38, 0.18, 0.66, 3, bevel=0.028)
            if intact:
                add_round_arch_voussoirs(part, Vector((wx, 3.15, wz)), Vector((1, 0, 0)), n_w, 0.56, 0.90, 0.58, 7, rng, bevel=0.025, keystone_boost=0.07)
                # Upper spandrel courses above intact window
                chamfer_box(part, wx, 4.25, wz, 1.68, 0.58, 0.52, stone_tag(rng), bevel=0.035, rng=rng, jitter=0.012)
            else:
                # Broken stepped coping stones above open ruined bay
                chamfer_box(part, wx - 0.42, 3.32, wz, 0.52, 0.46, 0.52, 4, bevel=0.035, rng=rng, jitter=0.015)

    # Remnant weathered timber roof rafters & partial broken shingled roof patch over the intact west bay!
    for rx in (-2.05, -1.25, -0.45):
        for sz in (-1, 1):
            # Sloped timber rafter from eaves (y=4.45, z=sz*2.38) up to ridge (y=7.35, z=0)
            p_a = Vector((rx, 4.42, sz * 2.42))
            p_b = Vector((rx, 7.38, 0.0))
            if rx > -0.8 and sz > 0:
                p_b = p_a.lerp(p_b, 0.62)  # Snapped broken rafter!
            d_r = (p_b - p_a).normalized()
            n_r = Vector((0.0, d_r.z * sz, -d_r.y * sz)).normalized()
            if n_r.y < 0:
                n_r = -n_r
            hw = 0.09
            th = 0.14
            for side_x in (-1, 1):
                _poly(part, [p_a + Vector((side_x * hw, 0, 0)), p_b + Vector((side_x * hw, 0, 0)), p_b - n_r * th + Vector((side_x * hw, 0, 0)), p_a - n_r * th + Vector((side_x * hw, 0, 0))], 6, normal=Vector((side_x, 0, 0)), tint=0.78)
            _poly(part, [p_a + Vector((-hw, 0, 0)), p_a + Vector((hw, 0, 0)), p_b + Vector((hw, 0, 0)), p_b + Vector((-hw, 0, 0))], 6, normal=n_r, tint=0.84)
            _poly(part, [p_a - n_r * th + Vector((hw, 0, 0)), p_a - n_r * th + Vector((-hw, 0, 0)), p_b - n_r * th + Vector((-hw, 0, 0)), p_b - n_r * th + Vector((hw, 0, 0))], 6, normal=-n_r, tint=0.70)

    # Partial remnant shingled roof slope on NW quarter (x in [-2.55, -0.85], z in [-2.48, 0.0])
    p_t = Vector((-2.55, 7.48, 0.0))
    p_b = Vector((-2.55, 4.46, -2.52))
    n_sh = Vector((0.0, 2.52, -3.02)).normalized()
    for sx_a, sx_b, frac in ((-2.55, -1.55, 1.0), (-1.55, -0.82, 0.72)):
        top_0 = Vector((sx_a, 7.48, 0.0))
        top_1 = Vector((sx_b, 7.48, 0.0))
        bot_0 = top_0.lerp(Vector((sx_a, 4.46, -2.52)), frac)
        bot_1 = top_1.lerp(Vector((sx_b, 4.46, -2.52)), frac * 0.86)
        _poly(part, [top_0, top_1, bot_1, bot_0], 20, normal=n_sh, tint=0.92)
        _poly(part, [top_1 - n_sh * 0.14, top_0 - n_sh * 0.14, bot_0 - n_sh * 0.14, bot_1 - n_sh * 0.14], 6, normal=-n_sh, tint=0.72)

    # Fallen tumbled masonry rubble blocks inside & beside the ruin
    for rx, rz, rw, rh, rd, ryaw in (
        (1.05, 0.82, 0.72, 0.42, 0.56, 0.4),
        (1.52, 0.35, 0.55, 0.36, 0.48, -0.6),
        (-0.85, -0.92, 0.68, 0.38, 0.52, 0.9),
        (2.42, 2.38, 0.58, 0.36, 0.48, 0.25),
    ):
        chamfer_box(part, rx, 0.50 + rh * 0.42, rz, rw, rh, rd, stone_tag(rng, mossy=True), bevel=0.035, rng=rng, jitter=0.012, yaw=ryaw, skip=('-y',))

    # Tattered vermilion cloth tapestry draped proud of the east portal masonry
    add_vermilion_banner(part, Vector((3.14, 3.65, -1.24)), Vector((1, 0, 0)), 0.56, 2.25, seed=3.1)

    # Lush 3D ivy curtains & mossy wall caps
    add_ivy_strand(part, Vector((-2.95, 5.4, 0.85)), Vector((0, -1, 0.14)), Vector((-1, 0, 0)), 4.6, rng, leaf_scale=0.20, step=0.30)
    add_ivy_strand(part, Vector((-0.65, 4.45, 2.48)), Vector((0.10, -1, 0)), Vector((0, 0, 1)), 3.8, rng, leaf_scale=0.19, step=0.28)
    add_ivy_strand(part, Vector((1.55, 3.95, -2.48)), Vector((-0.08, -1, 0)), Vector((0, 0, -1)), 3.4, rng, leaf_scale=0.19, step=0.28)
    add_moss_tuft(part, Vector((1.12, 3.55, 2.18)), 0.35, 0.15, 0.28, rng)
    add_moss_tuft(part, Vector((2.65, 6.38, -0.25)), 0.32, 0.14, 0.34, rng)
    add_moss_tuft(part, Vector((-2.74, 4.78, 2.26)), 0.30, 0.14, 0.30, rng)

    return part


# ---------------------------------------------------------------------------
# 4. PIER (kind 11) — Stacked Aqueduct Pier (1.8 x 9 x 2 m)
# ---------------------------------------------------------------------------

def build_pier(PartCls):
    rng = random.Random(1104)
    part = PartCls('pier')
    part.norm_scale = (1.8, 9.0, 2.0)
    part.ao_distance = 1.0

    # Deep hillside grounding skirt below y = 0 (prevents floating on valley slopes)
    plain_box(part, 0.0, -0.65, 0.0, 1.76, 1.32, 1.96, 4, tint=0.80, skip=('+y', '-y'))

    # Stepped heavy stone plinth base (y = 0.0 .. 1.35 m)
    chamfer_box(part, 0.0, 0.36, 0.0, 1.80, 0.72, 2.00, 4, bevel=0.048, rng=rng, jitter=0.014, tint=0.86, skip=('-y',))
    chamfer_box(part, 0.0, 1.02, 0.0, 1.62, 0.62, 1.82, 2, bevel=0.042, rng=rng, jitter=0.012, tint=0.90, skip=('-y',), taper_top=0.95)

    # Stacked individual coursed limestone shaft (y = 1.33 .. 8.15 m, subtle upward taper)
    # Central solid core for watertight seams
    plain_box(part, 0.0, 4.74, 0.0, 1.30, 6.80, 1.48, 1, tint=0.86, skip=('+y', '-y'), taper_top=0.92)

    courses = 10
    y_bot, y_top = 1.34, 8.12
    ch = (y_top - y_bot) / courses
    for j in range(courses):
        cy0 = y_bot + j * ch
        cy1 = cy0 + ch
        t = (j + 0.5) / courses
        # Mid-height projecting stone belt course at course 4
        if j == 4:
            chamfer_box(part, 0.0, (cy0 + cy1) * 0.5, 0.0, 1.66, ch * 0.88, 1.86, 3, bevel=0.04, rng=rng, jitter=0.01, tint=0.95)
            continue
        w_x = 1.50 * (1.0 - 0.08 * t) + rng.uniform(-0.025, 0.025)
        w_z = 1.70 * (1.0 - 0.08 * t) + rng.uniform(-0.025, 0.025)
        # Split each course into 2 staggered dressed blocks (alternating split axis X vs Z)
        if j % 2 == 0:
            split_x = rng.uniform(-0.14, 0.14)
            lw = (w_x * 0.5 + split_x) - 0.015
            rw = (w_x * 0.5 - split_x) - 0.015
            chamfer_box(part, -w_x * 0.5 + lw * 0.5, (cy0 + cy1) * 0.5, rng.uniform(-0.015, 0.015), lw, ch - 0.02, w_z, stone_tag(rng, mossy=(j == 0)), bevel=0.036, rng=rng, jitter=0.010)
            chamfer_box(part, w_x * 0.5 - rw * 0.5, (cy0 + cy1) * 0.5, rng.uniform(-0.015, 0.015), rw, ch - 0.02, w_z, stone_tag(rng, mossy=(j == 0)), bevel=0.036, rng=rng, jitter=0.010)
        else:
            split_z = rng.uniform(-0.16, 0.16)
            fw = (w_z * 0.5 + split_z) - 0.015
            bw = (w_z * 0.5 - split_z) - 0.015
            chamfer_box(part, rng.uniform(-0.015, 0.015), (cy0 + cy1) * 0.5, -w_z * 0.5 + fw * 0.5, w_x, ch - 0.02, fw, stone_tag(rng), bevel=0.036, rng=rng, jitter=0.010)
            chamfer_box(part, rng.uniform(-0.015, 0.015), (cy0 + cy1) * 0.5, w_z * 0.5 - bw * 0.5, w_x, ch - 0.02, bw, stone_tag(rng), bevel=0.036, rng=rng, jitter=0.010)

    # Flared stepped impost capital (y = 8.12 .. 9.00 m) — FLAT top at exact y = 9.00 m!
    chamfer_box(part, 0.0, 8.34, 0.0, 1.62, 0.44, 1.82, 2, bevel=0.038, rng=rng, jitter=0.008, tint=0.92, taper_top=1.08)
    chamfer_box(part, 0.0, 8.78, 0.0, 1.80, 0.44, 2.00, 3, bevel=0.04, rng=rng, jitter=0.006, tint=0.96)

    # Hanging ivy & moss tufts (hugging pier stonework cleanly within footprint)
    add_ivy_strand(part, Vector((0.68, 8.55, 0.68)), Vector((0.0, -1, 0.02)), Vector((0.7, 0, 0.7)), 3.8, rng, leaf_scale=0.14, step=0.28)
    add_ivy_strand(part, Vector((-0.66, 4.75, -0.66)), Vector((0.0, -1, -0.02)), Vector((-0.7, 0, -0.7)), 3.6, rng, leaf_scale=0.14, step=0.28)
    add_moss_tuft(part, Vector((-0.68, 1.33, 0.74)), 0.20, 0.11, 0.20, rng)
    add_moss_tuft(part, Vector((0.70, 4.46, -0.76)), 0.18, 0.10, 0.18, rng)

    return part


# ---------------------------------------------------------------------------
# 5. ARCADE (kind 12) — Round Arch SPAN ONLY (8 x 4 x 2 m)
# ---------------------------------------------------------------------------

def build_arcade(PartCls):
    """Open round arch span: springs from pier tops at x=±4, y=0; flat walkable top at y=4."""
    rng = random.Random(1205)
    part = PartCls('arcade')
    part.norm_scale = (8.0, 4.0, 2.0)
    part.ao_distance = 1.0

    # Arch geometry:
    # Span X = [-4.0, +4.0], Height Y = [0.0, 4.0], Depth Z = [-1.0, +1.0].
    # Open semicircular arch centered at (0, 0.04), inner radius R_in = 3.05 m (crown at y=3.09 m).
    # Voussoir ring R_in = 3.05 -> R_out = 3.58 m (keystone top y = 3.74 m).
    # Spandrels fill cleanly from x = ±4.0 inward to the arch extrados up to y = 3.74 m.
    # Flat walkable stone deck sits squarely at y = 3.74 .. 4.00 m across full x in [-4.0, +4.0]!
    r_in = 3.05
    r_out = 3.58
    arch_cy = 0.04

    # 1. Bold 15-stone round arch voussoir ring with projecting rune-carved keystone
    add_round_arch_voussoirs(
        part,
        Vector((0.0, arch_cy, 0.0)),
        Vector((1, 0, 0)),
        Vector((0, 0, 1)),
        r_in,
        r_out,
        1.94,
        15,
        rng,
        bevel=0.036,
        keystone_boost=0.14,
        keystone_depth_boost=0.08,
        rune_on_keystone=True,
    )

    # 2. Springer abutment pads at x = ±(3.05 .. 4.00), y = 0.0 .. 0.34 (sit cleanly on pier tops!)
    for sx in (-1, 1):
        chamfer_box(part, sx * 3.52, 0.17, 0.0, 0.96, 0.34, 1.94, 3, bevel=0.032, rng=rng, jitter=0.006, tint=0.94)

    # 3. Coursed limestone spandrel walls filling left & right haunches cleanly out to x = ±4.0
    # Horizontal courses from y = 0.34 up to y = 3.72 m; each course terminates flush against the arch ring!
    spandrel_courses = 6
    y_s0, y_s1 = 0.34, 3.72
    sh = (y_s1 - y_s0) / spandrel_courses
    for j in range(spandrel_courses):
        cy0 = y_s0 + j * sh
        cy1 = cy0 + sh
        ymid = (cy0 + cy1) * 0.5
        dy_top = max(0.0, cy1 - arch_cy)
        dy_bot = max(0.0, cy0 - arch_cy)
        # Inner x meeting the arch extrados (slightly tucked inside r_out so zero pinhole gap!)
        x_in_bot = sqrt(max(0.0, (r_out - 0.10) ** 2 - dy_bot ** 2)) if dy_bot < (r_out - 0.10) else 0.0
        x_in_top = sqrt(max(0.0, (r_out - 0.10) ** 2 - dy_top ** 2)) if dy_top < (r_out - 0.10) else 0.0
        x_in_mid = 0.5 * (x_in_bot + x_in_top)

        if j == spandrel_courses - 1 and x_in_mid < 0.8:
            # Top continuous frieze course across the crown spandrels (split around projecting keystone)
            for sx in (-1, 1):
                xa, xb = 0.34, 4.00
                p0 = Vector((sx * xa, 0, 0))
                p1 = Vector((sx * xb, 0, 0))
                if sx < 0:
                    p0, p1 = p1, p0
                # Core fill
                plain_box(part, sx * (xa + xb) * 0.5, ymid, 0.0, xb - xa, sh, 1.76, 1, tint=0.88)
                # Individual beveled ashlar facing blocks on both +Z and -Z
                ashlar_strip(part, Vector((p0.x, 0, 0.88)), Vector((p1.x, 0, 0.88)), cy0, cy1, 0.16, Vector((0, 0, 1)), rng, block_len=0.84, stagger=0.25, bevel=0.03)
                ashlar_strip(part, Vector((p1.x, 0, -0.88)), Vector((p0.x, 0, -0.88)), cy0, cy1, 0.16, Vector((0, 0, -1)), rng, block_len=0.84, stagger=0.45, bevel=0.03)
        else:
            for sx in (-1, 1):
                # Trapezoidal watertight core wedge matching the arch curve
                hd = 0.87
                v_a = Vector((sx * x_in_bot, cy0, hd))
                v_b = Vector((sx * 4.00, cy0, hd))
                v_c = Vector((sx * 4.00, cy1, hd))
                v_d = Vector((sx * x_in_top, cy1, hd))
                w_a = Vector((sx * x_in_bot, cy0, -hd))
                w_b = Vector((sx * 4.00, cy0, -hd))
                w_c = Vector((sx * 4.00, cy1, -hd))
                w_d = Vector((sx * x_in_top, cy1, -hd))
                t_c = stone_tag(rng)
                _poly(part, [v_a, v_b, v_c, v_d], t_c, normal=Vector((0, 0, 1)), tint=0.88)
                _poly(part, [w_b, w_a, w_d, w_c], t_c, normal=Vector((0, 0, -1)), tint=0.88)
                _poly(part, [v_b, w_b, w_c, v_c], t_c, normal=Vector((sx, 0, 0)), tint=0.86)
                _poly(part, [v_d, v_c, w_c, w_d], t_c, normal=UP, tint=0.90)

                # Individual beveled ashlar facing blocks spanning from x_in_top+0.05 to 4.00
                x_face_in = max(x_in_bot, x_in_top)
                if 4.00 - x_face_in > 0.30:
                    p0 = Vector((sx * x_face_in, 0, 0.88))
                    p1 = Vector((sx * 4.00, 0, 0.88))
                    if sx < 0:
                        p0, p1 = p1, p0
                    ashlar_strip(part, p0, p1, cy0, cy1, 0.16, Vector((0, 0, 1)), rng, block_len=0.78, stagger=(j % 2) * 0.34, bevel=0.028)
                    q0 = Vector((sx * 4.00, 0, -0.88))
                    q1 = Vector((sx * x_face_in, 0, -0.88))
                    if sx < 0:
                        q0, q1 = q1, q0
                    ashlar_strip(part, q0, q1, cy0, cy1, 0.16, Vector((0, 0, -1)), rng, block_len=0.78, stagger=(j % 2) * 0.34, bevel=0.028)

    # 4. Projecting cornice & FLAT WALKABLE TOP DECK at exact y = 4.00 m (normalized y = 1.0)!
    # Paved in 8 individual chamfered flagstone deck slabs across [-4.0, +4.0]
    slab_w = 8.0 / 8.0
    for k in range(8):
        sx_c = -4.0 + (k + 0.5) * slab_w
        chamfer_box(
            part,
            sx_c,
            3.86,
            0.0,
            slab_w - 0.015,
            0.28,
            2.00,
            3 if k % 2 == 0 else 1,
            bevel=0.032,
            rng=rng,
            jitter=0.004,
            tint=rng.uniform(0.90, 0.98),
        )

    # 5. Hanging 3D ivy garlands & moss tufts on spandrel shoulders (echoing reference PNG 1!)
    add_ivy_strand(part, Vector((-2.35, 3.72, 0.98)), Vector((-0.18, -1, 0)), Vector((0, 0, 1)), 2.55, rng, leaf_scale=0.18, step=0.25)
    add_ivy_strand(part, Vector((1.75, 3.78, 0.98)), Vector((0.12, -1, 0)), Vector((0, 0, 1)), 1.95, rng, leaf_scale=0.17, step=0.25)
    add_ivy_strand(part, Vector((2.65, 3.68, -0.98)), Vector((0.15, -1, 0)), Vector((0, 0, -1)), 2.45, rng, leaf_scale=0.18, step=0.25)
    add_ivy_strand(part, Vector((-1.45, 3.76, -0.98)), Vector((-0.10, -1, 0)), Vector((0, 0, -1)), 1.75, rng, leaf_scale=0.16, step=0.24)
    add_moss_tuft(part, Vector((-3.55, 0.34, 0.88)), 0.30, 0.11, 0.16, rng)
    add_moss_tuft(part, Vector((3.52, 0.34, -0.88)), 0.28, 0.11, 0.16, rng)

    return part


# ---------------------------------------------------------------------------
# 6. ALTAR (kind 13) — Shrine Altar Raised Low Flat Dais (3 x 0.9 x 3 m)
# ---------------------------------------------------------------------------

def build_altar(PartCls):
    """Three-tier carved stone shrine dais (flat walkable top at y = 0.9 m) with inlaid rune mandala."""
    rng = random.Random(1306)
    part = PartCls('altar')
    part.norm_scale = (3.0, 0.9, 3.0)
    part.ao_distance = 0.55

    # Grounding stone foundation skirt below y = 0 (seats cleanly on meadow slopes)
    plain_box(part, 0.0, -0.18, 0.0, 2.94, 0.38, 2.94, 4, tint=0.80, skip=('+y', '-y'))

    # Tier 1: Wide bottom step (y = 0.0 .. 0.30 m, 3.0 x 3.0 m) built from dressed perimeter stone blocks
    plain_box(part, 0.0, 0.14, 0.0, 2.86, 0.28, 2.86, 4, tint=0.84, skip=('-y',))
    for face_i in range(4):
        yaw = face_i * (pi * 0.5)
        n_out = _rot_y(Vector((0, 0, 1)), yaw)
        r_vec = _rot_y(Vector((1, 0, 0)), yaw)
        ashlar_strip(part, n_out * 1.44 - r_vec * 1.48, n_out * 1.44 + r_vec * 1.48, 0.0, 0.30, 0.22, n_out, rng, block_len=0.72, mossy=True, bevel=0.028)

    # Tier 2: Middle step (y = 0.30 .. 0.60 m, 2.52 x 2.52 m)
    plain_box(part, 0.0, 0.44, 0.0, 2.40, 0.28, 2.40, 2, tint=0.88, skip=('-y',))
    for face_i in range(4):
        yaw = face_i * (pi * 0.5)
        n_out = _rot_y(Vector((0, 0, 1)), yaw)
        r_vec = _rot_y(Vector((1, 0, 0)), yaw)
        ashlar_strip(part, n_out * 1.22 - r_vec * 1.24, n_out * 1.22 + r_vec * 1.24, 0.30, 0.60, 0.22, n_out, rng, block_len=0.64, stagger=0.25, bevel=0.028)

    # Tier 3: Top sacred dais slab (y = 0.60 .. 0.90 m, 2.08 x 2.08 m, FLAT top at exact y = 0.90 m!)
    chamfer_box(part, 0.0, 0.75, 0.0, 2.08, 0.30, 2.08, 3, bevel=0.036, rng=rng, jitter=0.004, tint=0.95)
    # 4 corner carved cap cornerstones seated flush at y = 0.896 m
    for sx in (-1, 1):
        for sz in (-1, 1):
            chamfer_box(part, sx * 0.92, 0.746, sz * 0.92, 0.34, 0.30, 0.34, 2, bevel=0.026, rng=rng, jitter=0.002, tint=0.92)

    # Carved 3D rune diamond mandala inlaid visibly flush on top of the flat dais (y = 0.90 m, tag 24 -> glows on lit!)
    add_carved_rune_diamond(part, Vector((0.0, 0.904, 0.0)), UP, Vector((0, 0, -1)), 1.18, depth=0.010, frame=True)
    # 4 cardinal rune rays connecting the center mandala to the outer edge
    for face_i in range(4):
        yaw = face_i * (pi * 0.5)
        d = _rot_y(Vector((0, 0, 1)), yaw)
        r = _rot_y(Vector((1, 0, 0)), yaw)
        p0 = d * 0.72 + UP * 0.904
        p1 = d * 1.00 + UP * 0.904
        _poly(part, [p0 - r * 0.045, p0 + r * 0.045, p1 + r * 0.045, p1 - r * 0.045], 24, normal=UP, tint=0.98)
        # Smaller carved diamond rune centered inside each of the 4 vertical upper risers (y=0.60..0.90)
        add_carved_rune_diamond(part, d * 1.045 + UP * 0.75, d, UP, 0.14, depth=0.022, frame=False)

    # Vermilion cloth offering runner draped cleanly proud over all 3 front (+Z) stone steps!
    runner_pts = [
        (Vector((0.0, 0.910, 0.72)), UP),
        (Vector((0.0, 0.908, 1.07)), Vector((0, 0.7, 0.7))),
        (Vector((0.0, 0.616, 1.09)), Vector((0, 0, 1))),
        (Vector((0.0, 0.614, 1.38)), Vector((0, 0.7, 0.7))),
        (Vector((0.0, 0.316, 1.40)), Vector((0, 0, 1))),
        (Vector((0.0, 0.314, 1.60)), Vector((0, 0.7, 0.7))),
        (Vector((0.0, 0.06, 1.62)), Vector((0, 0, 1))),
    ]
    hw = 0.24
    for i in range(len(runner_pts) - 1):
        p0, n0 = runner_pts[i]
        p1, n1 = runner_pts[i + 1]
        n_avg = (n0 + n1).normalized()
        _poly(
            part,
            [p0 + Vector((-hw, 0, 0)), p0 + Vector((hw, 0, 0)), p1 + Vector((hw, 0, 0)), p1 + Vector((-hw, 0, 0))],
            12,
            normal=n_avg,
            tint=0.96,
            sway=0.0,
        )

    # Moss cushions tucked into step corners
    add_moss_tuft(part, Vector((-1.32, 0.30, -1.32)), 0.22, 0.09, 0.22, rng)
    add_moss_tuft(part, Vector((1.30, 0.30, -1.28)), 0.19, 0.08, 0.21, rng)
    add_moss_tuft(part, Vector((-1.10, 0.60, 1.12)), 0.17, 0.07, 0.17, rng)

    return part


# ---------------------------------------------------------------------------
# 7. STELE (kind 14) — Sacred Towering Rune Shrine Obelisk (2 x 12 x 2 m)
# ---------------------------------------------------------------------------

def build_stele(PartCls):
    """Monumental 12m carved rune obelisk directly inspired by the two reference PNGs."""
    rng = random.Random(1407)
    part = PartCls('stele')
    part.norm_scale = (2.0, 12.0, 2.0)
    part.ao_distance = 0.9

    # Grounding stone foundation skirt below y = 0
    plain_box(part, 0.0, -0.35, 0.0, 1.94, 0.72, 1.94, 4, tint=0.80, skip=('+y', '-y'))

    # Stepped heavy stone pedestal plinth (y = 0.0 .. 1.72 m)
    chamfer_box(part, 0.0, 0.36, 0.0, 2.00, 0.72, 2.00, 4, bevel=0.055, rng=rng, jitter=0.014, tint=0.86, skip=('-y',))
    chamfer_box(part, 0.0, 1.00, 0.0, 1.72, 0.56, 1.72, 2, bevel=0.048, rng=rng, jitter=0.012, tint=0.90, taper_top=0.92)
    chamfer_box(part, 0.0, 1.50, 0.0, 1.46, 0.44, 1.46, 3, bevel=0.042, rng=rng, jitter=0.010, tint=0.94, taper_top=0.90)

    # Towering segmented tapered limestone monolith shaft (y = 1.72 .. 10.65 m)
    # 6 dressed monolith drums sized so the upper diamond rune sits cleanly inside one monolithic face!
    drum_ys = (1.72, 3.05, 4.45, 6.20, 8.20, 10.65)
    for j in range(len(drum_ys) - 1):
        y0, y1 = drum_ys[j], drum_ys[j + 1]
        t0 = (y0 - 1.72) / (10.65 - 1.72)
        t1 = (y1 - 1.72) / (10.65 - 1.72)
        w0 = 1.28 * (1.0 - 0.24 * t0)
        w1 = 1.28 * (1.0 - 0.24 * t1)
        chamfer_box(
            part,
            rng.uniform(-0.008, 0.008),
            (y0 + y1) * 0.5,
            rng.uniform(-0.008, 0.008),
            w0,
            (y1 - y0) - 0.024,
            w0,
            3 if j == 4 else stone_tag(rng, mossy=(j == 0)),
            bevel=0.075,
            rng=rng,
            jitter=0.010,
            tint=rng.uniform(0.88, 0.98),
            taper_top=w1 / w0,
        )

    # Carved collar molding & steep beveled pyramidion obelisk crown (y = 10.65 .. 12.00 m!)
    chamfer_box(part, 0.0, 10.82, 0.0, 1.12, 0.34, 1.12, 3, bevel=0.045, rng=rng, jitter=0.008, tint=0.96)
    chamfer_box(part, 0.0, 11.42, 0.0, 0.98, 0.92, 0.98, 1, bevel=0.06, rng=rng, jitter=0.008, tint=0.94, taper_top=0.38)
    # Finial apex cap reaching exact y = 12.00 m (normalized y = 1.0)
    chamfer_box(part, 0.0, 11.92, 0.0, 0.36, 0.16, 0.36, 3, bevel=0.035, tint=0.98, taper_top=0.45)

    # ICONIC CARVED RUNE DIAMONDS & SPIRAL GLYPHS on all 4 faces!
    for face_i in range(4):
        yaw = face_i * (pi * 0.5)
        n_out = _rot_y(Vector((0, 0, 1)), yaw)
        # Upper prominent diamond-in-diamond rune centered cleanly inside the top monolith drum (y = 9.42 m!)
        t_u = (9.42 - 1.72) / (10.65 - 1.72)
        half_u = 0.64 * (1.0 - 0.24 * t_u)
        add_carved_rune_diamond(part, n_out * half_u + UP * 9.42, n_out, UP, 0.84, depth=0.055, frame=True)

        # Lower carved spiral-and-stem glyph (y = 4.95 m, below the cloth wrap — matching reference PNG 2!)
        t_m = (4.95 - 1.72) / (10.65 - 1.72)
        half_m = 0.64 * (1.0 - 0.24 * t_m)
        add_carved_glyph_bars(part, n_out * half_m + UP * 4.95, n_out, UP, 0.62, 2.35, depth=0.045)

        # Secondary small rune diamond near base (y = 2.40 m)
        t_b = (2.40 - 1.72) / (10.65 - 1.72)
        half_b = 0.64 * (1.0 - 0.24 * t_b)
        add_carved_rune_diamond(part, n_out * half_b + UP * 2.40, n_out, UP, 0.44, depth=0.04, frame=False)

    # ICONIC BRIGHT VERMILION CLOTH WRAP & TWO WIND-BLOWN FORKED RIBBONS (y = 7.35 .. 8.15 m!)
    t_c = (7.75 - 1.72) / (10.65 - 1.72)
    wrap_w = 1.28 * (1.0 - 0.24 * t_c) + 0.14
    # Multi-fold wrapped vermilion cloth band hugging the shaft (sway = 0)
    chamfer_box(part, 0.0, 7.62, 0.0, wrap_w, 0.42, wrap_w, 12, bevel=0.06, rng=rng, jitter=0.015, tint=0.96)
    chamfer_box(part, 0.0, 7.96, 0.0, wrap_w * 0.98, 0.34, wrap_w * 0.98, 12, bevel=0.055, rng=rng, jitter=0.014, tint=1.0)
    # Cloth knot bolster on +X side
    knot_x = wrap_w * 0.52
    chamfer_box(part, knot_x, 7.76, 0.08, 0.30, 0.46, 0.36, 12, bevel=0.06, tint=0.98)
    # Two flowing wind-swaying forked vermilion ribbons streaming out from the knot!
    # (Kept high at y ~ 7.5 m; slight reach beyond x=0.5 normalized for iconic silhouette!)
    add_vermilion_ribbon(part, Vector((knot_x + 0.05, 7.88, 0.08)), Vector((1.0, 0.06, 0.10)), 0.36, 1.55, segs=8, droop=0.38, wave_amp=0.14, seed=0.4)
    add_vermilion_ribbon(part, Vector((knot_x + 0.05, 7.56, -0.02)), Vector((0.96, -0.08, -0.18)), 0.28, 1.28, segs=7, droop=0.48, wave_amp=0.12, seed=2.1)

    # Delicate climbing ivy & mossy base cushions
    add_ivy_strand(part, Vector((-0.66, 4.15, 0.42)), Vector((0.04, -1, 0.06)), Vector((-0.8, 0, 0.6)), 3.6, rng, leaf_scale=0.16, step=0.26)
    add_moss_tuft(part, Vector((-0.84, 0.72, 0.84)), 0.24, 0.12, 0.24, rng)
    add_moss_tuft(part, Vector((0.82, 0.72, -0.82)), 0.22, 0.11, 0.22, rng)

    return part


# ---------------------------------------------------------------------------
# 8. LANTERN (kind 15) — Stone Brazier on Post (0.9 x 2.4 x 0.9 m)
# ---------------------------------------------------------------------------

def build_lantern(PartCls):
    """Wayside stone brazier lantern on carved post (0.9 x 2.4 x 0.9 m) with glowing amber flame."""
    rng = random.Random(1508)
    part = PartCls('lantern')
    part.norm_scale = (0.9, 2.4, 0.9)
    part.ao_distance = 0.42

    # Grounding skirt below y = 0
    plain_box(part, 0.0, -0.10, 0.0, 0.76, 0.22, 0.76, 4, tint=0.80, skip=('+y', '-y'))

    # Stepped mossy limestone plinth (y = 0.0 .. 0.38 m)
    chamfer_box(part, 0.0, 0.11, 0.0, 0.78, 0.22, 0.78, 4, bevel=0.032, rng=rng, jitter=0.008, tint=0.86, skip=('-y',))
    chamfer_box(part, 0.0, 0.30, 0.0, 0.56, 0.18, 0.56, 2, bevel=0.028, rng=rng, jitter=0.006, tint=0.90, taper_top=0.86)

    # Stacked beveled stone post (y = 0.38 .. 1.40 m)
    chamfer_box(part, 0.0, 0.64, 0.0, 0.34, 0.52, 0.34, 1, bevel=0.032, rng=rng, jitter=0.005, tint=0.92, taper_top=0.92)
    chamfer_box(part, 0.0, 1.15, 0.0, 0.31, 0.50, 0.31, 2, bevel=0.030, rng=rng, jitter=0.005, tint=0.90, taper_top=0.92)
    # Small carved diamond mark on front/back of post
    add_carved_rune_diamond(part, Vector((0.0, 0.88, 0.16)), Vector((0, 0, 1)), UP, 0.14, depth=0.018, frame=False)
    add_carved_rune_diamond(part, Vector((0.0, 0.88, -0.16)), Vector((0, 0, -1)), UP, 0.14, depth=0.018, frame=False)

    # Small tied vermilion cloth charm & tiny fluttering tie just under the brazier neck
    chamfer_box(part, 0.0, 1.34, 0.0, 0.36, 0.09, 0.36, 12, bevel=0.02, tint=0.98)
    add_vermilion_ribbon(part, Vector((0.18, 1.33, 0.0)), Vector((0.92, -0.35, 0.15)), 0.09, 0.32, segs=4, droop=0.14, wave_amp=0.03, seed=1.1)

    # Flared carved stone brazier bowl (y = 1.40 .. 1.72 m)
    chamfer_box(part, 0.0, 1.48, 0.0, 0.44, 0.16, 0.44, 3, bevel=0.028, tint=0.94, taper_top=1.42)
    # Outer stone rim walls around recessed firebox
    chamfer_box(part, 0.0, 1.64, 0.0, 0.70, 0.16, 0.70, 2, bevel=0.028, rng=rng, jitter=0.005, tint=0.92)
    # Recessed dark hearth floor
    plain_box(part, 0.0, 1.71, 0.0, 0.50, 0.04, 0.50, 16, tint=0.70)

    # 4 corner wrought-bronze/iron cage stanchions (y = 1.70 .. 2.12 m, tag 14)
    for sx in (-1, 1):
        for sz in (-1, 1):
            chamfer_box(part, sx * 0.25, 1.91, sz * 0.25, 0.075, 0.42, 0.075, 14, bevel=0.012, tint=0.88)
    # Upper bronze collar ring beneath stone hood
    chamfer_box(part, 0.0, 2.08, 0.0, 0.58, 0.06, 0.58, 14, bevel=0.012, tint=0.88)

    # Sculpted amber ember bed & multi-lobed glowing flame core (tag 23!)
    # Ember mound
    chamfer_box(part, 0.0, 1.77, 0.0, 0.38, 0.11, 0.38, 23, bevel=0.04, tint=0.92, taper_top=0.74)
    # Rising faceted flame tongues (octagonal-ish glowing amber core visible from all 360°)
    flame_base_y = 1.79
    flame_mid_y = 1.94
    flame_tip = Vector((0.01, 2.07, -0.01))
    f_sides = 8
    ring0 = [Vector((0.155 * cos(tau * k / f_sides), flame_base_y, 0.155 * sin(tau * k / f_sides))) for k in range(f_sides)]
    ring1 = [Vector((0.115 * cos(tau * (k + 0.3) / f_sides), flame_mid_y, 0.115 * sin(tau * (k + 0.3) / f_sides))) for k in range(f_sides)]
    for k in range(f_sides):
        kn = (k + 1) % f_sides
        out_d = (ring0[k] + ring0[kn]) * 0.5 - Vector((0, flame_base_y, 0))
        _poly(part, [ring0[k], ring0[kn], ring1[kn], ring1[k]], 23, normal=out_d + UP * 0.25, tint=0.98)
        _poly(part, [ring1[k], ring1[kn], flame_tip], 23, normal=out_d + UP * 0.55, tint=1.0)

    # Pitched overhanging alpine stone hood cap & finial (y = 2.11 .. 2.40 m, exact top at 2.40 m!)
    chamfer_box(part, 0.0, 2.17, 0.0, 0.88, 0.12, 0.88, 3, bevel=0.025, rng=rng, jitter=0.005, tint=0.95, taper_top=0.84)
    chamfer_box(part, 0.0, 2.28, 0.0, 0.66, 0.12, 0.66, 2, bevel=0.025, rng=rng, jitter=0.004, tint=0.93, taper_top=0.44)
    # Finial knob reaching exact y = 2.40 m (normalized y = 1.0)
    chamfer_box(part, 0.0, 2.365, 0.0, 0.18, 0.07, 0.18, 3, bevel=0.022, tint=0.98, taper_top=0.55)

    # Tiny moss cushion on plinth corner
    add_moss_tuft(part, Vector((-0.28, 0.22, -0.28)), 0.11, 0.05, 0.11, rng)

    return part


def build_architecture(PartCls):
    """Build all 8 architectural kit parts in contract order."""
    return [
        build_tower(PartCls),
        build_chalet(PartCls),
        build_abbey(PartCls),
        build_pier(PartCls),
        build_arcade(PartCls),
        build_altar(PartCls),
        build_stele(PartCls),
        build_lantern(PartCls),
    ]
