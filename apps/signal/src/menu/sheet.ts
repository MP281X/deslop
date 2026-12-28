// Lay the original paper behind the live ink. Only the paper for the
// current fold and tab needs to be fetched. Controls remain real elements.
import {Array, Number, Option, Predicate, Schema, pipe} from 'effect'

import cornerUrl from './corner.webp?url'
import {bindings} from './keys.ts'
import {Pen} from './pen.ts'
import {paper} from './plans.ts'
import type {Rect} from './plans.ts'
import {hand, save} from './settings.ts'
import signUrl from './sign.webp?url'
import {Speed} from './speed.ts'

import type {Edges} from '#hands/glass.ts'
import type {Device} from '#hands/input.ts'
import {capture} from '#hands/waiting.ts'
import {clamp, smaller, larger} from '#rules/math.ts'

const MAPS = [
	['OpenStreetMap', 'https://www.openstreetmap.org/copyright'],
	['OpenMapTiles', 'https://openmaptiles.org/'],
	['OpenFreeMap', 'https://openfreemap.org/'],
	['Mapzen heights', 'https://github.com/tilezen/joerd/blob/master/docs/attribution.md'],
	['NASA Power', 'https://power.larc.nasa.gov/'],
	['Macrostrat', 'https://macrostrat.org/']
] as const

const Toggle = Schema.Literals(['corner', 'left'])
class PaperError extends Schema.TaggedError<PaperError, {readonly brand: unique symbol}>()('PaperError', {}) {}
function canvasOf(width: number, height: number) {
	const canvas = document.createElement('canvas')
	canvas.width = width * 3
	canvas.height = height * 3
	const g = canvas.getContext('2d')
	if (Predicate.isNull(g)) throw PaperError.make({})
	g.scale(3, 3)
	return new Pen(g)
}

function button(label: string, act: () => void) {
	const node = document.createElement('button')
	node.type = 'button'
	node.ariaLabel = label
	const touch = {at: -Infinity}
	node.addEventListener('pointerdown', event => {
		if (event.button !== 0) return
		event.preventDefault()
		touch.at = performance.now()
		act()
	})
	node.addEventListener('click', () => {
		if (performance.now() - touch.at > 700) act()
	})
	return node
}

function position(node: HTMLElement, r: Rect) {
	node.style.setProperty('height', `${r[3]}px`)
	node.style.setProperty('left', `${r[0]}px`)
	node.style.setProperty('top', `${r[1]}px`)
	node.style.setProperty('width', `${r[2]}px`)
	return node
}

function slider(label: string, r: Rect, value: number, change: (n: number) => void) {
	const node = document.createElement('input')
	node.type = 'range'
	node.ariaLabel = label
	node.min = '0'
	node.max = '100'
	node.step = '1'
	node.valueAsNumber = Number.round(value * 100, 0)
	const finger = {id: -1, level: node.valueAsNumber}
	function put(event: PointerEvent) {
		const box = node.getBoundingClientRect()
		const x = ((event.clientX - box.left) * r[2]) / box.width
		const share = clamp((x - 40) / (r[2] - 48))
		const next = pipe(
			label === 'Sound' ? [0, 1] : [0, 0.5, 1],
			Array.findFirst(n => Math.abs(n - share) < 0.04),
			Option.getOrElse(() => share)
		)
		finger.level = Number.round(next * 100, 0)
		node.valueAsNumber = finger.level
		change(next)
	}
	// WebKit also sends native range input during a captured touch. Its
	// thumb uses a different track than the one drawn on the sheet.
	node.addEventListener('input', () => {
		if (finger.id >= 0) {
			node.valueAsNumber = finger.level
			return
		}
		change(node.valueAsNumber / 100)
	})
	node.addEventListener('pointerdown', event => {
		event.preventDefault()
		if (finger.id < 0 && capture(node, event.pointerId)) {
			finger.id = event.pointerId
			put(event)
		}
	})
	node.addEventListener('pointermove', event => {
		if (finger.id === event.pointerId) put(event)
	})
	node.addEventListener('lostpointercapture', event => {
		if (finger.id === event.pointerId) finger.id = -1
	})
	return position(node, r)
}

