"""A tide lantern: salt-cut limestone, verdigris roof and a gilded flame."""
from math import cos, sin, tau

from mathutils import noise, Vector

stone = clay("Limestone", (0.53, 0.39, 0.24))
slate = clay("Basalt", (0.105, 0.075, 0.09))
copper = clay("Patina", (0.036, 0.19, 0.17))
gold = clay("Brass", (0.76, 0.32, 0.062))
fire = clay("Amber", (1, 0.22, 0.018))
shader = fire.node_tree.nodes.get("Principled BSDF")
shader.inputs["Emission Color"].default_value = (1, 0.19, 0.012, 1)
shader.inputs["Emission Strength"].default_value = 2.8


def ring(material, profile, sides=8, lip=0.012, sweep=0):
    points, faces = [], [tuple(reversed(range(sides)))]
    for level, (z, radius) in enumerate(profile):
        for i in range(sides):
            a = tau * (i + 0.5) / sides
            p = Vector((radius * cos(a), radius * sin(a), z))
            if material == stone:
                p.xy *= 1 + 0.06 * noise.noise(p * 4)
            p.z += sweep * radius**3 * cos(4 * a)
            points.append(p)
            if level:
                j = level * sides + i
                k = level * sides + (i + 1) % sides
                faces.append((j - sides, k - sides, k, j))
    faces.append(tuple(range(len(points) - sides, len(points))))
    return sculpt(material, points, faces, lip)


ring(slate, [(0, .61), (.12, .61), (.21, .5)])
ring(stone, [(.18, .52), (.28, .52), (.34, .41), (.39, .39), (.53, .25),
             (.94, .19), (1.08, .27), (1.14, .43), (1.24, .54)], lip=.024)
ring(copper, [(.41, .38), (.46, .35), (.5, .29)])
ring(gold, [(.48, .33), (.51, .32)])
ring(slate, [(1.21, .55), (1.32, .55), (1.37, .44)])
ring(gold, [(1.28, .56), (1.31, .56)])
ring(fire, [(1.36, .27), (1.45, .34), (1.89, .34), (1.98, .28)])
for i in range(8):
    a = tau * (i + .5) / 8
    post = ring(slate, [(1.35, .065), (1.47, .049), (1.85, .041), (2, .08)], 6, .006)
    post.location = (.38 * cos(a), .38 * sin(a), 0)
ring(copper, [(1.39, .43), (1.45, .43)])
ring(gold, [(1.76, .4), (1.79, .4)])
ring(slate, [(1.9, .45), (1.99, .56)])
roof = [(1.96, .44), (1.93, .77), (2, .79), (2.05, .58), (2.22, .29), (2.42, .13)]
canopy = ring(copper, roof, 24, .009, .31)
canopy.data.materials.append(gold)
for facet in canopy.data.polygons[25:49]:
    facet.material_index = 1
ring(slate, [(2.36, .18), (2.44, .18), (2.51, .1)])
ring(gold, [(2.5, .07), (2.59, .14), (2.67, .12), (2.9, .014)], 12, .006)

# A hammered fish weather vane, with the tail split into two points.
outline = [(-.42, .13), (-.22, .05), (-.04, .14), (.18, .11), (.35, .02),
           (.16, -.09), (-.04, -.11), (-.22, -.04), (-.42, -.14), (-.35, 0)]
n = len(outline)
faces = [tuple(reversed(range(n))), tuple(range(n, 2*n))]
for i in range(n):
    j = (i + 1) % n
    faces.append((i, j, j+n, i+n))
vane = sculpt(gold, [(x, y, z + 2.85) for y in (-.03, .03) for x, z in outline], faces, .012)
for frame, angle in [(1, 0), (24, .65), (42, .48), (72, 0)]:
    vane.rotation_euler.z = angle
    vane.keyframe_insert("rotation_euler", frame=frame)
