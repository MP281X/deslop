"""Signal's five places. CC0. Coordinates here are Blender metres, Z up."""
from contextlib import contextmanager
from functools import partial
from math import cos, sin, pi, tau
from random import uniform

from mathutils import Vector


def pigment(name, rgb, glow=0):
    mat = clay(name, tuple((int(rgb[i:i+2], 16) / 255)**2.2 for i in (0, 2, 4)))
    if glow:
        shader = mat.node_tree.nodes["Principled BSDF"]
        shader.inputs["Emission Color"].default_value = shader.inputs["Base Color"].default_value
        shader.inputs["Emission Strength"].default_value = glow
    return mat


ink = pigment("Midnight", "302437")
wood = pigment("Cypress heart", "6b3730")
cedar = pigment("Cedar", "be6239")
red = pigment("Cinnabar", "bd3221")
gold = pigment("Hammered brass", "f7b755")
amber = pigment("Fire", "ff912a", 3)
surf = pigment("Sea glass", "55ebcf", 1.1)
jade = pigment("Patina", "277f79")
spray = pigment("Foam", "97c6ae")
bone = pigment("Travertine", "edd29a")
sand = pigment("Limestone", "bf966d")
rust = pigment("Ironstone", "904531")
sun = pigment("Sandstone", "d77842")
storm = pigment("Blue schist", "4f5671")
ash = pigment("Pumice", "818799")
leaf = pigment("Lichen", "94a43e")


def signal(p):
    x, y, z = p
    return [round(x, 5), round(z, 5), round(-y, 5)]


def asset(pixels=320):
    global anchors
    anchors = dict(decks=[], stairs=[], lanterns=[], grapples=[])
    return anchors, pixels


def floor(points, stair=False):
    anchors["stairs" if stair else "decks"].append([signal(p) for p in points])


def circle(n, phase=.5):
    return [tau * (i + phase) / n for i in range(n)]


relief = False


@contextmanager
def detail():
    global relief
    previous = relief
    relief = True
    try:
        yield
    finally:
        relief = previous


def loft(mat, layers, loop=False):
    # Corresponding rings, CCW looking back down the extrusion axis.
    n = len(layers[0])
    faces = [] if loop else [tuple(reversed(range(n)))]
    for level in range(0 if loop else 1, len(layers)):
        previous = ((level-1) % len(layers))*n
        for i in range(n):
            j = (i+1) % n
            faces.append((previous+i, previous+j, level*n+j, level*n+i))
    if not loop:
        faces.append(tuple(range((len(layers)-1)*n, len(layers)*n)))
    obj = sculpt(mat, [p for ring in layers for p in ring], faces)
    if relief:
        mask = obj.data.attributes.new("detail", "INT", "POINT")
        mask.data.foreach_set("value", [1]*len(mask.data))
    return obj


def turned(mat, x, y, profile, n=8, wave=0):
    return loft(mat, [[(x+r*cos(a), y+r*sin(a), z+wave*r*r*cos(4*a))
                       for a in circle(n)] for z, r in profile])


def branch(mat, start, end, r, tip=None, n=6):
    v = Vector(end) - Vector(start)
    obj = turned(mat, 0, 0, [(0, r), (v.length, tip if tip is not None else r)], n)
    obj.rotation_euler = v.to_track_quat("Z", "Y").to_euler()
    obj.location = start
    return obj


def disc(mat, x, y, z, r, depth, n=8):
    branch(mat, (x, y-depth/2, z), (x, y+depth/2, z), r, n=n)


def rim(mat, x, y, z, radius, width, depth, n=16, start=0, end=tau):
    loop = end-start == tau
    angles = [start+(end-start)*i/n for i in range(n if loop else n+1)]
    return loft(mat, [[(x+r*cos(a), y+d, z+r*sin(a))
                for r, d in [(radius-width, -depth), (radius, -depth),
                             (radius, depth), (radius-width, depth)]]
               for a in angles], loop)


def hook(x, y, z):
    rim(gold, x, y, z, .56, .14, .09, 10)
    anchors["grapples"].append(signal((x, y, z)))


def lantern(x, y, top, size=1):
    anchors["lanterns"].append(signal((x, y, top)))

    def part(mat, *profile):
        turned(mat, x, y, [(top+z*size, r*size) for z, r in profile], 6)

    part(ink, (-1.36, .12), (-1.26, .29), (-.55, .28), (-.42, .43),
         (-.35, .15), (0, .04))
    part(amber, (-1.24, .24), (-1.1, .37), (-.67, .37), (-.52, .23))
    with detail():
        part(gold, (-1.29, .3), (-1.21, .3))
    part(red, (-1.69, .09), (-1.4, .04), (-1.33, .09))


