// One number per run decides what lies round the hand-made places. Every die has a name, so that a new one never shifts the old ones. Number 0 is the land as it was drawn.
// Imported by everything that builds, in every worker and on the page: numbers only, nothing imported
export const RUN = { n: 0, town: 0, event: '' }, TOWNS = 12 // towns that were walked and measured (roofs-shut.js); the number picks one
const all = [], word = (s) => { let h = 2166136261; for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619); return h }
const mix = (n, s, a, b) => { let h = word(s) ^ Math.imul(n + 1, 0x9e3779b1) ^ Math.imul(a + 1009, 0x85ebca6b) ^ Math.imul(b + 5003, 0xc2b2ae35); h = Math.imul(h ^ (h >>> 16), 0x7feb352d); h = Math.imul(h ^ (h >>> 15), 0x846ca68b); return ((h ^ (h >>> 16)) >>> 0) / 4294967296 }
// 0..1, the same for everybody in this run. `die`: free; `tie`: belongs to the town, one of those that were checked
export const die = (name, a = 0, b = 0) => mix(RUN.n, name, a, b), tie = (name, a = 0, b = 0) => mix(RUN.town, 'town ' + name, a, b)
// one of `size` cards; runs that follow each other never draw the same one before all were there
export const deck = (name, size) => { const b = Math.floor(RUN.n / size), L = Array.from({ length: size }, (_, i) => i); for (let i = size - 1; i > 0; i--) { const j = Math.floor(mix(b, 'deck ' + name, i, 0) * (i + 1));[L[i], L[j]] = [L[j], L[i]] } return L[RUN.n % size] }
// a table made at the start of a file: made again when the number changes
export const dealt = (f) => { all.push(f); f() }
// one great event per run, seen from everywhere. An empty place: a run without one, until its region has made it
export const EVENTS = ['snow', '', '', 'station', '', '']
export const deal = (n = 0, town, event) => { RUN.n = n >>> 0; RUN.town = 0; RUN.town = town ?? (RUN.n ? 1 + deck('character', 4) + 4 * Math.floor(die('which town') * TOWNS / 4) : 0); RUN.event = event ?? (RUN.n ? EVENTS[deck('event', EVENTS.length)] : ''); for (const f of all) f() }
// for seed(): the drawn number in the drawn land, another one in every other
export const free = (n) => (RUN.n ? 1 + Math.floor(die('seed', n) * 260000) : n), town = (n) => (RUN.town ? 1 + Math.floor(tie('seed', n) * 260000) : n)
