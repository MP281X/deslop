// Build 66 opening choreography and brushstroke progress bar (lab/kept/69-opening/index.html).
// Paints the hero assembly immediately over the dark backdrop and gives way to the 3D scene without a jump.
import {
	Array,
	Clock,
	Duration,
	Effect,
	Function,
	MutableRef,
	Number,
	Option,
	Predicate,
	Result,
	Schema,
	String,
	Tuple,
	pipe
} from 'effect'

import {forRange} from '#rules/math.ts'

const PATHS: Readonly<Record<string, readonly (readonly [number, number, number])[]>> = {
	armL: [
		[1113, 1513, 6],
		[1103, 1515, 10],
		[1093, 1517, 14],
		[1083, 1520, 14],
		[1074, 1525, 14],
		[1068, 1538, 14],
		[1067, 1550, 14],
		[1067, 1563, 14],
		[1070, 1575, 14],
		[1077, 1586, 14],
		[1089, 1589, 14],
		[1101, 1589, 14],
		[1114, 1593, 14],
		[1127, 1600, 14],
		[1138, 1607, 10],
		[1150, 1614, 6]
	],
	armR: [
		[1146, 1536, 6],
		[1139, 1541, 10],
		[1132, 1546, 14],
		[1125, 1552, 14],
		[1120, 1561, 14],
		[1129, 1571, 14],
		[1140, 1577, 14],
		[1151, 1581, 14],
		[1163, 1585, 14],
		[1176, 1588, 14],
		[1192, 1589, 14],
		[1209, 1588, 14],
		[1223, 1587, 14],
		[1231, 1584, 14],
		[1237, 1581, 10],
		[1242, 1579, 6]
	],
	legL: [
		[1114, 1704, 7],
		[1129, 1706, 11],
		[1144, 1708, 14],
		[1158, 1711, 15],
		[1171, 1716, 15],
		[1183, 1721, 15],
		[1188, 1736, 15],
		[1179, 1753, 15],
		[1169, 1767, 15],
		[1158, 1782, 15],
		[1147, 1796, 15],
		[1143, 1812, 15],
		[1157, 1810, 15],
		[1171, 1812, 14],
		[1183, 1823, 11],
		[1195, 1835, 7]
	],
	legR: [
		[1086, 1732, 7],
		[1085, 1752, 11],
		[1084, 1772, 14],
		[1086, 1794, 15],
		[1093, 1816, 15],
		[1103, 1837, 15],
		[1110, 1860, 15],
		[1091, 1856, 15],
		[1071, 1843, 15],
		[1052, 1829, 15],
		[1032, 1816, 15],
		[1020, 1821, 15],
		[1030, 1842, 15],
		[1035, 1864, 14],
		[1024, 1885, 11],
		[1011, 1904, 7]
	],
	neck: [
		[1142, 1425, 7],
		[1148, 1462, 11],
		[1136, 1500, 15],
		[1136, 1492, 15],
		[1115, 1465, 15],
		[1081, 1442, 15],
		[1044, 1434, 15],
		[1007, 1424, 15],
		[971, 1403, 15],
		[932, 1400, 15],
		[901, 1428, 15],
		[865, 1441, 15],
		[829, 1427, 15],
		[791, 1419, 15],
		[749, 1424, 11],
		[708, 1430, 7]
	],
	tailA: [
		[1086, 1500, 6],
		[1063, 1492, 13],
		[1040, 1489, 16],
		[1016, 1494, 16],
		[994, 1499, 15],
		[971, 1502, 15],
		[950, 1500, 14],
		[930, 1495, 14],
		[910, 1489, 13],
		[888, 1480, 12],
		[866, 1469, 11],
		[844, 1461, 9],
		[820, 1461, 8],
		[796, 1466, 6],
		[773, 1472, 4],
		[750, 1479, 2]
	],
	tailB: [
		[1108, 1540, 5],
		[1129, 1576, 13],
		[1093, 1596, 15],
		[1049, 1594, 15],
		[1039, 1590, 15],
		[1079, 1605, 14],
		[1123, 1628, 14],
		[1137, 1644, 13],
		[1101, 1645, 12],
		[1044, 1643, 11],
		[993, 1668, 10],
		[944, 1694, 9],
		[886, 1700, 7],
		[829, 1685, 6],
		[772, 1689, 4],
		[718, 1712, 2]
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

const SPRITE_NAMES: readonly OpeningPart[] = ['boots', 'belt', 'mantle', 'mask', 'hood', 'sword', 'gauntlets']

const SPRITES: Readonly<
	Record<OpeningPart, {readonly height: number; readonly width: number; readonly x: number; readonly y: number}>
> = {
	belt: {height: 190, width: 317, x: 869, y: 1624},
	boots: {height: 243, width: 381, x: 918, y: 1773},
	gauntlets: {height: 148, width: 183, x: 1102, y: 1518},
	hood: {height: 156, width: 279, x: 954, y: 1334},
	mantle: {height: 117, width: 227, x: 960, y: 1470},
	mask: {height: 129, width: 66, x: 1167, y: 1384},
	sword: {height: 568, width: 273, x: 1165, y: 1148}
}

// Incoming offsets in original (3x) camera pixels: [delay, end, dx, dy, angle, arc, weight].
const SCORE: Readonly<Record<OpeningPart, readonly [number, number, number, number, number, number, number]>> = {
	belt: [0.115, 0.342, -183, -58, -22, -68, 14],
	boots: [0.003, 0.193, -63, -119, -9, 45, 9],
	gauntlets: [0.253, 0.489, 119, -75, 29, -59, 9],
	hood: [0.487, 0.743, -175, -114, -14, -71, 17],
	mantle: [0.372, 0.602, -145, -106, 19, -35, 12],
	mask: [0.53, 0.797, 112, -46, 20, -40, 6],
	sword: [0.666, 0.935, -34, -187, 28, -23, 12]
}

const GPU_RE = /WebGPU|adapter|unavailable/iu
const NET_RE = /fetch|network|offline|load failed|import/iu
const SVG_NS = 'http://www.w3.org/2000/svg'
const STEP_INDICES: readonly number[] = Array.range(0, 32)

type OpeningPart = typeof OpeningPart.Type
const OpeningPart = Schema.Literals(['belt', 'boots', 'gauntlets', 'hood', 'mantle', 'mask', 'sword'])

type Point = readonly [number, number]

type CurveTrack = {
	animation: Option.Option<Animation>
	readonly delay: number
	readonly el: HTMLElement
	readonly end: number
	readonly pose: (u: number) => {readonly opacity: number; readonly transform: string}
	readonly temporary: boolean
}

export type OpeningScreen = {
	readonly fault: (reason: string) => void
	readonly finish: Effect.Effect<void>
	readonly progress: (ratio: number) => void
}

function cssPct(value: number) {
	return Array.join([`${value}`, '%'], '')
}

function positionLayer(
	scene: HTMLElement,
	el: HTMLElement,
	box: {readonly height: number; readonly width: number; readonly x: number; readonly y: number}
) {
	el.style.setProperty('left', cssPct(50 + ((box.x - 1109) * 100) / 2715))
	el.style.setProperty('top', cssPct(50 + ((box.y - 1666) * 100) / 2715))
	el.style.setProperty('width', cssPct((box.width * 100) / 2715))
	el.style.setProperty('height', cssPct((box.height * 100) / 2715))
	scene.append(el)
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
		Option.map(options.track.animation, anim => {
			anim.cancel()
		})
		options.track.el.style.setProperty('transform', 'none')
		options.track.el.style.setProperty(
			'opacity',
			options.track.temporary || (options.stillArt && options.start < options.track.delay && options.endValue < 1)
				? '0'
				: '1'
		)
		return Option.none<Animation>()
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
	Option.map(options.track.animation, anim => {
		anim.cancel()
	})
	return Option.some(next)
}

export const startOpening = Effect.fn('Stage.startOpening')(function* () {
	const cover = document.getElementById('cover')
	const scene = document.getElementById('actor')
	const amount = document.getElementById('amount')
	const brush = document.getElementById('brush')
	if (Predicate.isNull(cover) || Predicate.isNull(scene) || Predicate.isNull(amount) || Predicate.isNull(brush)) {
		return {
			fault() {
				document.body.classList.add('failed')
			},
			finish: Effect.void,
			progress: Function.constUndefined
		} satisfies OpeningScreen
	}
	const amountEl = amount
	const brushEl = brush
	const coverEl = cover
	const sceneEl = scene
	const stillArt = matchMedia('(prefers-reduced-motion: reduce)').matches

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
		positionLayer(sceneEl, el, {height, width, x: minX, y: minY})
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

	const tetherTracks: readonly CurveTrack[] = Array.map(SPRITE_NAMES, name => {
		const box = SPRITES[name]
		const [delay, end, dx, dy, _angle, arc, weight] = SCORE[name]
		const tether = document.createElement('div')
		const svg = document.createElementNS(SVG_NS, 'svg')
		svg.setAttribute('viewBox', '0 0 200 60')
		svg.setAttribute('aria-hidden', 'true')
		svg.append(
			makeSvgPath('M0 30L23 24 52 6 76 9 111 37 148 45 183 23 200 30 157 54 123 52 73 18 54 19 32 31Z', '#211a20'),
			makeSvgPath('M0 30L27 22 56 5 77 9 49 14 35 25Z M112 37L149 45 185 23 167 43 138 48Z', '#392b28'),
			makeSvgPath('M28 22L57 5 71 8 52 9Z M138 44L148 45 172 31 152 48Z', '#664833')
		)
		tether.append(svg)
		positionLayer(sceneEl, tether, {
			height: 60,
			width: 200,
			x: box.x + box.width * (name === 'sword' ? 0.21 : 0.5),
			y: box.y + box.height * (name === 'sword' ? 0.81 : 0.5) - 30
		})
		tether.style.setProperty('transform-origin', '0 50%')
		return {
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
		}
	})

	const spriteTracks: readonly CurveTrack[] = Array.filterMap(SPRITE_NAMES, name => {
		const el = document.getElementById(`part-${name}`)
		if (Predicate.isNull(el)) return Result.failVoid
		const box = SPRITES[name]
		positionLayer(sceneEl, el, box)
		const [delay, end, dx, dy, angle, arc, weight] = SCORE[name]
		if (name === 'sword') el.style.setProperty('transform-origin', '21% 81%')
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

	const curves: readonly CurveTrack[] = [...stripTracks, ...tetherTracks, ...spriteTracks]
	sceneEl.append(brushEl)

	const clockService = yield* Clock.Clock
	const firstMs = Duration.toMillis(Duration.nanos(clockService.monotonicTimeNanosUnsafe()))
	const currentPlan = MutableRef.make<readonly Point[]>(buildPlan({at: 0, final: false, from: 0, until: 2400}))
	const barAnimation = MutableRef.make(Option.none<Animation>())
	const failed = MutableRef.make(false)
	const finished = MutableRef.make(false)

	function elapsedMs() {
		return Duration.toMillis(Duration.nanos(clockService.monotonicTimeNanosUnsafe())) - firstMs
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
			track.animation = animateCurveTrack({endValue, firstMs, points, start, stillArt, t0, track})
		}

		const keys = Array.map(points, point => ({
			offset: (point[0] - t0) / duration,
			transform: `translate3d(${cssPct(Number.decrement(point[1]) * 100)},0,0)`
		}))
		const next = amountEl.animate(keys, {duration, fill: 'both'})
		next.startTime = firstMs + t0
		Option.map(barAnimation.current, anim => {
			anim.cancel()
		})
		barAnimation.current = Option.some(next)
	}

	animate(currentPlan.current)

	return {
		fault(reason: string) {
			if (failed.current) return
			failed.current = true
			Option.map(barAnimation.current, anim => {
				anim.cancel()
			})
			coverEl.className = 'error'
			const title = document.querySelector('#problem strong')
			const body = document.querySelector('#problem span')
			const gpu = Option.isSome(String.match(reason, GPU_RE))
			const connection = Option.isSome(String.match(reason, NET_RE))
			const fallbackTitle = connection ? 'Could not load the world' : 'The world did not load'
			const fallbackBody = connection ? 'Check your connection and reload.' : 'Reload to start again.'
			if (Predicate.isNotNull(title)) title.textContent = gpu ? 'WebGPU unavailable' : fallbackTitle
			if (Predicate.isNotNull(body)) {
				body.textContent = gpu ? 'Open in a browser with WebGPU enabled.' : fallbackBody
			}
			document.body.classList.add('on')
			document.body.classList.remove('failed')
		},
		finish: Effect.gen(function* () {
			if (failed.current || finished.current) return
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
					Effect.promise(() => currentAnim.finished),
					{log: 'Debug', message: 'Opening bar animation cancelled'}
				)
			}
			if (MutableRef.get(failed)) return
			brushEl.setAttribute('aria-valuenow', '100')
			coverEl.className = 'clear'
			if (!stillArt) yield* Effect.sleep('300 millis')
			coverEl.className = 'done'
		}),
		progress(ratio: number) {
			if (failed.current || finished.current) return
			const clamped = Number.clamp(ratio, {maximum: 0.92, minimum: 0})
			const t = elapsedMs()
			const from = Number.max(samplePlan(currentPlan.current, t), clamped)
			brushEl.setAttribute('aria-valuenow', `${Math.floor(from * 100)}`)
			if (from > 0.9) return
			animate(buildPlan({at: t, final: false, from, until: t + Number.max(140, (1 - from) * 900)}))
		}
	} satisfies OpeningScreen
})
