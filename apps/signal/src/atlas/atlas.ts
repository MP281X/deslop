import {Array, Effect, Function, MutableHashMap, Number, Option, Predicate, Record, Tuple, pipe} from 'effect'

import {View} from './navigation.ts'
import {SEAL_HALF, SEAL_SIZE, exploredSeals, layoutSeals, makeSealStamps, pickClearedSeal} from './seals.ts'
import type {PlacedSeal, SealStamps} from './seals.ts'
import {Trail, address} from './trail.ts'
import type {Request, Footprint} from './trail.ts'

import {dyesOf} from '#figure/dyes.ts'
import type {Standing} from '#hands/subject.ts'
import type {Roster} from '#lobby/client.ts'
import {makeButton} from '#menu/controls.ts'
import {INK, RED, TEAL, WHITE} from '#menu/ink.ts'
import {canvasOf} from '#menu/pen.ts'
import {hand} from '#menu/settings.ts'
import type {Country} from '#rules/country.ts'
import {clamp, forRange, smaller, larger} from '#rules/math.ts'
import {FIELD} from '#rules/watershed.ts'
import {FRIENDS} from '#rules/wire.ts'
import {Workshop} from '#stretch/workshop.ts'

const SEPIA = '#463329'

function tool(label: string, act: () => void) {
	const button = makeButton(label, act)
	const pen = canvasOf(48, 48)
	pen.band(
		[
			{x: 5, y: 7},
			{x: 41, y: 4}
		],
		[
			{x: 6, y: 42},
			{x: 43, y: 43}
		],
		WHITE
	)
	pen.line([7, 40, 41, 41, 40, 10], 5.2, '#c9945347')
	pen.line([5, 7, 41, 4, 43, 43, 6, 42, 5, 7], 2.3, SEPIA)
	pen.line([3, 10, 4, 44, 44, 45], 1.2, SEPIA, 0.13)
	button.append(pen.g.canvas)
	return {button, pen}
}

function resolution(unit: number) {
	if (unit < 1.6) return 1
	return unit < 3 ? 3 : 6
}
function span(scale: number) {
	if (scale < 1.2) return 100
	if (scale < 3) return 40
	return scale < 6 ? 20 : 10
}
// Keep bearings on their edge, clear of the compass, ruler and controls.
// A group beyond the horizon fans out without changing any heading.
function margin(x: number, z: number, used: readonly Footprint[]) {
	const side = Math.abs(x) >= innerWidth / 2 - 25
	const limit = side ? innerHeight / 2 : innerWidth / 2
	const low = -limit + (side ? 100 : 80)
	const high = limit - (side ? 76 : 78)
	const origin = side ? z : x
	for (const n of Array.range(0, used.length * 2)) {
		const offset = Math.ceil(n / 2) * (n % 2 === 0 ? 22 : -22)
		const along = clamp(origin, low, high) + offset
		const spot = side ? {x, z: along} : {x: along, z}
		if (
			Number.between(along, {maximum: high, minimum: low}) &&
			!Array.some(used, other => Math.hypot(spot.x - other.x, spot.z - other.z) < 21)
		) {
			return spot
		}
	}
	return {x, z}
}

type Tile = {readonly bitmap: ImageBitmap; readonly count: number; frame: number}