def post(x, y, z, h, r, mat, trim):
    turned(mat, x, y, [(z+t*h, k*r) for t, k in [
        (0, 1.36), (.08, 1.36), (.16, 1), (.78, .81), (.89, 1.23), (1, 1.23)]])
    with detail():
        for t, k in [(.14, 1.14), (.8, 1.01), (.95, 1.32)]:
            turned(trim, x, y, [(z+t*h, k*r), (z+(t+.037)*h, k*r)])


def arch(x, y, z, radius, width, depth, palette, count=13, missing=()):
    for i in range(count):
        if i in missing:
            continue
        key = i == count//2
        a, b = pi*i/count, pi*(i+1)/count
        w = width*(1.28 if key else uniform(.95, 1.04))
        d = depth*(1.18 if key else uniform(.96, 1.03))
        # Stepped chamfers on both faces, with an oversize locking stone.
        rings = []
        for v, cut in [(-d, .08), (.06-d, 0), (d-.06, 0), (d, .08)]:
            da = (.012+cut)/radius
            rings.append([(x+r*cos(t), y+v, z+r*sin(t)) for r, t in [
                (radius+cut, a+da), (radius+cut, b-da),
                (radius+w-cut, b-da), (radius+w-cut, a+da)]])
        loft(palette[-1] if key else palette[i % 2], rings)
        with detail():
            if i % 2 == 0:
                t = (a+b)/2
                disc(gold, x+(radius+w*.5)*cos(t), y, z+(radius+w*.5)*sin(t),
                     w*.21, 2*d+.08, 4)


def dais(r, z, h, mat, trim, n=16):
    turned(mat, 0, 0, [(z, r), (z+h*.23, r), (z+h*.72, r-.21),
                       (z+h*.84, r), (z+h, r)], n)
    turned(trim, 0, 0, [(z+h*.76, r-.09), (z+h*.87, r+.02)], n)
    floor([(r*cos(a), r*sin(a), z+h) for a in circle(n)])


def gate():
    out = asset()
    for s in (-1, 1):
        post(s*4.85, 0, 0, 5.2, 1.35, sand, jade)
        post(s*7, 0, 0, 3.5, .76, bone, jade)
        turned(jade, s*7, 0, [(3.5, 1.33), (3.69, 1.4), (4.38, .44)], wave=.12)
        turned(gold, s*7, 0, [(4.34, .27), (4.66, .32), (5.64, .04)])
        for front in (-1, 1):
            branch(wood, (s*4.85, 0, 5), (s*4.85, front*2.35, 5.24), .18)
            lantern(s*4.85, front*2.08, 5.18, 1.18)
    arch(0, 0, 5.18, 4, 1.74, 1.32, [sand, bone, jade])
    rim(jade, 0, 0, 5.18, 4.12, .32, 1.4, 20, 0, pi)
    with detail():
        rim(gold, 0, 0, 5.18, 5.49, .15, 1.38, 20, 0, pi)
    for s in (-1, 1):
        disc(ink, 0, s*1.56, 10.36, .91, .21, 12)
        disc(gold, 0, s*1.71, 10.36, .73, .13, 12)
        disc(jade, 0, s*1.82, 10.36, .54, .12, 4)
    for i in range(-2, 3):
        z = 10.5-.27*i*i
        turned(gold, i*1.38, 0, [(z, .42), (z+.77, .44), (z+2.9-.76*abs(i), .04)], 5)
    hook(0, 0, 8.53)
    return out


def court():
    out = asset()
    dais(15, 0, .72, sand, jade, 32)
    with detail():
        for i, a in enumerate(circle(32)):
            # Compass rose flush with the walkable paving.
            c, s = cos(a), sin(a)
            r = (12.8 if i % 4 == 0 else 8.5) if i % 2 == 0 else 5.5
            points = [(u*c-v*s, u*s+v*c) for u, v in [(1.8, 0), (4, -.35), (r, 0), (4, .35)]]
            loft(jade if i % 2 == 0 else bone, [[(x, y, z) for x, y in points] for z in (.65, .73)])
    turned(gold, 0, 0, [(.7, 1.86), (.74, 1.86)], 16)
    for r in (3.4, 13.62, 14.19):
        band = rim(jade, 0, 0, 0, r, .17, .05, 32)
        band.rotation_euler.x = pi/2
        band.location.z = .686
    for a in circle(4):
        x, y = 10.37*cos(a), 10.37*sin(a)
        post(x, y, .71, 2.4, .8, bone, jade)
        turned(jade, x, y, [(3.1, 1.25), (3.22, 1.39), (3.9, .46)], wave=.13)
        turned(gold, x, y, [(3.87, .4), (4.3, .46), (5.35, .03)])
    return out


