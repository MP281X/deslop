// Frozen 85-loading opening choreography, brushstroke progress bar and sitting states (lab/kept/85-loading).
// Poses, colours, places, order, timing, the torn bar and sitting states match the approved prototype verbatim.
import {
	Array,
	Clock,
	Duration,
	Effect,
	Fiber,
	FiberSet,
	Function,
	MutableHashSet,
	MutableRef,
	Number,
	Option,
	Predicate,
	Result,
	String,
	Struct,
	Tuple,
	pipe
} from 'effect'

import restInkUrl from './rest-ink.webp?url'

import {forRange} from '#rules/math.ts'

const PATHS: Readonly<Record<string, readonly (readonly [number, number, number])[]>> = {
	armL: [
		[1135, 1492, 8],
		[1136, 1505, 9],
		[1138, 1518, 10],
		[1140, 1532, 10],
		[1142, 1544, 9],
		[1146, 1557, 9],
		[1152, 1569, 10],
		[1160, 1579, 12],
		[1170, 1587, 13],
		[1182, 1592, 13],
		[1195, 1595, 13],
		[1208, 1596, 11],
		[1221, 1596, 9],
		[1234, 1595, 7],
		[1247, 1593, 6],
		[1261, 1591, 6]
	],
	armR: [
		[1117, 1504, 10],
		[1123, 1514, 10],
		[1129, 1523, 10],
		[1135, 1532, 10],
		[1141, 1541, 12],
		[1147, 1550, 14],
		[1154, 1559, 16],
		[1160, 1568, 17],
		[1166, 1577, 18],
		[1173, 1585, 16],
		[1179, 1593, 14],
		[1186, 1602, 12],
		[1191, 1611, 10],
		[1195, 1620, 10],
		[1196, 1631, 10],
		[1197, 1621, 10]
	],
	legL: [
		[1031, 1646, 7],
		[1016, 1657, 8],
		[1002, 1667, 10],
		[988, 1678, 12],
		[975, 1690, 15],
		[962, 1702, 17],
		[950, 1715, 17],
		[938, 1728, 16],
		[928, 1741, 14],
		[918, 1755, 13],
		[909, 1770, 12],
		[900, 1784, 13],
		[891, 1796, 13],
		[880, 1806, 13],
		[869, 1806, 12],
		[877, 1793, 10]
	],
	legR: [
		[1063, 1659, 7],
		[1070, 1675, 10],
		[1077, 1691, 13],
		[1084, 1707, 15],
		[1090, 1722, 17],
		[1095, 1738, 16],
		[1099, 1754, 15],
		[1103, 1770, 14],
		[1109, 1784, 14],
		[1120, 1794, 14],
		[1134, 1795, 15],
		[1145, 1790, 16],
		[1151, 1778, 15],
		[1148, 1763, 14],
		[1157, 1775, 11],
		[1161, 1762, 7]
	],
	neck: [
		[1143, 1482, 8],
		[1145, 1485, 11],
		[1149, 1484, 13],
		[1153, 1480, 14],
		[1155, 1476, 14],
		[1156, 1471, 13],
		[1156, 1466, 13],
		[1156, 1461, 13],
		[1157, 1456, 14],
		[1157, 1451, 15],
		[1158, 1446, 16],
		[1158, 1441, 16],
		[1159, 1436, 14],
		[1160, 1431, 11],
		[1161, 1426, 8],
		[1162, 1421, 6]
	],
	tailA: [
		[1099, 1478, 11],
		[1071, 1488, 13],
		[1043, 1498, 15],
		[1014, 1507, 15],
		[985, 1516, 13],
		[956, 1524, 11],
		[926, 1531, 8],
		[896, 1536, 6],
		[866, 1541, 5],
		[837, 1546, 5],
		[808, 1552, 5],
		[780, 1561, 5],
		[754, 1574, 5],
		[728, 1589, 4],
		[701, 1602, 3],
		[671, 1607, 0]
	],
	tailB: [
		[1044, 1596, 15],
		[1021, 1606, 14],
		[997, 1616, 12],
		[973, 1626, 10],
		[948, 1634, 7],
		[924, 1642, 6],
		[899, 1647, 6],
		[875, 1650, 6],
		[851, 1651, 7],
		[829, 1651, 7],
		[809, 1653, 7],
		[790, 1658, 6],
		[773, 1665, 5],
		[758, 1674, 3],
		[741, 1680, 2],
		[719, 1681, 0]
	]
}

const STRIPS: readonly (readonly [string, number, number, number])[] = [
	['legR', 0.014, 0.266, -35],
	['legL', 0.046, 0.278, 31],
	['tailB', 0.118, 0.45, 29],
	['armR', 0.262, 0.53, -51],
	['armL', 0.284, 0.505, 45],
	['tailA', 0.38, 0.69, 28],
	['neck', 0.506, 0.823, -28]
]

const SPRITE_NAMES: readonly string[] = ['boots', 'belt', 'mantle', 'mask', 'hood', 'sword']

const SPRITES: Readonly<
	Record<string, {readonly height: number; readonly width: number; readonly x: number; readonly y: number}>
