// The controls of every page: one look, one feel. See README.md
import { Input, Touch } from './read.js'
import { Ink, INK, BONE, RED, clamp, ease } from './ink.js'
export { Input, Touch, Ink, INK, BONE, RED }
const hyp = Math.hypot, wrap = (a) => { a = (a + Math.PI) % (Math.PI * 2); return (a < 0 ? a + Math.PI * 2 : a) - Math.PI }, damp = (a, b, k, dt) => a + (b - a) * (1 - Math.exp(-k * dt))
export const ACTS = ['run', 'look', 'hit', 'jump', 'hold', 'dodge', 'beast', 'skill']
// which small drawn keys belong to what
const CAPS = { keys: { run: [['W', 0, -1], ['A', -1, 0], ['S', 0, 0], ['D', 1, 0]], look: [['mouse3', 0, 0, 0.72]], hit: [['mouse', 0, 0, 0.72]], jump: [['bar', 0, 0, 2.1]], hold: [['bar', 0, 0, 2.1]], dodge: [['shift', 0, 0, 1.25]], across: [['A', -1.35, 0], ['mouse', 0, 0, 0.72], ['D', 1.35, 0]], down: [['mouse', 0, 0, 0.72]], beast: [['F', 0, 0]], skill: [['E', -0.55, 0], ['R', 0.55, 0]] }, pad: { run: [['L', 0, 0]], look: [['Rs', 0, 0]], hit: [['X', 0, 0]], jump: [['A', 0, 0, 0]], hold: [['A', 0, 0, 0]], dodge: [['B', 0, 0]], across: [['L', -0.7, 0], ['X', 0.7, 0]], down: [['X', 0, 0]], beast: [['Y', 0, 0]], skill: [['LB', -0.7, 0, 1.25], ['LT', 0.7, 0, 1.25]] } }
// one short word with every lesson: a picture alone was not enough
const WORDS = { touch: { run: 'Drag to run', steer: 'Drag to steer', open: 'Hold to glide', look: 'Slide here to look', hit: 'Tap to hit', jump: 'Flick up to jump', hold: 'Hold in the air to glide', dodge: 'Flick sideways to roll', beast: 'Tap to ride', skill: 'Hold, slide, let go' }, keys: { run: 'Run', steer: 'Steer', open: 'Hold to glide', look: 'Look around', hit: 'Hit', jump: 'Jump', hold: 'Hold in the air to glide', dodge: 'Roll', beast: 'Ride', skill: 'Use what you found' } }
const STYLE = 'position:fixed;left:0;top:0;pointer-events:none;z-index:6;color:#f2ecdd;font:italic 900 16px/1.05 "Avenir Next Condensed","Arial Narrow",system-ui,sans-serif;text-align:center;text-wrap:balance;-webkit-text-stroke:5px #080706;paint-order:stroke fill;opacity:0;transition:opacity .15s'
export class Hands {
  // acts: which of ACTS the page has. sense(id): may it be shown now (default yes; a string: yes, with that word of WORDS). keep: a name under which it is remembered what was done, on each device. rest: seconds between two lessons. cape: hit and dodge end a glide and still count. tap(x, y): true if that finger chose somebody. moment(): { up, down, left, right } what is likely now. last(): true in the last instant, where a touch is a parry at once
  constructor(canvas, o = {}) {
    this.o = o; this.acts = ACTS.filter((a) => (o.acts ? o.acts.includes(a) : a !== 'beast')); this.ink = new Ink(o.over); this.input = new Input(canvas, { ...o.on, grab: o.grab, tap: o.tap, cape: o.cape, key: (c) => { if (c === 'KeyH') this.again(); o.on?.key?.(c) }, device: (d) => { this.kt = 0; this.k = null; o.on?.device?.(d) } }); this.touch = this.input.touch; this.touch.beast = this.acts.includes('beast'); this.touch.moment = o.moment ?? null; this.touch.last0 = o.last ?? null;
    this.dones = {}; this.tired = {}; this.trails = []; this.kt = 0; this.k = null; this.wait = {}; this.time = 0; this.busy = 0; this.shownAt = {}; this.airT = 9; this.lookT = 0; this.word = document.createElement('div'); this.word.style.cssText = STYLE; this.word2 = this.word.cloneNode(); document.body.append(this.word, this.word2); if (o.help !== false) this.help(); this.size(); addEventListener('resize', () => this.size())
  }
  // tell it once a picture whether you are off the ground: then a held thumb is the rope, on the ground a slow drag is the camera
  get air() { return this.input.air } set air(v) { this.input.air = v }
  // what you found: [{ k: a mark of ink.js, full: 0 … 1 }], one or two. On the ground a thumb that rests on the mark holds them out; keys E and R, controller LB and LT
  get skills() { return this.mine ?? [] } set skills(L) { this.mine = L; this.touch.skills = L.length; this.input.slots = true }
  get device() { return this.input.device }
  size() { const s = getComputedStyle(document.documentElement), low = parseFloat(s.getPropertyValue('--low')) || (this.low ??= (() => { const d = document.createElement('div'); d.style.cssText = 'position:fixed;visibility:hidden;height:env(safe-area-inset-bottom)'; document.body.append(d); const h = d.offsetHeight; d.remove(); return h })()); this.touch.size(innerWidth, innerHeight, low) }
  // shows every lesson again, one after another
  help() { const b = document.createElement('button'); b.className = 'ui'; b.setAttribute('aria-label', 'Show the controls again'); b.textContent = '?'; b.style.cssText = STYLE.replace('pointer-events:none', 'touch-action:manipulation').replace('left:0;top:0', 'right:calc(8px + env(safe-area-inset-right));top:calc(56px + env(safe-area-inset-top))').replace('16px', '26px').replace('opacity:0', 'opacity:1') + ';width:44px;height:44px;padding:0;border:0;background:none'; b.onclick = () => { b.blur(); this.again(); this.kt = 0; this.k = null; this.lookT = this.busy = 0 }; document.body.append(b) }
  // what was done once on the device in the hand; a glide learned with a thumb says nothing about the keys
  get done() { const d = this.device; return (this.dones[d] ??= new Set((() => { try { return JSON.parse(localStorage['hands:' + this.o.keep + ':' + d] ?? '[]') } catch { return [] } })())) }
  save() { if (this.o.keep) try { localStorage['hands:' + this.o.keep + ':' + this.device] = JSON.stringify([...this.done]) } catch {} }
  say(el, k, x, y, wide = 170) { const v = k && this.o.sense?.(k), W = WORDS[this.device === 'touch' ? 'touch' : 'keys'], t = k ? W[v] ?? W[k] : ''; if (t && el.textContent !== t) el.textContent = t; el.style.opacity = t ? 1 : 0; if (t) { el.style.width = wide + 'px'; el.style.transform = `translate(${Math.round(Math.min(innerWidth - wide - 6, Math.max(6, x - wide / 2)))}px,${Math.round(y)}px) rotate(-3deg)` } }
  did(k) { if (!this.done.has(k)) { this.done.add(k); this.save(); if (this.k === k || k === 'run') { this.kt = -(this.o.rest ?? 0.4); this.k = null } } }
  again() { this.done.clear(); this.save(); this.tired = {}; this.wait = {}; this.lookT = this.busy = 0 }
  // once a picture. yaw: where the page looks (forward is sin yaw, cos yaw), then mx, mz are in the world; without it mx is right and mz is forward
  read(dt, yaw) {
    const I = this.input.read(dt), out = { x: I.x, y: I.y, mx: I.x, mz: I.y, look: I.look, hit: false, jump: false, beast: false, jumpHeld: I.swing || I.rope, rope: I.rope, lean: I.lean, release: I.release, hitHeld: I.hold, dodge: false, dir: null, line: null, lock: false, lockNext: 0, press: I.press, device: this.device }; if (yaw !== undefined) { out.mx = -I.x * Math.cos(yaw) + I.y * Math.sin(yaw); out.mz = I.x * Math.sin(yaw) + I.y * Math.cos(yaw) }
    for (const q of I.press) { const a = q.a ?? q; if (a === 'lock') { out.lock = true; continue } out[a] = true; if (q.what && q.what !== 'tap' && q.what !== 'dodge') { out.dir = q.what; const f = q.f, l = hyp(f.x - f.x0, f.y - f.y0) || 1; out.line = [(f.x - f.x0) / l, (f.y0 - f.y) / l] } this.did(a) }
    for (const s of I.flick) out.lockNext = s; if (hyp(I.x, I.y) > 0.3) { this.busy += dt; if (this.busy > 0.5) this.did('run') } if (hyp(I.look.x, I.look.y) > 1e-4) { this.lookT += hyp(I.look.x, I.look.y); if (this.lookT > 0.25) this.did('look') } this.airT = I.rope ? this.airT + dt : 0; if (this.airT > 0.3) this.did('hold'); this.x = I.x; this.y = I.y; this.draw(dt); return out
  }
  // ---- the picture
  draw(dt) {
    const K = this.ink, T = this.touch; this.time += dt; K.begin(); if (this.hidden) { this.say(this.word); this.say(this.word2); return } const thumbs = this.device === 'touch', now = performance.now()
    if (thumbs) {
      const D = T.marks[0], s = (now - (D.hit ?? -9999)) / 1000, on = [...T.F.values()].some((f) => f.m === D), air = this.air && this.acts.includes('hold') && !T.noRope, z = D.r * (on ? 0.93 : 1), has = (a) => this.acts.includes(a), pick = [...T.F.values()].some((f) => f.k === 'pick') // while you choose a skill only the choice is there
      if (!pick) { K.put('ring', D.x, D.y, z, z, 0.5); K.put('ring', D.x, D.y, z, z, 2.6)
      if (!T.rope) K.put(air ? 'hold' : has('hit') ? 'hit' : 'jump', D.x, D.y + 3, D.r * 0.5, D.r * 0.5, 0, 1, 0, on ? RED : INK); if (!air && has('hit')) K.put('jump', D.x, D.y - D.r, 15); if (has('dodge') && !this.sky) { K.put('dodge', D.x - D.r, D.y, 15, 15, 0); K.put('dodge', D.x + D.r, D.y, 15, 15, Math.PI) } if (s < 0.18) K.put('splash', D.x, D.y, D.r * (0.7 + s * 2.4), D.r * (0.7 + s * 2.4), 0.4, 1, 0, RED) }
      const B = T.marks[1]; if (B && !pick && !this.sky) { const q = (now - (B.hit ?? -9999)) / 1000; K.put('beast', B.x, B.y, B.r * 0.86, B.r * 0.86, 0, 1, 0, q < 0.2 ? RED : INK) }
      if (!pick) this.skills.forEach((q, i) => K.put(q.k, D.x + (this.skills.length > 1 ? (i ? 17 : -17) : 0), D.y + D.r * 0.98, 13, 13, 0, q.full < 1 ? Math.max(0.05, q.full) : 1))
      let run = false; for (const f of T.F.values()) { if (f.k === 'stick') { run = true; const d = hyp(f.x - f.x0, f.y - f.y0); K.put('ring', f.x0, f.y0, 50); if (d > 5) K.trail(f.x0, f.y0, f.x0 + (f.x - f.x0) * Math.min(1.5, 62 / d), f.y0 + (f.y - f.y0) * Math.min(1.5, 62 / d), 15) } else if (f.k === 'look') { K.put('ring', f.x, f.y, 34, 34, this.time * 2) } else if (f.k === 'pick') { f.out = Math.min(1, (f.out ?? 0) + dt * 9); this.skills.forEach((q, i) => { const w = f.side === i, r = (w ? 38 : 30) * f.out, px = Math.min(K.w - 42, D.x + 52) + (i ? 0 : -104) * f.out, py = D.y - 34; K.put('splash', px, py, r * 1.25, r * 1.25, i, 1, 0, BONE, INK); K.put(q.k, px, py, r * 0.86, r * 0.86, 0, 1, 0, q.full < 1 ? '#8b867b' : w ? RED : INK) }); K.put('ring', f.x, f.y, 26, 26, this.time * 3) } else if (f.k === 'ask' || f.k === 'read' || f.k === 'eye') { const d = hyp(f.x - f.x0, f.y - f.y0); if (d > 8) K.trail(f.x0, f.y0, f.x, f.y, 24); else if (!f.again) K.put('splash', f.x0, f.y0, 26) ; if (f.what === 'up' && now - f.t > 260) K.put('ring', f.x, f.y, 36, 36, this.time * 3) } }
      if (!run) K.put('ring', T.rest.x, T.rest.y, 42)
      const l = T.last; if (l && l !== this.seen) { this.seen = l; if (l.k === 'read') this.trails.push({ ...l, age: 0, tap: hyp(l.x - l.x0, l.y - l.y0) < 13 }) } if (T.rope) { const f = T.rope, d = hyp(f.x - f.x0, f.y - f.y0); K.put('ring', f.x, f.y, 40, 40, this.time * 3); if (d > 8) K.trail(f.x0, f.y0, f.x, f.y, 15); else K.put('splash', f.x, f.y, 18) } this.trails = this.trails.filter((q) => (q.age += dt) < 0.36); for (const q of this.trails) { const k = q.age / 0.36; if (q.tap) K.put('splash', q.x0, q.y0, 34 + k * 22, 34 + k * 22, k * 0.3, 1 - k * 0.85); else K.trail(q.x0, q.y0, q.x + (q.x - q.x0) * 0.2, q.y + (q.y - q.y0) * 0.2, 24 * (1 - k * 0.5), 1, ease(0.1, 1, k)) }
    }
    else this.skills.forEach((q, i) => { const L = this.skills.length, x = K.w - 46 - (L - 1 - i) * 62, y = K.h - 74 - (this.low ?? 0); K.put(q.k, x, y, 23, 23, 0, q.full < 1 ? Math.max(0.05, q.full) : 1); K.key(this.device === 'pad' ? (i ? 'LT' : 'LB') : i ? 'R' : 'E', x, y + 40, 12, 0, i + 5, this.device === 'pad' ? 1.4 : 1) })
    this.teach(dt, thumbs)
  }
  // the first in the row that makes sense and was never done. After eight seconds without it another gets its turn
  next() { const ok = (k) => !this.done.has(k) && !(this.tired[k] > this.time) && (k !== 'hold' && k !== 'down' || this.air) && (k !== 'skill' || this.skills.length > 0 && !this.air) && this.o.sense?.(k) !== false; const L = this.acts.filter(ok); L.sort((a, b) => (this.wait[a] ?? 0) - (this.wait[b] ?? 0)); return L[0] ?? null }
  teach(dt, thumbs) {
    const K = this.ink, T = this.touch; if (thumbs && this.acts.includes('run') && !this.done.has('run') && this.o.sense?.('run') !== false) { const { x, y } = T.rest, p = (this.time % 1.6) / 1.6, e = ease(0.1, 0.5, p); K.trail(x, y, x + 5, y - 78, 20, e, ease(0.75, 1, p)); if (p < 0.85) this.tip(x + 5 * e, y - 72 * e); this.say(this.word2, 'run', x, y + 48, 130) } else this.say(this.word2)
    this.kt += dt; if (this.air && !this.wasAir && this.k !== 'hold' && !this.done.has('hold') && this.acts.includes('hold')) this.kt = 9; this.wasAir = this.air; const keep = this.k && !this.done.has(this.k) && (this.k !== 'hold' && this.k !== 'down' || this.air || this.kt < 1.9) && this.o.sense?.(this.k) !== false && this.kt < 8; if (!keep && this.kt >= 0) { if (this.k && this.kt >= 8 && this.kt < 8.9) { this.wait[this.k] = (this.wait[this.k] ?? 0) + 1; if (this.o.rest && this.k !== 'run') this.tired[this.k] = this.time + 14 } const L = this.done; if (thumbs && this.o.sense) { this.k = this.next(); if (this.k === 'run') this.k = null } else if (thumbs) { const had = L.has('run'); L.add('run'); this.k = this.next(); if (!had) L.delete('run') } else this.k = this.next(); this.kt = 0 }
    const k = this.k; if (!k || this.kt < 0) { this.say(this.word); return } if (thumbs) this.gesture(k); else this.keys(k)
  }
  // the thumb that shows it
  tip(x, y, down = 1) { this.ink.put('splash', x, y, 15 + 6 * down, 15 + 6 * down, 0.4, 1, 0, down ? RED : INK) }
  gesture(k) {
    const K = this.ink, T = this.touch, D = T.marks[0], { x, y } = k === 'look' ? T.home : k === 'beast' ? T.marks[1] : D, slow = { look: 2.8, hold: 2.4, skill: 2.4 }[k] ?? 1.6, p = (this.kt % slow) / slow, e = ease(0.14, 0.4, p), off = ease(0.62, 0.92, p); this.say(this.word, k, x, k === 'look' ? y + 30 : k === 'beast' ? y - 50 : D.y + D.r + 7, 140); if ([...T.F.values()].some((f) => f.k !== 'stick')) return
    const go = (x0, y0, x1, y1) => { if (off < 1) K.trail(x0, y0, x1, y1, 30, e, off); if (p < 0.5) this.tip(x0 + (x1 - x0) * e, y0 + (y1 - y0) * e, p > 0.06 ? 1 : 0) }
    if (k === 'beast') { const q = ease(0.1, 0.24, p); if (q > 0 && p < 0.8) K.put('ring', x, y, 14 + 24 * q, 14 + 24 * q, 0.6, 1 - off); if (p < 0.5) this.tip(x, y + 5, p > 0.1 && p < 0.3 ? 1 : 0); return }
    if (k === 'hit') { const q = ease(0.1, 0.24, p); if (q > 0 && p < 0.8) K.put('ring', x, y, 26 + 50 * q, 26 + 50 * q, 0.6, 1 - off); if (p < 0.5) this.tip(x, y + 8 * (1 - ease(0, 0.1, p)), p > 0.1 && p < 0.3 ? 1 : 0) } else if (k === 'jump') go(x + 6, y + 14, x - 6, y - 92); else if (k === 'dodge') { const s = Math.floor(this.kt / slow) % 2 ? 1 : -1; go(x - 12 * s, y, x + (s > 0 ? 76 : -92), y - 4) }
    else if (k === 'hold') { const s = Math.sin(clamp((p - 0.3) / 0.6) * 6.283) * 40; if (p < 0.92) { if (p > 0.1) K.put('ring', x + s, y, 48, 48, this.time * 3, ease(0.08, 0.3, p)); this.tip(x + s, y) } }
    else if (k === 'skill') { const q = this.skills[0]; if (!q) return; const s = ease(0.45, 0.65, p) * 44; if (p > 0.22 && p < 0.86) { K.put('splash', x - 57, y - 26, 31, 31, 0, 1, 0, BONE, INK); K.put(q.k, x - 57, y - 26, 22, 22, 0, 1, 0, s > 22 ? RED : INK) } if (p < 0.8) { K.put('ring', x - s, y, 30, 30, this.time * 3); this.tip(x - s, y) } }
    else if (k === 'look') { const a = K.w < 500 ? 30 : 62, X = x + Math.sin(p * 6.283) * a; K.trail(x - a - 14, y, x + a + 14, y, 12); K.put('across', x + a + 22, y, 17, 17); K.put('across', x - a - 22, y, 17, 17, Math.PI); K.put('ring', X, y, 34, 34, p * 6); this.tip(X, y) }
  }
  // on a computer or with a controller: the same picture, and the key that does it
  keys(k) {
    const K = this.ink, w = K.w, h = K.h, s = 15, p = (this.kt % 1.4) / 1.4, x = w / 2, y = h - 46 - (this.low ?? 0), C = CAPS[this.device === 'pad' ? 'pad' : 'keys'][k]; if (!C) return; const press = p > 0.06 && p < (k === 'hold' ? 0.7 : 0.26); this.say(this.word, k, x, y + 21, 260)
    C.forEach(([g, a, b, wide = 1], i) => K.key(g, x + a * s * 2.35, y + b * s * 2.35, s, press && (k !== 'run' || i === Math.floor(this.kt * 1.4) % C.length) ? 1 : 0, i + 2, wide))
  }
  rumble(...a) { this.input.rumble(...a) }
}
// a view that mostly looks after itself. yaw: forward is (sin yaw, cos yaw). Your hand always wins; when it rests, the view drifts behind you while you run, or back to whom you hold
export class Eye {
  constructor(yaw = 0, pitch = 0.2) { this.yaw = yaw; this.pitch = this.rest = pitch; this.quiet = 9; this.v = 0 }
  // look: from read(). run: { x, z } how you move in the world. to: the direction of whom you hold, or null
  step(dt, look, run = null, to = null) {
    if (hyp(look.x, look.y) > 1e-5) { this.quiet = 0; this.v = 0; this.yaw = wrap(this.yaw - look.x); this.pitch = clamp(this.pitch + look.y, -0.5, 1.2) } else this.quiet += dt; const s = run ? hyp(run.x, run.z) : 0; let want = 0
    if (to !== null) want = clamp(wrap(to - this.yaw) * 4, -2.6, 2.6) * ease(0.35, 0.9, this.quiet); else if (s > 1.5) { const e = wrap(Math.atan2(run.x, run.z) - this.yaw); want = clamp(Math.abs(e) > 2.5 ? 0 : e, -1.2, 1.2) * 0.95 * ease(0.9, 2, this.quiet) } this.v = damp(this.v, want, 6, dt); this.yaw = wrap(this.yaw + this.v * dt); if (this.quiet > 2.5) this.pitch = damp(this.pitch, this.rest, 0.7, dt); return this
  }
}