export class Atlas {
	private readonly paper = document.createElement('div')
	private readonly surface = canvasOf(1, 1).g
	private readonly view = new View(
		this.surface.canvas,
		() => {
			this.dirty = true
		},
		(x, y) => {
			this.tap(x, y)
		},
		(x, y) => {
			this.hover(x, y)
		}
	)
	private readonly ruler = canvasOf(170, 38)
	private readonly trail: Trail
	private readonly tiles = MutableHashMap.empty<string, Tile>()
	private readonly placed = Array.empty<Footprint>()
	private readonly margins = Array.empty<Footprint>()
	private readonly pins = Array.makeBy(Number.increment(FRIENDS), () => canvasOf(40, 40))
	private readonly stamps: SealStamps = makeSealStamps()
	private readonly calm = matchMedia('(prefers-reduced-motion: reduce)')
	private readonly country: Option.Option<Country>
	private readonly parcel: ArrayBuffer
	private readonly run: (effect: Effect.Effect<void>) => void
	private readonly workshop = new Workshop(fails => {
		const worker = new Worker(new URL('worker.ts', import.meta.url), {type: 'module'})
		worker.addEventListener('message', (event: MessageEvent<ImageBitmap>) => {
			this.receive(event.data)
		})
		for (const name of ['error', 'messageerror'] as const) {
			worker.addEventListener(name, () => {
				fails(performance.now())
			})
		}
		// oxlint-disable-next-line unicorn/require-post-message-target-origin -- Dedicated worker, not a window.
		worker.postMessage(this.parcel)
		return worker
	})
	// The one page being painted.
	private asked = Option.none<Request>()
	private frame = 0
	private dirty = true
	private revision = 0
	private sealCount = 0
	private shownSeals: readonly PlacedSeal[] = []
	private hoveredKey = Option.none<number>()
	private travelling = Option.none<{readonly key: number; readonly started: number}>()
	private rejected = Option.none<{readonly key: number; readonly until: number}>()
	private here: Footprint = {x: 0, z: 0}
	private paintedHere: Footprint = {x: Infinity, z: Infinity}
	private locked = false
	private readonly roster: () => Option.Option<Roster>
	private readonly resume: () => void
	private readonly sign = tool('Atlas', () => this.toggle())