> = {
	belt: {height: 190, width: 326, x: 823, y: 1590},
	boots: {height: 241, width: 462, x: 766, y: 1716},
	hood: {height: 136, width: 253, x: 992, y: 1347},
	mantle: {height: 128, width: 219, x: 966, y: 1457},
	mask: {height: 126, width: 75, x: 1172, y: 1378},
	sword: {height: 275, width: 419, x: 976, y: 1547}
}

// Incoming offsets in original (3x) camera pixels: [delay, end, dx, dy, angle, arc, weight].
const SCORE: Readonly<Record<string, readonly [number, number, number, number, number, number, number]>> = {
	belt: [0.115, 0.342, -183, -58, -22, -68, 14],
	boots: [0.003, 0.193, -63, -119, -9, 45, 9],
	hood: [0.487, 0.743, -175, -114, -14, -71, 17],
	mantle: [0.253, 0.489, -145, -106, 19, -35, 12],
	mask: [0.666, 0.935, 112, -46, 20, -40, 6],
	sword: [0.372, 0.66, -150, 120, 16, -40, 12]
}

// Sword and both hands are one part, so at no moment is the grip empty. It turns about the middle of the grip.
const HELD_X = 1311
const HELD_Y = 1627

// Sitting poses from lab/kept/85-loading/source/sit/places.json (+30 y applied in rest.js).
const REST_PLACES: Readonly<
	Record<string, {readonly height: number; readonly width: number; readonly x: number; readonly y: number}>
> = {
	back: {height: 192, width: 197, x: 993, y: 1604},
	ink: {height: 742, width: 678, x: 906, y: 1322},
	low: {height: 194, width: 269, x: 940, y: 1600},
	still: {height: 340, width: 509, x: 846, y: 1702},
	up: {height: 141, width: 236, x: 954, y: 1620}
}

// Bare blade measurements in the opening's own pixels (rest.js).
const GROUND_Y = 2030
const BLADE_BOX = {h: 568, w: 273, x: 1165, y: 1148} as const

const TORN_POLYGON: readonly (readonly [number, number])[] = [
	[0, -1.1],
	[24, 0.9],
	[41, -1.3],
	[63, 1.5],
	[80, -0.7],
	[100, 0.8]
]

const GPU_RE = /WebGPU|adapter|unavailable|shader-f16/iu
const FAULT_STORAGE_KEY = 'signal:fault'
const SVG_NS = 'http://www.w3.org/2000/svg'
const STEP_INDICES: readonly number[] = Array.range(0, 32)

type Point = readonly [number, number]
type SpriteBox = {readonly height: number; readonly width: number; readonly x: number; readonly y: number}

type PauseableAnimation = {readonly anim: Animation; was: Option.Option<number>}

type CurveTrack = {
	animation: Option.Option<PauseableAnimation>
	readonly delay: number
	readonly el: HTMLElement
	readonly end: number
	readonly pose: (u: number) => {readonly opacity: number; readonly transform: string}
	readonly temporary: boolean
}

export type OpeningScreen = {
	readonly broken: () => void
	readonly fault: (reason: string) => void
	readonly finish: Effect.Effect<void>
	readonly halt: (options: {readonly on: boolean; readonly why: string}) => void
	readonly progress: (ratio: number) => void
	readonly recovering: (state: {readonly full: boolean; readonly line: boolean; readonly lost: boolean}) => void
	readonly rest: (kind: Option.Option<string>) => void
	readonly whole: () => void
}

class OpeningProbeError {
	readonly _tag = 'OpeningProbeError'
	readonly cause: unknown
	constructor(options: {readonly cause: unknown}) {
		this.cause = options.cause
	}
}

function cssPct(value: number) {
	return Array.join([`${value}`, '%'], '')
}

function bladeTransform(x: number, y: number, turn: number) {
	const tx = Number.round(((x - BLADE_BOX.x - BLADE_BOX.w / 2) / BLADE_BOX.w) * 100, 1)
	const ty = Number.round(((y - BLADE_BOX.y - BLADE_BOX.h / 2) / BLADE_BOX.h) * 100, 1)
	return `translate(${cssPct(tx)},${cssPct(ty)}) rotate(${turn - 23}deg)`
}

function placeBox(el: HTMLElement, box: SpriteBox) {
	el.style.setProperty('left', cssPct(50 + ((box.x - 1109) * 100) / 2715))
	el.style.setProperty('top', cssPct(50 + ((box.y - 1666) * 100) / 2715))
	el.style.setProperty('width', cssPct((box.width * 100) / 2715))
	el.style.setProperty('height', cssPct((box.height * 100) / 2715))
}

function makeSvgPath(
	d: string,
	fill: string,
	stroke: Option.Option<{readonly color: string; readonly width: string}> = Option.none()
) {
	const path = document.createElementNS(SVG_NS, 'path')
	path.setAttribute('d', d)
	path.setAttribute('fill', fill)
	Option.map(stroke, line => {
		path.setAttribute('stroke', line.color)
		path.setAttribute('stroke-width', line.width)
	})
	return path
}

