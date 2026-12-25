// What is solid: the very blocks that are drawn, the trunks, and the ground. One question, how far is it to the next thing, for the body, the camera and everybody else. Numbers only (also for node)
const hyp = Math.hypot, clamp = (v, a, b) => (v < a ? a : v > b ? b : v), R3 = [0, 0, 0], CELL = 12; let mark = 0
// the point of a triangle nearest to p, into R3
const onTri = (px, py, pz, ax, ay, az, bx, by, bz, cx, cy, cz) => {
  const abx = bx - ax, aby = by - ay, abz = bz - az, acx = cx - ax, acy = cy - ay, acz = cz - az, apx = px - ax, apy = py - ay, apz = pz - az, d1 = abx * apx + aby * apy + abz * apz, d2 = acx * apx + acy * apy + acz * apz, put = (u, v) => { R3[0] = ax + abx * u + acx * v; R3[1] = ay + aby * u + acy * v; R3[2] = az + abz * u + acz * v }
  if (d1 <= 0 && d2 <= 0) return put(0, 0); const bpx = px - bx, bpy = py - by, bpz = pz - bz, d3 = abx * bpx + aby * bpy + abz * bpz, d4 = acx * bpx + acy * bpy + acz * bpz; if (d3 >= 0 && d4 <= d3) return put(1, 0)
  const vc = d1 * d4 - d3 * d2; if (vc <= 0 && d1 >= 0 && d3 <= 0) return put(d1 / (d1 - d3), 0); const cpx = px - cx, cpy = py - cy, cpz = pz - cz, d5 = abx * cpx + aby * cpy + abz * cpz, d6 = acx * cpx + acy * cpy + acz * cpz; if (d6 >= 0 && d5 <= d6) return put(0, 1)
  const vb = d5 * d2 - d1 * d6; if (vb <= 0 && d2 >= 0 && d6 <= 0) return put(0, d2 / (d2 - d6)); const va = d3 * d6 - d5 * d4; if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) { const w = (d4 - d3) / (d4 - d3 + (d5 - d6)); return put(1 - w, w) } const q = 1 / (va + vb + vc); put(vb * q, vc * q)
}
export class Solid {
  constructor(land, things, trees) { this.land = land; this.things = things; this.trees = trees; this.list = []; this.wood = []; this.walls = []; this.n = 0; this.d = 9; this.nx = this.nz = 0; this.ny = 1; this.hit = null }
  // everything whose bounds touch this box, once. Ask it again for each place, then measure as often as you like
  take(x0, y0, z0, x1, y1, z1) {
    const { cells, moving } = this.things, L = this.list, W = this.wood, k = ++mark; L.length = W.length = 0
    for (let i = Math.floor(x0 / CELL); i <= Math.floor(x1 / CELL); i++) for (let j = Math.floor(z0 / CELL); j <= Math.floor(z1 / CELL); j++) { const c = cells.get(i * 4096 + j); if (c) for (const b of c) if (b.q !== k) { b.q = k; if (b.x1 > x0 && b.x0 < x1 && b.z1 > z0 && b.z0 < z1 && b.hi > y0 && b.lo < y1 && !b.off) L.push(b) } }
    if (moving) for (const { box: b } of moving) if (b.q !== k && b.x1 > x0 && b.x0 < x1 && b.z1 > z0 && b.z0 < z1 && b.hi > y0 && b.lo < y1) { b.q = k; L.push(b) }
    const T = this.trees?.solid; if (T) for (let i = Math.floor((x0 - 0.6) / 8); i <= Math.floor((x1 + 0.6) / 8); i++) for (let j = Math.floor((z0 - 0.6) / 8); j <= Math.floor((z1 + 0.6) / 8); j++) { const c = T.get(i * 4096 + j); if (c) for (const t of c) { const h = 4.4 * t[3] / 0.28; if (t[1] + h > y0 && t[1] - 1 < y1) W.push(t) } }
    return this
  }
  // calls f(distance, normal x y z, what) for what was taken and is nearer than R. Inside a thing the distance is below 0 and the normal is the shortest way out
  each(x, y, z, R, f) {
    for (const b of this.list) {
      if (x < b.x0 - R || x > b.x1 + R || z < b.z0 - R || z > b.z1 + R || y < b.lo - R || y > b.hi + R) continue; if (b.tri) { this.poly(b, x, y, z, R, f); continue }
      const m = b.m, h = b.h, r = b.r ?? 0, X = m[0] * x + m[4] * y + m[8] * z + m[12], Y = m[1] * x + m[5] * y + m[9] * z + m[13], Z = m[2] * x + m[6] * y + m[10] * z + m[14]; let a, c, e, d
      // a thick tube ends flat, as it is drawn; a thin one (a rail, a pipe) ends round, so that its pieces join
      if (r > 0.3) { const l = hyp(X, Z), p = l - r, q = Math.abs(Y) - h[1], u = l > 1e-6 ? X / l : 1, v = l > 1e-6 ? Z / l : 0, k = Y < 0 ? -1 : 1; if (p > 0 && q > 0) { d = hyp(p, q); a = u * p / d; e = v * p / d; c = k * q / d } else if (p > q) { d = p; a = u; e = v; c = 0 } else { d = q; a = e = 0; c = k } }
      else if (r) { a = X; e = Z; c = Y - clamp(Y, -h[1], h[1]); d = hyp(a, c, e); if (d < 1e-6) { a = 1; d = 1e-6 } a /= d; c /= d; e /= d; d -= r }
      else { a = X - clamp(X, -h[0], h[0]); c = Y - clamp(Y, -h[1], h[1]); e = Z - clamp(Z, -h[2], h[2]); d = hyp(a, c, e); if (d > 1e-7) { a /= d; c /= d; e /= d } else { const p = Math.abs(X) - h[0], q = Math.abs(Y) - h[1], s = Math.abs(Z) - h[2]; a = c = e = 0; if (p >= q && p >= s) { a = X < 0 ? -1 : 1; d = p } else if (q >= s) { c = Y < 0 ? -1 : 1; d = q } else { e = Z < 0 ? -1 : 1; d = s } } }
      if (d < R) f(d, m[0] * a + m[1] * c + m[2] * e, m[4] * a + m[5] * c + m[6] * e, m[8] * a + m[9] * c + m[10] * e, b)
    }
    for (const t of this.wood) { const k = t[3] / 0.28, h = 4.2 * k, X = x - t[0], Z = z - t[2], Y = y - clamp(y, t[1] - 1, t[1] + h), d = hyp(X, Y, Z) || 1e-6, s = d - t[3] * clamp(1.1 - (y - t[1]) / h * 0.7, 0.4, 1.1); if (s < R) f(s, X / d, Y / d, Z / d, t) }
    this.ground(x, y, z, R, f)
  }
  poly(b, x, y, z, R, f) { let d = 1e9, X = 0, Y = 1, Z = 0; for (const [A, B, C] of b.tri) { onTri(x, y, z, A[0], A[1], A[2], B[0], B[1], B[2], C[0], C[1], C[2]); const a = x - R3[0], c = y - R3[1], e = z - R3[2], l = hyp(a, c, e); if (l < d && l > 1e-7) { d = l; X = a / l; Y = c / l; Z = e / l } } if (d < R) f(d, X, Y, Z, b) }
  // the ground is made of triangles; at() knows the one under a point
  ground(x, y, z, R, f) {
    const L = this.land, { N, s, H } = L, g = L.at(x, z); if (y - g > R * 6 + 4) return; const u = clamp((x + 800) / s, 0, N - 1.001), v = clamp((z + 800) / s, 0, N - 1.001), I = Math.floor(u), J = Math.floor(v)
    if (y <= g) { const o = J * N + I, up = u - I + v - J < 1, a = up ? H[o + 1] - H[o] : H[o + N + 1] - H[o + N], b = up ? H[o + N] - H[o] : H[o + N + 1] - H[o + 1], l = hyp(a, s, b); f((y - g) * s / l, -a / l, s / l, -b / l, null); return }
    const i0 = Math.max(0, Math.floor((x - R + 800) / s)), i1 = Math.min(N - 2, Math.floor((x + R + 800) / s)), j0 = Math.max(0, Math.floor((z - R + 800) / s)), j1 = Math.min(N - 2, Math.floor((z + R + 800) / s)); let d = 1e9, X = 0, Y = 1, Z = 0
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) { const o = j * N + i, x0 = i * s - 800, z0 = j * s - 800, a = H[o], b = H[o + 1], c = H[o + N], e = H[o + N + 1]; if (Math.max(a, b, c, e) < y - R) continue; for (let t = 0; t < 2; t++) { if (t) onTri(x, y, z, x0 + s, b, z0, x0, c, z0 + s, x0 + s, e, z0 + s); else onTri(x, y, z, x0, a, z0, x0 + s, b, z0, x0, c, z0 + s); const p = x - R3[0], q = y - R3[1], w = z - R3[2], l = hyp(p, q, w); if (l < d) { d = l; X = p; Y = q; Z = w } } }
    if (d < R) { if (d > 1e-6) f(d, X / d, Y / d, Z / d, null); else f(d, 0, 1, 0, null) }
  }
  see = (d, x, y, z, b) => { if (d < this.d) { this.d = d; this.nx = x; this.ny = y; this.nz = z; this.hit = b } }
  // how far to the nearest thing, at most R. nx ny nz hit: what it was
  gap(x, y, z, R = 1, taken = false) { if (!taken) this.take(x - R, y - R, z - R, x + R, y + R, z + R); this.d = R; this.hit = null; this.nx = this.nz = 0; this.ny = 1; this.each(x, y, z, R, this.see); return this.d }
  // the wall as a hand feels it: like gap, but where two things meet the normal goes round softly. fx fy fz
  feel(x, y, z, R) { const d0 = this.gap(x, y, z, R); let X = 0, Y = 0, Z = 0; this.each(x, y, z, Math.min(R, d0 + 0.4), (d, a, b, c) => { const w = Math.exp((d0 - d) * 11); X += a * w; Y += b * w; Z += c * w }); const l = hyp(X, Y, Z); if (l > 0.1) { this.fx = X / l; this.fy = Y / l; this.fz = Z / l } else { this.fx = this.nx; this.fy = this.ny; this.fz = this.nz } return d0 }
  // a ball of size r goes from a point along a direction (length 1). Answers how far it gets, at most far; nx ny nz: what stopped it
  cast(x, y, z, a, b, c, far, r = 0.02) {
    const X = x + a * far, Y = y + b * far, Z = z + c * far, e = r + Math.max(0.6, Math.min(5, far / 8)); this.take(Math.min(x, X) - e, Math.min(y, Y) - e, Math.min(z, Z) - e, Math.max(x, X) + e, Math.max(y, Y) + e, Math.max(z, Z) + e); let t = 0
    for (let i = 0; i < 64; i++) { const d = this.gap(x + a * t, y + b * t, z + c * t, e, true) - r; if (d < 0.004) { if (this.nx * a + this.ny * b + this.nz * c < 0 || d < -0.02) { this.stop = true; return t } t += 0.03 } else t += d; if (t >= far) break } this.stop = false; return far
  }
  // the height under a point that carries a foot of size r, looking from y + up down to y - down. -1e9: nothing
  floor(x, y, z, r = 0.2, up = 0.5, down = 60) { const t = this.cast(x, y + up + r, z, 0, -1, 0, up + down, r); return this.stop ? y + up - t : -1e9 }
  // moves a standing body { x, y, z } out of everything. low: what is under that height counts as a step, not as a wall. Afterwards wall, floor, roof: the contacts, or null
  push(o, r = 0.34, h = 1.75, low = 0) {
    const n = Math.max(1, Math.ceil((h - low - 2 * r) / (r * 1.35))), e = 0.5; this.take(o.x - r - e, o.y + low - e, o.z - r - e, o.x + r + e, o.y + h + e, o.z + r + e); this.wall = this.flat = this.roof = null; this.walls.length = 0; this.deep = 0; let X = 0, Y = 0, Z = 0, D = 0, B = null; const x0 = o.x, y0 = o.y, z0 = o.z
    for (let k = 0; k < 8; k++) { D = -0.0005; B = undefined; for (let i = 0; i <= n; i++) { const y = o.y + low + r + (h - low - 2 * r) * i / n; this.each(o.x, y, o.z, r, (d, a, b, c, q) => { if (d - r < D) { D = d - r; X = a; Y = b; Z = c; B = q } }) } if (B === undefined) break; if (k === 0) this.deep = -D
      if (Y > 0.64) this.flat = [X, Y, Z, B]; else if (Y < -0.6) this.roof = [X, Y, Z, B]; else { const w = [X, Y, Z, B]; if (!this.walls.some((q) => q[0] * X + q[1] * Y + q[2] * Z > 0.96)) this.walls.push(w); this.wall ??= w } if (low && Y > 0 && Y < 0.64) { const l = hyp(X, Z) || 1; D *= l; o.x -= X / l * D; o.z -= Z / l * D } else { o.x -= X * D; o.y -= Y * D; o.z -= Z * D } }
    // wedged between two roofs the way out may be long: it is taken in several steps, not at once
    { const l = hyp(o.x - x0, o.y - y0, o.z - z0); if (l > 0.2) { const q = 0.2 / l; o.x = x0 + (o.x - x0) * q; o.y = y0 + (o.y - y0) * q; o.z = z0 + (o.z - z0) * q } } this.stuck = B !== undefined && D < -0.05; return this
  }
  // is there room for a body here
  free(x, y, z, r = 0.3, h = 1.7) { this.take(x - r, y, z - r, x + r, y + h, z + r); for (let i = 0; i < 4; i++) if (this.gap(x, y + r + 0.04 + (h - 2 * r) * i / 3, z, r, true) < r - 0.03) return false; return true }
}
