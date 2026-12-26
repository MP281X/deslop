// The hour of the day on everything that is painted: noon, rain, the red hour, night, and all between
import { U, C, DAY, WET, NIGHT, INKU, rain as drops } from '../kit.js'
import { dealt } from '../dice.js'
import { now, dyed } from '../year.js'
let cols, nums, HATCH, PEN; dealt(() => { const RED = { ...DAY.ink, sun: '#ff9d63', half: '#c9828c', shade: '#54406f', deep: '#1c1234', sky: ['#43305f', '#f0774a', '#ffd9a0'], cloud: ['#f39a78', '#5f3f70'], fog: '#b9757f' }, MIX = [DAY.ink, dyed(RED, 0.36), { ...DAY.ink, ...NIGHT.ink }, dyed({ ...DAY.ink, ...WET }, 0.4)], NAMES = { sun: 'uSunC', half: 'uHalf', shade: 'uShade', deep: 'uDeep', fog: 'uFog' }
cols = [...Object.entries(NAMES).map(([k, u]) => [u, MIX.map((p) => C(p[k]))]), ...[0, 1, 2].map((i) => ['uS' + i, MIX.map((p) => C(p.sky[i]))]), ...[0, 1].map((i) => ['uC' + i, MIX.map((p) => C(p.cloud[i]))])], nums = (k) => MIX.map((p) => p[k])
HATCH = nums('hatch'); PEN = nums('line') }); const FOG = [1, 1.1, 1.15, 1.45]
export function day(red, night, rain) { const w = [Math.max(0, 1 - red - night - rain), red, night, rain], mix = (L) => L.reduce((s, v, i) => s + v * w[i], 0); for (const [u, L] of cols) { const c = U[u].value; c.setRGB(0, 0, 0); L.forEach((q, i) => { c.r += q.r * w[i]; c.g += q.g * w[i]; c.b += q.b * w[i] }) } U.uHatch.value = mix(HATCH); INKU.uPen.value = mix(PEN); U.uFogK.value = mix(FOG) * (1 + (now.hour.fog - 1) * w[0]); U.uNight.value = Math.min(1, night + red * 0.35); U.uRain.value = rain; drops.visible = rain > 0.3 }
