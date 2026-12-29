// Lay the original paper behind the live ink. Only the paper for the
// current fold and tab needs to be fetched. Controls remain real elements.
import {Array, Number, Option, Predicate, Schema, String, Tuple} from 'effect'

import {makeButton, makeSlider, makeTabButton, position} from './controls.ts'
import type {Rect} from './controls.ts'
import cornerUrl from './corner.webp?url'
import {textWidth} from './glyphs.ts'
import {bindings} from './keys.ts'
import {INK, RED, canvasOf} from './pen.ts'
import type {Pen} from './pen.ts'
import {paper} from './plans.ts'
import {hand, save} from './settings.ts'
import signUrl from './sign.webp?url'
import {Speed} from './speed.ts'

import type {Edges} from '#hands/glass.ts'
import type {Device} from '#hands/input.ts'
import {larger, smaller} from '#rules/math.ts'
import {NAME_MAX, NAME_MIN, cleanName, scrubTypedName} from '#rules/names.ts'

const MAPS = [
	['OpenStreetMap', 'https://www.openstreetmap.org/copyright'],
	['OpenMapTiles', 'https://openmaptiles.org/'],
	['OpenFreeMap', 'https://openfreemap.org/'],
	['Mapzen heights', 'https://github.com/tilezen/joerd/blob/master/docs/attribution.md'],
	['NASA Power', 'https://power.larc.nasa.gov/'],
	['Macrostrat', 'https://macrostrat.org/']
] as const

const Tab = Schema.Literals(['speed', 'settings', 'close'])
const Toggle = Schema.Literals(['corner', 'left'])

function currentName() {
	return String.isNonEmpty(hand.shownName) ? hand.shownName : hand.name
}

function currentTab() {
	return hand.settings ? Tab.make('settings') : Tab.make('speed')
}

