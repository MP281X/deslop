// Lay the original hand-drawn paper behind the live ink for both Settings and the admin-only Dev tab.
// Always-on compact hand-drawn FPS sparkline sits cleanly clear of the health bar at top-right.
import {Array, Filter, Function, Number, Option, Predicate, Schema, String, pipe} from 'effect'

import {makeButton, makeSlider, makeTabButton, position, sliderTrack} from './controls.ts'
import type {Rect} from './controls.ts'
import cornerUrl from './corner.webp?url'
import {textWidth} from './glyphs.ts'
import {BONE, GREY, SHADOW, icon, sign, torn} from './icons.ts'
import {bindings} from './keys.ts'
import {INK, RED, canvasOf} from './pen.ts'
import type {Pen} from './pen.ts'
import {paper, tabRects} from './plans.ts'
import type {Plan, Tab} from './plans.ts'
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
const LABEL_UNIT: Readonly<Record<Plan['wide'], number>> = {390: 1.6, 585: 1.9, 726: 1.55}
const MAP_UNIT: Readonly<Record<Plan['wide'], number>> = {390: 1.15, 585: 1.55, 726: 1.05}
const SliderKind = Schema.Literals(['camera', 'sound'])

export type DevSheet = {
	readonly benchProgress: () => Option.Option<number>
	readonly dismissResults: () => boolean
	readonly draw: (pen: Pen, plan: Plan) => void
	readonly mount: (plan: Plan, append: (node: HTMLElement) => void) => void
	readonly stateKey: () => string
	readonly stopBenchmark: () => void
	readonly viewKey: () => string
}

function currentName() {
	return String.isNonEmpty(hand.shownName) ? hand.shownName : hand.name
}

export type AdminSheetHost = {
	readonly attach: (dev: DevSheet) => void
	readonly close: () => void
	readonly detach: () => void
	readonly measuring: () => void
	readonly showDev: () => void
}

export class Sheet {
	readonly admin: AdminSheetHost
	private plan = paper(innerWidth, innerHeight)
	private pen: Pen = canvasOf(this.plan.wide, this.plan.high)
	private readonly box = document.createElement('div')
	private readonly tab = document.createElement('img')
	private readonly keys = canvasOf(390, 166)
	private device: typeof Device.Type = 'touch'
	private readonly mini = canvasOf(118, 38)
	private readonly benchSlip = canvasOf(118, 38)
	private readonly benchBtn: HTMLButtonElement
	private readonly sign = makeButton('Menu', () => {
		this.open()
	})
	private readonly speed = new Speed()
	private dev = Option.none<DevSheet>()
	private lastDevState = ''
	private lastDevView = ''
	private lastBenchShare = ''
	private edges = Option.none<Edges>()
	private down = 0