def bridge():
    out = asset(240)

    def height(x):
        return 6.25-.021*x*x

    for i in range(-16, 16):
        # Split boards follow the same piecewise slope as the collision faces.
        panel = [(x, y, height(x)) for x, y in [(i, -2.2), (i+1, -2.2), (i+1, 2.2), (i, 2.2)]]
        floor(panel)
        loft([cedar, sand, sun, sand][i % 4],
             [[(x, y, z+dz) for x, y, z in panel] for dz in (-.32, 0)])
    for s in (-1, 1):
        y = 2*s
        for x in (-14, -6, 6, 14):
            z = height(x)-.27
            post(x, y, 0, z, .59, sand, jade)
            for d in (-1, 1):
                u = x+2*d
                branch(wood, (x, y, z-1.42), (u, y, height(u)-.48), .24, .16)
        for x in range(-16, 17, 4):
            z = height(x)
            h = 2.78 if abs(x) == 8 else 1.48
            turned(wood, x, y, [(z-.56, .26), (z+h-.27, .16), (z+h, .24)], 6)
            with detail():
                turned(gold, x, y, [(z+h-.21, .24), (z+h, .27), (z+h+.18, .07)], 6)
            if abs(x) == 8:
                branch(jade, (x, y, z+h-.34), (x, y+s*1.35, z+h), .15)
                lantern(x, y+s*1.11, z+h-.08)
            if x == 16:
                continue
            branch(wood, (x, y, z-.47), (x+4, y, height(x+4)-.47), .27)
            for u, v in [(x, x+2), (x+2, x+4)]:
                branch(cedar, (u, y, height(u)+(1.09 if u == x else .8)),
                       (v, y, height(v)+(.8 if u == x else 1.09)), .097, n=5)
        hook(0, y, height(0)-1.12)
    return out


def steps(r, count, rise, run, mat, trim):
    for i in range(count):
        y = -r-(count-i)*run
        w = 3.9-i*.14
        points = [(-w+.18, y), (w-.18, y), (w, y+.18), (w, y+run),
                  (-w, y+run), (-w, y+.18)]
        h = (i+1)*rise
        floor([(x, v, h) for x, v in points], True)
        loft(mat if i % 2 == 0 else trim,
             [[(x, v, z) for x, v in points] for z in (0, h)])


def shrine():
    out = asset(256)
    dais(6.6, 0, 1, sand, jade)
    steps(6.25, 5, .198, .67, bone, sand)
    dais(4.8, 1, .34, bone, gold)
    turned(jade, 0, 0, [(1.34, 3.45), (1.7, 3.67), (2.12, 2.64), (2.46, 2.88)], 12)
    arch(0, 0, 7.6, 4.12, 1.42, .94, [bone, spray, gold], 15)
    rim(jade, 0, 0, 7.6, 5.41, 1.35, .84, 16, pi, tau)
    rim(gold, 0, 0, 7.6, 4.18, .23, 1.02, 32)
    # A suspended drop above concentric ripples. Split ribs curl up on both sides.
    branch(gold, (0, 0, 10.1), (0, 0, 11.74), .09)
    turned(surf, 0, 0, [(5.2, .13), (5.84, 1.41), (7.02, 1.78),
                        (8.06, 1.21), (10.45, .05)], 8)
    with detail():
        for i in range(3):
            disc(gold, 0, 0, 6.74+i*.62, .28 if i != 1 else .49, 3.45, 4)
    for s in (-1, 1):
        for i in range(3):
            x = s*(2.9+i*.95)
            z = 7.35-i*1.69
            loft([jade, spray, bone][i], [[(u+r*cos(a), r*sin(a), h) for a in circle(6)]
                for u, r, h in [(x, .71, 1.28), (x+s*1.35, 1.14, 2.4),
                                (x+s*2.7, .82, z-.77), (x+s*3.1, .08, z)]])
        post(4.12*s, -2.53, 1, 2.6, .62, jade, bone)
        branch(gold, (4.12*s, -2.53, 3.4), (5.41*s, -2.53, 3.9), .13)
        lantern(5.18*s, -2.53, 3.83)
    for a in circle(10, 0)[:6]:
        branch(gold, (5.27*cos(a), 0, 7.6+5.27*sin(a)),
               (6.6*cos(a), 0, 7.6+6.6*sin(a)), .32, .03, 5)
    hook(0, 0, 13.93)
    return out


