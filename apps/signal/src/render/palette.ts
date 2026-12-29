// Settled palette, sun/dusk lighting, camera/sun projection matrices, and deterministic noise (lab/style/walk/index.js).
import {MutableRef, Number, Predicate} from 'effect'
import type {Option} from 'effect'

import {fillBiome} from './biome.ts'

import {f32, forRange, lerp} from '#rules/math.ts'
import type {Vec3} from '#rules/math.ts'

// Exact settled dusk palette from lab/kept/89-renderer/index.js.
const DUSK: LightPalette = {
	uC0: [1, 0.69, 0.478],
	uC1: [0.425, 0.203, 0.326],
	uDeep: [0.122, 0.087, 0.191],
	uFog: [0.763, 0.393, 0.313],
	uInkC: [0.079, 0.057, 0.118],
	uS0: [0.18, 0.134, 0.32],
	uS1: [1, 0.456, 0.228],
	uS2: [1, 0.73, 0.318],
	uShade: [0.353, 0.252, 0.385],
	uSunC: [1, 0.493, 0.244]
}

// Exact 4-entry book [day, dayRain, moon, moonRain] from lab/style/assets/map.json.
const PALETTE_BOOK: readonly [LightPalette, LightPalette, LightPalette, LightPalette] = [
	{
		uC0: [1, 0.9803921568627451, 0.9411764705882353],
		uC1: [0.8470588235294118, 0.7647058823529411, 0.6588235294117647],
		uDeep: [0.16470588235294117, 0.1411764705882353, 0.25098039215686274],
		uFog: [0.9254901960784314, 0.8235294117647058, 0.6980392156862745],
		uInkC: [0.09019607843137255, 0.07058823529411765, 0.12156862745098039],
		uS0: [0.9411764705882353, 0.8941176470588236, 0.8],
		uS1: [0.9137254901960784, 0.7254901960784313, 0.5490196078431373],
		uS2: [1, 0.2901960784313726, 0.10980392156862745],
		uShade: [0.4980392156862745, 0.4666666666666667, 0.5882352941176471],
		uSunC: [1, 0.9568627450980393, 0.8627450980392157]
	},
	{
		uC0: [0.6078431372549019, 0.615686274509804, 0.6705882352941176],
		uC1: [0.3568627450980392, 0.36470588235294116, 0.4627450980392157],
		uDeep: [0.13725490196078433, 0.12941176470588237, 0.22745098039215686],
		uFog: [0.6274509803921569, 0.6352941176470588, 0.6901960784313725],
		uInkC: [0.09019607843137255, 0.07058823529411765, 0.12156862745098039],
		uS0: [0.33725490196078434, 0.35294117647058826, 0.4470588235294118],
		uS1: [0.6039215686274509, 0.6078431372549019, 0.6588235294117647],
		uS2: [0.8117647058823529, 0.8156862745098039, 0.8235294117647058],
		uShade: [0.4, 0.403921568627451, 0.4980392156862745],
		uSunC: [0.8745098039215686, 0.8823529411764706, 0.8941176470588236]
	},
	{
		uC0: [0.2, 0.17647058823529413, 0.34509803921568627],
		uC1: [0.10588235294117647, 0.09019607843137255, 0.20392156862745098],
		uDeep: [0.050980392156862744, 0.043137254901960784, 0.11764705882352941],
		uFog: [0.16862745098039217, 0.15294117647058825, 0.3215686274509804],
		uInkC: [0.09019607843137255, 0.07058823529411765, 0.12156862745098039],
		uS0: [0.050980392156862744, 0.043137254901960784, 0.12156862745098039],
		uS1: [0.16862745098039217, 0.1411764705882353, 0.3137254901960784],
		uS2: [0.9098039215686274, 0.8941176470588236, 0.9568627450980393],
		uShade: [0.1411764705882353, 0.13725490196078433, 0.2980392156862745],
		uSunC: [0.43529411764705883, 0.4980392156862745, 0.6901960784313725]
	},
	{
		uC0: [0.23921568627450981, 0.22745098039215686, 0.3607843137254902],
		uC1: [0.11372549019607843, 0.10196078431372549, 0.20392156862745098],
		uDeep: [0.047058823529411764, 0.043137254901960784, 0.10980392156862745],
		uFog: [0.20784313725490197, 0.2, 0.32941176470588235],
		uInkC: [0.09019607843137255, 0.07058823529411765, 0.12156862745098039],
		uS0: [0.06666666666666667, 0.06274509803921569, 0.12156862745098039],
		uS1: [0.2, 0.18823529411764706, 0.30980392156862746],
		uS2: [0.7254901960784313, 0.7215686274509804, 0.8],
		uShade: [0.14901960784313725, 0.14901960784313725, 0.2901960784313726],
		uSunC: [0.43137254901960786, 0.47058823529411764, 0.6588235294117647]
	}
]

