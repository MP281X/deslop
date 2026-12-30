"""Split along the joints first. Export the same walkable rim, in packed
units, that the simulation uses for slab contact and ceiling clearance."""
import json
import random
from pathlib import Path
from mathutils import Vector


def quarry(Part):
    beds = json.loads((Path(__file__).parents[2] / 'rules/beds.json').read_text())
    for name, outline in beds.items():
        rng = random.Random(name)
        part = Part(name)
        part.norm_scale = (1, 1, 1)
        ring = [Vector((x / 1024, 0, z / 1024)) for x, z in outline]
        up = Vector((0, 1, 0))
        for a, b in zip(ring, ring[1:] + ring[:1]):
            assert (b-a).cross(-a).y < 0
            # A broken, tilted seam below the cap. The lip and arris
            # are inset by two packed units, not an extra collision box.
            def course(v):
                fault = .63 + .09*v.x + .05*v.z
                return [v, v+up*(fault-.024), v*.996+up*fault, v+up*(fault+.014),
                        v+up*.998, v*.996+up]
            left, right = course(a), course(b)
            for k, tint in enumerate([.76, .52, .43, .86, 1]):
                p, q, r, s = left[k], left[k+1], right[k+1], right[k]
                n = (q-p).cross(s-p).normalized()
                part.quad(1, p, q, r, s, tint*rng.uniform(.88, 1), normals=[n]*4, tag=4)
        for high in (False, True):
            points = [p*.996+up for p in reversed(ring)] if high else ring
            part.faces.append(tuple(part.add_vert(p, 1, .5+p.x, .5+p.z,
                                                  1 if high else .44, tag=4,
                                                  normal=up if high else -up) for p in points))
        yield part
