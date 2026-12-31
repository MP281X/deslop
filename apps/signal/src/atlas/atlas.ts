import {Array, Effect, Number, Option, Predicate} from 'effect'

import {View} from './navigation.ts'
import {Pages} from './pages.ts'
import {Pins} from './pins.ts'
import {SEAL_HALF, SEAL_SIZE, exploredSeals, layoutSeals, makeSealStamps, pickClearedSeal} from './seals.ts'
import type {PlacedSeal, SealStamps} from './seals.ts'
import {Trail} from './trail.ts'
import type {Footprint} from './trail.ts'

import {heroOf} from '#hands/subject.ts'
import type {Standing} from '#hands/subject.ts'
import type {Roster} from '#lobby/client.ts'
import {makeButton} from '#menu/controls.ts'
import {INK, RED, SEPIA, TEAL, WHITE} from '#menu/ink.ts'
import {canvasOf} from '#menu/pen.ts'
import {hand} from '#menu/settings.ts'
import type {Country} from '#rules/country.ts'
import {forRange, smaller} from '#rules/math.ts'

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

function span(scale: number) {
	if (scale < 1.2) return 100
	if (scale < 3) return 40
	return scale < 6 ? 20 : 10
}
export type AtlasHost = {
	readonly country: Option.Option<Country>
	readonly parcel: ArrayBuffer
	readonly resume: () => void
	readonly roster: () => Option.Option<Roster>
	readonly run: (effect: Effect.Effect<void>) => void
	readonly signal: AbortSignal
}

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
	private readonly pages: Pages
	private readonly pins = new Pins()
	private readonly stamps: SealStamps = makeSealStamps()
	private readonly calm = matchMedia('(prefers-reduced-motion: reduce)')
	private readonly host: AtlasHost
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
	private readonly sign = tool('Atlas', () => this.toggle())

	constructor(host: AtlasHost) {
		this.host = host
		this.trail = new Trail(host.signal)
		this.pages = new Pages(host.parcel, this.trail, () => {
			this.dirty = true
		})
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
			...this.pins.nodes,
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
			{capture: true, signal: host.signal}
		)
		host.signal.addEventListener('abort', () => {
			hand.atlas = false
			this.paper.remove()
			this.sign.button.remove()
			this.pages.close()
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
			if (this.locked) this.host.resume()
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
		const roster = Option.getOrUndefined(this.host.roster())
		if (Predicate.isUndefined(picked) || Predicate.isUndefined(roster)) return
		const key: number = picked.key
		this.hoveredKey = Option.none()
		this.rejected = Option.none()
		this.travelling = Option.some({key, started: performance.now()})
		this.surface.canvas.style.cursor = ''
		this.dirty = true
		this.host.run(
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
		const country = Option.getOrUndefined(this.host.country)
		if (Predicate.isUndefined(country)) {
			this.shownSeals = []
			return
		}
		const g = this.surface
		const cleared = Option.getOrUndefined(this.host.roster())?.seals() ?? []
		const viewport = {height: innerHeight, width: innerWidth}
		const found = exploredSeals({cleared, country}, this.trail, this.view, viewport)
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
	private measure() {
		const meters = span(this.view.scale)
		const end = 6 + meters * this.view.scale
		this.ruler.g.clearRect(0, 0, 170, 38)
		this.ruler.reset(73)
		this.ruler.line([6, 21, end, 21], 5, '#a9774273')
		this.ruler.line([6, 21, (end + 6) / 2, 21], 4, SEPIA)
		this.ruler.line([6, 14, 6, 23, end, 23, end, 14], 2, SEPIA)
		this.ruler.write(`${meters} M`, end + 7, 14, {colour: INK, unit: 1.7, width: 1.15})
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
		g.clearRect(0, 0, width, height)
		this.measure()
		this.pages.draw(g, this.view, this.view.scale * ratio)
		this.paintSeals(ratio)
	}
	// Whether anything on the paper has changed since it was painted.
	private stale(roster: Option.Option<Roster>, now: number) {
		const seals = Option.getOrUndefined(roster)?.seals().length ?? 0
		const walked = Math.hypot(this.here.x - this.paintedHere.x, this.here.z - this.paintedHere.z) > 0.2
		const forgets = Option.exists(this.rejected, fail => now >= fail.until)
		const isNew = this.revision !== this.trail.revision || this.sealCount !== seals
		this.revision = this.trail.revision
		this.sealCount = seals
		if (forgets) this.rejected = Option.none()
		return walked || forgets || isNew || Option.isSome(this.travelling)
	}
	picture(standing: readonly Standing[], ms: number) {
		if (this.sign.button.hidden !== hand.open) this.sign.button.hidden = hand.open
		const me = Option.getOrUndefined(heroOf(standing))
		if (Predicate.isNotUndefined(me)) {
			this.here = me.at
			this.trail.walk(me.at)
		}
		if (!hand.atlas) return
		this.view.step(ms)
		const roster = this.host.roster()
		if (this.stale(roster, performance.now())) this.dirty = true
		this.paint()
		this.pages.ask()
		this.pins.show(
			standing,
			roster,
			this.view,
			Array.map(this.shownSeals, seal => ({x: seal.vx, z: seal.vy}))
		)
	}
}