function buildPlan(options: {
	readonly at: number
	readonly final: boolean
	readonly from: number
	readonly until: number
}) {
	const span = Number.max(1, options.until - options.at)
	const remaining = 1 - options.from
	const startPoint: readonly Point[] = [[options.at, options.from]]
	if (options.final) {
		const k = Number.max(0, 1 - options.from)
		return [
			...startPoint,
			...Array.makeBy(16, step => {
				const x = Number.increment(step) / 16
				return Tuple.make(options.at + span * x, options.from + remaining * x * (1 - k + k * x))
			})
		]
	}
	const finish = 0.94
	const ramp = Array.makeBy(24, step => {
		const x = Number.increment(step) / 24
		return Tuple.make(options.at + span * x, options.from + (finish - options.from) * x * (0.82 + 0.18 * x))
	})
	const scale = (span * 0.06 * 0.35) / ((finish - options.from) * 1.18)
	const tail = Array.unfold(scale * 0.125, t =>
		t < 600_000
			? Option.some(Tuple.make(Tuple.make(options.until + t, 1 - (1 - finish) / (1 + t / scale) ** 0.35), t * 1.32))
			: Option.none()
	)
	return [...startPoint, ...ramp, ...tail]
}

function samplePlan(points: readonly Point[], t: number) {
	const found = MutableRef.make(Option.none<number>())
	forRange(1, points.length, j => {
		if (Option.isSome(found.current)) return
		const prev = points[Number.decrement(j)]
		const curr = points[j]
		if (Predicate.isNotUndefined(prev) && Predicate.isNotUndefined(curr) && curr[0] >= t) {
			const frac = Number.max(0, (t - prev[0]) / Number.max(1e-6, curr[0] - prev[0]))
			found.current = Option.some(prev[1] + (curr[1] - prev[1]) * frac)
		}
	})
	return Option.getOrElse(found.current, () =>
		Option.match(Array.last(points), {onNone: Function.constant(0), onSome: p => p[1]})
	)
}

function incomingArc(u: number, dx: number, dy: number, arc: number, weight: number) {
	const t = Number.min(1, u / 0.735)
	const v = (1 - t) * (1 - t) * (1 + 1.6 * t)
	const s = Math.sin(Math.PI * t)
	return {s, t, v, x: dx * v + Math.sign(dx) * s * weight, y: dy * v + arc * s * (1 - t * 0.58)}
}

function animateCurveTrack(options: {
	readonly endValue: number
	readonly firstMs: number
	readonly points: readonly Point[]
	readonly start: number
	readonly stillArt: boolean
	readonly t0: number
	readonly track: CurveTrack
}) {
	if (options.start >= options.track.end || options.stillArt) {
		Option.map(options.track.animation, entry => {
			entry.anim.cancel()
		})
		options.track.el.style.setProperty('transform', 'none')
		options.track.el.style.setProperty(
			'opacity',
			options.track.temporary || (options.stillArt && options.start < options.track.delay && options.endValue < 1)
				? '0'
				: '1'
		)
		return Option.none<PauseableAnimation>()
	}
	const [, frameItems] = Array.mapAccum(
		[
			Tuple.make(options.t0, options.start),
			...Array.flatMap(options.points, (curr, j) => {
				const prev = options.points[Number.decrement(j)]
				if (j === 0 || Predicate.isUndefined(prev) || prev[1] >= options.track.end || curr[1] < options.track.delay) {
					return []
				}
				const inner = Array.filterMap(STEP_INDICES, k => {
					const p = options.track.delay + ((options.track.end - options.track.delay) * k) / 32
					return p > prev[1] && p <= curr[1]
						? Result.succeed(Tuple.make(prev[0] + ((curr[0] - prev[0]) * (p - prev[1])) / (curr[1] - prev[1]), p))
						: Result.failVoid
				})
				return curr[1] < options.track.end ? [...inner, curr] : inner
			})
		],
		-Infinity,
		(lastT, sample) => {
			if (sample[0] <= lastT) return Tuple.make(lastT, Option.none())
			const posed = options.track.pose(
				Number.clamp((sample[1] - options.track.delay) / (options.track.end - options.track.delay), {
					maximum: 1,
					minimum: 0
				})
			)
			return Tuple.make(sample[0], Option.some({opacity: posed.opacity, t: sample[0], transform: posed.transform}))
		}
	)
	const frames = Array.getSomes(frameItems)
	const lastFrame = Option.getOrUndefined(Array.last(frames))
	const trackDuration = Predicate.isNotUndefined(lastFrame) ? lastFrame.t - options.t0 : 0
	if (trackDuration <= 0) return options.track.animation
	const keys = Array.map(frames, frame => ({
		offset: (frame.t - options.t0) / trackDuration,
		opacity: frame.opacity,
		transform: frame.transform
	}))
	const next = options.track.el.animate(keys, {duration: trackDuration, fill: 'both'})
	next.startTime = options.firstMs + options.t0
	Option.map(options.track.animation, entry => {
		entry.anim.cancel()
	})
	return Option.some<PauseableAnimation>({anim: next, was: Option.none()})
}

function isSwordVisible(ownSword: Option.Option<HTMLElement>) {
	return Option.exists(ownSword, el =>
		Option.exists(Number.parse(getComputedStyle(el).opacity), opacity => opacity > 0.5)
	)
}

