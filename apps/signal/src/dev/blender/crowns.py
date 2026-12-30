"""CC0. Closed, lobed crowns. Project light from the bough, not the triangles."""
from math import cos, sin, tau

from mathutils import Vector

UP = Vector((0, 1, 0))


def crown_mesh(centre, radii, seed, sides=7):
    phase = seed * 2.4
    points = []
    normals = []
    faces = []
    for tier, (height, radius) in enumerate([(-.86, .38), (-.18, 1), (.43, .88), (.94, .36)]):
        for j in range(sides):
            angle = tau * j / sides + phase + .27 * (tier % 2)
            extent = radius * (1 + .21 * sin(angle * 3 + tier) + .11 * sin(phase + j * 7))
            ray = Vector((extent * cos(angle), height + .18 * sin(j * 9 + tier * 4 + phase), extent * sin(angle)))
            points.append(centre + ray * radii)
            normals.append((ray + UP * .32).normalized())
            if tier:
                a = tier * sides + j
                b = tier * sides + (j + 1) % sides
                faces.extend([(a - sides, a, b), (a - sides, b, b - sides)])
    for j in range(1, sides - 1):
        faces.extend([(0, j, j + 1), (3 * sides, 3 * sides + j + 1, 3 * sides + j)])
    return points, normals, faces