	get sink() {
		return this.down
	}
	get low() {
		return this.box.hidden === true ? 0 : this.bottom
	}
	private bottom = 0
	private measuring = false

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
		this.admin = {
			attach: dev => {
				this.dev = Option.some(dev)
				this.lastDevView = dev.viewKey()
				this.lastDevState = dev.stateKey()
				this.controls()
			},
			close: () => {
				if (hand.open) this.open()
			},
			detach: () => {
				if (Option.isNone(this.dev)) return
				this.measuring = false
				this.dev = Option.none()
				this.lastDevView = ''
				this.lastDevState = ''
				this.lastBenchShare = ''
				this.benchBtn.hidden = true
				this.controls()
			},
			measuring: () => {
				// Keep gameplay input suspended while the paper is out of sight.
				this.measuring = true
				this.drawBenchSlip(Option.some(0))
				this.show()
				this.benchBtn.focus({preventScroll: true})
			},
			showDev: () => {
				if (!this.isAdmin) return
				this.measuring = false
				this.benchBtn.hidden = true
				this.lastBenchShare = ''
				this.controls()
			}
		}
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
		mini.hidden = false
		this.benchBtn = makeButton('Stop benchmark', () => {
			Option.map(this.dev, dev => dev.stopBenchmark())
		})
		this.benchBtn.id = 'sheet-bench'
		this.benchBtn.style.backgroundImage = `url("${cornerUrl}")`
		this.benchBtn.hidden = true
		this.benchBtn.append(this.benchSlip.g.canvas)
		this.sign.hidden = true
		document.body.append(this.box, this.sign, mini, this.benchBtn)
		for (const node of [this.box, this.sign, this.benchBtn]) {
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
			this.benchBtn.remove()
		})
	}

	private get isAdmin() {
		return Option.isSome(this.dev)
	}

	private currentTab() {
		return this.isAdmin && hand.dev ? ('dev' as const) : ('settings' as const)
	}

	private open() {
		if (this.measuring) {
			Option.map(this.dev, dev => dev.stopBenchmark())
			return
		}
		if (hand.open && this.currentTab() === 'dev' && Option.exists(this.dev, dev => dev.dismissResults())) return
		this.box.querySelector<HTMLElement>(':focus')?.blur()
		hand.open = !hand.open
		if (hand.open) this.release()
		if (hand.open && document.pointerLockElement instanceof Element) document.exitPointerLock()
		save()
		this.show()
		if (hand.open) this.box.querySelector<HTMLElement>('[aria-current=true]')?.focus({preventScroll: true})
	}

	private show() {
		this.keys.g.canvas.hidden = !hand.open || this.currentTab() !== 'settings' || this.device === 'touch'
		this.box.hidden = !hand.open || this.measuring
		this.sign.hidden = hand.open
		this.draw()
	}

	private layout(edges: Edges) {
		this.edges = Option.some({...edges})
		const free = edges.wide - edges.left - edges.right
		const topBar = larger(edges.top + 6, 8)
		const from = topBar + 40
		this.plan = paper(free, edges.high)
		// ~16% more compact across desktop, open Duo, folded phone and landscape while preserving comfortable touch targets.
		const maxScale = this.plan.wide === 390 ? 0.96 : 1
		const scale =
			edges.high < 600
				? smaller((free / this.plan.wide) * 0.84, (edges.high * 0.48 - from + 4) / (this.plan.high - 8))
				: smaller((free / this.plan.wide) * 0.84, maxScale)
		this.pen = canvasOf(this.plan.wide, this.plan.high)
		this.bottom = from + this.plan.high * scale
		this.box.style.setProperty('height', `${this.plan.high}px`)
		const beside = (free - this.plan.wide * scale) / 2
		this.box.style.setProperty('left', `${edges.left + beside}px`)
		this.box.style.setProperty('top', `${from}px`)
		this.box.style.setProperty('transform', `scale(${scale})`)
		this.box.style.setProperty('width', `${this.plan.wide}px`)
		this.sign.style.setProperty('right', `${edges.right + 2}px`)
		this.sign.style.setProperty('top', `${larger(edges.top, 2)}px`)
		// Always-on compact hand-drawn FPS sparkline at top-right, cleanly clear of the top-left health bar.
		this.mini.g.canvas.style.setProperty('right', `${edges.right + 56}px`)
		this.mini.g.canvas.style.setProperty('top', `${topBar}px`)
		this.benchBtn.style.setProperty('right', `${edges.right + (free < 460 ? 56 : 180)}px`)
		this.benchBtn.style.setProperty('top', `${free < 460 ? topBar + 42 : topBar}px`)
		this.controls()
	}

	private turn(tab: Tab) {
		if (this.typingName) this.nameBox.blur()
		if (this.currentTab() === 'dev') Option.map(this.dev, dev => dev.dismissResults())
		if (tab === this.currentTab()) return
		if (tab === 'settings' || (tab === 'dev' && this.isAdmin)) {
			hand.dev = tab === 'dev'
			save()
			this.controls()
		}
	}

	private controls() {
		const tab = this.currentTab()
		const focused = this.box.querySelector<HTMLElement>(':focus')
		const restore = focused?.ariaLabel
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
			Option.map(this.dev, dev => {
				dev.mount(this.plan, node => {
					if (node instanceof HTMLImageElement) this.pen.g.canvas.before(node)
					else this.nameBox.before(node)
				})
			})
		}
		for (const one of tabRects(this.plan, {admin: this.isAdmin})) {
			this.nameBox.before(this.hangButton(one))
		}
		this.paint()
		this.show()
		if (hand.open && !this.measuring && !this.typingName) {
			const target = pipe(
				this.box.querySelectorAll<HTMLElement>('[aria-label]'),
				Array.findFirst(node => node.ariaLabel === restore),
				Option.getOrElse(() => this.box.querySelector<HTMLElement>('[aria-current=true]'))
			)
			target?.focus({preventScroll: true})
		}
	}

	private paint() {
		// Keep real, labelled controls usable even if the sheet artwork has not arrived.
		this.box.ariaBusy = 'true'
		if (this.tab.src !== this.plan.paper) this.tab.src = this.plan.paper
		if (this.tab.complete && this.tab.naturalWidth > 0) this.box.ariaBusy = 'false'
	}

	private hangButton(one: {readonly rect: Rect; readonly tab: Tab}) {
		const node =
			one.tab === 'close'
				? makeButton('Close', () => {
						this.open()
					})
				: makeTabButton(String.capitalize(one.tab), {active: one.tab === this.currentTab()}, () => {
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
		if (this.device === 'touch') {
			const node = makeButton('Left-handed', () => {
				hand.left = !hand.left
				save()
				node.ariaPressed = hand.left ? 'true' : 'false'
				this.draw()
			})
			node.ariaPressed = hand.left ? 'true' : 'false'
			this.nameBox.before(position(node, this.plan.left))
		}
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

	private drawFps() {
		this.mini.g.clearRect(0, 0, 118, 38)
		this.speed.small(this.mini)
	}

	private drawBenchSlip(progress: Option.Option<number>) {
		const share = Option.getOrUndefined(progress)
		this.benchBtn.hidden = Predicate.isUndefined(share)
		if (Predicate.isUndefined(share)) return
		this.benchSlip.g.clearRect(0, 0, 118, 38)
		this.benchSlip.reset(61)
		icon(this.benchSlip, 'bench', {x: 8, y: 8}, {ink: INK, paper: BONE, size: 22})
		this.benchSlip.line([36, 20, 94, 19], 2, GREY)
		this.benchSlip.line([36, 19, 36 + 58 * share, 19], 6, RED)
		this.benchSlip.line([101, 13, 110, 25], 2.8, RED)
		this.benchSlip.line([110, 13, 101, 25], 2.8, RED)
	}

	private draw() {
		this.drawFps()
		if (!hand.open || this.measuring) return
		this.pen.g.clearRect(0, 0, this.plan.wide, this.plan.high)
		this.pen.seed = 1194
		const tab = this.currentTab()
		if (tab === 'settings') {
			this.drawSettings()
		} else {
			Option.map(this.dev, dev => {
				dev.draw(this.pen, this.plan)
			})
		}
		this.drawTabs(tab)
	}

	private drawSettings() {
		const unit = this.plan.unit
		const labelUnit = LABEL_UNIT[this.plan.wide]
		this.drawSliderRow('SOUND', 'sound', this.plan.sound, hand.sound, labelUnit)
		this.drawSliderRow('CAMERA SPEED', 'camera', this.plan.camera, hand.camera, labelUnit)
		if (this.device === 'touch') this.square(this.plan.left, {on: hand.left, words: ['LEFT-', 'HANDED']})
		this.nameField(this.plan.name)
		if (this.plan.rule > 0) {
			this.pen.line(
				[
					this.plan.tabBar.from + 6,
					Number.increment(this.plan.rule),
					this.plan.wide * 0.45,
					Number.decrement(this.plan.rule),
					this.plan.tabBar.to - 6,
					Number.increment(this.plan.rule)
				],
				2.4,
				INK,
				0.09
			)
		}
		this.pen.write('MAPS FROM', this.plan.mapsTitle[0], this.plan.mapsTitle[1], {
			colour: GREY,
			unit: unit * 0.62,
			width: 1.15
		})
		const mapUnit = MAP_UNIT[this.plan.wide]
		Array.forEach(MAPS, (item, i) => {
			const r = this.plan.maps[i]
			if (Predicate.isUndefined(r)) return
			const text = String.toUpperCase(item[0])
			const ty = r[1] + 10
			this.pen.write(text, r[0] + 2, ty, {colour: INK, unit: mapUnit, width: 1.18})
			const tw = textWidth(text, mapUnit) + 4
			this.pen.line([r[0] + 2, ty + mapUnit * 7.2, r[0] + tw, ty + mapUnit * 7], 1.6, GREY, 0.08)
		})
	}

	private drawSliderRow(label: string, kind: typeof SliderKind.Type, rect: Rect, value: number, unit: number) {
		const [x, y, w, h] = rect
		const track = sliderTrack(w)
		const from = x + track.from
		const to = x + track.to
		const mid = y + h - 15
		sign(this.pen, kind, {x: x + 2, y: y + (h - 28) / 2 - 2}, 0.78)
		this.pen.write(label, from, mid - 24, {colour: INK, unit, width: 1.2})
		this.pen.line([from, mid, (from + to) / 2, mid + 1.5, to, Number.decrement(mid)], 2, GREY, 0.12)
		this.pen.stroke(rect, value)
	}

	private drawTabs(active: Tab) {
		const [others, mine] = Array.partition(
			tabRects(this.plan, {admin: this.isAdmin}),
			Filter.fromPredicate((one: {readonly rect: Rect; readonly tab: Tab}) => one.tab === active)
		)
		for (const one of [...others, ...mine]) {
			const on = one.tab === active
			const [x, y, w, h] = one.rect
			this.pen.reset(300 + Number.round(x, 0))
			this.pen.g.save()
			if (!on) {
				this.pen.g.beginPath()
				this.pen.g.rect(0, y + 6, this.plan.wide, h + 20)
				this.pen.g.clip()
			}
			torn(this.pen, [x + 3, y + 4, w, h], SHADOW)
			torn(this.pen, [x, Number.decrement(y), w, h], on ? BONE : '#b9ad99')
			this.pen.g.restore()
			this.pen.line([Number.increment(x), y + 9, x + 4, y + h + 2], 3.2, INK, 0.05)
			this.pen.line([x + 2, Number.decrement(y + h), Number.decrement(x + w), y + h - 4], 3.4, INK, 0.05)
			this.pen.line([x + w, y + 7, x + w - 4, y + h], 2.8, INK, 0.05)
			const label = String.toUpperCase(one.tab)
			const wide = textWidth(label, this.plan.tabBar.unit)
			const middle = x + w / 2
			const iconScale = this.plan.wide === 390 ? 0.6 : 0.68
			const iconGap = 30 * iconScale + 8
			const left = middle - (wide + iconGap) / 2
			const from = left + iconGap
			const top = y + h / 2 - 3 * this.plan.tabBar.unit
			sign(this.pen, one.tab, {x: left, y: y + h / 2 - 16 * iconScale}, iconScale)
			this.pen.write(label, from, top, {colour: INK, unit: this.plan.tabBar.unit, width: 1.25})
			if (on) {
				const low = top + 6 * this.plan.tabBar.unit + 5
				this.pen.line([from - 2, low, from + wide / 2, low - 2, from + wide + 3, low], 4, RED)
			}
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
			if (event.key === 'Escape') {
				event.preventDefault()
				this.editedName = false
				this.draftName = currentName()
				this.nameBox.value = currentName()
				this.nameBox.blur()
			} else if (event.key === 'Enter' && !event.isComposing) {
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
		if (hand.open && this.currentTab() === 'settings') this.draw()
	}

	private syncAdmin() {
		const dev = Option.getOrUndefined(this.dev)
		if (Predicate.isUndefined(dev)) return
		const progress = this.measuring ? dev.benchProgress() : Option.none<number>()
		const benchKey = Option.match(progress, {onNone: Function.constant(''), onSome: p => p.toFixed(2)})
		if (benchKey !== this.lastBenchShare) {
			this.lastBenchShare = benchKey
			this.drawBenchSlip(progress)
		}
		const viewKey = dev.viewKey()
		if (viewKey !== this.lastDevView) {
			this.lastDevView = viewKey
			this.lastDevState = dev.stateKey()
			if (this.currentTab() === 'dev') this.controls()
			return
		}
		const stateKey = dev.stateKey()
		if (stateKey !== this.lastDevState) {
			this.lastDevState = stateKey
			if (hand.open && this.currentTab() === 'dev') this.draw()
		}
	}

	picture(
		edges: Edges,
		at: number,
		dt: number,
		metrics: {readonly device: typeof Device.Type; readonly shown: boolean}
	) {
		if (this.device !== metrics.device) {
			this.device = metrics.device
			if (this.currentTab() === 'settings') this.controls()
		}
		this.syncName()
		this.syncAdmin()
		const last = Option.getOrUndefined(this.edges)
		if (
			edges.wide > 0 &&
			(last?.wide !== edges.wide ||
				last.high !== edges.high ||
				last.top !== edges.top ||
				last.left !== edges.left ||
				last.right !== edges.right)
		) {
			this.layout(edges)
		}
		const shift = edges.high < 600 ? 0.25 : 0.14
		const gap = (this.box.hidden === true ? 0 : shift) - this.down
		this.down += Math.abs(gap) < 0.004 ? gap : gap * (1 - Math.exp(-smaller(dt, 50) * 0.006))
		if (this.speed.picture(at, metrics)) this.drawFps()
	}
}