const checkGpuUnavailable = Effect.gen(function* () {
	const gpu = navigator.gpu
	if (Predicate.isUndefined(gpu)) return true
	const adapter = yield* Effect.option(
		Effect.tryPromise({
			catch: cause => new OpeningProbeError({cause}),
			try: () => gpu.requestAdapter({powerPreference: 'high-performance'})
		})
	)
	if (Option.isNone(adapter)) return true
	return Predicate.isNull(adapter.value) || !adapter.value.features.has('shader-f16')
})

function saveFaultCount(count: Option.Option<number>) {
	return Effect.ignore(
		Effect.try({
			catch: cause => new OpeningProbeError({cause}),
			try: () => {
				Option.match(count, {
					onNone: () => {
						sessionStorage.removeItem(FAULT_STORAGE_KEY)
					},
					onSome: value => {
						sessionStorage.setItem(FAULT_STORAGE_KEY, `${value}`)
					}
				})
			}
		}),
		{log: 'Debug', message: 'Could not update opening fault counter'}
	)
}

function animateBladeEntry(options: {
	readonly bladeEl: HTMLElement
	readonly currentAnim: Option.Option<Animation>
	readonly from: Option.Option<string>
	readonly heldTransform: string
	readonly kind: string
	readonly lies: Readonly<Record<string, string>>
	readonly ownSword: Option.Option<HTMLElement>
	readonly stillArt: boolean
}) {
	if (options.kind === 'none') {
		options.bladeEl.style.setProperty('opacity', '0')
		return options.currentAnim
	}
	const seen = Option.isNone(options.from) && isSwordVisible(options.ownSword)
	const initialTransform = seen ? options.heldTransform : 'translateY(-30%) rotate(30deg)'
	const startTransform = Option.isSome(options.from) ? getComputedStyle(options.bladeEl).transform : initialTransform
	const targetTransform = options.lies[options.kind] ?? options.lies['line'] ?? 'none'
	Option.map(options.currentAnim, anim => {
		anim.cancel()
	})
	options.bladeEl.style.setProperty('transform', targetTransform)
	options.bladeEl.style.setProperty('opacity', '1')
	if (options.stillArt) return Option.none<Animation>()
	return Option.some(
		options.bladeEl.animate(
			[
				{opacity: seen || Option.isSome(options.from) ? 1 : 0, transform: startTransform},
				{opacity: 1, transform: targetTransform}
			],
			{
				duration: options.kind === 'ours' ? 260 : 380,
				easing: options.kind === 'ours' ? 'cubic-bezier(.6,0,.9,.6)' : 'cubic-bezier(.45,.1,.7,1.25)'
			}
		)
	)
}

function animateBladeExit(options: {
	readonly bladeEl: HTMLElement
	readonly currentAnim: Option.Option<Animation>
	readonly heldTransform: string
	readonly ownSword: Option.Option<HTMLElement>
	readonly stillArt: boolean
}) {
	const lay: string = options.bladeEl.style.transform
	Option.map(options.currentAnim, anim => {
		anim.cancel()
	})
	options.bladeEl.style.setProperty('opacity', '0')
	if (options.stillArt) return Option.none<Animation>()
	return Option.some(
		options.bladeEl.animate(
			[
				{opacity: 1, transform: lay},
				{opacity: isSwordVisible(options.ownSword) ? 1 : 0, transform: options.heldTransform}
			],
			{duration: 240, easing: 'cubic-bezier(.3,.1,.3,1)'}
		)
	)
}