def viaduct():
    out = asset(256)
    for x in (-18, -6, 6, 18):
        # Buttresses broaden where the flood scours the gorge.
        post(x, 0, 0, 7.5, 2.1, rust, sand)
        for s in (-1, 1):
            y = s*2.15
            turned(sun, x, y, [(0, 1.48), (1.26, 1.41), (6.6, .85),
                               (7.2, 1.02), (12.57, .81), (13.5, 1.15)], 6)
            with detail():
                disc(gold, x, s*3.04, 7.16, .5, .28, 4)
            turned(sand, x, y, [(13.46, 1.19), (14.33, .85),
                                (15.3, .67), (15.62, .83)], 6)
    for x in (-12, 0, 12):
        arch(x, 0, 7.45, 4.77, 1.39, 2.44, [sand, sun, bone], 11)
        # Recessed spandrels: a continuous arc beneath the voussoirs.
        rim(rust, x, 0, 7.45, 6.1, 1.26, 2.23, 16, 0, pi)
        for s in (-1, 1):
            profile = [(6, 7.36), (5.4, 7.36), (4.72, 10.2), (3.3, 11.6),
                       (.12, 12.98), (.12, 13.54), (6, 13.54)]
            loft(rust, [[(x+s*u, s*y, z) for u, z in profile] for y in (-2.06, 2.06)])
            with detail():
                for offset in (-4.2, 4.2):
                    disc(sun, x+offset, s*2.08, 12.44, .7, .24, 8)
                    disc(gold, x+offset, s*2.22, 12.44, .44, .13, 4)
            hook(x, s*2.31, 11.84)
    for i in range(-10, 10):
        x = i*2
        corners = [(x, -2.72), (x+2, -2.72), (x+2, 2.72), (x, 2.72)]
        floor([(u, v, 14) for u, v in corners])
        loft(sand if i % 3 else sun, [[(x+1+(u-x-1)*k, v*k, z) for u, v in corners]
                                     for z, k in [(13.23, .95), (13.73, 1), (14, 1)]])
    return out


def escarpment(mat, x, y, h, r, lean, n=8):
    # Wind cuts farther into the softer bands. A tilted lip catches the sun.
    rings = [(0, 1.13), (.14, .96), (.27, .73), (.31, .87), (.55, .72),
             (.59, .79), (.71, .58), (.8, .53), (.86, .82), (.93, 1.07), (1, .9)]
    angles = [(a, uniform(.84, 1.13)) for a in circle(n)]
    obj = loft(mat, [[(x+lean*t+radius*r*k*cos(a), y+radius*r*k*sin(a),
                  t*(h+.17*r*cos(a))) for a, k in angles] for t, radius in rings])
    for m in (sun, sand, bone):
        obj.data.materials.append(m)
    for i, index in enumerate([1, 0, 2, 1, 2, 0, 1, 0, 1, 2]):
        for face in obj.data.polygons[1+i*n:1+(i+1)*n]:
            face.material_index = index
    obj.data.polygons[-1].material_index = 3


def pillars():
    out = asset(256)
    for x, y, h, r, drift in [(-3, 0, 18, 3.32, 2.62), (2, 2.4, 12, 2.36, 1.64),
                              (3, -1.5, 7.4, 2.27, .66), (-4, -2, 4, 1.65, .5)]:
        escarpment(rust, x, y, h, r, drift)
        with detail():
            for a in circle(3):
                escarpment(rust, x+.96*r*cos(a), y+.96*r*sin(a),
                            uniform(.5, 2.1), uniform(.4, .94), .25, 5)
    branch(wood, (-.5, 0, 16.7), (-.5, -4.5, 16.7), .24, .18)
    hook(-.5, -4.32, 16.14)
    return out