const PALETTE_ORDER: readonly (keyof LightPalette)[] = [
	'uSunC',
	'uShade',
	'uDeep',
	'uFog',
	'uS0',
	'uS1',
	'uS2',
	'uC0',
	'uC1',
	'uInkC'
]

// Numbers in what all the shaders share about one picture (308 + 16 for far sun cascade matrix).
export const FRAME = 324

type LightPalette = {
	readonly uC0: Vec3
	readonly uC1: Vec3
	readonly uDeep: Vec3
	readonly uFog: Vec3
	readonly uInkC: Vec3
	readonly uS0: Vec3
	readonly uS1: Vec3
	readonly uS2: Vec3
	readonly uShade: Vec3
	readonly uSunC: Vec3
}

export type StretchLight = {
	readonly blow: Option.Option<number>
	readonly cover: Option.Option<number>
	readonly dry: Option.Option<Vec3>
	readonly wet: Option.Option<number>
}

export function fillLight(options: {
	readonly fog?: number
	readonly frame: Float32Array
	readonly metres?: number | undefined
	readonly night: number
	readonly palette: Float32Array
	readonly rain: number
	readonly sun: readonly [azimuth: number, height: number]
}) {
	const heat = Math.sin(Math.PI * options.night) ** 2
	const [day, dayRain, moon, moonRain] = PALETTE_BOOK
	forRange(0, PALETTE_ORDER.length, slot => {
		const key = PALETTE_ORDER[slot]
		if (Predicate.isUndefined(key)) return
		const n = 64 + slot * 4
		const weight = heat * (1 - options.rain * (n < 80 ? 0.22 : 0.15))
		forRange(0, 3, channel => {
			const blended = lerp(
				lerp(day[key][channel] ?? 0, dayRain[key][channel] ?? 0, options.rain),
				lerp(moon[key][channel] ?? 0, moonRain[key][channel] ?? 0, options.rain),
				options.night
			)
			const value = lerp(blended, DUSK[key][channel] ?? 0, weight)
			if (n < 80) options.frame.set([value], n + channel)
			else options.palette.set([value], n + channel - 80)
		})
	})
	const [theta, height] = options.sun
	const damp = lerp(0.011 + 0.077 * options.rain, 0.024 + 0.033 * options.rain, options.night)
	options.frame.set(
		[Math.sin(theta) * Math.cos(height), Math.sin(height), Math.cos(theta) * Math.cos(height), damp],
		60
	)
	options.frame.set([options.fog ?? 0], 79)
	fillBiome({metres: options.metres ?? 0, night: options.night, palette: options.palette, rain: options.rain})
}