export const startOpening = Effect.fn('Stage.startOpening')(function* () {
	const cover = document.getElementById('cover')
	const scene = document.getElementById('actor')
	const amount = document.getElementById('amount')
	const brush = document.getElementById('brush')
	const torn = document.getElementById('torn')
	const restBox = document.getElementById('rest')
	const blade = document.getElementById('blade')
	if (
		Predicate.isNull(cover) ||
		Predicate.isNull(scene) ||
		Predicate.isNull(amount) ||
		Predicate.isNull(brush) ||
		Predicate.isNull(torn) ||
		Predicate.isNull(restBox) ||
		Predicate.isNull(blade)
	) {
		return {
			broken() {
				document.body.classList.add('failed')
			},
			fault() {
				document.body.classList.add('failed')
			},
			finish: Effect.void,
			halt: Function.constUndefined,
			progress: Function.constUndefined,
			recovering: Function.constUndefined,
			rest: Function.constUndefined,
			whole: Function.constUndefined
		} satisfies OpeningScreen
	}
	const amountEl = amount
	const bladeEl = blade
	const brushEl = brush
	const coverEl = cover
	const restBoxEl = restBox
	const sceneEl = scene
	const tornEl = torn
	const stillArt = matchMedia('(prefers-reduced-motion: reduce)').matches
	const runAsync = yield* FiberSet.makeRuntime()

	const faultCount = Option.getOrElse(
		yield* Effect.option(
			Effect.try({
				catch: cause => new OpeningProbeError({cause}),
				try: () => {
					const raw = sessionStorage.getItem(FAULT_STORAGE_KEY)
					if (Predicate.isNull(raw)) return 0
					return Option.match(Number.parse(raw), {
						onNone: Function.constant(0),
						onSome: n => Number.max(0, Math.floor(n))
					})
				}
			})
		),
		Function.constant(0)
	)

	const stripTracks: readonly CurveTrack[] = Array.filterMap(STRIPS, stripSpec => {
		const [name, delay, end, angle] = stripSpec
		const raw = PATHS[name]
		if (Predicate.isUndefined(raw) || !Array.isReadonlyArrayNonEmpty(raw)) return Result.failVoid
		const xs = Array.map(raw, p => p[0])
		const ys = Array.map(raw, p => p[1])
		const minX = Array.min(xs, Number.Order) - 16
		const minY = Array.min(ys, Number.Order) - 16
		const width = Array.max(xs, Number.Order) - minX + 16
		const height = Array.max(ys, Number.Order) - minY + 16
		const el = document.createElement('div')
		el.classList.add('run')
		const edges = Array.map(raw, (point, i) => {
			const prev = raw[Number.max(0, Number.decrement(i))] ?? point
			const next = raw[Number.min(Number.decrement(raw.length), Number.increment(i))] ?? point
			const u = next[0] - prev[0]
			const v = next[1] - prev[1]
			const k =
				(0.54 * point[2] * (0.39 + 0.72 * Math.abs(Math.sin(0.56 * i + angle)))) / Number.max(1, Math.hypot(u, v))
			return Tuple.make(
				`${Number.round(point[0] - minX + v * k, 0)},${Number.round(point[1] - minY - u * k, 0)}`,
				`${Number.round(point[0] - minX - v * k, 0)},${Number.round(point[1] - minY + u * k, 0)}`,
				`${Number.round(point[0] - minX + v * k * 0.64, 0)},${Number.round(point[1] - minY - u * k * 0.64, 0)}`
			)
		})
		const svg = document.createElementNS(SVG_NS, 'svg')
		svg.setAttribute('aria-hidden', 'true')
		svg.setAttribute('viewBox', `0 0 ${width} ${height}`)
		forRange(1, raw.length, i => {
			const prevEdge = edges[Number.decrement(i)]
			const currEdge = edges[i]
			if (Predicate.isUndefined(prevEdge) || Predicate.isUndefined(currEdge)) return
			const lit = Math.sin(i * 0.94 + angle)
			const baseFill = lit < -0.5 ? '#19151c' : '#262024'
			svg.append(
				makeSvgPath(
					`M${prevEdge[0]} ${currEdge[0]} ${currEdge[1]} ${prevEdge[1]}Z`,
					lit > 0.4 ? '#3c302c' : baseFill,
					Option.some({color: '#19161a', width: '.8'})
				)
			)
			if (lit > -0.08) {
				svg.append(
					makeSvgPath(
						`M${prevEdge[0]} ${currEdge[0]} ${currEdge[2]} ${prevEdge[2]}Z`,
						lit > 0.72 ? '#916342' : '#5a3b2e'
					)
				)
			}
		})
		el.append(svg)
		placeBox(el, {height, width, x: minX, y: minY})
		sceneEl.append(el)
		const root = raw[0]
		el.style.setProperty(
			'transform-origin',
			`${cssPct(((root[0] - minX) / width) * 100)} ${cssPct(((root[1] - minY) / height) * 100)}`
		)
		return Result.succeed<CurveTrack>({
			animation: Option.none(),
			delay,
			el,
			end,
			pose: u => {
				const v = 1 - u
				const lead = u < 0.8 ? u / 0.8 : 1
				const settle = 1 - lead ** 2 * (3 - 2 * lead)
				return {
					opacity: Number.min(1, u * 3.6),
					transform: `rotate(${angle * settle - angle * 0.13 * Math.sin(u * Math.PI * 2) * v}deg) scale(${1 - 0.62 * settle},${1 - 0.82 * settle})`
				}
			},
			temporary: false
		})
	})

	const tetherTracks: readonly CurveTrack[] = Array.filterMap(SPRITE_NAMES, name => {
		const box = SPRITES[name]
		const scoreRow = SCORE[name]
		if (Predicate.isUndefined(box) || Predicate.isUndefined(scoreRow)) return Result.failVoid
		const [delay, end, dx, dy, _angle, arc, weight] = scoreRow
		const tether = document.createElement('div')
		tether.classList.add('run')
		const svg = document.createElementNS(SVG_NS, 'svg')
		svg.setAttribute('viewBox', '0 0 200 60')
		svg.setAttribute('aria-hidden', 'true')
		svg.append(
			makeSvgPath('M0 30L23 24 52 6 76 9 111 37 148 45 183 23 200 30 157 54 123 52 73 18 54 19 32 31Z', '#211a20'),
			makeSvgPath('M0 30L27 22 56 5 77 9 49 14 35 25Z M112 37L149 45 185 23 167 43 138 48Z', '#392b28'),
			makeSvgPath('M28 22L57 5 71 8 52 9Z M138 44L148 45 172 31 152 48Z', '#664833')
		)
		tether.append(svg)
		placeBox(tether, {
			height: 60,
			width: 200,
			x: name === 'sword' ? HELD_X : box.x + box.width * 0.5,
			y: (name === 'sword' ? HELD_Y : box.y + box.height * 0.5) - 30
		})
		sceneEl.append(tether)
		tether.style.setProperty('transform-origin', '0 50%')
		return Result.succeed<CurveTrack>({
			animation: Option.none(),
			delay,
			el: tether,
			end,
			pose: u => {
				const moved = incomingArc(u, dx, dy, arc, weight)
				return {
					opacity: pipe(u * 7, Number.min((0.64 - u) * 6), Number.clamp({maximum: 1, minimum: 0})),
					transform: `rotate(${Math.atan2(moved.y, moved.x)}rad) scale(${Math.hypot(moved.x, moved.y) / 200},${1 - 0.53 * moved.t})`
				}
			},
			temporary: true
		})
	})

	const spriteTracks: readonly CurveTrack[] = Array.filterMap(SPRITE_NAMES, name => {
		const el = document.getElementById(`part-${name}`)
		const box = SPRITES[name]
		const scoreRow = SCORE[name]
		if (Predicate.isNull(el) || Predicate.isUndefined(box) || Predicate.isUndefined(scoreRow)) return Result.failVoid
		el.classList.add('run')
		placeBox(el, box)
		sceneEl.append(el)
		const [delay, end, dx, dy, angle, arc, weight] = scoreRow
		if (name === 'sword') {
			el.style.setProperty(
				'transform-origin',
				`${cssPct(((HELD_X - box.x) * 100) / box.width)} ${cssPct(((HELD_Y - box.y) * 100) / box.height)}`
			)
		}
		return Result.succeed<CurveTrack>({
			animation: Option.none(),
			delay,
			el,
			end,
			pose: u => {
				const moved = incomingArc(u, dx, dy, arc, weight)
				const z = Number.max(0, (u - 0.69) / 0.31)
				const bounce = Math.sin(z * 2.15 * Math.PI) * (1 - z) ** 2
				const py = moved.y + weight * 1.72 * bounce
				const turn = angle * moved.v - angle * 0.22 * moved.s - angle * 0.105 * bounce
				return {
					opacity: Number.min(1, u * 3.7),
					transform: `translate3d(${cssPct((moved.x * 100) / box.width)},${cssPct((py * 100) / box.height)},0) rotate(${turn}deg)`
				}
			},
			temporary: false
		})
	})

	for (const id of ['still', 'back', 'low', 'up', 'ink'] as const) {
		const el = document.getElementById(id)
		const box = REST_PLACES[id]
		if (Predicate.isNotNull(el) && Predicate.isNotUndefined(box)) placeBox(el, box)
	}
	bladeEl.style.setProperty('left', cssPct(50 + ((BLADE_BOX.x - 1109) * 100) / 2715))
	bladeEl.style.setProperty('top', cssPct((50 + ((BLADE_BOX.y - 1666) * 100) / 2715) / 0.635))
	bladeEl.style.setProperty('width', cssPct((BLADE_BOX.w * 100) / 2715))
	bladeEl.style.setProperty('height', cssPct((BLADE_BOX.h * 100) / 2715 / 0.635))

	const ownSword = Option.fromNullishOr(document.getElementById('part-sword'))
	const headLow = document.getElementById('low')
	const headBack = document.getElementById('back')
	const headUp = document.getElementById('up')
	const inkImg = Option.fromNullishOr(document.getElementById('ink'))
	const headEls: readonly HTMLElement[] = Array.filter([headLow, headBack, headUp], Predicate.isNotNull)

	const curves: readonly CurveTrack[] = [...stripTracks, ...tetherTracks, ...spriteTracks]
	sceneEl.append(brushEl, tornEl, restBoxEl)

	const clockService = yield* Clock.Clock
	const firstMs = MutableRef.make(Duration.toMillis(Duration.nanos(clockService.monotonicTimeNanosUnsafe())))
	const haltedAt = MutableRef.make(0)
	const stops = MutableHashSet.empty<string>()
	const currentPlan = MutableRef.make<readonly Point[]>(buildPlan({at: 0, final: false, from: 0, until: 1700}))
	const barAnimation = MutableRef.make(Option.none<PauseableAnimation>())
	const failed = MutableRef.make(false)
	const finished = MutableRef.make(false)
	const restState = MutableRef.make(Option.none<string>())
	const outage = MutableRef.make(Option.none<Fiber.Fiber<void>>())
	const headFiber = MutableRef.make(Option.none<Fiber.Fiber<void>>())
	const reloadFiber = MutableRef.make(Option.none<Fiber.Fiber<void>>())
	const bladeAnim = MutableRef.make(Option.none<Animation>())
	const retryAction = MutableRef.make(Option.none<() => void>())
	const heldTransform = `${bladeTransform(976 + 419 / 2, 1547 + 275 / 2, -90 - (Math.atan2(275, 419) * 180) / Math.PI)} scale(.85)`
	const bladeLies: Readonly<Record<string, string>> = {
		line: bladeTransform(1085, GROUND_Y - 20, 91),
		ours: bladeTransform(1452, GROUND_Y + 95 - 592 / 2, 187)
	}

	function nowMs() {
		return Duration.toMillis(Duration.nanos(clockService.monotonicTimeNanosUnsafe()))
	}

	function elapsedMs() {
		return (haltedAt.current > 0 ? haltedAt.current : nowMs()) - firstMs.current
	}

	function allAnimations() {
		return Array.getSomes([barAnimation.current, ...Array.map(curves, Struct.get('animation'))])
	}

	function halt(options: {readonly on: boolean; readonly why: string}) {
		const was = MutableHashSet.size(stops)
		if (options.on) MutableHashSet.add(stops, options.why)
		else MutableHashSet.remove(stops, options.why)
		const nowSize = MutableHashSet.size(stops)
		if (was === 0 && nowSize > 0) {
			haltedAt.current = nowMs()
			for (const entry of allAnimations()) {
				Option.map(Option.fromNullishOr(entry.anim.startTime), startTime => {
					if (Predicate.isNumber(startTime)) {
						entry.was = Option.some(startTime)
						entry.anim.pause()
					}
				})
			}
		} else if (was > 0 && nowSize === 0) {
			const gap = nowMs() - haltedAt.current
			firstMs.current += gap
			haltedAt.current = 0
			for (const entry of allAnimations()) {
				Option.map(entry.was, startTime => {
					entry.anim.startTime = startTime + gap
					entry.was = Option.none()
				})
			}
		}
	}

	function cancelFiber(ref: MutableRef.MutableRef<Option.Option<Fiber.Fiber<void>>>) {
		Option.map(ref.current, fiber => {
			runAsync(Fiber.interrupt(fiber))
		})
		MutableRef.set(ref, Option.none())
	}

	function face(id: Option.Option<string>) {
		for (const el of headEls) {
			el.classList.toggle('on', Option.contains(id, el.id))
		}
	}

	function lookAround() {
		cancelFiber(headFiber)
		if (stillArt) return
		const next = Predicate.isNotNull(headBack) && headBack.classList.contains('on') ? 'low' : 'back'
		headFiber.current = Option.some(
			Effect.sleep(Duration.millis(next === 'back' ? 2600 : 1500)).pipe(
				Effect.andThen(
					Effect.sync(() => {
						face(Option.some(next))
						lookAround()
					})
				),
				runAsync
			)
		)
	}

	function rest(kind: Option.Option<string>) {
		if (Option.contains(restState.current, 'none')) return
		if (Option.getOrUndefined(kind) === Option.getOrUndefined(restState.current)) return
		const from = restState.current
		restState.current = kind
		cancelFiber(headFiber)
		Option.match(kind, {
			onNone: () => {
				delete coverEl.dataset['rest']
				face(Option.none())
				bladeAnim.current = animateBladeExit({
					bladeEl,
					currentAnim: bladeAnim.current,
					heldTransform,
					ownSword,
					stillArt
				})
				if (!finished.current) halt({on: false, why: 'trouble'})
			},
			onSome: targetKind => {
				if (Option.isNone(from) && targetKind !== 'none') halt({on: true, why: 'trouble'})
				if (targetKind === 'none') {
					halt({on: true, why: 'trouble'})
					const inkEl = Option.getOrUndefined(inkImg)
					if (inkEl instanceof HTMLImageElement) {
						inkEl.addEventListener(
							'load',
							() => {
								inkEl.classList.add('here')
							},
							{once: true}
						)
						inkEl.addEventListener('error', () => {
							Effect.sleep('2 seconds').pipe(
								Effect.andThen(
									Effect.sync(() => {
										inkEl.setAttribute('src', `${restInkUrl}?${nowMs()}`)
									})
								),
								runAsync
							)
						})
						inkEl.setAttribute('src', restInkUrl)
					}
				}
				const pct = Number.clamp(samplePlan(currentPlan.current, elapsedMs()), {maximum: 0.985, minimum: 0.02}) * 100
				const polygonPoints = pipe(
					TORN_POLYGON,
					Array.map(pair => `${cssPct(pct + 1.6 + pair[1])} ${cssPct(pair[0])}`),
					Array.join(',')
				)
				tornEl.style.setProperty('clip-path', `polygon(${polygonPoints},100% 100%,100% 0)`)
				coverEl.dataset['rest'] = targetKind
				document.body.classList.add('on')
				document.body.classList.remove('failed')
				face(Option.some('low'))
				lookAround()
				bladeAnim.current = animateBladeEntry({
					bladeEl,
					currentAnim: bladeAnim.current,
					from,
					heldTransform,
					kind: targetKind,
					lies: bladeLies,
					ownSword,
					stillArt
				})
			}
		})
	}

	function broken() {
		rest(Option.some('ours'))
		runAsync(saveFaultCount(Option.some(Number.increment(faultCount))))
		retryAction.current = Option.some(() => {
			location.reload()
		})
		cancelFiber(reloadFiber)
		reloadFiber.current = Option.some(
			Effect.sleep(Duration.millis(Number.min(60_000, 5000 * 2 ** faultCount))).pipe(
				Effect.andThen(
					Effect.sync(() => {
						location.reload()
					})
				),
				runAsync
			)
		)
	}

	function whole() {
		cancelFiber(reloadFiber)
		retryAction.current = Option.none()
		runAsync(saveFaultCount(Option.none()))
		rest(Option.none())
	}

	function fault(reason: string) {
		if (failed.current || finished.current) return
		failed.current = true
		if (Option.isSome(String.match(reason, GPU_RE))) {
			rest(Option.some('none'))
			return
		}
		runAsync(
			Effect.map(checkGpuUnavailable, unavailable => {
				if (unavailable) rest(Option.some('none'))
				else broken()
			})
		)
	}

	function animate(points: readonly Point[]) {
		if (failed.current) return
		const firstPoint = points[0]
		const lastPoint = Option.getOrUndefined(Array.last(points))
		if (Predicate.isUndefined(firstPoint) || Predicate.isUndefined(lastPoint)) return
		const t0 = firstPoint[0]
		const start = firstPoint[1]
		const endValue = lastPoint[1]
		const duration = Number.max(1, lastPoint[0] - t0)
		currentPlan.current = points

		for (const track of curves) {
			track.animation = animateCurveTrack({endValue, firstMs: firstMs.current, points, start, stillArt, t0, track})
		}

		const keys = Array.map(points, point => ({
			offset: (point[0] - t0) / duration,
			transform: `translate3d(${cssPct(Number.decrement(point[1]) * 100)},0,0)`
		}))
		const next = amountEl.animate(keys, {duration, fill: 'both'})
		next.startTime = firstMs.current + t0
		Option.map(barAnimation.current, entry => {
			entry.anim.cancel()
		})
		barAnimation.current = Option.some({anim: next, was: Option.none()})
	}

	animate(currentPlan.current)
	if (document.hidden) halt({on: true, why: 'hidden'})
	if (faultCount > 0) {
		rest(Option.some('ours'))
		halt({on: false, why: 'trouble'})
	}

	document.addEventListener('visibilitychange', () => {
		if (!finished.current) halt({on: document.hidden, why: 'hidden'})
	})
	addEventListener('trouble', event => {
		if (finished.current || !(event instanceof CustomEvent)) return
		if (event.detail === 'server') rest(Option.some('ours'))
		else if (event.detail === 'line') rest(Option.some('line'))
		else if (Predicate.isNull(event.detail)) rest(Option.none())
	})
	coverEl.addEventListener('pointerdown', () => {
		if (Option.isNone(restState.current) || Option.contains(restState.current, 'none')) return
		cancelFiber(headFiber)
		face(Option.some('up'))
		headFiber.current = Option.some(
			Effect.sleep('1100 millis').pipe(
				Effect.andThen(
					Effect.sync(() => {
						face(Option.some('low'))
						lookAround()
					})
				),
				runAsync
			)
		)
		dispatchEvent(new Event('again'))
		Option.map(retryAction.current, fn => {
			fn()
		})
	})

	yield* checkGpuUnavailable.pipe(
		Effect.map(unavailable => {
			if (unavailable) fault('WebGPU unavailable')
		}),
		Effect.forkChild
	)

	return {
		broken,
		fault,
		finish: Effect.gen(function* () {
			if (failed.current || finished.current) return
			for (const why of Array.fromIterable(stops)) halt({on: false, why})
			whole()
			finished.current = true
			const t = elapsedMs()
			const from = samplePlan(currentPlan.current, t)
			animate(
				buildPlan({
					at: t,
					final: true,
					from,
					until: t + Number.clamp(((1 - from) * t) / Number.max(0.05, from), {maximum: 150, minimum: 30})
				})
			)
			const currentAnim = Option.getOrUndefined(barAnimation.current)
			if (Predicate.isNotUndefined(currentAnim)) {
				yield* Effect.ignore(
					Effect.promise(() => currentAnim.anim.finished),
					{log: 'Debug', message: 'Opening bar animation cancelled'}
				)
			}
			if (MutableRef.get(failed)) return
			brushEl.setAttribute('aria-valuenow', '100')
			coverEl.className = 'clear'
			if (!stillArt) yield* Effect.sleep('300 millis')
			coverEl.className = 'done'
		}),
		halt,
		progress(ratio: number) {
			if (failed.current || finished.current || MutableHashSet.size(stops) > 0) return
			const clamped = Number.clamp(ratio, {maximum: 0.92, minimum: 0})
			const t = elapsedMs()
			const from = Number.max(samplePlan(currentPlan.current, t), clamped)
			brushEl.setAttribute('aria-valuenow', `${Math.floor(from * 100)}`)
			if (from > 0.9) return
			animate(buildPlan({at: t, final: false, from, until: t + Number.max(140, (1 - from) * 900)}))
		},
		recovering(state: {readonly full: boolean; readonly line: boolean; readonly lost: boolean}) {
			if (state.full) {
				cancelFiber(outage)
				coverEl.className = 'paused'
				rest(Option.some('full'))
				return
			}
			if (Option.contains(restState.current, 'full')) {
				rest(Option.none())
				coverEl.className = finished.current ? 'done' : ''
			}
			if (!state.lost) {
				if (Option.isNone(outage.current)) return
				cancelFiber(outage)
				rest(Option.none())
				coverEl.className = 'done'
				return
			}
			if (Option.isSome(outage.current)) return
			outage.current = Option.some(
				Effect.sleep(state.line ? '350 millis' : '1 second').pipe(
					Effect.andThen(
						Effect.sync(() => {
							coverEl.className = 'paused'
							rest(Option.some(state.line ? 'line' : 'ours'))
						})
					),
					runAsync
				)
			)
		},

		rest,
		whole
	} satisfies OpeningScreen
})