def terrace():
    out = asset(256)
    dais(10.2, 0, 1.22, storm, wood, 24)
    steps(10, 6, .2, .65, ash, storm)
    dais(7.5, 1.22, .62, ash, ink)
    # Three smaller treads between the two courts.
    for i in range(3):
        y, z = -8.97+i*.56, 1.42+i*.2
        corners = [(-3, y), (3, y), (3.15, y+.57), (-3.15, y+.57)]
        floor([(x, v, z) for x, v in corners], True)
        loft(storm, [[(x, v, h) for x, v in corners] for h in (1.21, z)])
    for s in (-1, 1):
        for i in range(3):
            x, y = s*(4.15+1.6*i), -7.5+2.35*i
            post(x, y, 1.2, 1.58, .62, storm, ash)
            turned(ink, x, y, [(2.77, .98), (2.92, 1.12), (3.33, .24)], wave=.12)
            turned(gold, x, y, [(3.3, .25), (3.62, .28), (4.02, .04)], 6)
        x = s*4.68
        post(x, 3.4, 1.83, 7.64, .79, red, ink)
        branch(wood, (x, 3.4, 6.35), (x+s*2.7, 3.4, 10.1), .29, .16)
        lantern(s*6.92, 3.4, 7.44, 1.5)
    branch(red, (-7.35, 3.4, 7.46), (7.35, 3.4, 7.46), .32, n=4)
    # The ridge bows along its length, the eaves kick up a second time at the hip.
    for mat, w, h, z in [(red, 8.44, .54, 9.34), (ink, 9.57, .88, 9.76)]:
        loft(mat, [[(x*w, 3.4+y, z+1.26*x**4+dz*h) for y, dz in
                    [(-2, .03), (0, -.26), (2, .03), (2.14, .28), (0, 1.15), (-2.14, .28)]]
                   for x in [i/6 for i in range(-6, 7)]])
    with detail():
        for s in (-1, 1):
            for i in range(-6, 6):
                branch(gold, *[(u*9.57/6, 3.4+s*2.08, 9.9+1.26*(u/6)**4)
                               for u in (i, i+1)], .087, n=4)
    branch(red, (0, 3.4, 7.46), (0, 3.4, 9.42), .66, n=4)
    hook(0, 3.4, 6.71)
    return out


scarlet = pigment("Maple", "ef3516")
persimmon = pigment("Persimmon", "ff7524")
wine = pigment("Wine", "8b1526")