// Align the silhouette with the loading brush at every depth. Undo the
// displacement in the sky's inverse so the horizon moves with the street.
function centreDrawing(share: number, aspect: number, view: Float32Array, back: Float32Array, sink: number) {
	if (share === 0 && sink === 0) return
	const scale =
		((share * 2) / 2715) * (aspect >= 1 ? Math.tan((28 * Math.PI) / 180) / Math.tan((25 * Math.PI) / 180) : 1)
	const dx = (-231.5 * scale) / aspect
	const dy = 308.5 * scale - sink
	forRange(0, 4, j => {
		const w = f32(view, 4 * j + 3)
		view.set([f32(view, 4 * j) + dx * w, f32(view, Number.increment(4 * j)) + dy * w], 4 * j)
		back.set([f32(back, 12 + j) - dx * f32(back, j) - dy * f32(back, 4 + j)], 12 + j)
	})
}

// X east, Y up, Z south: screen right is forward cross up (exact projection from lab/style/walk/index.js).
export function projectMatrix(options: {
	readonly aspect: number
	readonly depth?: number
	readonly eye: Vec3
	readonly fov: number
	readonly gate?: number
	readonly inv?: Float32Array
	readonly near?: number | undefined
	readonly out: Float32Array
	readonly pitch: number
	readonly sink?: number
	readonly span?: number
	readonly yaw: number
}) {
	const span = options.span ?? 0
	const a = Math.cos(options.yaw)
	const b = Math.sin(options.yaw)
	const c = Math.cos(options.pitch)
	const d = Math.sin(options.pitch)
	const sx = span > 0 ? 1 / span : 1 / (Math.tan(options.fov * 0.5) * options.aspect)
	const sy = span > 0 ? 1 / span : sx * options.aspect
	const r: Vec3 = span > 0 ? [a, 0, -b] : [-a, 0, b]
	const u: Vec3 = [-b * d, c, -a * d]
	const v: Vec3 = [b * c, d, a * c]
	function dot(p: Vec3) {
		return p[0] * options.eye[0] + p[1] * options.eye[1] + p[2] * options.eye[2]
	}
	const near = options.near ?? 0.1
	const orthoDepth = options.depth ?? 220
	const mA = span > 0 ? 1 / orthoDepth : 14_000 / (14_000 - near)
	const mB = span > 0 ? 0 : -near * mA
	forRange(0, 3, j => {
		const rj = r[j] ?? 0
		const uj = u[j] ?? 0
		const vj = v[j] ?? 0
		const ej = options.eye[j] ?? 0
		options.out.set([rj * sx, uj * sy, vj * mA, span > 0 ? 0 : vj], 4 * j)
		if (Predicate.isNotUndefined(options.inv)) {
			options.inv.set([rj / sx], j)
			options.inv.set([uj / sy], 4 + j)
			options.inv.set([ej / mB], 8 + j)
			options.inv.set([vj - (ej * mA) / mB], 12 + j)
		}
	})
	options.out.set([-dot(r) * sx, -dot(u) * sy, mB - mA * dot(v), span > 0 ? 1 : -dot(v)], 12)
	if (Predicate.isNotUndefined(options.inv)) {
		options.inv.set([1 / mB], 11)
		options.inv.set([-mA / mB], 15)
		centreDrawing(options.gate ?? 0, options.aspect, options.out, options.inv, options.sink ?? 0)
	}
}

// Deterministic 256x256 RGBA8 noise matching lab/light/src/work.js (0 bytes on wire).
export function makeNoiseTextureData(): Uint8Array<ArrayBuffer> {
	const bytes = new Uint8Array(256 * 256 * 4)
	const state = MutableRef.make(7)
	forRange(0, bytes.length, index => {
		const next = Math.trunc(state.current + 0x6d_2b_79_f5)
		state.current = next
		// oxlint-disable-next-line eslint/no-bitwise -- Exact Mulberry32 mix.
		const t0 = Math.imul(next ^ (next >>> 15), 1 | next)
		// oxlint-disable-next-line eslint/no-bitwise -- Exact Mulberry32 mix.
		const t1 = (t0 + Math.imul(t0 ^ (t0 >>> 7), 61 | t0)) ^ t0
		// oxlint-disable-next-line eslint/no-bitwise -- Unsigned byte output.
		bytes[index] = ((t1 ^ (t1 >>> 14)) >>> 0) % 256
	})
	return bytes
}