export class Sheet {
	private plan = paper(innerWidth, innerHeight)
	private pen: Pen = canvasOf(this.plan.wide, this.plan.high)
	private readonly box = document.createElement('div')
	private readonly tab = document.createElement('img')
	private readonly keys = canvasOf(390, 166)
	private device: typeof Device.Type = 'touch'
	private readonly mini = canvasOf(118, 38)
	private readonly sign = makeButton('Menu', () => {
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
	// The same for the top left corner, which a wide screen leaves free.
	get corner() {
		return this.beside > 230 ? 0 : this.low
	}
	private bottom = 0
	private beside = 0

	private readonly release: () => void
	private readonly rename: (name: string) => void
	private readonly nameBox = document.createElement('input')
	private draftName = currentName()
	private editedName = false
	private seenName = currentName()
	private typingName = false

	constructor(
		canvas: HTMLCanvasElement,
		signal: AbortSignal,
		does: {readonly release: () => void; readonly rename: (name: string) => void}
	) {
		this.release = does.release
		this.rename = does.rename
		this.setupNameBox()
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
				if (event.target === this.nameBox) return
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
		if (this.typingName) this.nameBox.blur()
		hand.open = !hand.open
		if (hand.open) this.release()
		if (hand.open && document.pointerLockElement instanceof Element) document.exitPointerLock()
		save()
		this.show()
	}

	private show() {
		this.keys.g.canvas.hidden = !hand.open || currentTab() !== 'settings' || this.device === 'touch'
		this.box.hidden = !hand.open
		this.sign.hidden = hand.open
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
		this.beside = (free - this.plan.wide * scale) / 2
		this.box.style.setProperty('left', `${edges.left + this.beside}px`)
		this.box.style.setProperty('top', `${from}px`)
		this.box.style.setProperty('transform', `scale(${scale})`)
		this.box.style.setProperty('width', `${this.plan.wide}px`)
		this.sign.style.setProperty('right', `${edges.right + 2}px`)
		this.sign.style.setProperty('top', `${larger(edges.top, 2)}px`)
		this.mini.g.canvas.style.setProperty('left', `${edges.left + 10}px`)
		this.mini.g.canvas.style.setProperty('top', `${from}px`)
		this.controls()
	}

	private turn(tab: typeof Tab.Type) {
		if (this.typingName) this.nameBox.blur()
		if (tab === 'speed' || tab === 'settings') hand.settings = tab === 'settings'
		save()
		this.controls()
	}

	private controls() {
		const tab = currentTab()
		// Keep the text input mounted as the last child so folding, rotating or resizing never blurs an active edit.
		if (this.nameBox.parentNode !== this.box) this.box.append(this.nameBox)
		for (const child of Array.fromIterable(this.box.children)) {
			if (child !== this.nameBox) child.remove()
		}
		this.nameBox.before(this.tab, this.pen.g.canvas)
		if (tab === 'settings' && this.device !== 'touch') {
			this.keys.g.canvas.id = 'bindings'
			this.keys.g.canvas.style.setProperty('top', `${this.plan.high}px`)
			this.keys.g.canvas.style.setProperty('left', `${(this.plan.wide - 390) / 2}px`)
			bindings(this.keys, {pad: this.device === 'pad'})
			this.nameBox.before(this.keys.g.canvas)
		}
		this.nameBox.hidden = tab !== 'settings'
		if (tab === 'settings') {
			this.settings()
			position(this.nameBox, this.plan.name)
		} else {
			this.tick('Keep small', this.plan.corner, 'corner')
		}
		const [speed, settings, close] = this.plan.tabs
		for (const one of Tuple.make(
			{rect: speed, tab: Tab.make('speed')},
			{rect: settings, tab: Tab.make('settings')},
			{rect: close, tab: Tab.make('close')}
		)) {
			this.nameBox.before(this.hang(one))
		}
		this.paint(tab)
		this.show()
	}

	private paint(tab: typeof Tab.Type) {
		// Keep real, labelled controls usable even if the sheet artwork has not arrived.
		this.box.ariaBusy = 'true'
		this.tab.src = tab === 'settings' ? this.plan.settings : this.plan.speed
		if (this.tab.complete && this.tab.naturalWidth > 0) this.box.ariaBusy = 'false'
	}

	private hang(one: {readonly rect: Rect; readonly tab: typeof Tab.Type}) {
		const node =
			one.tab === 'close'
				? makeButton('Close', () => {
						this.open()
					})
				: makeTabButton(String.capitalize(one.tab), {active: one.tab === currentTab()}, () => {
						this.turn(one.tab)
					})
		return position(node, one.rect)
	}

	private settings() {
		this.nameBox.before(
			makeSlider({
				label: 'Sound',
				onChange: n => {
					hand.sound = n
					save()
					this.draw()
				},
				rect: this.plan.sound,
				snaps: [0, 1],
				value: hand.sound
			}),
			makeSlider({
				label: 'Camera speed',
				onChange: n => {
					hand.camera = n
					save()
					this.draw()
				},
				rect: this.plan.camera,
				snaps: [0, 0.5, 1],
				value: hand.camera
			})
		)
		if (this.device === 'touch') this.tick('Left-handed', this.plan.left, 'left')
		Array.forEach(MAPS, (item, i) => {
			const r = this.plan.maps[i]
			if (Predicate.isUndefined(r)) return
			const link = document.createElement('a')
			link.ariaLabel = item[0]
			link.href = item[1]
			link.rel = 'noreferrer'
			link.target = '_blank'
			this.nameBox.before(position(link, r))
		})
	}

	private tick(name: string, r: Rect, key: typeof Toggle.Type) {
		const node = makeButton(name, () => {
			hand[key] = !hand[key]
			save()
			node.ariaPressed = hand[key] ? 'true' : 'false'
			this.draw()
		})
		node.ariaPressed = hand[key] ? 'true' : 'false'
		this.nameBox.before(position(node, r))
	}

	private draw() {
		this.mini.g.canvas.hidden = hand.open || !hand.corner
		if (!hand.open) {
			this.mini.g.clearRect(0, 0, 118, 38)
			if (hand.corner) this.speed.small(this.mini)
			return
		}
		this.pen.g.clearRect(0, 0, this.plan.wide, this.plan.high)
		this.pen.seed = 1194
		if (currentTab() === 'settings') {
			this.pen.stroke(this.plan.camera, hand.camera)
			this.pen.stroke(this.plan.sound, hand.sound)
			if (this.device === 'touch') this.square(this.plan.left, {on: hand.left, words: ['LEFT-', 'HANDED']})
			this.nameField(this.plan.name)
		} else {
			this.speed.draw(this.pen, this.plan, this.first, this.memory)
			if (hand.corner) this.pen.tick(this.plan.corner[0] + 5, this.plan.corner[1] + 6)
		}
	}

	private square(rect: Rect, box: {readonly on: boolean; readonly words: readonly [string, string]}) {
		const x = rect[0] + 5
		const y = rect[1] + 7
		this.pen.line([x - 4, Number.increment(y), x + 40, Number.decrement(y)], 4)
		this.pen.line([x + 36, y - 5, x + 35, y + 40], 4.2)
		this.pen.line([x + 41, y + 36, x - 3, y + 37], 3.8)
		this.pen.line([x, y + 42, Number.increment(x), y - 5], 4.2)
		if (box.on) this.pen.tick(x, Number.decrement(y))
		const unit = this.plan.unit * 0.9
		this.pen.write(box.words[0], x + 48, y, {colour: INK, unit, width: 1.2})
		this.pen.write(box.words[1], x + 48, y + 9 * unit, {colour: INK, unit, width: 1.2})
	}

	private setupNameBox() {
		this.nameBox.type = 'text'
		this.nameBox.ariaLabel = 'Name'
		this.nameBox.maxLength = NAME_MAX
		this.nameBox.autocomplete = 'off'
		this.nameBox.autocapitalize = 'characters'
		this.nameBox.spellcheck = false
		this.nameBox.enterKeyHint = 'done'
		this.nameBox.value = currentName()
		this.nameBox.addEventListener('focus', () => {
			this.typingName = true
			this.editedName = false
			this.draftName = currentName()
			this.nameBox.value = currentName()
			this.draw()
		})
		this.nameBox.addEventListener('input', () => {
			const scrubbed = scrubTypedName(this.nameBox.value)
			if (this.nameBox.value !== scrubbed) this.nameBox.value = scrubbed
			this.editedName = true
			this.draftName = scrubbed
			this.draw()
		})
		this.nameBox.addEventListener('blur', () => {
			this.typingName = false
			this.commitName()
			this.draw()
		})
		this.nameBox.addEventListener('keydown', event => {
			event.stopPropagation()
			if (event.code === 'Escape') {
				event.preventDefault()
				this.editedName = false
				this.draftName = currentName()
				this.nameBox.value = currentName()
				this.nameBox.blur()
			} else if (event.code === 'Enter') {
				event.preventDefault()
				this.nameBox.blur()
			}
		})
	}

	private commitName() {
		const active = currentName()
		if (!this.editedName) {
			this.draftName = active
			this.nameBox.value = active
			return
		}
		this.editedName = false
		const cleaned = scrubTypedName(this.draftName)
		if (cleaned.length >= NAME_MIN && Option.isSome(cleanName(cleaned)) && cleaned !== active) {
			this.rename(cleaned)
			this.seenName = currentName()
		}
		const after = currentName()
		this.draftName = after
		this.nameBox.value = after
	}

	private nameField(rect: Rect) {
		const [x, y, w, h] = rect
		const compact = h < 40
		const text = this.typingName ? this.draftName : currentName()
		const lineColour = this.typingName ? RED : INK
		const lineWidth = this.typingName ? 3 : 2.1
		if (compact) {
			this.pen.write('NAME', x + 2, y + 10, {colour: INK, unit: 1.35, width: 1.1})
			const startX = x + 46
			const unit = 1.65
			this.pen.line([startX, y + 25, x + w - 4, y + 24], lineWidth, lineColour)
			this.pen.write(text, startX + 2, y + 7, {colour: INK, unit, width: 1.2})
			if (this.typingName) this.caret(text, startX + 2, y + 6, unit)
			return
		}
		this.pen.write('NAME', x + 4, y + 4, {colour: INK, unit: this.plan.unit * 0.72, width: 1.1})
		const unit = smaller(this.plan.unit * 0.92, (w - 14) / 55)
		this.pen.line([x + 4, y + 46, x + w - 4, y + 45], lineWidth, lineColour)
		this.pen.write(text, x + 6, y + 25, {colour: INK, unit, width: 1.25})
		if (this.typingName) this.caret(text, x + 6, y + 24, unit)
	}

	private caret(text: string, startX: number, y: number, unit: number) {
		const cx = startX + textWidth(text, unit) + 1.45 * unit + 2
		this.pen.line([cx, y, cx, y + 7 * unit], 2.4, RED)
	}

	private syncName() {
		const current = currentName()
		if (this.seenName === current) return
		this.seenName = current
		if (this.typingName) return
		this.draftName = current
		this.nameBox.value = current
		if (hand.open && currentTab() === 'settings') this.draw()
	}

	picture(
		edges: Edges,
		at: number,
		dt: number,
		metrics: {
			readonly device: typeof Device.Type
			readonly first: number
			readonly graphics: number
			readonly memory: number
			readonly shown: boolean
		}
	) {
		if (this.device !== metrics.device) {
			this.device = metrics.device
			if (currentTab() !== 'speed') this.controls()
		}
		this.syncName()
		this.first = metrics.first
		this.memory = metrics.memory
		if (edges.wide > 0 && (this.width !== edges.wide || this.height !== edges.high)) this.layout(edges)
		const shift = edges.high < 600 ? 0.3 : 0.17
		const gap = (this.box.hidden === true ? 0 : shift) - this.down
		this.down += Math.abs(gap) < 0.004 ? gap : gap * (1 - Math.exp(-smaller(dt, 50) * 0.006))
		if (this.speed.picture(at, metrics) && (!hand.open || currentTab() === 'speed')) this.draw()
	}

	spent(ms: number) {
		this.speed.cost(ms)
	}
}
