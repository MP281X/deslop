// Bosses and enemies of the land. new FIGURES[kind](F) after `await ready(kind)`; show(b, t, dt) once a picture, b only read; .G to hide him
import { load } from './kit.js'
import { moonlit } from './moon.js'
import { shadowed } from './shadow.js'
import { Understudy } from './understudy.js'
import { Doorman } from './doorman.js'
import { Blot } from './blot.js'
import { Shade } from './shade.js'
import { Thief } from './thief.js'
import { Stilts } from './stilts.js'
import { Choir } from './choir.js'
import { Plumb } from './plumb.js'
import { Stray } from './stray.js'
import { Conductor } from './conductor.js'
import { Mason } from './mason.js'
import { Prompter } from './prompter.js'
import { Cairn } from './cairn.js'
import { Latch } from './latch.js'
import { Heron } from './heron.js'
import { Ballast } from './ballast.js'
import { Signal } from './signal.js'
const files = {}, kinds = { understudy: Understudy, doorman: Doorman, blot: Blot, shade: Shade, thief: Thief, stilts: Stilts, choir: Choir, plumb: Plumb, mason: Mason, stray: Stray, conductor: Conductor, prompter: Prompter, cairn: Cairn, latch: Latch, heron: Heron, ballast: Ballast, signal: Signal }
export const ready = (...k) => Promise.all((k.length ? k : Object.keys(kinds)).map(async (n) => { n = n.replace('shadow:', ''); files[n] = await load(n) }))
const SMALL = new Set(['blot', 'shade', 'thief', 'stilts', 'choir', 'prompter', 'cairn', 'latch', 'heron', 'ballast', 'signal'])
export const FIGURES = Object.fromEntries(Object.entries(kinds).map(([k, C]) => [k, class extends C { constructor(F) { super(F, files[k]); moonlit(this.G, !SMALL.has(k)) } }]))
// whoever was beaten, once more, cut out of ink
for (const k of Object.keys(kinds)) if (!SMALL.has(k)) FIGURES['shadow:' + k] = class extends kinds[k] { constructor(F) { super(F, files[k]); this.fade_ = shadowed(this.G) } get fade() { return this.fade_.value } set fade(v) { this.fade_.value = v } }
