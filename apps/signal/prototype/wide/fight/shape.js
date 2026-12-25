// What a blow covers on the ground. The rules hit exactly this and the picture draws exactly this: nobody is hit outside of what they saw
//   { k: 'lane' | 'wedge' | 'disc' | 'ring' (l: how far out it is, w: half its width), x, y, z, yaw, w: half width in metres, or half the angle, a: where it begins, l: how far it goes }
import { hyp, wrap, fx, fz } from './math.js'
// how far a point is inside, in metres; below 0 outside
export function depth(s, x, z) { const X = x - s.x, Z = z - s.z, r = hyp(X, Z); if (s.k === 'disc') return s.l - r; if (s.k === 'ring') return s.w - Math.abs(r - s.l); if (s.k === 'wedge') return Math.min(s.l - r, (s.w - Math.abs(wrap(Math.atan2(X, Z) - s.yaw))) * r, r - s.a + 1); const f = X * fx(s.yaw) + Z * fz(s.yaw), q = Math.abs(X * fz(s.yaw) - Z * fx(s.yaw)); return Math.min(s.w - q, s.l - f, f - s.a) }
// a body counts as inside when more than its edge is
export const inside = (s, p, slack = 0.12) => depth(s, p.x, p.z) > -slack