export class Sheet {
	private plan = paper(innerWidth, innerHeight)
	private pen: Pen = canvasOf(this.plan.wide, this.plan.high)
	private readonly box = document.createElement('div')
	private readonly tab = document.createElement('img')
	private readonly keys = canvasOf(390, 166)
	private device: typeof Device.Type = 'touch'
	private readonly mini = canvasOf(118, 38)
	private readonly sign = button('Menu', () => {
		this.open()
	})
	private readonly speed = new Speed()
	private first = 0
	private memory = 0
	private width = 0
	private height = 0
	private down = 0

	get sink() {
		return this.down
	}
	get low() {
		return this.box.hidden === true ? 0 : this.bottom
	}
	private bottom = 0

	private readonly release: () => void
	constructor(canvas: HTMLCanvasElement, signal: AbortSignal, release: () => void) {
		this.release = release
		canvas.addEventListener(
			'pointerdown',
			event => {
				// A second thumb landing with the menu tap is not a dismissal.
				if (hand.open && event.isPrimary) this.open()
			},
			{signal}
		)
		this.sign.id = 'sheet-sign'
		this.sign.style.backgroundImage = `url("${signUrl}")`
		this.box.id = 'sheet'
		this.box.role = 'group'
		this.box.ariaLabel = 'Menu'
		this.box.hidden = true
		this.tab.alt = ''
		this.tab.addEventListener('load', () => {
			this.box.ariaBusy = 'false'
			this.show()
		})
		const mini = this.mini.g.canvas
		mini.id = 'sheet-corner'
		mini.style.backgroundImage = `url("${cornerUrl}")`
		mini.hidden = true
		this.sign.hidden = true
		document.body.append(this.box, this.sign, mini)
		for (const node of [this.box, this.sign]) {
			node.addEventListener('keydown', event => {
				if (event instanceof KeyboardEvent && event.code !== 'Digit0' && event.code !== 'Escape') {
					event.stopPropagation()
				}
			})
		}
		document.addEventListener(
			'pointerlockchange',
			() => {
				if (document.pointerLockElement instanceof Element === hand.open) this.open()
			},
			{signal}
		)
		document.addEventListener(
			'keydown',
			event => {
				if (
					(event.code === 'Digit0' || event.code === 'Escape') &&
					!event.repeat &&
					!event.metaKey &&
					!event.ctrlKey &&
					!event.altKey &&
					!event.shiftKey
				) {
					event.preventDefault()
					this.open()
				}
			},
			{signal}
		)
		signal.addEventListener('abort', () => {
			this.box.remove()
			this.sign.remove()
			mini.remove()
		})
	}
	private open() {
		hand.open = !hand.open
		if (hand.open) this.release()
		if (hand.open && document.pointerLockElement instanceof Element) document.exitPointerLock()
		save()
		this.show()
	}
	private show() {
		this.keys.g.canvas.hidden = !hand.open || !hand.settings || this.device === 'touch'
		this.box.hidden = !hand.open
		this.sign.hidden = hand.open
		this.mini.g.canvas.hidden = hand.open || !hand.corner
		this.draw()
	}
	private layout(edges: Edges) {
		this.width = edges.wide
		this.height = edges.high
		const free = edges.wide - edges.left - edges.right
		const from = larger(edges.top + 8, 20) + 14
		this.plan = paper(free, edges.high)
		const scale = smaller(
			free / this.plan.wide,
			edges.high < 600 ? (edges.high * 0.54 - from + 4) / (this.plan.high - 8) : 1.2
		)
		this.pen = canvasOf(this.plan.wide, this.plan.high)
		this.bottom = from + this.plan.high * scale
		this.box.style.setProperty('height', `${this.plan.high}px`)
		this.box.style.setProperty('left', `${edges.left + (free - this.plan.wide * scale) / 2}px`)
		this.box.style.setProperty('top', `${from}px`)
		this.box.style.setProperty('transform', `scale(${scale})`)
		this.box.style.setProperty('width', `${this.plan.wide}px`)
		this.sign.style.setProperty('right', `${edges.right + 2}px`)
		this.sign.style.setProperty('top', `${larger(edges.top, 2)}px`)
		this.mini.g.canvas.style.setProperty('left', `${edges.left + 10}px`)
		this.mini.g.canvas.style.setProperty('top', `${from}px`)
		this.controls()
	}

