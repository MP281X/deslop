import {Array, MutableHashMap, Number, Option, Predicate, pipe} from 'effect'

import {Trail, address} from './trail.ts'
import type {Request, Point} from './trail.ts'
import {View} from './view.ts'

import {dyesOf} from '#figure/dyes.ts'
import type {Standing} from '#hands/subject.ts'
import {makeButton} from '#menu/controls.ts'
import {BONE, INK, RED, TEAL, WHITE} from '#menu/ink.ts'
import {canvasOf} from '#menu/pen.ts'
import {hand} from '#menu/settings.ts'
import {forRange, smaller} from '#rules/math.ts'
import {FIELD} from '#rules/watershed.ts'
import {FRIENDS} from '#rules/wire.ts'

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
		BONE
	)
	pen.line([5, 7, 41, 4, 43, 43, 6, 42, 5, 7], 1.6)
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
type Tile = {readonly bitmap: ImageBitmap; readonly count: number; frame: number}

export class Atlas {
	private readonly paper = document.createElement('div')
	private readonly surface = canvasOf(1, 1).g
	private readonly view = new View(this.surface.canvas, () => {
		this.dirty = true
	})
	private readonly ruler = canvasOf(170, 38)
	private readonly trail: Trail
	private readonly tiles = MutableHashMap.empty<string, Tile>()
	private readonly pins = Array.makeBy(Number.increment(FRIENDS), () => canvasOf(40, 40))
	private readonly parcel: ArrayBuffer
	private worker = Option.none<Worker>()
	private busy = false
	private frame = 0
	private dirty = true
	private revision = 0
	private here: Point = {x: 0, z: 0}
	private locked = false
	private readonly resume: () => void
	private readonly sign = tool('Atlas', () => this.toggle())

	constructor(resume: () => void, parcel: ArrayBuffer, signal: AbortSignal) {
		this.resume = resume
		this.parcel = parcel
		this.trail = new Trail(signal)
		const close = tool('Close atlas', () => this.toggle())
		close.pen.line([15, 14, 34, 33], 3)
		close.pen.line([14, 34, 33, 13], 3)
		const centre = tool('Recenter', () => this.center())
		centre.pen.line([24, 9, 38, 24, 24, 38, 10, 24, 24, 9], 2)
		centre.pen.line([18, 30, 24, 17, 30, 30, 24, 27, 18, 30], 2.6, RED)
		centre.button.id = 'atlas-centre'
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
		north.write('N', 22, 4, {colour: INK, unit: 2, width: 1.2})
		north.line([27, 22, 32, 41, 46, 46, 32, 50, 27, 68, 22, 51, 8, 46, 22, 42, 27, 22], 1.6)
		north.line([27, 22, 27, 67], 1.6)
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
				if (this.sign.button.hidden === true || event.altKey || event.metaKey || event.ctrlKey) return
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
			Option.map(this.worker, worker => worker.terminate())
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
		hand.atlas = !hand.atlas
		this.paper.hidden = !hand.atlas
		if (!hand.atlas) {
			if (this.locked) this.resume()
			return
		}
		this.locked = document.pointerLockElement instanceof Element
		if (this.locked) document.exitPointerLock()
		this.center()
		this.view.scale = smaller(8, smaller(innerWidth, innerHeight) / 92)
	}
	private ask(request: Request) {
		const worker = Option.getOrElse(this.worker, () => {
			const fresh = new Worker(new URL('worker.ts', import.meta.url), {type: 'module'})
			// oxlint-disable-next-line unicorn/require-post-message-target-origin -- Dedicated worker, not a window.
			fresh.postMessage(this.parcel)
			this.worker = Option.some(fresh)
			return fresh
		})
		const key = address(request.i, request.j)
		const count: number = request.marks.length
		this.busy = true
		worker.addEventListener(
			'message',
			(event: MessageEvent<ImageBitmap>) => {
				pipe(
					this.tiles,
					MutableHashMap.get(key),
					Option.map(old => old.bitmap.close())
				)
				MutableHashMap.set(this.tiles, key, {bitmap: event.data, count, frame: this.frame})
				this.busy = false
				this.dirty = true
			},
			{once: true}
		)
		// oxlint-disable-next-line unicorn/require-post-message-target-origin -- Dedicated worker, not a window.
		worker.postMessage(request)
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
		this.ruler.line([6, 14, 6, 23, end, 23, end, 14], 2)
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
				if (this.busy || (tile?.count === marks.length && tile.bitmap.width >= scale * FIELD)) return
				const distance = Math.hypot((i + 0.5) * FIELD - this.view.x, (j + 0.5) * FIELD - this.view.z)
				if (distance < next.distance) {
					next.distance = distance
					next.request = Option.some({i, j, marks, scale})
				}
			})
		})
		Option.map(next.request, request => this.ask(request))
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
		if (this.revision !== this.trail.revision) this.dirty = true
		this.revision = this.trail.revision
		this.paint()
		Array.forEach(this.pins, (pin, nth) => {
			const hidden = !Array.some(standing, one => one.nth === nth && one.colour >= 0)
			const node: HTMLCanvasElement = pin.g.canvas
			if (node.hidden !== hidden) node.hidden = hidden
		})
		Array.forEach(standing, one => {
			const pin = this.pins[one.nth]
			if (Predicate.isUndefined(pin) || one.colour < 0) return
			const g: CanvasRenderingContext2D = pin.g
			const self = one.nth === 0

			const left = innerWidth / 2 + (one.at.x - this.view.x) * this.view.scale - 20
			const top = innerHeight / 2 + (one.at.z - this.view.z) * this.view.scale - 20
			g.canvas.style.transform = `translate(${left}px,${top}px) rotate(${self ? Math.PI - one.body.yaw : 0}rad)`
			if (g.canvas.dataset['dye'] === one.colour.toString()) return
			g.canvas.dataset['dye'] = one.colour.toString()
			g.clearRect(0, 0, 40, 40)
			g.beginPath()
			if (self) {
				g.moveTo(20, 5)
				g.lineTo(31, 32)
				g.lineTo(20, 27)
				g.lineTo(9, 33)
			} else {
				g.moveTo(20, 21)
				g.bezierCurveTo(0, -2, 40, -2, 20, 21)
			}
			g.closePath()
			g.lineJoin = 'round'
			g.strokeStyle = WHITE
			g.lineWidth = 6
			g.stroke()
			g.strokeStyle = INK
			g.lineWidth = 2.5
			g.stroke()
			g.fillStyle = self
				? RED
				: Option.match(dyesOf(one.colour), {onNone: () => INK, onSome: dye => `#${dye.main.toString(16)}`})
			// oxlint-disable-next-line @deslop/lint/no-native-method-call -- Canvas path fill.
			g.fill()
		})
	}
}
