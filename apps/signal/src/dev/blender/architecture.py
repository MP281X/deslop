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
  11       Weathered ochre / gilded gold cloth banners, pennants & heraldic trim
  12       Bright vermilion cloth wraps, banners & wind-swaying ribbons
  14       Hammered bronze / wrought iron chains, stanchions & hardware
  16       Deep recessed interior / unlit firebox charcoal
  20       Muted steep shingled roof (seeded variant + hand-inked courses + snow)
  21       Weathered warm lime plaster infill panels (chalet half-timber)
  22       Window panes (dark twilight glass unlit -> glowing warm amber on lit)
  23       Lantern brazier flame & ember core (charcoal unlit -> glowing amber + bloom on lit)
  24       Carved 3D shrine rune diamonds & spirals (deep stone groove unlit -> radiant rune on lit)
"""
import random
from math import acos, atan2, cos, pi, sin, sqrt, tau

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


def _stone_bar(part, p0, p1, half_rad, half_dep, n_face, tag, tint=0.92, caps=False):
    """Crisp 4-sided faceted stone mullion/strut with explicit outward normals."""
    d = p1 - p0
    if d.length < 1e-4:
        return
    tang = d.normalized()
    n = Vector(n_face).normalized()
    side = tang.cross(n)
    if side.length < 1e-4:
        side = tang.orthogonal().normalized()
    else:
        side.normalize()
    n = side.cross(tang).normalized()
    # Diamond-chamfered 4-face section catches sharp sketchbook ink lines on every bar
    offs = (
        (side * half_rad, (side + n).normalized()),
        (n * half_dep, (-side + n).normalized()),
        (-side * half_rad, (-side - n).normalized()),
        (-n * half_dep, (side - n).normalized()),
    )
    r0 = [p0 + o for o, _ in offs]
    r1 = [p1 + o for o, _ in offs]
    for k in range(4):
        kn = (k + 1) % 4
        _poly(part, [r0[k], r0[kn], r1[kn], r1[k]], tag, normal=offs[k][1], tint=tint * (0.98 if k < 2 else 0.88))
    if caps:
        _poly(part, list(reversed(r0)), tag, normal=-tang, tint=tint * 0.86)
        _poly(part, r1, tag, normal=tang, tint=tint * 0.94)


def _stone_ring(part, center, u_ax, v_ax, n_face, r_major, half_rad, half_dep, segs, tag, tint=0.94, skip_idx=()):
    """Crisp 4-sided faceted stone tracery ring (pierced, zero backing plane)."""
    u = Vector(u_ax).normalized()
    v = Vector(v_ax).normalized()
    n = Vector(n_face).normalized()
    skip_set = set(skip_idx)
    rings = []
    rad_dirs = []
    for i in range(segs + 1):
        ang = tau * (i % segs) / segs
        rd = u * cos(ang) + v * sin(ang)
        rad_dirs.append(rd)
        c = center + rd * r_major
        rings.append([
            c + rd * half_rad,
            c + n * half_dep,
            c - rd * half_rad,
            c - n * half_dep,
        ])
    for i in range(segs):
        if i in skip_set:
            continue
        rm = (rad_dirs[i] + rad_dirs[i + 1]).normalized()
        normals = (
            (rm + n).normalized(),
            (-rm + n).normalized(),
            (-rm - n).normalized(),
            (rm - n).normalized(),
        )
        ra, rb = rings[i], rings[i + 1]
        for k in range(4):
            kn = (k + 1) % 4
            _poly(part, [ra[k], ra[kn], rb[kn], rb[k]], tag, normal=normals[k], tint=tint * (0.98 if k in (0, 3) else 0.88))
        if (i - 1) % segs in skip_set:
            tang0 = (v * cos(tau * i / segs) - u * sin(tau * i / segs)).normalized()
            _poly(part, list(reversed(ra)), tag, normal=-tang0, tint=tint * 0.84)
        if (i + 1) % segs in skip_set:
            tang1 = (v * cos(tau * (i + 1) / segs) - u * sin(tau * (i + 1) / segs)).normalized()
            _poly(part, rb, tag, normal=tang1, tint=tint * 0.84)


def _lathe_faceted(part, base, profile, sides, tag, tint=0.92, yaw_off=0.0, cap_bot=False, cap_top=True):
    """Flat-faceted polygonal stone column/pinnacle/spire with explicit outward normals."""
    rings = []
    for h, rad in profile:
        ring = []
        for i in range(sides):
            a = yaw_off + tau * i / sides
            ring.append(base + Vector((rad * cos(a), h, rad * sin(a))))
        rings.append(ring)
    for j in range(len(profile) - 1):
        h0, r0 = profile[j]
        h1, r1 = profile[j + 1]
        dh, dr = h1 - h0, r1 - r0
        ra, rb = rings[j], rings[j + 1]
        for i in range(sides):
            inext = (i + 1) % sides
            am = yaw_off + tau * (i + 0.5) / sides
            out_r = Vector((cos(am), 0.0, sin(am)))
            # Outward slope normal perpendicular to (dr, dh)
            n = (out_r * dh - UP * dr)
            if n.length < 1e-5:
                n = UP if dr < 0 else -UP
            else:
                n.normalize()
            _poly(part, [ra[i], ra[inext], rb[inext], rb[i]], tag, normal=n, tint=tint * (0.90 + 0.08 * (j % 2)))
    if cap_bot and profile[0][1] > 1e-3:
        _poly(part, list(reversed(rings[0])), tag, normal=-UP, tint=tint * 0.84)
    if cap_top and profile[-1][1] > 1e-3:
        _poly(part, rings[-1], tag, normal=UP, tint=tint * 0.96)


def add_crocket_pinnacle(part, base, height, base_rad, rng, broken=False):
    """Gothic octagonal spirelet pinnacle with stepped lantern & 3 tiers of crocket buds."""
    h = height * (0.62 if broken else 1.0)
    r = base_rad
    if broken:
        prof = [
            (0.0, r * 1.08),
            (0.10 * h, r * 1.15),
            (0.16 * h, r * 0.86),
            (0.58 * h, r * 0.82),
            (0.68 * h, r * 1.04),
            (0.76 * h, r * 0.78),
            (h, r * 0.42),
        ]
    else:
        prof = [
            (0.0, r * 1.06),
            (0.08 * h, r * 1.16),
            (0.13 * h, r * 0.84),
            (0.35 * h, r * 0.80),
            (0.41 * h, r * 1.12),
            (0.46 * h, r * 0.82),
            (0.86 * h, r * 0.16),
            (0.91 * h, r * 0.30),
            (0.95 * h, r * 0.16),
            (h, max(0.015, r * 0.04)),
        ]
    _lathe_faceted(part, base, prof, 8, stone_tag(rng, bright=True), tint=0.95, yaw_off=pi / 8.0, cap_top=True)
    if not broken:
        # 4 cardinal ribs of carved Gothic crocket buds climbing the spire
        for j in range(4):
            a = j * pi * 0.5 + pi * 0.25
            d = Vector((cos(a), 0.0, sin(a)))
            side = Vector((-sin(a), 0.0, cos(a)))
            for t_c in (0.54, 0.68, 0.80):
                rad_here = r * (0.82 + (0.16 - 0.82) * ((t_c - 0.46) / 0.40))
                q = base + UP * (t_c * h) + d * (rad_here * 0.92)
                reach = r * (0.48 - 0.18 * (t_c - 0.5))
                tip = q + d * reach + UP * (reach * 1.25)
                hw = reach * 0.34
                _poly(part, [q - side * hw, q + side * hw, tip], 3, normal=(d + UP * 0.5), tint=0.97)
                _poly(part, [q + side * hw, q - side * hw, tip - d * (reach * 0.45) - UP * (reach * 0.15)], 2, normal=(-d + UP * 0.3), tint=0.86)


def add_pointed_archivolt(
    part,
    center,
    axis_along,
    axis_depth,
    half_span,
    center_offset,
    thickness,
    depth,
    segs_per_side,
    rng,
    bevel=0.026,
    orders=2,
    broken=(1.0, 1.0),
    hood_mold=True,
    keystone_rune=False,
    max_y_clamp=None,
):
    """Multi-order chamfered pointed Gothic archivolt with separate radial stone voussoirs.

    Two-centered pointed arch: each side sweeps from its opposite center offset by
    `center_offset`, meeting sharply at `y_apex = sqrt((half_span + center_offset)^2 - center_offset^2)`.
    """
    along = Vector(axis_along).normalized()
    d_vec = Vector(axis_depth).normalized()
    r_base = half_span + center_offset
    hd_base = depth * 0.5

    def pt(side, u_frac, radial_off, z_off):
        r = r_base + radial_off
        ang_max = acos(min(0.999, max(0.0, center_offset / max(1e-4, r))))
        ang = u_frac * ang_max
        p = center + along * (side * (r * cos(ang) - center_offset)) + UP * (r * sin(ang)) + d_vec * z_off
        if max_y_clamp is not None and p.y > max_y_clamp:
            p.y = max_y_clamp
        return p

    # Stepped multi-order archivolt profile: inner recessed soffit order + proud outer chamfered order
    if orders >= 2:
        order_specs = (
            (0.0, 0.36, 0.80, 0.90),   # Inner chamfered soffit molding
            (0.32, 1.00, 1.02, 0.96),  # Outer bold beveled voussoir arch ring
        )
    else:
        order_specs = ((0.0, 1.00, 1.00, 0.95),)

    for side, frac in zip((-1.0, 1.0), broken):
        n_seg = max(1, int(round(segs_per_side * frac)))
        for i in range(n_seg):
            u0 = (i + 0.003) / segs_per_side
            u1 = (i + 0.997) / segs_per_side
            if i == n_seg - 1 and frac < 0.99:
                u1 -= 0.02
            tag = stone_tag(rng, bright=(i == segs_per_side - 1))
            tint_base = rng.uniform(0.88, 0.98)
            for r_a, r_b, d_mul, t_mul in order_specs:
                ro0 = r_a * thickness
                ro1 = r_b * thickness + (rng.uniform(-0.010, 0.016) if r_b > 0.9 else 0.0)
                hd = hd_base * d_mul
                b = min(bevel, (ro1 - ro0) * 0.22, hd * 0.24)
                du = (b * 0.55) / max(0.35, r_base)
                u0i, u1i = min(u1, u0 + du), max(u0, u1 - du)
                r0i, r1i = ro0 + b, ro1 - b
                hdi = hd - b
                tint = tint_base * t_mul

                pf = [pt(side, u0i, r0i, hd), pt(side, u1i, r0i, hd), pt(side, u1i, r1i, hd), pt(side, u0i, r1i, hd)]
                pb = [pt(side, u1i, r0i, -hd), pt(side, u0i, r0i, -hd), pt(side, u0i, r1i, -hd), pt(side, u1i, r1i, -hd)]
                pin = [pt(side, u0i, ro0, -hdi), pt(side, u1i, ro0, -hdi), pt(side, u1i, ro0, hdi), pt(side, u0i, ro0, hdi)]
                pex = [pt(side, u1i, ro1, -hdi), pt(side, u0i, ro1, -hdi), pt(side, u0i, ro1, hdi), pt(side, u1i, ro1, hdi)]
                pl = [pt(side, u0, r0i, -hdi), pt(side, u0, r0i, hdi), pt(side, u0, r1i, hdi), pt(side, u0, r1i, -hdi)]
                pr = [pt(side, u1, r0i, hdi), pt(side, u1, r0i, -hdi), pt(side, u1, r1i, -hdi), pt(side, u1, r1i, hdi)]

                ang_m = 0.5 * (u0 + u1) * acos(min(0.999, center_offset / r_base))
                n_ex = (along * (side * cos(ang_m)) + UP * sin(ang_m)).normalized()
                n_in = -n_ex
                ang_0 = u0 * acos(min(0.999, center_offset / r_base))
                ang_1 = u1 * acos(min(0.999, center_offset / r_base))
                n_l = (along * (side * sin(ang_0)) - UP * cos(ang_0)).normalized()
                n_r = (-along * (side * sin(ang_1)) + UP * cos(ang_1)).normalized()

                _poly(part, pf, tag, normal=d_vec, tint=tint)
                _poly(part, pb, tag, normal=-d_vec, tint=tint)
                _poly(part, pin, tag, normal=n_in, tint=tint * 0.88)
                _poly(part, pex, tag, normal=n_ex, tint=tint * 0.96)
                _poly(part, pl, tag, normal=n_l, tint=tint * 0.92)
                _poly(part, pr, tag, normal=n_r, tint=tint * 0.92)

                # Front & back chamfer strips (intrados, extrados & radial stone joints!)
                _poly(part, [pf[0], pf[1], pin[2], pin[3]], tag, normal=(d_vec + n_in), tint=tint * 0.93)
                _poly(part, [pf[2], pf[3], pex[3], pex[2]], tag, normal=(d_vec + n_ex), tint=tint * 0.95)
                _poly(part, [pf[3], pf[0], pl[1], pl[2]], tag, normal=(d_vec + n_l), tint=tint * 0.93)
                _poly(part, [pf[1], pf[2], pr[3], pr[0]], tag, normal=(d_vec + n_r), tint=tint * 0.93)
                _poly(part, [pb[0], pb[1], pin[0], pin[1]], tag, normal=(-d_vec + n_in), tint=tint * 0.93)
                _poly(part, [pb[2], pb[3], pex[1], pex[0]], tag, normal=(-d_vec + n_ex), tint=tint * 0.95)
                _poly(part, [pb[1], pb[2], pl[3], pl[0]], tag, normal=(-d_vec + n_l), tint=tint * 0.93)
                _poly(part, [pb[3], pb[0], pr[1], pr[2]], tag, normal=(-d_vec + n_r), tint=tint * 0.93)

        # Projecting carved Gothic hood-mold drip rib along extrados on both faces
        if hood_mold and frac > 0.25:
            h_rad = max(0.032, thickness * 0.11)
            for sgn_d in (-1.0, 1.0):
                z_m = sgn_d * (hd_base * 1.02 + h_rad * 0.45)
                for i in range(n_seg):
                    p_a = pt(side, i / segs_per_side, thickness * 0.98, z_m)
                    p_b = pt(side, (i + 1) / segs_per_side, thickness * 0.98, z_m)
                    _stone_bar(part, p_a, p_b, h_rad, h_rad * 0.85, d_vec * sgn_d, 3, tint=0.97)

    # Pointed apex keystone crown (only when both sides meet)
    if broken[0] >= 0.99 and broken[1] >= 0.99:
        y_in = sqrt(max(0.01, r_base * r_base - center_offset * center_offset))
        y_out = sqrt(max(0.01, (r_base + thickness) ** 2 - center_offset * center_offset))
        y_top = min(max_y_clamp, center.y + y_out + thickness * 0.12) if max_y_clamp is not None else center.y + y_out + thickness * 0.12
        y_bot = center.y + y_in - thickness * 0.06
        kh = max(0.18, y_top - y_bot)
        kw = max(0.24, thickness * 0.72)
        kd = depth + 0.14
        k_center = center + UP * ((y_bot + y_top) * 0.5 - center.y)
        yaw_k = atan2(-along.z, along.x)
        chamfer_box(part, k_center.x, k_center.y, k_center.z, kw, kh, kd, 3, bevel=min(0.03, kw * 0.15), yaw=yaw_k, tint=0.98)
        if keystone_rune:
            k_sz = min(0.32, kh * 0.48)
            add_carved_rune_diamond(part, k_center + d_vec * (kd * 0.5), d_vec, UP, k_sz, depth=0.032, frame=False)
            add_carved_rune_diamond(part, k_center - d_vec * (kd * 0.5), -d_vec, UP, k_sz, depth=0.032, frame=False)


def add_rose_window(part, center, u_ax, v_ax, n_face, radius, depth, rng, spokes=12, broken_sectors=(), detail='full'):
    """Pierced Gothic rose-window tracery against open sky (zero backing plane).

    Adapted from approved v4 cathedral zodiac rose: concentric chamfered stone rings,
    spoke mullions, nested trefoil petal roundels, inner oculus hub & bronze bosses.
    """
    u = Vector(u_ax).normalized()
    v = Vector(v_ax).normalized()
    n = Vector(n_face).normalized()
    hd = depth * 0.5
    R = radius
    broken_set = set(broken_sectors)

    if detail == 'oculus':
        # Compact pierced/framed Gothic spandrel oculus with 6 radiating trefoil cusps
        _stone_ring(part, center, u, v, n, R * 0.94, R * 0.16, hd, 16, 3, tint=0.96)
        _stone_ring(part, center, u, v, n, R * 0.72, R * 0.08, hd * 0.78, 12, 2, tint=0.90)
        _stone_ring(part, center, u, v, n, R * 0.28, R * 0.07, hd * 0.72, 10, 3, tint=0.95)
        for j in range(6):
            a = tau * j / 6.0
            d = u * cos(a) + v * sin(a)
            _stone_bar(part, center + d * (R * 0.28), center + d * (R * 0.74), R * 0.055, hd * 0.62, n, 1, tint=0.92)
        return

    # Outer molded concentric stone casing rings (open sky through every sector!)
    outer_segs = 24 if detail == 'full' else 18
    skip_outer = set()
    for sec in broken_set:
        idx_base = int(round(sec * outer_segs / spokes))
        skip_outer.add(idx_base % outer_segs)
        skip_outer.add((idx_base + 1) % outer_segs)

    _stone_ring(part, center, u, v, n, R * 0.97, R * 0.078, hd * 1.04, outer_segs, 3, tint=0.96, skip_idx=skip_outer)
    _stone_ring(part, center, u, v, n, R * 0.87, R * 0.052, hd * 0.82, outer_segs, 2, tint=0.90, skip_idx=skip_outer)
    # Proud front & back hood-mold drip rings
    for sgn_n in (-1.0, 1.0):
        _stone_ring(part, center + n * (sgn_n * hd * 0.76), u, v, n, R * 0.92, R * 0.036, hd * 0.34, outer_segs, 3, tint=0.98, skip_idx=skip_outer)

    # Inner hub ring & central sacred oculus boss
    hub_r = R * 0.29
    _stone_ring(part, center, u, v, n, hub_r, R * 0.044, hd * 0.86, 16, 3, tint=0.96)
    _stone_ring(part, center, u, v, n, R * 0.11, R * 0.036, hd * 0.78, 10, 14, tint=0.94)

    # Radial spoke mullions, nested trefoil petal roundels & outer bronze bosses
    for j in range(spokes):
        a = tau * j / spokes
        d = u * cos(a) + v * sin(a)
        b = -u * sin(a) + v * cos(a)
        if j not in broken_set:
            # Spoke mullion radiating between petals
            a_spoke = a - pi / spokes
            d_sp = u * cos(a_spoke) + v * sin(a_spoke)
            _stone_bar(part, center + d_sp * (hub_r * 0.95), center + d_sp * (R * 0.87), R * 0.026, hd * 0.68, n, 1, tint=0.93)

            # Main pierced petal roundel nestled at 0.59*R
            p_ctr = center + d * (R * 0.59)
            p_rad = R * (0.145 if spokes >= 12 else 0.185)
            _stone_ring(part, p_ctr, d, b, n, p_rad, R * 0.024, hd * 0.66, 10, stone_tag(rng, bright=True), tint=0.95)

            if detail == 'full':
                # Nested gothic cusps inside every second petal + outer spandrel eyelet
                if j % 2 == 0:
                    for m in range(3):
                        ph = m * tau / 3.0
                        dd = d * cos(ph) + b * sin(ph)
                        _stone_bar(part, p_ctr + dd * (p_rad * 0.25), p_ctr + dd * (p_rad * 0.95), R * 0.015, hd * 0.45, n, 3, tint=0.94)
                # Pointed gothic lancet Y-ribs framing the petal base from the hub
                for sgn_b in (-1.0, 1.0):
                    p_a = center + d * (hub_r * 1.02)
                    p_b = center + d * (R * 0.46) + b * (sgn_b * R * 0.105)
                    p_c = p_ctr + b * (sgn_b * p_rad * 0.95)
                    _stone_bar(part, p_a, p_b, R * 0.019, hd * 0.54, n, 2, tint=0.90)
                    _stone_bar(part, p_b, p_c, R * 0.018, hd * 0.52, n, 2, tint=0.90)
                # Small outer bronze decorative studs on outer casing ring (tag 14)
                if j % 2 == 0:
                    for sgn_n in (-1.0, 1.0):
                        bp = center + d * (R * 0.96) + n * (sgn_n * hd * 0.95)
                        plain_box(part, bp.x, bp.y, bp.z, R * 0.065, R * 0.065, R * 0.055, 14, tint=0.92)
            else:
                # Medium detail (tower gablet): crisp Y-ribs & hub petals
                for sgn_b in (-1.0, 1.0):
                    _stone_bar(part, center + d * (hub_r * 1.02), p_ctr + b * (sgn_b * p_rad * 0.92), R * 0.022, hd * 0.55, n, 2, tint=0.92)

        # Inner 6-petal rosette rings inside the hub
        if j % 2 == 0:
            _stone_ring(part, center + d * (R * 0.195), d, b, n, R * 0.072, R * 0.018, hd * 0.62, 8, 3, tint=0.96)


def add_flying_buttress(part, pier_pos, wall_pos, arc_lift, width, thickness, rng, lower_offset=None):
    """Graceful sweeping Gothic flying buttress arch with chamfered stone courses & coping rib."""
    span = wall_pos - pier_pos
    horiz = Vector((span.x, 0.0, span.z))
    if horiz.length < 0.08:
        return
    h_dir = horiz.normalized()
    side = UP.cross(h_dir).normalized()

    def build_arc(p_a, p_b, lift, th, w_arc, coping=True):
        segs = 6
        pts = []
        for i in range(segs + 1):
            t = i / segs
            # Quadrant-like Gothic flyer curve: rises steeply from pier, meets wall firmly
            c_y = lift * sin(t * pi * 0.82)
            pts.append(p_a.lerp(p_b, t) + UP * c_y)
        for i in range(segs):
            a, b = pts[i], pts[i + 1]
            tang = (b - a).normalized()
            up_loc = side.cross(tang).normalized()
            if up_loc.y < 0.0:
                up_loc = -up_loc
            hw = w_arc * 0.5
            ht = th * 0.5
            tag = stone_tag(rng, bright=(i % 2 == 0))
            tint = rng.uniform(0.88, 0.97)
            # 4 corners at a and b
            qa = [a - side * hw - up_loc * ht, a + side * hw - up_loc * ht, a + side * hw + up_loc * ht, a - side * hw + up_loc * ht]
            qb = [b - side * hw - up_loc * ht, b + side * hw - up_loc * ht, b + side * hw + up_loc * ht, b - side * hw + up_loc * ht]
            _poly(part, [qa[3], qa[2], qb[2], qb[3]], tag, normal=up_loc, tint=tint * 1.0)
            _poly(part, [qa[1], qa[0], qb[0], qb[1]], tag, normal=-up_loc, tint=tint * 0.82)
            _poly(part, [qa[2], qa[1], qb[1], qb[2]], tag, normal=side, tint=tint * 0.92)
            _poly(part, [qa[0], qa[3], qb[3], qb[0]], tag, normal=-side, tint=tint * 0.92)
            if coping:
                # Molded triangular weathered coping cap rib along the upper flyer spine
                _stone_bar(part, a + up_loc * (ht + 0.045), b + up_loc * (ht + 0.045), w_arc * 0.24, 0.055, side, 3, tint=0.98)
        return pts

    top_pts = build_arc(pier_pos, wall_pos, arc_lift, thickness, width, coping=True)
    if lower_offset is not None:
        bot_pts = build_arc(pier_pos - UP * lower_offset, wall_pos - UP * lower_offset, arc_lift * 0.88, thickness * 0.72, width * 0.82, coping=False)
        # Pierced Gothic arcade colonnette struts connecting lower and upper flyers
        for idx in (2, 4):
            _stone_bar(part, bot_pts[idx], top_pts[idx], width * 0.16, width * 0.16, side, 3, tint=0.94)


def add_wrought_chain(part, p0, p1, sag, link_rad=0.056, wire_rad=0.017, count=18, tag=14, anchors=True):
    """Sagging catenary wrought-iron chain of alternating interlocked oval links (tag 14)."""
    span = p1 - p0
    if span.length < 0.08:
        return
    d_dir = span.normalized()
    u_perp = d_dir.cross(UP)
    if u_perp.length < 1e-4:
        u_perp = Vector((1.0, 0.0, 0.0))
    else:
        u_perp.normalize()

    if anchors:
        for pa in (p0, p1):
            plain_box(part, pa.x, pa.y, pa.z, wire_rad * 3.8, wire_rad * 3.8, wire_rad * 3.8, tag, tint=0.82)

    # Interlocked alternating 90-degree oval links along the exact parabolic catenary
    link_len = max(link_rad * 1.1, (span.length / max(1, count)) * 0.68)
    for i in range(count):
        t = (i + 0.5) / count
        ctr = p0.lerp(p1, t) - UP * (4.0 * sag * t * (1.0 - t))
        tang = (span - UP * (4.0 * sag * (1.0 - 2.0 * t))).normalized()
        v_perp = tang.cross(u_perp).normalized()
        b_ax = u_perp if (i % 2 == 0) else v_perp
        n_ax = v_perp if (i % 2 == 0) else u_perp
        # 6-segment elongated oval link (3-sided wire = 36 tris/link, crisp dark silhouette!)
        oval_n = 6
        ring_pts = []
        for j in range(oval_n):
            a = tau * j / oval_n
            ring_pts.append(ctr + tang * (link_len * cos(a)) + b_ax * (link_rad * sin(a)))
        for j in range(oval_n):
            qa = ring_pts[j]
            qb = ring_pts[(j + 1) % oval_n]
            seg_d = (qb - qa).normalized()
            rad_out = ((qa + qb) * 0.5 - ctr).normalized()
            # 3-prism wire cross section
            p_o = rad_out * wire_rad
            p_a = (-rad_out * 0.55 + n_ax * 0.85) * wire_rad
            p_b = (-rad_out * 0.55 - n_ax * 0.85) * wire_rad
            _poly(part, [qa + p_o, qb + p_o, qb + p_a, qa + p_a], tag, normal=(rad_out + n_ax), tint=0.88)
            _poly(part, [qa + p_a, qb + p_a, qb + p_b, qa + p_b], tag, normal=-rad_out, tint=0.76)
            _poly(part, [qa + p_b, qb + p_b, qb + p_o, qa + p_o], tag, normal=(rad_out - n_ax), tint=0.86)


def add_tattered_tapestry(part, top_center, out_normal, width, drop, tag_main=12, tag_trim=11, mount_depth=0.22, seed=0.0):
    """Vertical hanging tattered Gothic banner on wrought-iron crossbar (>=13cm masonry clearance)."""
    n = Vector(out_normal).normalized()
    r = UP.cross(n).normalized()
    # Wrought-iron crossbar & twin mounting brackets anchoring cleanly back into masonry
    bar_c = top_center + UP * 0.03
    _stone_bar(part, bar_c - r * (width * 0.58), bar_c + r * (width * 0.58), 0.026, 0.026, n, 14, tint=0.86, caps=True)
    for sgn_r in (-1.0, 1.0):
        bp = bar_c + r * (sgn_r * width * 0.44)
        _stone_bar(part, bp - n * mount_depth, bp, 0.022, 0.022, UP, 14, tint=0.82)

    segs = 7
    thick = 0.018
    rows_f, rows_b = [], []
    for j in range(segs + 1):
        t = j / segs
        hw = width * 0.5 * (1.0 - 0.14 * t)
        # Strictly outward billow (>= 0) so cloth NEVER bows back toward masonry!
        billow = 0.034 * (1.0 - cos(t * pi * 1.85)) * (0.78 + 0.22 * sin(seed)) + 0.045 * (t ** 1.55)
        sway = min(1.0, (t ** 1.35) * 0.85)
        y = top_center.y - t * drop
        c = Vector((top_center.x, y, top_center.z)) + n * billow
        rows_f.append((c - r * hw + n * (thick * 0.5), c + r * hw + n * (thick * 0.5), c, hw, sway))
        rows_b.append((c - r * hw - n * (thick * 0.5), c + r * hw - n * (thick * 0.5), c, hw, sway))

    for j in range(segs):
        sw0 = rows_f[j][4]
        sw1 = rows_f[j + 1][4]
        sw_q = (sw0, sw0, sw1, sw1)
        # Top & lower heraldic trim bands use contrasting cloth tag (e.g. ochre 11 on vermilion 12)
        seg_tag = tag_trim if (j == 0 or j == segs - 1) else tag_main
        _poly(part, [rows_f[j][0], rows_f[j][1], rows_f[j + 1][1], rows_f[j + 1][0]], seg_tag, normal=n, tint=0.98, sway=sw_q)
        _poly(part, [rows_b[j][1], rows_b[j][0], rows_b[j + 1][0], rows_b[j + 1][1]], seg_tag, normal=-n, tint=0.86, sway=sw_q)
        _poly(part, [rows_f[j][1], rows_b[j][1], rows_b[j + 1][1], rows_f[j + 1][1]], seg_tag, normal=r, tint=0.92, sway=sw_q)
        _poly(part, [rows_b[j][0], rows_f[j][0], rows_f[j + 1][0], rows_b[j + 1][0]], seg_tag, normal=-r, tint=0.92, sway=sw_q)

    # Raised heraldic diamond emblem centered on the upper-middle banner face (zero z-fight)
    j_mid = 2
    em_c = rows_f[j_mid][2].lerp(rows_f[j_mid + 1][2], 0.5)
    em_sw = 0.5 * (rows_f[j_mid][4] + rows_f[j_mid + 1][4])
    em_rx = width * 0.25
    em_ry = drop * 0.14
    for sgn_n in (1.0, -1.0):
        off = n * (sgn_n * (thick * 0.5 + 0.008))
        d_pts = [em_c + UP * em_ry + off, em_c + r * em_rx + off, em_c - UP * em_ry + off, em_c - r * em_rx + off]
        _poly(part, d_pts, tag_trim, normal=n * sgn_n, tint=1.0 if sgn_n > 0 else 0.88, sway=em_sw)

    # Wind-torn triple tattered swallowtail tongues at the bottom hem
    end_f_l, end_f_r, end_c, end_hw, sw_end = rows_f[-1]
    tongues = (
        (-1.0, -0.32, 0.55, tag_main),
        (-0.24, 0.24, 0.88, tag_trim),
        (0.32, 1.0, 0.44, tag_main),
    )
    for u0, u1, t_len, t_tag in tongues:
        p_l = end_c + r * (end_hw * u0)
        p_r = end_c + r * (end_hw * u1)
        p_tip = end_c + r * (end_hw * 0.5 * (u0 + u1) + 0.03 * sin(seed + u0 * 3.0)) - UP * (width * t_len) + n * 0.065
        sw_t = (sw_end, sw_end, min(1.0, sw_end + 0.14))
        _poly(part, [p_l + n * (thick * 0.5), p_r + n * (thick * 0.5), p_tip + n * (thick * 0.5)], t_tag, normal=n, tint=0.96, sway=sw_t)
        _poly(part, [p_r - n * (thick * 0.5), p_l - n * (thick * 0.5), p_tip - n * (thick * 0.5)], t_tag, normal=-n, tint=0.86, sway=sw_t)


def add_tattered_standard(part, anchor, flow_dir, width, length, tag_main=12, tag_trim=11, pole_back=None, seed=0.0, double_tail=True):
    """Horizontal windswept tattered Gothic standard streaming from a wrought-iron spear (tag 12/11)."""
    fwd = Vector(flow_dir).normalized()
    side = UP.cross(fwd)
    if side.length < 1e-4:
        side = Vector((1.0, 0.0, 0.0))
    else:
        side.normalize()

    # Wrought-iron outrigger spear/staff anchoring cleanly back to stone masonry
    if pole_back is not None:
        _stone_bar(part, pole_back, anchor + fwd * 0.08, 0.028, 0.028, side, 14, tint=0.84, caps=True)
    # Short vertical iron crossbar at the hoist edge of the standard
    _stone_bar(part, anchor - UP * (width * 0.56), anchor + UP * (width * 0.58), 0.024, 0.024, side, 14, tint=0.86, caps=True)

    segs = 8
    thick = 0.018
    top_f, bot_f, top_b, bot_b, ctrs = [], [], [], [], []
    for i in range(segs + 1):
        t = i / segs
        # Subtle tattered notch narrowing along outer third
        w = width * (1.0 - 0.34 * (t ** 1.35))
        y_off = -length * 0.14 * (t ** 1.45) + width * 0.11 * sin(t * 5.0 + seed) * t
        s_off = width * 0.14 * sin(t * 4.4 + seed * 1.6) * (t ** 1.1)
        ctr = anchor + fwd * (t * length) + UP * y_off + side * s_off
        sway = min(0.95, (t ** 1.25) * 0.90)
        u_t = UP * (w * 0.5)
        n_off = side * (thick * 0.5)
        ctrs.append((ctr, w * 0.5, sway))
        top_f.append((ctr + u_t + n_off, sway))
        bot_f.append((ctr - u_t + n_off, sway))
        top_b.append((ctr + u_t - n_off, sway))
        bot_b.append((ctr - u_t - n_off, sway))

    for i in range(segs):
        sw0, sw1 = top_f[i][1], top_f[i + 1][1]
        sw_q = (sw0, sw1, sw1, sw0)
        # Split vertically into main field (upper 75%) and contrasting ochre/vermilion under-border (lower 25%)!
        split_f0 = bot_f[i][0].lerp(top_f[i][0], 0.24)
        split_f1 = bot_f[i + 1][0].lerp(top_f[i + 1][0], 0.24)
        split_b0 = bot_b[i][0].lerp(top_b[i][0], 0.24)
        split_b1 = bot_b[i + 1][0].lerp(top_b[i + 1][0], 0.24)
        # Main field
        _poly(part, [split_f0, split_f1, top_f[i + 1][0], top_f[i][0]], tag_main, normal=side, tint=0.98, sway=sw_q)
        _poly(part, [top_b[i][0], top_b[i + 1][0], split_b1, split_b0], tag_main, normal=-side, tint=0.88, sway=sw_q)
        # Lower ochre/vermilion trim hem
        _poly(part, [bot_f[i][0], bot_f[i + 1][0], split_f1, split_f0], tag_trim, normal=side, tint=0.96, sway=sw_q)
        _poly(part, [split_b0, split_b1, bot_b[i + 1][0], bot_b[i][0]], tag_trim, normal=-side, tint=0.86, sway=sw_q)
        # Top & bottom rims
        _poly(part, [top_f[i][0], top_f[i + 1][0], top_b[i + 1][0], top_b[i][0]], tag_main, normal=UP, tint=1.0, sway=sw_q)
        _poly(part, [bot_b[i][0], bot_b[i + 1][0], bot_f[i + 1][0], bot_f[i][0]], tag_trim, normal=-UP, tint=0.84, sway=sw_q)

    # Raised heraldic diamond emblem near hoist third (echoing shot_04_viaduct_keep_sm.jpg!)
    em_c, em_hw, em_sw = ctrs[2]
    em_c = em_c + UP * (em_hw * 0.16)
    for sgn_s in (1.0, -1.0):
        off = side * (sgn_s * (thick * 0.5 + 0.008))
        d_pts = [
            em_c + UP * (em_hw * 0.52) + off,
            em_c + fwd * (em_hw * 0.68) + off,
            em_c - UP * (em_hw * 0.52) + off,
            em_c - fwd * (em_hw * 0.68) + off,
        ]
        _poly(part, d_pts, tag_trim, normal=side * sgn_s, tint=1.0 if sgn_s > 0 else 0.88, sway=em_sw)

    # Forked tattered swallowtail ribbons streaming past the end!
    end_c, end_hw, end_sw = ctrs[-1]
    tails = ((0.18, 1.0, 0.36, tag_main), (-1.0, -0.10, 0.44, tag_trim)) if double_tail else ((-0.85, 0.85, 0.38, tag_main),)
    for v0, v1, t_ext, t_tag in tails:
        p_b = end_c + UP * (end_hw * v0)
        p_t = end_c + UP * (end_hw * v1)
        p_tip = end_c + fwd * (length * t_ext) + UP * (end_hw * 0.5 * (v0 + v1) - length * 0.05) + side * (0.04 * sin(seed + v0 * 4.0))
        sw_t = (end_sw, end_sw, 0.96)
        _poly(part, [p_b + side * (thick * 0.5), p_tip + side * (thick * 0.5), p_t + side * (thick * 0.5)], t_tag, normal=side, tint=0.96, sway=sw_t)
        _poly(part, [p_t - side * (thick * 0.5), p_tip - side * (thick * 0.5), p_b - side * (thick * 0.5)], t_tag, normal=-side, tint=0.86, sway=sw_t)


# ---------------------------------------------------------------------------
# 1. TOWER (kind 8) — Ruined Gothic Keep Watchtower (6 x 17 x 6 m)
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

    # 4 heavy stepped corner buttresses (y = 0 .. 5.8 m, matching collision envelope)
    # + slender engaged octagonal Gothic corner turret shafts climbing to parapet (y = 4.7 .. 14.8 m)
    for sx in (-1, 1):
        for sz in (-1, 1):
            bx, bz = sx * 2.48, sz * 2.48
            chamfer_box(part, bx, 1.25, bz, 0.96, 2.50, 0.96, 4 if sz < 0 else 2, bevel=0.045, rng=rng, jitter=0.012, tint=0.89, skip=('-y',))
            chamfer_box(part, sx * 2.38, 3.60, sz * 2.38, 0.84, 2.25, 0.84, stone_tag(rng), bevel=0.04, rng=rng, jitter=0.01, tint=0.91, taper_top=0.86)
            # Engaged Gothic octagonal corner shaft with molded necking bands
            _lathe_faceted(
                part,
                Vector((sx * 2.24, 4.70, sz * 2.24)),
                [
                    (0.0, 0.42),
                    (0.28, 0.34),
                    (2.10, 0.32),
                    (2.22, 0.40),
                    (2.38, 0.30),
                    (5.90, 0.28),
                    (6.05, 0.36),
                    (6.22, 0.27),
                    (9.55, 0.26),
                    (10.05, 0.38),
                ],
                8,
                stone_tag(rng, bright=True),
                tint=0.94,
                yaw_off=pi / 8.0,
            )

    # Main solid recessed stone core shaft (y = 2.9 .. 14.35 m) — zero light leaks
    plain_box(part, 0.0, 8.62, 0.0, 4.56, 11.45, 4.56, 1, tint=0.86, skip=('-y',), taper_top=0.94)

    # Horizontal Gothic stringcourses breaking the 17m vertical shaft
    for sy, sw in ((6.85, 4.98), (10.65, 4.86), (13.85, 4.94)):
        chamfer_box(part, 0.0, sy, 0.0, sw, 0.30, sw, 3, bevel=0.04, rng=rng, jitter=0.008, tint=0.95)

    # Alternating projecting corner quoins climbing all 4 corners (y = 2.98 .. 13.6 m)
    q_y = 2.98
    q_row = 0
    while q_y < 13.50:
        qh = rng.uniform(1.48, 1.72)
        if q_y + qh > 13.68:
            qh = 13.68 - q_y
        t = (q_y - 2.9) / 11.0
        half = 2.34 * (1.0 - 0.05 * t)
        for sx in (-1, 1):
            for sz in (-1, 1):
                long_x = (q_row + (0 if sx > 0 else 1)) % 2 == 0
                qx = 1.00 if long_x else 0.56
                qz = 0.56 if long_x else 1.00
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
                    bevel=0.042,
                    rng=rng,
                    jitter=0.010,
                    tint=rng.uniform(0.86, 0.98),
                    skip=skip_in,
                )
        q_y += qh
        q_row += 1

    # Bold dressed ashlar facade stones on each mid-wall panel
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
                    p0 = n_out * hw + r_vec * (side_s * 0.72)
                    p1 = n_out * hw + r_vec * (side_s * (hw - 0.72))
                    if side_s < 0:
                        p0, p1 = p1, p0
                    ashlar_strip(part, p0, p1, ry0, ry1, 0.16, n_out, rng, block_len=1.35, stagger=(r_i % 2) * 0.4, bevel=0.034, protrusion=0.032)

    # Flying Gothic buttresses flanking ±X walls cleanly CLEAR of central windows (at z = ±1.62, y >= 4.9 m!)
    for sx in (-1, 1):
        for sz in (-1, 1):
            bz = sz * 1.62
            # Corbelled outer flyer abutment perched high above lower corner buttress (ground collision untouched!)
            chamfer_box(part, sx * 2.86, 5.15, bz, 1.15, 0.78, 0.64, 2, bevel=0.036, rng=rng, taper_top=1.12)
            chamfer_box(part, sx * 3.32, 7.85, bz, 0.66, 4.70, 0.62, stone_tag(rng), bevel=0.038, rng=rng, taper_top=0.88)
            chamfer_box(part, sx * 3.32, 10.30, bz, 0.72, 0.22, 0.68, 3, bevel=0.03, rng=rng)
            add_crocket_pinnacle(part, Vector((sx * 3.32, 10.42, bz)), 1.95, 0.26, rng)
            # Sweeping double-tier flying Gothic buttresses leaping wide open air to clasp upper tower shaft!
            add_flying_buttress(
                part,
                Vector((sx * 3.28, 9.85, bz)),
                Vector((sx * 2.18, 12.65, bz)),
                arc_lift=0.82,
                width=0.38,
                thickness=0.36,
                rng=rng,
                lower_offset=2.45,
            )

    # Chamfered pointed Gothic entrance portal on +Z face (y = 0 .. 3.25 m; exact threshold step preserved!)
    chamfer_box(part, 0.0, 0.10, 2.92, 1.85, 0.22, 0.55, 3, bevel=0.03, tint=0.92, skip=('-y',))  # Threshold step
    plain_box(part, 0.0, 1.48, 2.58, 1.24, 2.68, 0.32, 16, tint=0.75)  # Deep shadow recess
    plain_box(part, 0.0, 1.26, 2.66, 1.08, 2.24, 0.10, 6, tint=0.80)   # Heavy plank door
    for dy in (0.65, 1.75):
        plain_box(part, 0.0, dy, 2.72, 1.04, 0.08, 0.05, 14, tint=0.85)
    for sx in (-1, 1):
        chamfer_box(part, sx * 0.72, 1.15, 2.74, 0.36, 2.02, 0.38, 3, bevel=0.03, rng=rng, jitter=0.008)
        _lathe_faceted(part, Vector((sx * 0.58, 0.22, 2.86)), [(0.0, 0.11), (1.76, 0.095), (1.88, 0.135)], 6, 3, tint=0.96)
    add_pointed_archivolt(
        part,
        Vector((0.0, 2.08, 2.76)),
        Vector((1, 0, 0)),
        Vector((0, 0, 1)),
        half_span=0.56,
        center_offset=0.34,
        thickness=0.34,
        depth=0.40,
        segs_per_side=5,
        rng=rng,
        bevel=0.024,
        orders=2,
        hood_mold=True,
        keystone_rune=True,
    )

    # Upper pointed Gothic belfry lancets (y = 11.1 .. 13.5 m, glowing amber when lit!) & mid pointed arrow-slits
    for face_idx in range(4):
        yaw = face_idx * (pi * 0.5)
        n_out = _rot_y(Vector((0, 0, 1)), yaw)
        r_vec = _rot_y(Vector((1, 0, 0)), yaw)
        dist_u = 2.22
        win_c = n_out * dist_u + UP * 12.15
        chamfer_box(part, (win_c - UP * 0.92).x, 11.15, (win_c - UP * 0.92).z, 1.32, 0.22, 0.40, 3, bevel=0.03, yaw=yaw, tint=0.95)
        for sx in (-1, 1):
            jp = win_c + r_vec * (sx * 0.56)
            chamfer_box(part, jp.x, 11.98, jp.z, 0.26, 1.50, 0.30, 3, bevel=0.025, yaw=yaw, tint=0.94)
        # Recessed glowing amber window pane (tag 22)
        pane_p = n_out * (dist_u - 0.04) + UP * 12.14
        plain_box(part, pane_p.x, pane_p.y, pane_p.z, 0.86, 1.66, 0.14, 22, yaw=yaw, tint=0.95)
        # Gothic stone Y-mullion tracery + small trefoil ring in front of glass
        mul_p = n_out * (dist_u + 0.05) + UP * 12.02
        _stone_bar(part, mul_p - UP * 0.76, mul_p + UP * 0.52, 0.038, 0.042, n_out, 3, tint=0.94)
        _stone_bar(part, mul_p - r_vec * 0.42 + UP * 0.08, mul_p + r_vec * 0.42 + UP * 0.08, 0.034, 0.038, n_out, 3, tint=0.94)
        _stone_ring(part, mul_p + UP * 0.78, r_vec, UP, n_out, 0.17, 0.028, 0.036, 8, 3, tint=0.96)
        add_pointed_archivolt(
            part,
            n_out * (dist_u + 0.03) + UP * 12.70,
            r_vec,
            n_out,
            half_span=0.44,
            center_offset=0.28,
            thickness=0.26,
            depth=0.32,
            segs_per_side=4,
            rng=rng,
            bevel=0.018,
            orders=1,
            hood_mold=True,
        )

        # Mid-shaft tall pointed Gothic arrow-slit niche (y = 7.6 .. 9.85 m)
        dist_m = 2.28
        slit_p = n_out * dist_m + UP * 8.65
        plain_box(part, slit_p.x, slit_p.y, slit_p.z, 0.28, 1.72, 0.18, 16, yaw=yaw, tint=0.72)
        chamfer_box(part, slit_p.x, 7.72, slit_p.z, 0.68, 0.20, 0.30, 3, bevel=0.025, yaw=yaw)
        add_pointed_archivolt(
            part,
            n_out * (dist_m + 0.02) + UP * 9.35,
            r_vec,
            n_out,
            half_span=0.24,
            center_offset=0.18,
            thickness=0.18,
            depth=0.24,
            segs_per_side=3,
            rng=rng,
            bevel=0.016,
            orders=1,
            hood_mold=False,
        )

    # Corbelled Gothic machicolation parapet collar (y = 14.0 .. 15.25 m)
    for face_idx in range(4):
        yaw = face_idx * (pi * 0.5)
        n_out = _rot_y(Vector((0, 0, 1)), yaw)
        r_vec = _rot_y(Vector((1, 0, 0)), yaw)
        for k in range(5):
            u = (k - 2) * 0.96
            cp = n_out * 2.38 + r_vec * u
            plain_box(part, cp.x, 14.22, cp.z, 0.34, 0.58, 0.52, 2, yaw=yaw, tint=0.88, skip=('-z', '+y'))
    # Overhanging parapet walk deck & solid parapet ring (matches gripOn face at z = +2.6..2.76!)
    chamfer_box(part, 0.0, 14.68, 0.0, 5.18, 0.42, 5.18, 2, bevel=0.04, rng=rng, jitter=0.01, tint=0.92)
    # Recessed rooftop interior floor — stays open at center (0, 0) for gripOn landing!
    plain_box(part, 0.0, 14.88, 0.0, 4.10, 0.16, 4.10, 4, tint=0.82)

    # Low continuous parapet breastworks (broken at NE breach)
    breastworks = [
        (0.0, 2.18, 4.95, 0.68, 15.52),
        (-2.18, 0.0, 0.68, 4.95, 15.52),
        (-0.55, -2.18, 3.65, 0.68, 15.42),
        (2.18, 0.55, 0.68, 3.65, 15.42),
    ]
    for cx, cz, sx_b, sz_b, top_y in breastworks:
        h = top_y - 14.88
        chamfer_box(part, cx, 14.88 + h * 0.5, cz, sx_b, h, sz_b, stone_tag(rng), bevel=0.04, rng=rng, jitter=0.012)

    # 4 corner Gothic crocket spirelet pinnacles crowning the tower (NE corner broken for ruined silhouette!)
    for sx, sz, broken_p in ((-1, 1, False), (1, 1, False), (-1, -1, False), (1, -1, True)):
        add_crocket_pinnacle(part, Vector((sx * 2.14, 14.92, sz * 2.14)), 2.08, 0.42, rng, broken=broken_p)

    # Side & rear ruined merlons
    for cx, cz, sx_m, sz_m, top_y in (
        (-2.18, 0.0, 0.68, 1.02, 16.45),
        (0.0, -2.18, 1.02, 0.68, 16.10),
        (2.18, 0.0, 0.68, 0.94, 15.88),
    ):
        base_y = 15.42
        chamfer_box(part, cx, (base_y + top_y - 0.14) * 0.5, cz, sx_m, top_y - 0.14 - base_y, sz_m, stone_tag(rng), bevel=0.036, rng=rng, jitter=0.012)
        chamfer_box(part, cx, top_y - 0.07, cz, sx_m * 1.06, 0.14, sz_m * 1.06, 3, bevel=0.028, rng=rng)

    # PIERCED OPEN-SKY ROSE-WINDOW GABLET SCREEN crowning the front (+Z) parapet!
    # Open sky streams through the stone tracery while leaving the rooftop center (0, 0) clear for grappling!
    add_rose_window(
        part,
        Vector((0.0, 15.96, 2.18)),
        Vector((1, 0, 0)),
        UP,
        Vector((0, 0, 1)),
        radius=0.84,
        depth=0.34,
        rng=rng,
        spokes=8,
        detail='medium',
    )
    # Pointed Gothic gablet hood framing the top of the front rose screen (peaking cleanly at y = 16.98 m)
    for sx in (-1, 1):
        _stone_bar(part, Vector((sx * 1.18, 15.52, 2.18)), Vector((0.0, 16.96, 2.18)), 0.12, 0.18, Vector((0, 0, 1)), 3, tint=0.96, caps=True)

    # Sagging wrought-iron chains beneath parapet corbels (tag 14, framing cleanly above belfry windows!)
    add_wrought_chain(part, Vector((-2.35, 14.32, 2.66)), Vector((2.35, 14.32, 2.66)), sag=0.62, link_rad=0.062, wire_rad=0.018, count=15)
    add_wrought_chain(part, Vector((-2.66, 14.32, -2.05)), Vector((-2.66, 14.32, 2.05)), sag=0.60, link_rad=0.058, wire_rad=0.017, count=13)
    add_wrought_chain(part, Vector((2.46, 14.32, -2.42)), Vector((2.68, 12.22, -2.26)), sag=0.14, link_rad=0.056, wire_rad=0.017, count=9)

    # Tattered vermilion + ochre Gothic banners (>= 15 cm clearance from all masonry!)
    # 1) Draped vertical tapestry proud of front parapet & corbels (+Z: z=2.86 vs corbels 2.64 -> 21cm clearance)
    add_tattered_tapestry(part, Vector((-1.12, 15.48, 2.86)), Vector((0, 0, 1)), 0.78, 2.95, tag_main=12, tag_trim=11, mount_depth=0.30, seed=1.3)
    # 2) Grand windswept vermilion & ochre standard streaming off SE turret spear (+X)
    add_tattered_standard(
        part,
        Vector((2.78, 15.88, 1.48)),
        Vector((0.98, -0.04, 0.12)),
        width=0.84,
        length=2.45,
        tag_main=12,
        tag_trim=11,
        pole_back=Vector((2.16, 15.65, 1.48)),
        seed=0.7,
        double_tail=True,
    )
    # 3) Windswept ochre tattered pennant flying from NW turret spear (-X)
    add_tattered_standard(
        part,
        Vector((-2.78, 15.96, -1.48)),
        Vector((-0.98, -0.05, -0.10)),
        width=0.50,
        length=1.65,
        tag_main=11,
        tag_trim=12,
        pole_back=Vector((-2.16, 15.75, -1.48)),
        seed=2.2,
        double_tail=True,
    )

    # Cascading 3D ivy vines & moss cushions
    add_ivy_strand(part, Vector((-2.35, 14.9, 1.4)), Vector((0.08, -1, 0.05)), Vector((-1, 0, 0.2)), 6.2, rng, leaf_scale=0.22, step=0.36)
    add_ivy_strand(part, Vector((2.32, 15.1, -1.6)), Vector((-0.05, -1, -0.06)), Vector((0.8, 0, -0.6)), 5.8, rng, leaf_scale=0.21, step=0.36)
    add_ivy_strand(part, Vector((-1.4, 5.6, 2.52)), Vector((0.12, -1, 0)), Vector((0, 0, 1)), 4.6, rng, leaf_scale=0.20, step=0.34)
    add_ivy_strand(part, Vector((1.65, 6.2, -2.50)), Vector((-0.08, -1, 0)), Vector((0, 0, -1)), 5.0, rng, leaf_scale=0.20, step=0.36)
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
        # Gable timber framing: king post (split cleanly around front rose-oculus), collar beam & diagonal braces
        if sz > 0:
            plain_box(part, 0.0, 4.54, gz + sz * 0.04, 0.18, 0.52, 0.14, 6, tint=0.82)
            plain_box(part, 0.0, 6.24, gz + sz * 0.04, 0.18, 1.02, 0.14, 6, tint=0.82)
            plain_box(part, 0.0, eave_y + 0.48, gz + sz * 0.04, 3.85, 0.16, 0.14, 6, tint=0.82)
        else:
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

    # Front Gothic pointed-arch stone portal (+Z ground floor) — exact doorstep preserved!
    chamfer_box(part, -0.78, 0.12, 2.52, 1.38, 0.24, 0.56, 3, bevel=0.03, skip=('-y',))  # Doorstep
    plain_box(part, -0.78, 1.14, 2.34, 1.04, 1.98, 0.18, 16, tint=0.72, skip=('-z',))      # Shadow recess
    plain_box(part, -0.78, 1.08, 2.40, 0.88, 1.82, 0.08, 7, tint=0.84, skip=('-z',))       # Cedar plank door
    plain_box(part, -0.78, 1.48, 2.45, 0.82, 0.07, 0.04, 14, tint=0.86, skip=('-z',))      # Iron hinge strap
    plain_box(part, -0.78, 0.68, 2.45, 0.82, 0.07, 0.04, 14, tint=0.86, skip=('-z',))
    for sx in (-1, 1):
        chamfer_box(part, -0.78 + sx * 0.54, 0.96, 2.44, 0.22, 1.48, 0.24, 3, bevel=0.025, rng=rng)
    add_pointed_archivolt(
        part,
        Vector((-0.78, 1.66, 2.46)),
        Vector((1, 0, 0)),
        Vector((0, 0, 1)),
        half_span=0.45,
        center_offset=0.28,
        thickness=0.22,
        depth=0.28,
        segs_per_side=4,
        rng=rng,
        bevel=0.018,
        orders=1,
        hood_mold=True,
    )
    # Decorative sagging wrought-iron chain swag beside porch under belt beam (well above doorway/window)
    add_wrought_chain(part, Vector((0.18, 2.54, 2.54)), Vector((2.24, 2.54, 2.54)), sag=0.22, link_rad=0.036, wire_rad=0.011, count=10)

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
    # Upper-floor & Gothic gable rose-oculus attic window (warm amber glow at dusk!)
    add_window(0.62, 3.55, 2.40, 0.76, 0.84, 0.0, shutters=True)
    add_window(-0.62, 3.55, 2.40, 0.76, 0.84, 0.0, shutters=False)
    plain_box(part, 0.0, 5.24, 2.40, 0.58, 0.58, 0.08, 22, tint=0.96, skip=('-z',))
    add_rose_window(part, Vector((0.0, 5.24, 2.45)), Vector((1, 0, 0)), UP, Vector((0, 0, 1)), radius=0.40, depth=0.14, rng=rng, detail='oculus')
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

    # Tattered vermilion-and-ochre Gothic tapestry hanging cleanly proud of eaves (z=2.68 vs beam 2.50 -> 17cm clearance!)
    add_tattered_tapestry(part, Vector((1.78, 4.18, 2.68)), Vector((0, 0, 1)), 0.40, 1.18, tag_main=12, tag_trim=11, mount_depth=0.24, seed=2.4)
    add_ivy_strand(part, Vector((-2.42, 3.65, 2.05)), Vector((0.04, -1, 0.03)), Vector((-1, 0, 0.3)), 3.3, rng, leaf_scale=0.18, step=0.26)
    add_ivy_strand(part, Vector((2.42, 3.15, -1.80)), Vector((0, -1, 0.05)), Vector((1, 0, -0.2)), 2.9, rng, leaf_scale=0.17, step=0.26)
    add_moss_tuft(part, Vector((-2.28, 0.02, 2.26)), 0.28, 0.14, 0.24, rng)

    return part


# ---------------------------------------------------------------------------
# 3. ABBEY (kind 10) — Gothic Cathedral Ruin with Pierced Rose Window (6 x 8 x 5 m)
# ---------------------------------------------------------------------------

def build_abbey(PartCls):
    rng = random.Random(1003)
    part = PartCls('abbey')
    part.norm_scale = (6.0, 8.0, 5.0)
    part.ao_distance = 1.2

    # Grounding stone foundation skirt below y = 0
    plain_box(part, 0.0, -0.35, 0.0, 5.80, 0.72, 4.76, 4, tint=0.80, skip=('+y', '-y'))

    # Flagstone floor & mossy stepped perimeter plinth (y = 0 .. 0.54 m, matches collision)
    chamfer_box(part, 0.0, 0.26, 0.0, 5.92, 0.52, 4.90, 4, bevel=0.05, rng=rng, jitter=0.015, tint=0.86, skip=('-y',))
    plain_box(part, 0.0, 0.48, 0.0, 4.90, 0.12, 3.90, 2, tint=0.84)

    # 4 corner stepped Gothic pilaster buttresses (exact collision positions ±2.72, ±2.24!)
    for sx in (-1, 1):
        for sz in (-1, 1):
            top_b = 4.65 if sx < 0 else 3.95
            y_m1 = top_b * 0.36
            y_m2 = top_b * 0.72
            chamfer_box(part, sx * 2.74, y_m1 * 0.5, sz * 2.26, 0.68, y_m1, 0.68, 4 if sz < 0 else 2, bevel=0.04, rng=rng, jitter=0.012, skip=('-y',))
            chamfer_box(part, sx * 2.72, (y_m1 + y_m2) * 0.5, sz * 2.24, 0.60, y_m2 - y_m1 - 0.02, 0.60, stone_tag(rng), bevel=0.038, rng=rng, jitter=0.012)
            chamfer_box(part, sx * 2.70, (y_m2 + top_b) * 0.5, sz * 2.22, 0.54, top_b - y_m2 - 0.02, 0.54, stone_tag(rng), bevel=0.036, rng=rng, jitter=0.010, taper_top=0.88)
            chamfer_box(part, sx * 2.70, top_b + 0.12, sz * 2.22, 0.56, 0.24, 0.56, 3, bevel=0.032, rng=rng)

    # WEST GABLE WALL (x = -2.65 m) — HERO PIERCED ROSE WINDOW AGAINST OPEN SKY + TWIN CROCKET SPIRES!
    # Lower dado & window sill (y = 0.52 .. 1.56 m)
    chamfer_box(part, -2.65, 1.00, 0.0, 0.58, 0.96, 4.46, 2, bevel=0.038, rng=rng, jitter=0.010)
    ashlar_strip(part, Vector((-2.94, 0, -2.18)), Vector((-2.94, 0, 2.18)), 0.54, 1.44, 0.11, Vector((-1, 0, 0)), rng, block_len=0.78, mossy=True)
    chamfer_box(part, -2.65, 1.54, 0.0, 0.72, 0.18, 4.56, 3, bevel=0.028)
    # Central bundled Gothic pier & outer piers framing twin open pointed lancets (z = ±1.02)
    chamfer_box(part, -2.65, 2.72, 0.0, 0.56, 2.24, 0.54, stone_tag(rng, bright=True), bevel=0.036, rng=rng)
    for sz in (-1, 1):
        chamfer_box(part, -2.65, 2.72, sz * 1.94, 0.58, 2.24, 0.64, stone_tag(rng), bevel=0.036, rng=rng)
        # Twin open chamfered pointed Gothic lancets (open sky!)
        add_pointed_archivolt(
            part,
            Vector((-2.65, 2.52, sz * 0.98)),
            Vector((0, 0, 1)),
            Vector((-1, 0, 0)),
            half_span=0.58,
            center_offset=0.34,
            thickness=0.28,
            depth=0.60,
            segs_per_side=4,
            rng=rng,
            bevel=0.022,
            orders=1,
            hood_mold=True,
        )
    # Molded gallery cornice dividing lower lancets from upper pierced rose window (y = 3.92 m)
    chamfer_box(part, -2.65, 3.94, 0.0, 0.78, 0.28, 4.72, 3, bevel=0.035, rng=rng, tint=0.96)

    # Lower stepped spandrel cradles holding the monumental rose window cleanly between the twin spires
    for sz in (-1, 1):
        chamfer_box(part, -2.65, 4.44, sz * 1.72, 0.52, 0.76, 0.84, stone_tag(rng), bevel=0.034, rng=rng)
        chamfer_box(part, -2.65, 5.08, sz * 1.88, 0.48, 0.58, 0.58, stone_tag(rng), bevel=0.032, rng=rng)

    # MONUMENTAL PIERCED ROSE WINDOW AGAINST OPEN SKY (center y = 5.56, R = 1.48 m, 12 spokes + trefoils!)
    add_rose_window(
        part,
        Vector((-2.65, 5.56, 0.0)),
        Vector((0, 0, 1)),
        UP,
        Vector((-1, 0, 0)),
        radius=1.48,
        depth=0.46,
        rng=rng,
        spokes=12,
        broken_sectors=(2,),
        detail='full',
    )
    # Twin soaring Gothic crocket spirelet pinnacles framing the West rose window (peaking at y = 7.82 m)
    for sz in (-1, 1):
        add_crocket_pinnacle(part, Vector((-2.65, 4.86, sz * 2.18)), 2.96, 0.34, rng, broken=False)
    # Central Gothic crocket finial crowning the rose window apex at exact y = 8.00 m
    add_crocket_pinnacle(part, Vector((-2.65, 7.02, 0.0)), 0.98, 0.20, rng, broken=False)

    # FLYING GOTHIC BUTTRESSES clasping the West rose gable flanks (wide dramatic silhouette high above y >= 2.8 m!)
    for sz in (-1, 1):
        # Cantilevered stone corbel arm & outer flyer pier at z = ±3.12 (well above player headroom!)
        chamfer_box(part, -2.65, 3.04, sz * 2.80, 0.56, 0.56, 0.92, 2, bevel=0.032, rng=rng, taper_top=1.12)
        chamfer_box(part, -2.65, 4.02, sz * 3.14, 0.52, 1.56, 0.50, stone_tag(rng), bevel=0.034, rng=rng, taper_top=0.90)
        add_crocket_pinnacle(part, Vector((-2.65, 4.80, sz * 3.14)), 1.52, 0.24, rng)
        # Double-tier sweeping flying Gothic buttresses spanning open air directly into the rose casing!
        add_flying_buttress(
            part,
            Vector((-2.65, 4.58, sz * 3.10)),
            Vector((-2.65, 6.14, sz * 1.28)),
            arc_lift=0.62,
            width=0.34,
            thickness=0.30,
            rng=rng,
            lower_offset=1.18,
        )

    # EAST GABLE WALL (x = +2.65 m) — Pointed Gothic doorway preserving full walkable opening (|z| <= 0.72, y <= 3.12 m!)
    for sz in (-1, 1):
        chamfer_box(part, 2.65, 2.15, sz * 1.48, 0.58, 3.35, 1.44, stone_tag(rng), bevel=0.04, rng=rng, jitter=0.012)
        _lathe_faceted(part, Vector((2.92, 0.52, sz * 0.80)), [(0.0, 0.11), (2.10, 0.095), (2.22, 0.13)], 6, 3, tint=0.95)
    add_pointed_archivolt(
        part,
        Vector((2.65, 2.70, 0.0)),
        Vector((0, 0, 1)),
        Vector((1, 0, 0)),
        half_span=0.76,
        center_offset=0.40,
        thickness=0.34,
        depth=0.64,
        segs_per_side=5,
        rng=rng,
        bevel=0.024,
        orders=2,
        hood_mold=True,
        keystone_rune=True,
    )
    # Tapered broken Gothic upper East gable framing a pierced oculus
    for y0, y1, z0, z1 in ((4.08, 4.62, -2.02, 1.84), (4.62, 5.24, -1.48, -0.68), (4.62, 5.24, 0.42, 1.24), (5.24, 5.82, -1.04, 0.62), (5.82, 6.38, -0.54, 0.16)):
        chamfer_box(part, 2.65, (y0 + y1) * 0.5, (z0 + z1) * 0.5, 0.54, y1 - y0 - 0.02, z1 - z0, stone_tag(rng), bevel=0.036, rng=rng, jitter=0.014)
    add_rose_window(part, Vector((2.65, 4.94, -0.14)), Vector((0, 0, 1)), UP, Vector((1, 0, 0)), radius=0.46, depth=0.38, rng=rng, detail='oculus')
    # Weathered SE corner Gothic crocket pinnacle
    add_crocket_pinnacle(part, Vector((2.65, 4.12, 2.22)), 1.65, 0.28, rng, broken=True)

    # LONG NAVE SIDE WALLS (z = ±2.18 m) — broken open roofline with chamfered pointed Gothic lancets!
    for sz in (-1, 1):
        wz = sz * 2.18
        n_w = Vector((0, 0, sz))
        chamfer_box(part, 0.0, 1.08, wz, 5.05, 1.18, 0.54, 2, bevel=0.035, rng=rng, jitter=0.012)
        ashlar_strip(part, Vector((-2.45, 0, wz + sz * 0.27)), Vector((2.45, 0, wz + sz * 0.27)), 0.54, 1.12, 0.12, n_w, rng, block_len=0.82, mossy=True)
        ashlar_strip(part, Vector((-2.45, 0, wz + sz * 0.27)), Vector((2.45, 0, wz + sz * 0.27)), 1.12, 1.68, 0.12, n_w, rng, block_len=0.80, stagger=0.35)
        pier_specs = [
            (-2.18, 0.72, 4.45),
            (0.0, 0.84, 4.25 if sz > 0 else 3.92),
            (2.18, 0.72, 3.65 if sz > 0 else 4.10),
        ]
        for px, pw, p_top in pier_specs:
            h = p_top - 1.64
            chamfer_box(part, px, 1.64 + h * 0.5, wz, pw, h, 0.54, stone_tag(rng), bevel=0.038, rng=rng, jitter=0.012)
        # Corbelled mid-nave flying buttress rib (above headroom y >= 2.65 m)
        add_flying_buttress(part, Vector((0.0, 2.75, sz * 2.58)), Vector((0.0, 3.95, sz * 2.18)), arc_lift=0.34, width=0.36, thickness=0.28, rng=rng)
        for wx, intact in ((-1.12, True), (1.12, sz < 0)):
            chamfer_box(part, wx, 1.68, wz, 1.38, 0.18, 0.66, 3, bevel=0.028)
            if intact:
                add_pointed_archivolt(
                    part,
                    Vector((wx, 2.98, wz)),
                    Vector((1, 0, 0)),
                    n_w,
                    half_span=0.56,
                    center_offset=0.32,
                    thickness=0.30,
                    depth=0.58,
                    segs_per_side=4,
                    rng=rng,
                    bevel=0.022,
                    orders=2,
                    hood_mold=True,
                )
                chamfer_box(part, wx, 4.26, wz, 1.68, 0.44, 0.52, stone_tag(rng), bevel=0.034, rng=rng, jitter=0.012)
            else:
                # Dramatically shattered half-archivolt on the eastern +Z ruin breach!
                add_pointed_archivolt(
                    part,
                    Vector((wx, 2.98, wz)),
                    Vector((1, 0, 0)),
                    n_w,
                    half_span=0.56,
                    center_offset=0.32,
                    thickness=0.30,
                    depth=0.58,
                    segs_per_side=4,
                    rng=rng,
                    bevel=0.022,
                    orders=1,
                    broken=(0.68, 0.25),
                    hood_mold=True,
                )

    # Broken remnant timber rafter stubs along nave eaves (kept strictly below y = 5.3 m so West rose window shines against 100% OPEN SKY!)
    for rx, frac_r in ((-1.15, 0.42), (-0.38, 0.34)):
        for sz in (-1, 1):
            p_a = Vector((rx, 4.38, sz * 2.38))
            p_b = p_a.lerp(Vector((rx, 6.65, 0.0)), frac_r if sz < 0 else frac_r * 0.85)
            d_r = (p_b - p_a).normalized()
            n_r = Vector((0.0, d_r.z * sz, -d_r.y * sz)).normalized()
            if n_r.y < 0:
                n_r = -n_r
            hw = 0.08
            th = 0.12
            for side_x in (-1, 1):
                _poly(part, [p_a + Vector((side_x * hw, 0, 0)), p_b + Vector((side_x * hw, 0, 0)), p_b - n_r * th + Vector((side_x * hw, 0, 0)), p_a - n_r * th + Vector((side_x * hw, 0, 0))], 6, normal=Vector((side_x, 0, 0)), tint=0.78)
            _poly(part, [p_a + Vector((-hw, 0, 0)), p_a + Vector((hw, 0, 0)), p_b + Vector((hw, 0, 0)), p_b + Vector((-hw, 0, 0))], 6, normal=n_r, tint=0.84)
            _poly(part, [p_a - n_r * th + Vector((hw, 0, 0)), p_a - n_r * th + Vector((-hw, 0, 0)), p_b - n_r * th + Vector((-hw, 0, 0)), p_b - n_r * th + Vector((hw, 0, 0))], 6, normal=-n_r, tint=0.70)

    # Fallen tumbled masonry rubble blocks inside & beside the ruin (EXACT collision boxes preserved!)
    for rx, rz, rw, rh, rd, ryaw in (
        (1.05, 0.82, 0.72, 0.42, 0.56, 0.4),
        (1.52, 0.35, 0.55, 0.36, 0.48, -0.6),
        (-0.85, -0.92, 0.68, 0.38, 0.52, 0.9),
        (2.42, 2.38, 0.58, 0.36, 0.48, 0.25),
    ):
        chamfer_box(part, rx, 0.50 + rh * 0.42, rz, rw, rh, rd, stone_tag(rng, mossy=True), bevel=0.035, rng=rng, jitter=0.012, yaw=ryaw, skip=('-y',))

    # Sagging wrought-iron chains across the open nave & broken east bay (tag 14, high above headroom!)
    add_wrought_chain(part, Vector((-2.10, 4.35, -1.96)), Vector((0.05, 4.18, 1.96)), sag=0.74, link_rad=0.052, wire_rad=0.015, count=15)
    add_wrought_chain(part, Vector((0.24, 4.02, 2.44)), Vector((2.08, 3.58, 2.44)), sag=0.58, link_rad=0.048, wire_rad=0.014, count=11)

    # Tattered vermilion + ochre Gothic banners (>= 15 cm clearance from all masonry!)
    # 1) Draped vertical tapestry proud of East portal (+X: x=3.16 vs wall 2.94 -> 21cm clearance)
    add_tattered_tapestry(part, Vector((3.16, 3.65, -1.24)), Vector((1, 0, 0)), 0.56, 2.22, tag_main=12, tag_trim=11, mount_depth=0.26, seed=3.1)
    # 2) Windswept ochre tattered pennant flying high from NW rose-gable pinnacle (-Z, >=45cm clear of outer flyer pinnacle!)
    add_tattered_standard(
        part,
        Vector((-2.56, 7.06, -2.58)),
        Vector((-0.18, -0.02, -0.98)),
        width=0.46,
        length=1.42,
        tag_main=11,
        tag_trim=12,
        pole_back=Vector((-2.62, 6.92, -2.18)),
        seed=1.9,
        double_tail=True,
    )

    # Lush 3D ivy curtains & mossy wall caps
    add_ivy_strand(part, Vector((-2.95, 5.4, 0.85)), Vector((0, -1, 0.14)), Vector((-1, 0, 0)), 4.6, rng, leaf_scale=0.20, step=0.32)
    add_ivy_strand(part, Vector((-0.65, 4.45, 2.48)), Vector((0.10, -1, 0)), Vector((0, 0, 1)), 3.8, rng, leaf_scale=0.19, step=0.30)
    add_ivy_strand(part, Vector((1.55, 3.95, -2.48)), Vector((-0.08, -1, 0)), Vector((0, 0, -1)), 3.4, rng, leaf_scale=0.19, step=0.30)
    add_moss_tuft(part, Vector((1.12, 3.55, 2.18)), 0.35, 0.15, 0.28, rng)
    add_moss_tuft(part, Vector((2.65, 6.38, -0.25)), 0.32, 0.14, 0.34, rng)
    add_moss_tuft(part, Vector((-2.74, 4.78, 2.26)), 0.30, 0.14, 0.30, rng)

    return part


# ---------------------------------------------------------------------------
# 4. PIER (kind 11) — Gothic Buttressed Aqueduct Pier (1.8 x 9 x 2 m)
# ---------------------------------------------------------------------------

def build_pier(PartCls):
    rng = random.Random(1104)
    part = PartCls('pier')
    part.norm_scale = (1.8, 9.0, 2.0)
    part.ao_distance = 1.0

    # Deep hillside grounding skirt below y = 0 (prevents floating on valley slopes)
    plain_box(part, 0.0, -0.65, 0.0, 1.76, 1.32, 1.96, 4, tint=0.80, skip=('+y', '-y'))

    # Stepped heavy Gothic stone plinth base (y = 0.0 .. 1.38 m)
    chamfer_box(part, 0.0, 0.36, 0.0, 1.80, 0.72, 2.00, 4, bevel=0.048, rng=rng, jitter=0.014, tint=0.86, skip=('-y',))
    chamfer_box(part, 0.0, 1.04, 0.0, 1.62, 0.64, 1.84, 2, bevel=0.042, rng=rng, jitter=0.012, tint=0.90, skip=('-y',), taper_top=0.95)

    # Stacked coursed limestone shaft (y = 1.34 .. 8.12 m, subtle upward taper)
    plain_box(part, 0.0, 4.74, 0.0, 1.30, 6.80, 1.48, 1, tint=0.86, skip=('+y', '-y'), taper_top=0.92)

    courses = 10
    y_bot, y_top = 1.34, 8.12
    ch = (y_top - y_bot) / courses
    for j in range(courses):
        cy0 = y_bot + j * ch
        cy1 = cy0 + ch
        t = (j + 0.5) / courses
        if j == 4:
            chamfer_box(part, 0.0, (cy0 + cy1) * 0.5, 0.0, 1.68, ch * 0.88, 1.90, 3, bevel=0.04, rng=rng, jitter=0.01, tint=0.95)
            continue
        w_x = 1.50 * (1.0 - 0.08 * t) + rng.uniform(-0.025, 0.025)
        w_z = 1.66 * (1.0 - 0.08 * t) + rng.uniform(-0.025, 0.025)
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

    # Stepped Gothic pilaster buttress ribs & paired engaged colonnettes on ±Z faces (cleanly within ±1.00 m!)
    for sz in (-1, 1):
        chamfer_box(part, 0.0, 2.58, sz * 0.88, 0.64, 2.48, 0.24, 2, bevel=0.034, rng=rng, taper_top=0.90)
        chamfer_box(part, 0.0, 3.88, sz * 0.88, 0.70, 0.18, 0.26, 3, bevel=0.028, rng=rng, taper_top=0.82)
        chamfer_box(part, 0.0, 5.26, sz * 0.84, 0.52, 2.58, 0.20, stone_tag(rng), bevel=0.030, rng=rng, taper_top=0.88)
        chamfer_box(part, 0.0, 6.62, sz * 0.84, 0.56, 0.16, 0.22, 3, bevel=0.025, rng=rng, taper_top=0.80)
        for sx in (-1, 1):
            _lathe_faceted(
                part,
                Vector((sx * 0.56, 1.36, sz * 0.85)),
                [
                    (0.0, 0.14),
                    (0.18, 0.105),
                    (2.96, 0.095),
                    (3.10, 0.135),
                    (3.24, 0.092),
                    (6.48, 0.088),
                    (6.64, 0.135),
                    (6.78, 0.115),
                ],
                6,
                3,
                tint=0.95,
            )

    # Flared stepped Gothic impost capital (y = 8.12 .. 9.00 m) — EXACT FLAT TOP at y = 9.00 m!
    chamfer_box(part, 0.0, 8.34, 0.0, 1.62, 0.44, 1.82, 2, bevel=0.038, rng=rng, jitter=0.008, tint=0.92, taper_top=1.08)
    chamfer_box(part, 0.0, 8.78, 0.0, 1.80, 0.44, 2.00, 3, bevel=0.04, rng=rng, jitter=0.006, tint=0.96)

    # Short sagging wrought-iron mooring chain draped across upper +Z face (tag 14)
    add_wrought_chain(part, Vector((-0.56, 7.72, 0.96)), Vector((0.56, 7.72, 0.96)), sag=0.46, link_rad=0.042, wire_rad=0.013, count=9)

    # Hanging ivy & moss tufts (hugging pier stonework cleanly within footprint)
    add_ivy_strand(part, Vector((0.68, 8.55, 0.68)), Vector((0.0, -1, 0.02)), Vector((0.7, 0, 0.7)), 3.8, rng, leaf_scale=0.14, step=0.28)
    add_ivy_strand(part, Vector((-0.66, 4.75, -0.66)), Vector((0.0, -1, -0.02)), Vector((-0.7, 0, -0.7)), 3.6, rng, leaf_scale=0.14, step=0.28)
    add_moss_tuft(part, Vector((-0.68, 1.33, 0.74)), 0.20, 0.11, 0.20, rng)
    add_moss_tuft(part, Vector((0.70, 4.46, -0.76)), 0.18, 0.10, 0.18, rng)

    return part


# ---------------------------------------------------------------------------
# 5. ARCADE (kind 12) — Chamfered Pointed Gothic Arch Span (8 x 4 x 2 m)
# ---------------------------------------------------------------------------

def build_arcade(PartCls):
    """Open pointed Gothic arch span: springs at x=±4, y=0; flat walkable top at exact y=4."""
    rng = random.Random(1205)
    part = PartCls('arcade')
    part.norm_scale = (8.0, 4.0, 2.0)
    part.ao_distance = 1.0

    # Pointed two-centered Gothic arch strictly clearing the circular R=3.05 collision envelope everywhere!
    # half_span S = 3.05, center_offset c = 0.52 -> R_arc = 3.57, inner apex y = sqrt(3.57^2 - 0.52^2) = 3.532 m!
    # Flat walkable stone deck sits squarely at y = 3.74 .. 4.00 m across full x in [-4.0, +4.0].
    half_span = 3.05
    c_off = 0.52
    r_in_arc = half_span + c_off
    arch_thick = 0.44
    r_out_arc = r_in_arc + arch_thick

    # 1. Bold 2-order chamfered pointed Gothic archivolt with hood-mold & rune-carved apex keystone
    add_pointed_archivolt(
        part,
        Vector((0.0, 0.0, 0.0)),
        Vector((1, 0, 0)),
        Vector((0, 0, 1)),
        half_span=half_span,
        center_offset=c_off,
        thickness=arch_thick,
        depth=1.94,
        segs_per_side=7,
        rng=rng,
        bevel=0.030,
        orders=2,
        hood_mold=True,
        keystone_rune=True,
        max_y_clamp=3.98,
    )

    # 2. Springer abutment pads at x = ±(3.06 .. 4.00), y = 0.0 .. 0.34 (sit cleanly on pier tops!)
    for sx in (-1, 1):
        chamfer_box(part, sx * 3.53, 0.17, 0.0, 0.94, 0.34, 1.94, 3, bevel=0.032, rng=rng, jitter=0.004, tint=0.94)

    # 3. Watertight coursed limestone spandrel walls following the exact pointed arch extrados out to x = ±4.0
    def pointed_x_in(y_val):
        r_fill = r_out_arc - 0.06
        if y_val >= r_fill:
            return 0.0
        return max(0.0, sqrt(max(0.0, r_fill * r_fill - y_val * y_val)) - c_off)

    spandrel_courses = 6
    y_s0, y_s1 = 0.34, 3.74
    sh = (y_s1 - y_s0) / spandrel_courses
    for j in range(spandrel_courses):
        cy0 = y_s0 + j * sh
        cy1 = cy0 + sh
        x_in_bot = pointed_x_in(cy0)
        x_in_top = pointed_x_in(cy1)

        for sx in (-1, 1):
            # Clamp inner x strictly outside the pointed archivolt opening (zero intrusion at crown!)
            xb0 = max(0.32, x_in_bot)
            xb1 = max(0.28, x_in_top)
            hd = 0.87
            v_a = Vector((sx * xb0, cy0, hd))
            v_b = Vector((sx * 4.00, cy0, hd))
            v_c = Vector((sx * 4.00, cy1, hd))
            v_d = Vector((sx * xb1, cy1, hd))
            w_a = Vector((sx * xb0, cy0, -hd))
            w_b = Vector((sx * 4.00, cy0, -hd))
            w_c = Vector((sx * 4.00, cy1, -hd))
            w_d = Vector((sx * xb1, cy1, -hd))
            t_c = stone_tag(rng)
            _poly(part, [v_a, v_b, v_c, v_d], t_c, normal=Vector((0, 0, 1)), tint=0.88)
            _poly(part, [w_b, w_a, w_d, w_c], t_c, normal=Vector((0, 0, -1)), tint=0.88)
            _poly(part, [v_b, w_b, w_c, v_c], t_c, normal=Vector((sx, 0, 0)), tint=0.86)
            _poly(part, [v_d, v_c, w_c, w_d], t_c, normal=UP, tint=0.90)

            x_face_in = max(xb0, xb1)
            if 4.00 - x_face_in > 0.30:
                p0 = Vector((sx * x_face_in, 0, 0.88))
                p1 = Vector((sx * 4.00, 0, 0.88))
                if sx < 0:
                    p0, p1 = p1, p0
                ashlar_strip(part, p0, p1, cy0, cy1, 0.15, Vector((0, 0, 1)), rng, block_len=0.82, stagger=(j % 2) * 0.34, bevel=0.026)
                q0 = Vector((sx * 4.00, 0, -0.88))
                q1 = Vector((sx * x_face_in, 0, -0.88))
                if sx < 0:
                    q0, q1 = q1, q0
                ashlar_strip(part, q0, q1, cy0, cy1, 0.15, Vector((0, 0, -1)), rng, block_len=0.82, stagger=(j % 2) * 0.34, bevel=0.026)

    # 4. Carved Gothic spandrel oculi on both ±Z haunches (echoing approved v4 viaduct!)
    for sx in (-1, 1):
        for sz in (-1, 1):
            oc_c = Vector((sx * 3.06, 2.52, sz * 0.96))
            plain_box(part, oc_c.x, oc_c.y, oc_c.z - sz * 0.04, 0.52, 0.52, 0.08, 16, tint=0.72)
            add_rose_window(part, oc_c, Vector((1, 0, 0)), UP, Vector((0, 0, sz)), radius=0.40, depth=0.14, rng=rng, detail='oculus')

    # 5. Rhythmic corbelled Gothic machicolation brackets on spandrel flanks (cleanly clear of pointed archivolt crown!)
    for sz in (-1, 1):
        for cx in (-3.65, -2.85, -2.05, 2.05, 2.85, 3.65):
            plain_box(part, cx, 3.52, sz * 0.96, 0.28, 0.42, 0.24, 2, tint=0.88, skip=('-z' if sz > 0 else '+z', '+y'))

    # 6. FLAT WALKABLE TOP DECK at exact y = 4.00 m (normalized y = 1.0, top normal +Y!)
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

    # 7. Sagging wrought-iron catenary chain across the pointed arch mouth (+Z) & broken dangling chain (-Z)
    add_wrought_chain(part, Vector((-3.72, 3.45, 1.05)), Vector((3.72, 3.45, 1.05)), sag=1.24, link_rad=0.056, wire_rad=0.016, count=22)
    add_wrought_chain(part, Vector((-3.72, 3.45, -1.05)), Vector((-2.72, 1.72, -1.05)), sag=0.22, link_rad=0.050, wire_rad=0.015, count=9)

    # 8. Tattered ochre-and-vermilion viaduct pennant on +Z outrigger spear (>= 15 cm clearance, strictly below y=4.0!)
    add_tattered_standard(
        part,
        Vector((-3.20, 3.38, 1.24)),
        Vector((0.98, -0.05, 0.14)),
        width=0.44,
        length=1.65,
        tag_main=11,
        tag_trim=12,
        pole_back=Vector((-3.20, 3.38, 0.94)),
        seed=2.7,
        double_tail=True,
    )

    # 9. Hanging 3D ivy garlands & moss tufts on spandrel shoulders
    add_ivy_strand(part, Vector((-2.35, 3.72, 0.98)), Vector((-0.18, -1, 0)), Vector((0, 0, 1)), 2.55, rng, leaf_scale=0.18, step=0.27)
    add_ivy_strand(part, Vector((1.75, 3.78, 0.98)), Vector((0.12, -1, 0)), Vector((0, 0, 1)), 1.95, rng, leaf_scale=0.17, step=0.27)
    add_ivy_strand(part, Vector((2.65, 3.68, -0.98)), Vector((0.15, -1, 0)), Vector((0, 0, -1)), 2.45, rng, leaf_scale=0.18, step=0.27)
    add_ivy_strand(part, Vector((-1.45, 3.76, -0.98)), Vector((-0.10, -1, 0)), Vector((0, 0, -1)), 1.75, rng, leaf_scale=0.16, step=0.26)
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

    # Clip only the corners of the measured steps. The centre of each
    # riser and all three landing heights coincide with courses().
    for tier, radius in enumerate((1.50, 1.26, 1.04)):
        y = 0.30 * tier
        cut = radius * 0.32
        border = []
        for j in range(4):
            for x in (-radius + cut, radius - cut):
                border.append(_rot_y(Vector((x, 0, radius)), j * pi / 2))
        _poly(part, [p * .94 + UP * (y + .284) for p in border], 4, UP)
        for a, b in zip(border, border[1:] + border[:1]):
            along = (b - a).normalized()
            count = max(1, round((b - a).length / .58))
            for j in range(count):
                left = a.lerp(b, j / count) + along * .006
                right = a.lerp(b, (j + 1) / count) - along * .006
                chip = rng.uniform(.017, .045)
                base = y if tier else -.37
                block = [left, right, right * .43, left * .43]
                ledge = [p + UP * (y + .30 - chip) for p in block]
                cap = [p.lerp((left + right) * .32, chip * 2) + UP * (y + .30) for p in block]
                tag = stone_tag(rng, mossy=tier == 0)
                for bottom, top in [([p + UP * base for p in block], ledge), (ledge, cap)]:
                    for side in range(4):
                        k = (side + 1) % 4
                        _poly(part, [bottom[side], bottom[k], top[k], top[side]], tag)
                _poly(part, cap, tag, UP)
        _poly(part, [p * .51 + UP * (y + .30) for p in border], 3, UP)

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
    add_moss_tuft(part, Vector((-1.10, 0.30, -1.34)), 0.22, 0.09, 0.22, rng)
    add_moss_tuft(part, Vector((1.11, 0.30, -1.34)), 0.19, 0.08, 0.21, rng)
    add_moss_tuft(part, Vector((-.92, 0.60, 1.12)), 0.17, 0.07, 0.17, rng)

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