	private turn(options: {readonly settings: boolean}) {
		hand.settings = options.settings
		save()
		this.controls()
	}
	private controls() {
		const tabs = this.plan.tabs
		const speed = button('Speed', () => {
			this.turn({settings: false})
		})
		const settings = button('Settings', () => {
			this.turn({settings: true})
		})
		speed.ariaCurrent = hand.settings ? 'false' : 'true'
		settings.ariaCurrent = hand.settings ? 'true' : 'false'
		this.box.replaceChildren(this.tab, this.pen.g.canvas)
		if (hand.settings && this.device !== 'touch') {
			this.keys.g.canvas.id = 'bindings'
			this.keys.g.canvas.style.setProperty('top', `${this.plan.high}px`)
			this.keys.g.canvas.style.setProperty('left', `${(this.plan.wide - 390) / 2}px`)
			bindings(this.keys, {pad: this.device === 'pad'})
			this.box.append(this.keys.g.canvas)
		}
		if (hand.settings) this.settings()
		else this.tick('Keep small', this.plan.corner, 'corner')
		this.box.append(
			position(speed, tabs[0]),
			position(settings, tabs[1]),
			position(
				button('Close', () => {
					this.open()
				}),
				tabs[2]
			)
		)
		// Keep real, labelled controls usable even if the sheet artwork has not arrived.
		this.box.ariaBusy = 'true'
		this.tab.src = hand.settings ? this.plan.settings : this.plan.speed
		if (this.tab.complete && this.tab.naturalWidth > 0) this.box.ariaBusy = 'false'
		this.show()
	}

	private settings() {
		this.box.append(
			slider('Sound', this.plan.sound, hand.sound, n => {
				hand.sound = n
				save()
				this.draw()
			}),
			slider('Camera speed', this.plan.camera, hand.camera, n => {
				hand.camera = n
				save()
				this.draw()
			})
		)
		this.tick('Left-handed', this.plan.left, 'left')
		Array.forEach(MAPS, (item, i) => {
			const r = this.plan.maps[i]
			if (Predicate.isUndefined(r)) return
			const link = document.createElement('a')
			link.ariaLabel = item[0]
			link.href = item[1]
			link.rel = 'noreferrer'
			link.target = '_blank'
			this.box.append(position(link, r))
		})
	}
	private tick(name: string, r: Rect, key: typeof Toggle.Type) {
		const node = button(name, () => {
			hand[key] = !hand[key]
			save()
			node.ariaPressed = hand[key] ? 'true' : 'false'
			this.draw()
		})
		node.ariaPressed = hand[key] ? 'true' : 'false'
		this.box.append(position(node, r))
	}

	private draw() {
		if (!hand.open) {
			if (hand.corner) {
				this.mini.g.clearRect(0, 0, 118, 38)
				this.speed.small(this.mini)
			}
			return
		}
		this.pen.g.clearRect(0, 0, this.plan.wide, this.plan.high)
		this.pen.seed = 1194
		if (hand.settings) {
			this.pen.stroke(this.plan.camera, hand.camera)
			this.pen.stroke(this.plan.sound, hand.sound)
			if (hand.left) this.pen.tick(this.plan.left[0] + 5, this.plan.left[1] + 6)
		} else {
			this.speed.draw(this.pen, this.plan, this.first, this.memory)
			if (hand.corner) this.pen.tick(this.plan.corner[0] + 5, this.plan.corner[1] + 6)
		}
	}
	picture(
		edges: Edges,
		at: number,
		dt: number,
		metrics: {
			readonly chip: number
			readonly device: typeof Device.Type
			readonly first: number
			readonly memory: number
		}
	) {
		if (this.device !== metrics.device) {
			this.device = metrics.device
			if (hand.settings) this.controls()
		}
		this.first = metrics.first
		this.memory = metrics.memory
		if (edges.wide > 0 && (this.width !== edges.wide || this.height !== edges.high)) this.layout(edges)
		const shift = edges.high < 600 ? 0.3 : 0.17
		const gap = (this.box.hidden === true ? 0 : shift) - this.down
		this.down += Math.abs(gap) < 0.004 ? gap : gap * (1 - Math.exp(-smaller(dt, 50) * 0.006))
		if (this.speed.picture(at, metrics.chip) && !(hand.open && hand.settings)) this.draw()
	}
	spent(ms: number) {
		this.speed.cost(ms)
	}
}
