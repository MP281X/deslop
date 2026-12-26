import sys, os; sys.path.insert(0, os.path.dirname(os.path.abspath(__file__))); from forge import *
OUT, ROUND = (sys.argv[sys.argv.index("--") + 1:] + ["/tmp/ps", "r"])[:2]
parts = {}
def part(name): p = parts[name] = Part(name); return p
def T(x, y, z): return Matrix.Translation((x, y, z))
def R(a, ax): return Matrix.Rotation(a, 4, ax)
def done(name, k, views=None, put=()):
    for q in parts.values(): finish(q, k)
    print("TRIS", {k: q.tris for k, q in parts.items()}, sum(q.tris for q in parts.values()))
    save(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", name + ".bin"), parts)
    if ROUND != "data":
        for n, M in put: show(parts[n], M)
        pictures(f"{OUT}/{ROUND}", views)
def tube(P, r, n=6):
    """a pipe through points, r one width or one for each"""
    P = [V(p) for p in P]; r = r if isinstance(r, (list, tuple)) else [r] * len(P); L = []; x0 = None
    for i, p in enumerate(P):
        d = (P[min(i + 1, len(P) - 1)] - P[max(0, i - 1)]).normalized(); x = (x0 - d * x0.dot(d)).normalized() if x0 else d.orthogonal().normalized(); x0 = x; y = d.cross(x); L.append([tuple(p + (x * math.cos((j + .5) / n * math.tau) + y * math.sin((j + .5) / n * math.tau)) * r[i]) for j in range(n)])
    return loft(L)
