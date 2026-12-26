// The painters: they paint every sheet beside the page, so the page never waits for a brush. part 0 the street's own, the others share the regions' sheets and the sky
import { SHEETS } from './regions.js'
import { sheets, clouds } from '../look/paint.js'
globalThis.document ??= { createElement: () => new OffscreenCanvas(1, 1) }
const send = (name, pair) => { const d = pair.map((t) => t.image.transferToImageBitmap()); postMessage({ name, d, m: pair[0].userData.m }, d) }
onmessage = ({ data: { part, of } }) => { if (!part) { const S = sheets('ink'); for (const k in S) send(k, S[k]); return } let i = 0; if (part === 1) send('sky', [clouds()]); for (const [f, name] of SHEETS) if (i++ % (of - 1) === part - 1) send(name, f()) }
