// One sheet for Settings, Friends and the admin-only Dev tab.
// Always-on compact hand-drawn FPS sparkline sits cleanly clear of the health bar at top-right.
import {Array, Filter, Function, Number, Option, Predicate, Schema, String, pipe} from 'effect'

import {makeButton, makeSlider, makeTabButton, position} from './controls.ts'
import type {Rect} from './controls.ts'
import cornerUrl from './corner.webp?url'
import {Friends} from './friends.ts'
import type {Visits} from './friends.ts'
import {textWidth} from './glyphs.ts'
import {icon, sign, torn} from './icons.ts'
import {BONE, GREY, INK, RED, SHADE, SHADOW, WEIGHT} from './ink.ts'
import {bindings} from './keys.ts'
import {canvasOf} from './pen.ts'
import type {Pen} from './pen.ts'
import {CORNER, HUD, paper, settingsRows, tabRects} from './plans.ts'
import type {Plan, Tab} from './plans.ts'
import {hand, save} from './settings.ts'
import signUrl from './sign.webp?url'
import {Speed} from './speed.ts'

import type {Device} from '#hands/controls.ts'
import type {Edges} from '#hands/glass.ts'
import {larger, smaller} from '#rules/math.ts'
import {NAME_MAX, NAME_MIN, cleanName, scrubTypedName} from '#rules/names.ts'

export type Draw = (pen: Pen, plan: Plan) => void