def crown(p, r, h, colors, n=7):
    x, y, z = p
    angles = [(a, uniform(.77, 1.21)) for a in circle(n, uniform(0, 1))]
    obj = loft(colors[0], [[(x+r*w*b*cos(a+phase), y+r*w*b*sin(a+phase),
                              z+h*(t+uniform(-.12, .12))) for a, b in angles]
                            for w, t, phase in [(.49, -.8, 0), (1, -.24, .26),
                                                (.87, .4, 0), (.37, .82, .18)]])
    for m in colors[1:]:
        obj.data.materials.append(m)
    for i, face in enumerate(obj.data.polygons[1:]):
        face.material_index = min(2, i//n)


def trunk(path, n=7):
    loft(wood, [[(x+r*cos(a), y+r*sin(a), z) for a in circle(n)] for x, y, z, r in path])


def maple():
    out = asset(240)
    trunk([(0, 0, 0, 2.26), (-.18, 0, 1.5, 1.43), (-1.6, .5, 4.7, 1.17),
           (.6, 0, 8, .91), (1.9, -.4, 10.77, .64), (.3, .5, 14.8, .26)])
    for a in circle(8):
        trunk([(3.12*cos(a), 3.12*sin(a), 0, .45), (1.63*cos(a), 1.63*sin(a), .86, .73),
               (-.57, 0, 2.77, .69)], 5)
    for i, a in enumerate(circle(9, .18)):
        lateral = i % 2 == 0
        start = (-1.6, .5, 4.7) if lateral else (1.5, -.27, 10)
        h = uniform(8.7, 10.6) if lateral else uniform(12.5, 15.1)
        radius = uniform(7.76, 10.45) if lateral else uniform(4.1, 6.36)
        end = Vector((radius*cos(a), radius*sin(a), h))
        fork = end.lerp(Vector(start), .44)
        fork.z -= 1.05
        branch(wood, start, fork, .74 if lateral else .53, .42)
        branch(wood, fork, end, .46, .21)
        crown(end, 3.96, 2.18, (wine, scarlet, persimmon))
        for d in (-1, 1):
            tip = end+Vector((2.44*d*sin(a)-cos(a), -2.44*d*cos(a)-sin(a), uniform(-1.6, 1.48)))
            with detail():
                branch(wood, fork, tip, .32, .14, 5)
                crown(tip, uniform(2.42, 3.11), 1.57, (wine, red, scarlet), 6)
        if lateral:
            # The first knot of the cord is sunk into the bough.
            knot = fork.lerp(end, .39)
            lantern(*knot, 1.47)
    crown((0, .5, 15.08), 5.31, 2.93, (red, scarlet, persimmon), 9)
    with detail():
        # Vermilion sprays break up the skyline below the sunlit crown.
        for a in circle(11):
            crown((4.48*cos(a), .5+4.48*sin(a), 14.8+1.23*sin(3*a)),
                  1.64, 1.24, (wine, scarlet, scarlet), 5)
    return out


def arena():
    out = asset(256)
    dais(18, 0, 3.8, storm, ash, 40)
    turned(ink, 0, 0, [(.27, 18.19), (1.63, 18.5), (1.91, 17.83)], 40)
    for a in circle(20):
        x, y = 17.76*cos(a), 17.76*sin(a)
        turned(storm, x, y, [(0, 1.37), (1.55, .91), (2.92, 1.34), (3.45, .87)], 6)
        with detail():
            turned(jade, x, y, [(2.63, 1.28), (2.87, 1.41)], 6)
    # Whorls of tide inlay point along the outside path, not through the fight.
    with detail():
        for i, a in enumerate(circle(20, 0)):
            loft(ash if i % 2 else ink, [[(r*cos(t+a), r*sin(t+a), z) for r, t in
                 [(3, 0), (12, .22), (15.73, .44), (12, .38)]] for z in (3.68, 3.82)])
        for r in (3.2, 16.25):
            band = rim(gold, 0, 0, 0, r, .23, .06, 40)
            band.rotation_euler.x = pi/2
            band.location.z = 3.76
    for s in (-1, 1):
        for i in range(3):
            # Paired breakers curl in towards the open ring.
            a = .16+i*.43
            x, y = 16.64*cos(a)*s, 16.64*sin(a)
            h = 3.7+i*2.7
            rings = []
            for t, w, bend in [(0, 1.74, 0), (.24, 1.27, .33), (.58, 1.12, 1.07),
                               (.84, .71, .1), (1, .14, -2.35)]:
                rings.append([(x+bend*s+w*cos(u), y+w*sin(u), 3.73+t*h) for u in circle(6)])
            obj = loft(ink, rings)
            obj.data.materials.append(jade)
            obj.data.materials.append(gold)
            for face in obj.data.polygons[13:19]:
                face.material_index = 1
            for face in obj.data.polygons[19:]:
                face.material_index = 2
            if i == 2:
                hook(x-1.6*s, y, 3.73+h-1.21)
    return out


def ruin():
    out = asset(208)
    for s in (-1, 1):
        post(5.86*s, 0, 0, 7.24, 1.52, storm, ash)
        for i in range(3):
            x = s*(6.68+i*.91)
            h = 5.3-1.51*i
            turned(ink, x, .5, [(0, 1.04), (h-.24, .93), (h, .7)], 6)
    arch(0, 0, 7.2, 5, 1.86, 1.36, [storm, ink, ash], 15, range(4, 7))
    for start, end in [(0, 4), (7, 15)]:
        rim(jade, 0, 0, 7.2, 5.12, .33, 1.45, end-start, start*pi/15, end*pi/15)
    hook(0, 0, 11.57)
    with detail():
        for i in (0, 2, 3, 8, 9, 12, 13):
            a = pi*(i+.48)/15
            crown((6.74*cos(a), -.75, 7.2+6.74*sin(a)), .92, .63, (jade, leaf, leaf), 5)
    return out


def cliff():
    out = asset(192)
    for row in range(-2, 3):
        for col in range(-2, 3):
            if abs(row+col) > 2:
                continue
            x, y = (col+row*.5)*2.28, row*1.98
            h = 9+row*2.38+uniform(-1.85, 1.85)-.56*abs(col)
            turned(storm if col % 2 else ink, x, y, [(0, 1.42), (h*.62, 1.34),
                   (h-.43, 1.28), (h-.17, 1.32), (h, 1.12)], 6)
            with detail():
                turned(ash if row % 2 else jade, x, y, [(h-.42, 1.31), (h-.19, 1.36)], 6)
    return out


def canopy(colors, height, spread):
    out = asset(128)
    trunk([(0, 0, 0, .61), (.19, 0, .62, .41), (-.43, 0, height*.49, .29),
           (.16, -.18, height*.74, .22), (.4, 0, height, .1)], 6)
    crown((.4, 0, height), spread, height*.24, colors)
    for i, a in enumerate(circle(4)):
        end = (spread*1.16*cos(a), spread*sin(a), height*(.59+.097*i))
        branch(wood, (-.41, 0, height*.46), end, .24, .12, 5)
        crown(end, spread*.87, height*.18, colors)
        with detail():
            crown((end[0], end[1]+.31, end[2]+height*.11), spread*.62, height*.13, colors, 5)
    return out


def rocks(stone, moss, scale):
    out = asset(128)
    for x, y, r in [(0, 0, 1.3), (1.25, .6, .92), (-.81, -.68, .68), (.74, -.72, .46)]:
        h = scale*r*uniform(.68, 1.18)
        angles = [(a, r*uniform(.79, 1.15)) for a in circle(7)]
        obj = loft(stone, [[(x+w*b*cos(a)+.21*t, y+w*b*sin(a), h*t*(1+.18*sin(a)))
                            for a, b in angles] for w, t in [(.94, 0), (1, .52), (.76, .86), (.4, 1)]])
        obj.data.materials.append(moss)
        for face in obj.data.polygons[15:]:
            face.material_index = 1
        with detail():
            crown((x+.05, y, h*.94), r*.62, r*.31, (moss, moss, leaf), 5)
    return out


def flowers(petals, count, h):
    out = asset(112)
    for a in circle(count):
        x, y, z = .29*cos(a), .29*sin(a), h*uniform(.59, 1)
        trunk_base = (.12*cos(a), .12*sin(a))
        loft(leaf, [[(u+.018*cos(t), v+.018*sin(t), w) for t in circle(4)]
                    for u, v, w in [(*trunk_base, 0), (x, y, z)]])
        # Five folded petals flare from a deep cup.
        loft(petals, [[(x+r*k*cos(t), y+r*k*sin(t), w+lift*(i % 2))
                      for i, t in enumerate(circle(10)) for k in [1 if i % 2 else .63]]
                      for r, w, lift in [(.028, z-.04, 0), (.137, z+.03, .065), (.06, z+.02, 0)]])
        with detail():
            turned(gold, x, y, [(z, .043), (z+.062, .05)], 5)
            branch(leaf, (x*.57, y*.57, z*.29), (x*1.7, y*1.7, z*.66), .071, .003, 4)
    return out


def light(stone, trim, height):
    out = asset(128)
    post(0, 0, 0, height, .39, stone, trim)
    turned(trim, 0, 0, [(height-.02, .87), (height+.09, .91),
                        (height+.28, .5), (height+.61, .19)], 8, .14)
    turned(gold, 0, 0, [(height+.57, .18), (height+.76, .21), (height+1.12, .02)], 6)
    for s in (-1, 1):
        branch(trim, (0, 0, height-.16), (s*1.36, 0, height+.18), .12, .09)
        lantern(s*1.14, 0, height+.11, .83)
    return out


def grove(colors, stone, trim, petals, height, spread, scale, count):
    return dict(canopy=partial(canopy, colors, height, spread),
                rocks=partial(rocks, stone, colors[1], scale),
                flowers=partial(flowers, petals, count, height*.125),
                lantern=partial(light, stone, trim, 1.7+scale*.48))


kits = {
    "sanctuary": dict(gate=gate, court=court),
    "lagoon": dict(bridge=bridge, shrine=shrine,
                   **grove((jade, leaf, spray), sand, jade, surf, 6, 2.16, .86, 5)),
    "ochre": dict(viaduct=viaduct, pillars=pillars,
                  **grove((rust, sun, gold), rust, sand, bone, 4.12, 2.9, 1.25, 4)),
    "ember": dict(terrace=terrace, maple=maple,
                  **grove((wine, scarlet, persimmon), storm, red, scarlet, 6.84, 2.72, .73, 6)),
    "basalt": dict(arena=arena, ruin=ruin, cliff=cliff,
                   **grove((ink, jade, spray), ink, storm, spray, 8.35, 1.47, 1.49, 3)),
}
