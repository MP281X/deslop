// A helper of build.js: one stripe of the land's heights, or the roads
import { rows, roads, wet } from './land.js'
import { deal } from './dice.js'
onmessage = ({ data: { a, b, road, ports, run } }) => { deal(...run); const v = road ? roads() : rows(a, b), brook = road && wet(); ports.forEach((p, i) => p.postMessage({ a, road, v, brook }, i < ports.length - 1 ? [] : [v.buffer, ...(brook || []).map((q) => q.buffer)])) }