	constructor(
		resume: () => void,
		parcel: ArrayBuffer,
		signal: AbortSignal,
		roster: () => Option.Option<Roster>,
		country: Option.Option<Country> = Option.none(),
		run: (effect: Effect.Effect<void>) => void = Function.constVoid
	) {
		this.country = country
		this.roster = roster
		this.resume = resume
		this.parcel = parcel
		this.run = run
		this.trail = new Trail(signal)
		const close = tool('Close atlas', () => this.toggle())
		close.pen.line([13, 35, 34, 12], 7, '#ec684452')
		close.pen.line([15, 14, 34, 33], 3.2, SEPIA)
		close.pen.line([14, 34, 33, 13], 3, RED)
		const centre = tool('Recenter', () => this.center())
		centre.pen.line([24, 9, 38, 24, 24, 38, 10, 24, 24, 9], 2, SEPIA)
		centre.pen.line([16, 29, 24, 19, 31, 28], 5, '#d0643959')
		centre.pen.line([18, 30, 24, 17, 30, 30, 24, 27, 18, 30], 2.6, RED)
		centre.button.id = 'atlas-centre'
		this.sign.pen.line([12, 28, 21, 21, 27, 25, 36, 19], 7, '#3787765c')
		this.sign.pen.line([11, 16, 19, 12, 29, 16, 36, 12, 37, 32, 29, 36, 19, 32, 11, 36, 11, 16], 2)
		this.sign.pen.line([19, 12, 19, 32], 1.3)
		this.sign.pen.line([29, 16, 29, 36], 1.3)
		this.sign.pen.line([12, 28, 21, 21, 27, 25, 36, 19], 2, TEAL)
		this.sign.pen.line([23, 19, 27, 23], 2, RED)
		this.sign.pen.line([23, 23, 27, 19], 2, RED)
		this.sign.button.id = 'atlas-sign'
		this.sign.button.hidden = true
		this.paper.id = 'atlas'
		this.paper.hidden = true
		const north = canvasOf(54, 76)
		north.write('N', 22, 1, {colour: SEPIA, unit: 2, width: 1.2})
		forRange(0, 32, tick => {
			const angle = (tick * Math.PI) / 16
			const x = Math.sin(angle)
			const y = Math.cos(angle)
			const radius = tick % 4 === 0 ? 14 : 18
			north.line([27 + x * radius, 46 + y * radius, 27 + x * 22, 46 + y * 22], 1.1, SEPIA)
			north.line(
				[27 + x * 19, 46 + y * 19, 27 + Math.sin(angle + 0.2) * 19, 46 + Math.cos(angle + 0.2) * 19],
				0.9,
				SEPIA
			)
		})
		north.line([26, 22, 28, 68], 7, '#cd653859')
		north.line([27, 22, 32, 41, 46, 46, 32, 50, 27, 68, 22, 51, 8, 46, 22, 42, 27, 22], 1.6)
		north.line([27, 22, 27, 67], 1.6, SEPIA)
		north.line([8, 46, 46, 46], 1.1, SEPIA)
		north.line([23, 49, 26, 61], 3, SEPIA)
		north.band(
			[
				{x: 27, y: 22},
				{x: 32, y: 43}
			],
			[
				{x: 27, y: 47},
				{x: 32, y: 44}
			],
			RED
		)
		north.g.canvas.id = 'atlas-north'
		this.ruler.g.canvas.id = 'atlas-distance'
		this.paper.append(
			this.surface.canvas,
			...Array.map(this.pins, pin => pin.g.canvas),
			north.g.canvas,
			this.ruler.g.canvas,
			close.button,
			centre.button
		)
		document.body.append(this.sign.button, this.paper)
		addEventListener(
			'keydown',
			event => {
				if (event.altKey || event.metaKey || event.ctrlKey) return
				if (!hand.atlas && this.sign.button.hidden === true) return
				if (event.code !== 'KeyM' && !(hand.atlas && event.code === 'Escape')) return
				event.preventDefault()
				event.stopImmediatePropagation()
				if (!event.repeat) this.toggle()
			},
			{capture: true, signal}
		)
		signal.addEventListener('abort', () => {
			hand.atlas = false
			this.paper.remove()
			this.sign.button.remove()
			this.workshop.close()
			for (const tile of MutableHashMap.values(this.tiles)) tile.bitmap.close()
		})
	}
	private center() {
		this.view.stop()
		this.view.x = this.here.x
		this.view.z = this.here.z
		this.dirty = true
	}
	private toggle() {
		if (!hand.atlas && hand.open) return
		hand.atlas = !hand.atlas
		this.paper.hidden = !hand.atlas
		if (!hand.atlas) {
			this.hoveredKey = Option.none()
			this.travelling = Option.none()
			this.rejected = Option.none()
			this.surface.canvas.style.cursor = ''
			if (this.locked) this.resume()
			return
		}
		this.locked = document.pointerLockElement instanceof Element
		if (this.locked) document.exitPointerLock()
		this.center()
		this.view.scale = smaller(8, smaller(innerWidth, innerHeight) / 92)
		this.dirty = true
	}
	private hover(clientX: number, clientY: number) {
		if (!hand.atlas || Option.isSome(this.travelling)) return
		const hit = Option.map(
			pickClearedSeal(this.shownSeals, clientX - innerWidth / 2, clientY - innerHeight / 2),
			seal => seal.key
		)
		if (Option.getOrUndefined(hit) === Option.getOrUndefined(this.hoveredKey)) return
		this.hoveredKey = hit
		this.surface.canvas.style.cursor = Option.isSome(hit) ? 'pointer' : ''
		this.dirty = true
	}
	private tap(clientX: number, clientY: number) {
		if (!hand.atlas || Option.isSome(this.travelling)) return
		const picked = Option.getOrUndefined(
			pickClearedSeal(this.shownSeals, clientX - innerWidth / 2, clientY - innerHeight / 2)
		)
		const roster = Option.getOrUndefined(this.roster())
		if (Predicate.isUndefined(picked) || Predicate.isUndefined(roster)) return
		const key: number = picked.key
		this.hoveredKey = Option.none()
		this.rejected = Option.none()
		this.travelling = Option.some({key, started: performance.now()})
		this.surface.canvas.style.cursor = ''
		this.dirty = true
		this.run(
			Effect.map(roster.travel(key), result => {
				if (!Option.exists(this.travelling, active => active.key === key)) return
				this.travelling = Option.none()
				if (result === 'arrived') {
					if (hand.atlas) this.toggle()
					return
				}
				this.rejected = Option.some({key, until: performance.now() + 850})
				this.dirty = true
			})
		)
	}
	private leader(seal: PlacedSeal, cx: number, cy: number) {
		const g: CanvasRenderingContext2D = this.surface
		// Anchor dot & delicate leader stroke so overlapping player arrows never hide the true site.
		g.save()
		g.beginPath()
		g.setLineDash([3, 3])
		g.moveTo(cx + seal.ax, cy + seal.ay)
		g.lineTo(cx + seal.vx, cy + seal.vy)
		g.strokeStyle = WHITE
		g.lineWidth = 3.2
		g.stroke()
		g.strokeStyle = SEPIA
		g.lineWidth = 1.4
		g.stroke()
		g.setLineDash([])
		g.beginPath()
		g.arc(cx + seal.ax, cy + seal.ay, 4.2, 0, Math.PI * 2)
		g.fillStyle = WHITE
		// oxlint-disable-next-line @deslop/lint/no-native-method-call -- Canvas path fill.
		g.fill()
		g.beginPath()
		g.arc(cx + seal.ax, cy + seal.ay, 2.5, 0, Math.PI * 2)
		g.fillStyle = seal.cleared ? RED : SEPIA
		// oxlint-disable-next-line @deslop/lint/no-native-method-call -- Canvas path fill.
		g.fill()
		g.restore()
	}
	private travelMark(seal: PlacedSeal, left: number, top: number, now: number) {
		const g: CanvasRenderingContext2D = this.surface
		const travelling = Option.getOrUndefined(this.travelling)
		const isTravelling = travelling?.key === seal.key
		if (seal.cleared && (isTravelling || Option.contains(this.hoveredKey, seal.key))) {
			g.drawImage(this.stamps.active, left, top, SEAL_SIZE, SEAL_SIZE)
		}
		if (travelling?.key === seal.key && !this.calm.matches) {
			const phase = ((now - travelling.started) % 700) / 700
			g.save()
			g.beginPath()
			g.arc(left + SEAL_HALF, top + SEAL_HALF, 16 + phase * 14, 0, Math.PI * 2)
			g.strokeStyle = RED
			g.globalAlpha = (1 - phase) * 0.72
			g.lineWidth = 2.2
			g.stroke()
			g.restore()
		}
		if (Option.exists(this.rejected, fail => fail.key === seal.key && now < fail.until)) {
			g.drawImage(this.stamps.rejected, left, top, SEAL_SIZE, SEAL_SIZE)
		}
	}
	private paintSeals(ratio: number) {
		const country = Option.getOrUndefined(this.country)
		if (Predicate.isUndefined(country)) {
			this.shownSeals = []
			return
		}
		const g = this.surface
		const cleared = Option.getOrUndefined(this.roster())?.seals() ?? []
		const viewport = {height: innerHeight, width: innerWidth}
		const found = exploredSeals(country, this.trail, this.view, viewport, cleared)
		this.shownSeals = layoutSeals(found, this.view, viewport, this.here)
		this.paintedHere = this.here
		const cx = innerWidth / 2
		const cy = innerHeight / 2
		const now = performance.now()
		g.save()
		g.scale(ratio, ratio)
		for (const seal of this.shownSeals) {
			if (seal.offset) this.leader(seal, cx, cy)
			const left = cx + seal.vx - SEAL_HALF
			const top = cy + seal.vy - SEAL_HALF
			g.drawImage(seal.cleared ? this.stamps.cleared : this.stamps.sealed, left, top, SEAL_SIZE, SEAL_SIZE)
			this.travelMark(seal, left, top, now)
		}
		g.restore()
	}
	private ask(request: Request) {
		this.workshop.ask(address(request.i, request.j), performance.now(), worker => {
			// oxlint-disable-next-line unicorn/require-post-message-target-origin -- Dedicated worker, not a window.
			worker.postMessage(request)
		})
	}
	private receive(bitmap: ImageBitmap) {
		Option.map(this.asked, request => {
			const key = address(request.i, request.j)
			pipe(
				this.tiles,
				MutableHashMap.get(key),
				Option.map(old => old.bitmap.close())
			)
			MutableHashMap.set(this.tiles, key, {bitmap, count: request.marks.length, frame: this.frame})
			this.asked = Option.none()
			this.workshop.answers(key)
			this.dirty = true
		})
	}
	private paint() {
		const g = this.surface
		const ratio = smaller(2, devicePixelRatio)
		const width = Number.round(innerWidth * ratio, 0)
		const height = Number.round(innerHeight * ratio, 0)
		if (g.canvas.width !== width || g.canvas.height !== height) {
			g.canvas.width = width
			g.canvas.height = height
			this.dirty = true
		}
		if (!this.dirty) return
		this.dirty = false
		this.frame += 1
		g.clearRect(0, 0, width, height)
		const unit = this.view.scale * ratio
		const scale = resolution(unit)
		const meters = span(this.view.scale)
		const end = 6 + meters * this.view.scale
		this.ruler.g.clearRect(0, 0, 170, 38)
		this.ruler.reset(73)
		this.ruler.line([6, 21, end, 21], 5, '#a9774273')
		this.ruler.line([6, 21, (end + 6) / 2, 21], 4, SEPIA)
		this.ruler.line([6, 14, 6, 23, end, 23, end, 14], 2, SEPIA)
		this.ruler.write(`${meters} M`, end + 7, 14, {colour: INK, unit: 1.7, width: 1.15})
		const left = this.view.x - width / (2 * unit)
		const top = this.view.z - height / (2 * unit)
		const next: {distance: number; request: Option.Option<Request>} = {distance: Infinity, request: Option.none()}
		forRange(Math.floor(left / FIELD), Math.ceil((left + width / unit) / FIELD), i => {
			forRange(Math.floor(top / FIELD), Math.ceil((top + height / unit) / FIELD), j => {
				const key = address(i, j)
				const marks = Option.getOrUndefined(MutableHashMap.get(this.trail.pages, key))
				if (Predicate.isUndefined(marks)) return
				const tile = Option.getOrUndefined(MutableHashMap.get(this.tiles, key))
				if (Predicate.isNotUndefined(tile)) {
					tile.frame = this.frame
					const a = (i * FIELD - left) * unit
					const b = (j * FIELD - top) * unit
					g.drawImage(
						tile.bitmap,
						Number.round(a, 0),
						Number.round(b, 0),
						Number.round(a + FIELD * unit, 0) - Number.round(a, 0),
						Number.round(b + FIELD * unit, 0) - Number.round(b, 0)
					)
				}
				if (Option.isSome(this.asked) || (tile?.count === marks.length && tile.bitmap.width >= scale * FIELD)) return
				const distance = Math.hypot((i + 0.5) * FIELD - this.view.x, (j + 0.5) * FIELD - this.view.z)
				if (distance < next.distance) {
					next.distance = distance
					next.request = Option.some({i, j, marks, scale})
				}
			})
		})
		// He walks on while it is painted: the page must know which marks it was painted from.
		if (Option.isSome(next.request)) {
			this.asked = Option.map(next.request, request => ({...request, marks: Array.copy(request.marks)}))
		}
		this.paintSeals(ratio)
		if (MutableHashMap.size(this.tiles) > 96) {
			for (const pair of this.tiles) {
				if (pair[1].frame !== this.frame) {
					pair[1].bitmap.close()
					MutableHashMap.remove(this.tiles, pair[0])
				}
			}
		}
	}
	picture(standing: readonly Standing[], ms: number) {
		if (this.sign.button.hidden !== hand.open) this.sign.button.hidden = hand.open
		pipe(
			standing,
			Array.findFirst(one => one.nth === 0),
			Option.map(one => {
				this.here = one.at
				this.trail.walk(one.at)
			})
		)
		if (!hand.atlas) return
		this.view.step(ms)
		const roster = Option.getOrUndefined(this.roster())
		const sealsNow = roster?.seals().length ?? 0
		if (this.revision !== this.trail.revision || this.sealCount !== sealsNow) this.dirty = true
		this.revision = this.trail.revision
		this.sealCount = sealsNow
		if ((this.here.x - this.paintedHere.x) ** 2 + (this.here.z - this.paintedHere.z) ** 2 > 0.04) this.dirty = true
		if (Option.isSome(this.travelling)) this.dirty = true
		Option.map(this.rejected, fail => {
			if (performance.now() >= fail.until) {
				this.rejected = Option.none()
				this.dirty = true
			}
		})
		this.paint()
		// Every picture, or a page whose worker crashed would wait for the next pan.
		Option.map(this.asked, request => this.ask(request))
		this.placed.length = 0
		this.margins.length = 0
		const nearby = Record.fromIterableWith(standing, one => Tuple.make(one.nth.toString(), one))
		const visits = Record.fromIterableWith(roster?.visitors ?? [], entry =>
			Tuple.make(entry.slot.toString(), entry.visit)
		)
		const distant = Record.fromIterableWith(roster?.pins() ?? [], entry => Tuple.make(entry.slot.toString(), entry))
		Array.forEach(this.pins, (pin, nth) => {
			if (nth === 1) {
				for (const seal of this.shownSeals) this.placed[this.placed.length] = {x: seal.vx, z: seal.vy}
			}
			const slot = Number.decrement(nth)
			const body = nearby[nth]
			const far = distant[slot]?.visit === visits[slot] ? distant[slot] : undefined
			const at = body?.at ?? far
			const colour = body?.colour ?? far?.colour ?? -1
			const hidden = Predicate.isUndefined(at) || colour < 0 || (nth !== 0 && Predicate.isUndefined(visits[slot]))
			const node: HTMLCanvasElement = pin.g.canvas
			if (node.hidden !== hidden) node.hidden = hidden
			if (Predicate.isNotUndefined(at) && !hidden) this.place(nth, at, colour, body?.body.yaw ?? 0)
		})
	}
	// Keep the pin tip anchored even at a crowded landing.
	private bearing(point: Footprint, nth: number) {
		if (nth === 0) {
			this.placed[this.placed.length] = point
			return 0
		}
		for (const turn of [0, 2, -2, Math.PI, 1, -1]) {
			const head = {x: point.x + Math.sin(turn) * 12, z: point.z - Math.cos(turn) * 12}
			if (!Array.some(this.placed, other => Math.hypot(head.x - other.x, head.z - other.z) < 20)) {
				this.placed[this.placed.length] = head
				return turn
			}
		}
		return 0
	}
	private place(nth: number, at: Footprint, colour: number, yaw: number) {
		const pin = this.pins[nth]
		if (Predicate.isUndefined(pin) || colour < 0) return
		const g: CanvasRenderingContext2D = pin.g
		const self = nth === 0

		const dx = (at.x - this.view.x) * this.view.scale
		const dz = (at.z - this.view.z) * this.view.scale
		const edge = self
			? 1
			: larger(1, larger(Math.abs(dx) / (innerWidth / 2 - 24), Math.abs(dz) / (innerHeight / 2 - 26)))
		const point = edge > 1 ? margin(dx / edge, dz / edge, this.margins) : {x: dx, z: dz}
		if (edge > 1) this.margins[this.margins.length] = point
		const left = innerWidth / 2 + point.x - 20
		const top = innerHeight / 2 + point.z - 20
		const angle = edge > 1 ? Math.atan2(dx, -dz) : this.bearing(point, nth)
		g.canvas.style.transform = `translate(${left}px,${top}px) rotate(${self ? Math.PI - yaw : angle}rad)`
		const dye = `${colour}:${edge > 1}`
		if (g.canvas.dataset['dye'] === dye) return
		g.canvas.dataset['dye'] = dye
		g.clearRect(0, 0, 40, 40)
		g.beginPath()
		if (self) {
			g.moveTo(20, 5)
			g.lineTo(31, 32)
			g.lineTo(20, 27)
			g.lineTo(9, 33)
		} else if (edge > 1) {
			g.moveTo(11, 23)
			g.lineTo(20, 13)
			g.lineTo(29, 23)
			g.lineTo(20, 20)
		} else {
			g.moveTo(20, 21)
			g.bezierCurveTo(0, -2, 40, -2, 20, 21)
		}
		g.closePath()
		g.lineJoin = 'round'
		g.strokeStyle = WHITE
		g.lineWidth = 6
		g.stroke()
		g.strokeStyle = SEPIA
		g.lineWidth = 3.2
		g.stroke()
		g.fillStyle = self
			? RED
			: Option.match(dyesOf(colour), {onNone: () => INK, onSome: cloak => `#${cloak.main.toString(16)}`})
		// oxlint-disable-next-line @deslop/lint/no-native-method-call -- Canvas path fill.
		g.fill()
		pin.reset(37 + nth)
		if (self) {
			pin.line([20, 7, 20, 26, 10, 32], 2, '#903321')
			pin.line([20, 8, 29, 30], 2, '#ffbe82')
		} else if (edge === 1) {
			pin.line([17, 10, 20, 7, 23, 9], 1.8, WHITE)
		}
	}
}