export type DevSheet = {
	readonly benchProgress: () => Option.Option<number>
	readonly dismissResults: () => boolean
	readonly mount: (append: (node: HTMLElement) => void) => Draw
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

const Setting = Schema.Literals(['sound', 'camera'])

export class Sheet {
	readonly admin: AdminSheetHost
	private plan = paper(innerWidth, innerHeight)
	private readonly pen: Pen = canvasOf(this.plan.wide, this.plan.high)
	private readonly box = document.createElement('div')
	private page: Draw = Function.constVoid
	private device: typeof Device.Type = 'touch'
	private readonly mini = canvasOf(HUD.width, HUD.height)
	private readonly benchSlip = canvasOf(HUD.width, HUD.height)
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
	private readonly friends: Friends
	private visiting = false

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
		does: Visits & {readonly release: () => void; readonly rename: (name: string) => void}
	) {
		this.friends = new Friends(
			does,
			() => this.draw(),
			() => this.open()
		)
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
		this.box.append(this.pen.g.canvas, this.nameBox)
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
		this.controls()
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
				if (!hand.atlas && document.pointerLockElement instanceof Element === hand.open) this.open()
			},
			{signal}
		)
		document.addEventListener(
			'keydown',
			event => {
				if (hand.atlas || event.target === this.nameBox) return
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
		if (this.visiting) return 'friends' as const
		return this.isAdmin && hand.dev ? ('dev' as const) : ('settings' as const)
	}

	private open() {
		if (hand.atlas) return
		if (this.measuring) {
			Option.map(this.dev, dev => dev.stopBenchmark())
			return
		}
		if (hand.open && this.currentTab() === 'dev' && Option.exists(this.dev, dev => dev.dismissResults())) return
		this.box.querySelector<HTMLElement>(':focus')?.blur()
		hand.open = !hand.open
		if (!hand.open) this.friends.clear()
		if (hand.open) this.release()
		if (hand.open && document.pointerLockElement instanceof Element) document.exitPointerLock()
		save()
		this.show()
		if (hand.open) this.box.querySelector<HTMLElement>('[aria-current=true]')?.focus({preventScroll: true})
	}

	private show() {
		this.box.hidden = !hand.open || this.measuring
		this.sign.hidden = hand.open
		this.draw()
	}

	private layout(edges: Edges) {
		this.edges = Option.some({...edges})
		const free = edges.wide - edges.left - edges.right
		const topBar = larger(edges.top + 6, 8)
		const from = topBar + HUD.height + 2
		const room = edges.high - edges.low - from
		this.plan = paper(free, room)
		const height = smaller(this.plan.high, room)
		this.bottom = from + height
		position(this.box, [edges.left + (free - this.plan.wide) / 2, from, this.plan.wide, height])
		this.box.classList.toggle('clipped', height < this.plan.high)
		this.box.style.setProperty('--paper-height', `${this.plan.high}px`)
		this.pen.resize(this.plan.wide, this.plan.high)
		this.sign.style.setProperty('right', `${edges.right + 2}px`)
		this.sign.style.setProperty('top', `${larger(edges.top, 2)}px`)
		// Always-on compact hand-drawn FPS sparkline at top-right, cleanly clear of the top-left health bar.
		this.mini.g.canvas.style.setProperty('right', `${edges.right + HUD.sign}px`)
		this.mini.g.canvas.style.setProperty('top', `${topBar}px`)
		const stack = free < 480
		this.benchBtn.style.setProperty('right', `${edges.right + (stack ? HUD.sign : CORNER + HUD.gap)}px`)
		this.benchBtn.style.setProperty('top', `${stack ? topBar + HUD.height + HUD.gap : topBar - 3}px`)
		this.draw()
	}

	private turn(tab: Tab) {
		if (this.typingName) this.nameBox.blur()
		if (this.currentTab() === 'dev') Option.map(this.dev, dev => dev.dismissResults())
		if (tab === this.currentTab()) return
		if (tab === 'settings' || tab === 'friends' || (tab === 'dev' && this.isAdmin)) {
			this.friends.clear()
			this.visiting = tab === 'friends'
			hand.dev = tab === 'dev'
			save()
			this.controls()
		}
	}

	private controls() {
		const tab = this.currentTab()
		const focused = this.box.querySelector<HTMLElement>(':focus')
		const restore = focused?.ariaLabel
		// Only a change of page replaces controls. On a fold we paint again
		// and reposition the same targets, including the captured pointer.
		for (const child of Array.fromIterable(this.box.children)) {
			if (child !== this.nameBox && child !== this.pen.g.canvas) child.remove()
		}
		this.nameBox.hidden = tab !== 'settings'
		const page = this.mount(tab)
		const buttons = Array.map(tabRects(this.plan, {admin: this.isAdmin}), one => {
			const button = this.hangButton(one.tab)
			this.nameBox.before(button)
			return button
		})
		this.page = (pen, plan) => {
			page(pen, plan)
			const tabs = tabRects(plan, {admin: this.isAdmin})
			Array.forEach(tabs, (one, i) => {
				const button = buttons[i]
				if (Predicate.isNotUndefined(button)) position(button, one.rect)
			})
			this.drawTabs(tab, tabs)
		}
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

	private mount(tab: Tab) {
		if (tab === 'friends') return this.friends.mount(this.nameBox)
		const dev = Option.getOrUndefined(this.dev)
		if (tab !== 'dev' || Predicate.isUndefined(dev)) return this.settings()
		return dev.mount(node => {
			if (node instanceof HTMLImageElement) this.pen.g.canvas.before(node)
			else this.nameBox.before(node)
		})
	}

	private hangButton(tab: Tab) {
		return tab === 'close'
			? makeButton('Close', () => this.open())
			: makeTabButton(String.capitalize(tab), {active: tab === this.currentTab()}, () => this.turn(tab))
	}

	private slider(mark: typeof Setting.Type, label: string, snaps: readonly number[]) {
		return makeSlider({
			label,
			mark,
			onChange: n => {
				hand[mark] = n
				save()
				this.draw()
			},
			snaps,
			value: () => hand[mark]
		})
	}
	private settings() {
		const sound = this.slider('sound', 'Sound', [0, 1])
		const camera = this.slider('camera', 'Camera speed', [0, 0.5, 1])
		const left = makeButton('Left-handed', () => {
			hand.left = !hand.left
			save()
			this.draw()
		})
		this.nameBox.before(sound.track, camera.track, left)
		return (pen: Pen, plan: Plan) => {
			const touch = this.device === 'touch'
			const unit = plan.unit * 1.16
			const rows = settingsRows(plan, {touch})
			sound.draw(pen, rows.sound, unit)
			camera.draw(pen, rows.camera, unit)
			pen.reset(312)
			left.hidden = !touch
			if (touch) {
				left.ariaPressed = hand.left ? 'true' : 'false'
				position(left, rows.left)
				this.square(rows.left)
			} else {
				bindings(pen, plan.tools, {pad: this.device === 'pad'})
			}
			position(this.nameBox, rows.name)
			pen.reset(83)
			this.nameField(rows.name)
			pen.line(rows.rule, WEIGHT.rule, INK, 0.09)
		}
	}

	private drawFps() {
		this.mini.g.clearRect(0, 0, HUD.width, HUD.height)
		this.speed.small(this.mini)
	}

	private drawBenchSlip(progress: Option.Option<number>) {
		const share = Option.getOrUndefined(progress)
		this.benchBtn.hidden = Predicate.isUndefined(share)
		if (Predicate.isUndefined(share)) return
		this.benchSlip.g.clearRect(0, 0, HUD.width, HUD.height)
		this.benchSlip.reset(61)
		icon(this.benchSlip, 'bench', {x: 8, y: 8}, {ink: INK, paper: BONE, size: 22})
		this.benchSlip.line([36, 20, 94, 19], WEIGHT.rule, GREY)
		this.benchSlip.line([36, 19, 36 + 58 * share, 19], WEIGHT.wash / 2, RED)
		this.benchSlip.line([101, 13, 110, 25], WEIGHT.edge, RED)
		this.benchSlip.line([110, 13, 101, 25], WEIGHT.edge, RED)
	}

	private draw() {
		this.drawFps()
		if (!hand.open || this.measuring) return
		this.pen.g.clearRect(0, 0, this.plan.wide, this.plan.high)
		this.pen.reset(1194)
		this.page(this.pen, this.plan)
	}

	private drawTabs(active: Tab, tabs: ReturnType<typeof tabRects>) {
		const unit = smaller(this.plan.unit * 1.22, ((tabs[0]?.rect[2] ?? 100) - 15) / 47)
		const [others, mine] = Array.partition(
			tabs,
			Filter.fromPredicate((one: {readonly rect: Rect; readonly tab: Tab}) => one.tab === active)
		)
		Array.forEach([...others, ...mine], one => {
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
			torn(this.pen, [x, Number.decrement(y), w, h], on ? BONE : SHADE)
			this.pen.g.restore()
			this.pen.line([Number.increment(x), y + 9, x + 4, y + h + 2], WEIGHT.edge, INK, 0.05)
			this.pen.line([x + 2, Number.decrement(y + h), Number.decrement(x + w), y + h - 4], 3.4, INK, 0.05)
			this.pen.line([x + w, y + 7, x + w - 4, y + h], 2.8, INK, 0.05)
			if (one.tab === 'close') {
				sign(this.pen, 'close', {x: x + w / 2 - 11, y: y + h / 2 - 11}, 0.65)
				return
			}
			const label = String.toUpperCase(one.tab)
			const wide = textWidth(label, unit)
			const middle = x + w / 2
			const iconScale = unit * 0.34
			const iconGap = 30 * iconScale + 8
			const left = middle - (wide + iconGap) / 2
			const from = left + iconGap
			const top = y + h / 2 - 3 * unit
			sign(this.pen, one.tab, {x: left, y: y + h / 2 - 16 * iconScale}, iconScale)
			this.pen.write(label, from, top, {colour: INK, unit, width: WEIGHT.letter})
			if (on) {
				const low = top + 6 * unit + 5
				this.pen.line([from - 2, low, from + wide / 2, low - 2, from + wide + 3, low], 4, RED)
			}
		})
	}

	private square(rect: Rect) {
		const x = rect[0] + 5
		const y = rect[1] + 7
		this.pen.line([x - 4, Number.increment(y), x + 40, Number.decrement(y)], 4)
		this.pen.line([x + 36, y - 5, x + 35, y + 40], 4.2)
		this.pen.line([x + 41, y + 36, x - 3, y + 37], 3.8)
		this.pen.line([x, y + 42, Number.increment(x), y - 5], 4.2)
		if (hand.left) this.pen.tick(x, Number.decrement(y))
		const unit = this.plan.unit * 1.14
		this.pen.write('LEFT-', x + 48, y, {colour: INK, unit, width: WEIGHT.letter})
		this.pen.write('HANDED', x + 48, y + 9 * unit, {colour: INK, unit, width: WEIGHT.letter})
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
		const [x, y, w] = rect
		const text = this.typingName ? this.draftName : currentName()
		const lineColour = this.typingName ? RED : INK
		const lineWidth = this.typingName ? WEIGHT.edge : WEIGHT.rule
		this.pen.write('NAME', x + 4, y + 4, {colour: INK, unit: this.plan.unit, width: 1.1})
		const unit = smaller(this.plan.unit * 1.36, (w - 14) / 55)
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
			if (this.currentTab() === 'settings') this.draw()
		}
		if (hand.open && this.visiting) this.friends.sync()
		this.syncName()
		this.syncAdmin()
		const last = Option.getOrUndefined(this.edges)
		if (
			edges.wide > 0 &&
			(last?.wide !== edges.wide ||
				last.high !== edges.high ||
				last.top !== edges.top ||
				last.left !== edges.left ||
				last.right !== edges.right ||
				last.low !== edges.low)
		) {
			this.layout(edges)
		}
		const shift = edges.high < 600 ? 0.25 : 0.14
		const gap = (this.box.hidden === true ? 0 : shift) - this.down
		this.down += Math.abs(gap) < 0.004 ? gap : gap * (1 - Math.exp(-smaller(dt, 50) * 0.006))
		if (this.speed.picture(at, metrics)) this.drawFps()
	}
}
