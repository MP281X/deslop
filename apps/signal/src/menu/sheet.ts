// Lay the original paper behind the live ink. Only the paper for the
// current fold and tab needs to be fetched. Controls remain real elements.
import {Array, Number, Option, Predicate, Schema, String, Tuple, pipe} from 'effect'

import cornerUrl from './corner.webp?url'
import {glyphStep} from './glyphs.ts'
import {bindings} from './keys.ts'
import {INK, Pen, RED} from './pen.ts'
import {paper} from './plans.ts'
import type {Plan, Rect} from './plans.ts'
import {hand, pauses, save} from './settings.ts'
import signUrl from './sign.webp?url'
import {Speed} from './speed.ts'

import type {Edges} from '#hands/glass.ts'
import type {Device} from '#hands/input.ts'
import {capture} from '#hands/waiting.ts'
import {clamp, smaller, larger} from '#rules/math.ts'
import {NAME_MAX, NAME_MIN, cleanName, scrubTypedName} from '#rules/names.ts'
import {LANDMARKS} from '#rules/world-layout.ts'
import type {Landmark} from '#rules/world-layout.ts'

function isLandmarkReached(mask: number, index: number) {
	return Math.floor(mask / 2 ** index) % 2 === 1
}

export const Drawn = Schema.Literals(['fight', 'world'])
export const Tab = Schema.Literals(['fight', 'world', 'speed', 'settings', 'close'])
// One thing to tap or to pull on a page that is drawn live.
export type Part = {
	readonly act: () => void
	readonly draw: (pen: Pen, keys: boolean) => void
	// The letter or digit that does the same, none if empty.
	readonly key: string
	readonly level: Option.Option<{readonly set: (value: number) => void; readonly value: number}>
	readonly name: string
	readonly picture: Option.Option<{readonly rect: Rect; readonly url: string}>
	readonly pressed: Option.Option<boolean>
	readonly rect: Rect
}
// What Dev mode adds: two pages, their tabs, and the way back.
export type Extra = {
	// While it measures, how far it is: drawn where the small speed stands.
	readonly gauge: () => Option.Option<(pen: Pen) => void>
	readonly leave: () => void
	readonly paper: (plan: Plan) => string
	readonly parts: (tab: typeof Drawn.Type, plan: Plan) => readonly Part[]
	readonly slip: (pen: Pen) => void
	readonly state: () => string
	readonly strip: (pen: Pen, plan: Plan, open: typeof Tab.Type) => void
	readonly tabs: (plan: Plan) => readonly {readonly rect: Rect; readonly tab: typeof Tab.Type}[]
}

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

function currentName() {
	return String.isNonEmpty(hand.shownName) ? hand.shownName : hand.name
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
	// The same for the top left corner, which a wide screen leaves free.
	get corner() {
		return this.beside > 230 ? 0 : this.low
	}
	private bottom = 0
	private beside = 0
	private signed = 52

	private readonly release: () => void
	private readonly rename: (name: string) => void
	private readonly reached: () => number
	private readonly warp: (index: number) => void
	// Opens Dev mode.
	private readonly develop: () => void
	private lastReached = 1
	private readonly nameBox = document.createElement('input')
	private draftName = currentName()
	private editedName = false
	private seenName = currentName()
	private typingName = false
	private extra = Option.none<Extra>()
	private page: typeof Tab.Type = 'fight'
	private state = ''
	private parts: readonly Part[] = []
	private readonly under = document.createElement('img')
	private readonly strip = canvasOf(726, 340)
	private readonly slip = canvasOf(68, 48)
	private readonly back = button('Back to friends', () => {
		Option.map(this.extra, extra => {
			extra.leave()
			this.fold(Option.none())
		})
	})

	constructor(
		canvas: HTMLCanvasElement,
		signal: AbortSignal,
		does: {
			readonly develop: () => void
			readonly reached: () => number
			readonly release: () => void
			readonly rename: (name: string) => void
			readonly warp: (index: number) => void
		}
	) {
		this.release = does.release
		this.rename = does.rename
		this.reached = does.reached
		this.warp = does.warp
		this.develop = does.develop
		this.setupNameBox()
		this.under.alt = ''
		this.back.id = 'sheet-back'
		this.back.hidden = true
		this.back.append(this.slip.g.canvas)
		canvas.addEventListener(
			'pointerdown',
			event => {
				// A second thumb landing with the menu tap is not a dismissal.
				if (pauses() && event.isPrimary) this.open()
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
		for (const art of [this.tab, this.under]) {
			art.addEventListener('load', () => {
				this.box.ariaBusy = 'false'
				this.show()
			})
		}
		const mini = this.mini.g.canvas
		mini.id = 'sheet-corner'
		mini.style.backgroundImage = `url("${cornerUrl}")`
		mini.hidden = true
		this.sign.hidden = true
		document.body.append(this.box, this.sign, this.back, mini)
		for (const node of [this.box, this.sign, this.back]) {
			node.addEventListener('keydown', event => {
				if (event instanceof KeyboardEvent && event.code !== 'Digit0' && event.code !== 'Escape') {
					event.stopPropagation()
				}
			})
		}
		document.addEventListener(
			'pointerlockchange',
			() => {
				if (!hand.dev && document.pointerLockElement instanceof Element === hand.open) this.open()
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
				if (hand.dev) {
					this.key(event)
				} else if (hand.open && !event.repeat && !event.metaKey && !event.ctrlKey && !event.altKey) {
					pipe(
						event.code,
						String.replace(/^Digit/u, ''),
						Number.parse,
						Option.map(digit => {
							if (Number.between(digit, {maximum: LANDMARKS.length, minimum: 1})) {
								const target = Number.decrement(digit)
								if (isLandmarkReached(this.reached(), target)) {
									event.preventDefault()
									this.warp(target)
									this.open()
								}
							}
						})
					)
				}
			},
			{signal}
		)
		signal.addEventListener('abort', () => {
			this.box.remove()
			this.sign.remove()
			this.back.remove()
			mini.remove()
		})
	}
	// With its two pages, or without them again.
	extend(extra: Option.Option<Extra>) {
		this.extra = extra
		this.page = 'fight'
		hand.dev = Option.isSome(extra)
		Option.map(extra, one => {
			one.slip(this.slip)
		})
		this.back.hidden = !hand.dev
		this.controls()
	}
	// Folds away, or shows this page of Dev mode.
	fold(page: Option.Option<typeof Drawn.Type>) {
		this.page = Option.getOrElse(page, () => this.page)
		if (hand.open !== Option.isSome(page)) this.open()
		this.controls()
	}
	private get opened() {
		if (hand.dev) return this.page
		return hand.settings ? 'settings' : 'speed'
	}
	private key(event: KeyboardEvent) {
		if (event.repeat || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return
		Option.map(this.extra, extra => {
			pipe(
				['fight', 'world'] as const,
				Array.flatMap(tab => extra.parts(tab, this.plan)),
				Array.findFirst(part => event.code === `Key${part.key}` || event.code === `Digit${part.key}`),
				Option.map(part => {
					event.preventDefault()
					part.act()
				})
			)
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
		this.keys.g.canvas.hidden = !hand.open || this.opened !== 'settings' || this.device === 'touch'
		this.box.hidden = !hand.open
		this.sign.hidden = hand.open
		// Under the sign, or under the sheet where that reaches it.
		const beside = !hand.open || this.width - this.plan.wide * 1.2 > 160
		this.back.style.setProperty('top', `${beside ? this.signed : this.bottom + 6}px`)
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
		this.signed = larger(edges.top, 2) + 50
		this.back.style.setProperty('right', `${edges.right + 2}px`)
		this.mini.g.canvas.style.setProperty('left', `${edges.left + 10}px`)
		this.mini.g.canvas.style.setProperty('top', `${from}px`)
		this.controls()
	}

	private turn(tab: typeof Tab.Type) {
		if (this.typingName) this.nameBox.blur()
		this.page = tab
		if (tab === 'speed' || tab === 'settings') hand.settings = tab === 'settings'
		save()
		this.controls()
	}
	private controls() {
		const tab = this.opened
		const drawn = tab === 'fight' || tab === 'world'
		this.parts = Option.match(this.extra, {
			onNone: () => [],
			onSome: extra => (drawn ? extra.parts(tab, this.plan) : [])
		})
		// Keep the text input mounted as the last child so folding, rotating or resizing never blurs an active edit.
		if (this.nameBox.parentNode !== this.box) this.box.append(this.nameBox)
		for (const child of Array.fromIterable(this.box.children)) {
			if (child !== this.nameBox) child.remove()
		}
		this.nameBox.before(
			...Option.match(this.extra, {onNone: () => [], onSome: () => [this.under]}),
			this.tab,
			...this.pictures(),
			this.pen.g.canvas,
			...Option.match(this.extra, {onNone: () => [], onSome: () => [position(this.strip.g.canvas, [0, 0, 726, 340])]})
		)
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
		} else if (tab === 'speed') {
			this.tick('Keep small', this.plan.corner, 'corner')
		}
		for (const part of this.parts) if (String.isNonEmpty(part.name)) this.nameBox.before(this.control(part))
		for (const one of this.tabs) this.nameBox.before(this.hang(one))
		this.paint(tab)
		this.show()
	}
	private paint(tab: typeof Tab.Type) {
		const drawn = tab === 'fight' || tab === 'world'
		// Keep real, labelled controls usable even if the sheet artwork has not arrived.
		this.box.ariaBusy = 'true'
		this.tab.hidden = drawn
		// In Dev mode only the page itself is taken from the drawing: the tabs are others.
		this.tab.style.clipPath = hand.dev ? `inset(8px 12px ${this.plan.high - this.plan.tabs[0][1] + 6}px 12px)` : ''
		const shown = drawn ? this.under : this.tab
		if (hand.dev) this.under.src = this.artOf('fight')
		if (!drawn) this.tab.src = this.artOf(tab)
		if (shown.complete && shown.naturalWidth > 0) this.box.ariaBusy = 'false'
	}
	private artOf(tab: typeof Tab.Type) {
		if (tab === 'settings') return this.plan.settings
		return pipe(
			this.extra,
			Option.filter(() => tab !== 'speed'),
			Option.match({onNone: () => this.plan.speed, onSome: extra => extra.paper(this.plan)})
		)
	}
	private pictures() {
		return Array.flatMap(this.parts, part =>
			Option.toArray(
				Option.map(part.picture, picture => {
					const node = document.createElement('img')
					node.alt = ''
					node.src = picture.url
					return position(node, picture.rect)
				})
			)
		)
	}
	private get tabs() {
		const [speed, settings, close] = this.plan.tabs
		return Option.match(this.extra, {
			onNone: () =>
				Tuple.make(
					{rect: speed, tab: Tab.make('speed')},
					{rect: settings, tab: Tab.make('settings')},
					{rect: close, tab: Tab.make('close')}
				),
			onSome: extra => extra.tabs(this.plan)
		})
	}
	private hang(one: {readonly rect: Rect; readonly tab: typeof Tab.Type}) {
		const node = button(String.capitalize(one.tab), () => {
			if (one.tab === 'close') this.open()
			else this.turn(one.tab)
		})
		if (one.tab !== 'close') node.ariaCurrent = one.tab === this.opened ? 'true' : 'false'
		return position(node, one.rect)
	}
	private control(part: Part) {
		return Option.match(part.level, {
			onNone: () => {
				const node = button(part.name, () => {
					// The page may have been laid out anew since: what it does is asked again.
					part.act()
					this.redraw()
				})
				Option.map(part.pressed, on => {
					node.ariaPressed = on ? 'true' : 'false'
				})
				return position(node, part.rect)
			},
			onSome: level =>
				slider(part.name, part.rect, level.value, value => {
					level.set(value)
					this.redraw()
				})
		})
	}
	// Only what is drawn: a finger may still be on a slider.
	private redraw() {
		const tab = this.opened
		Option.map(this.extra, extra => {
			this.state = extra.state()
			if (tab === 'fight' || tab === 'world') this.parts = extra.parts(tab, this.plan)
		})
		this.draw()
	}

	private paintWarpPanel() {
		const g = this.pen.g
		const first = this.plan.maps[0]
		const last = this.plan.maps[5]
		const left = first[0] - 8
		const right = last[0] + last[2] + 4
		const bottom = last[1] + last[3] - 4
		g.fillStyle = '#e6dfcf'
		if (this.plan.high < 200) {
			// Sideways layout: mask "MAPS FROM" to the left of NAME, then the two credit rows below NAME.
			g.fillRect(left, 14, 114, 24)
			g.fillRect(left, first[1] - 2, right - left, bottom - first[1] + 4)
			this.pen.write('WARPS', first[0] + 4, 20, {colour: '#8c7f6c', unit: this.plan.unit * 0.65, width: 1.05})
			return
		}
		// Folded and open layouts: mask the baked "MAPS FROM" heading and old OpenStreetMap credits under the rule.
		const top = first[1] - 20
		g.fillRect(left, top, right - left, bottom - top)
		this.pen.write('WARPS', first[0] + 4, top + 4, {colour: '#8c7f6c', unit: this.plan.unit * 0.65, width: 1.05})
	}
	private forLandmarks(visit: (landmark: Landmark, rect: Rect, unlocked: boolean) => void) {
		const mask = this.reached()
		Array.forEach(LANDMARKS, (landmark, i) => {
			const rect = this.plan.maps[i]
			if (Predicate.isNotUndefined(rect)) visit(landmark, rect, isLandmarkReached(mask, landmark.index))
		})
	}

	private settings() {
		this.nameBox.before(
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
		if (this.device === 'touch') this.tick('Left-handed', this.plan.left, 'left')
		const door = button('Dev mode', () => {
			Option.match(this.extra, {
				onNone: this.develop,
				onSome: extra => {
					extra.leave()
				}
			})
		})
		door.ariaPressed = hand.dev ? 'true' : 'false'
		this.nameBox.before(position(door, this.doorway))
		this.forLandmarks((landmark, rect, unlocked) => {
			const tear = button(`Warp to ${landmark.label}`, () => {
				if (!isLandmarkReached(this.reached(), landmark.index)) return
				this.warp(landmark.index)
				this.open()
			})
			tear.disabled = !unlocked
			tear.ariaPressed = unlocked ? 'true' : 'false'
			this.nameBox.before(position(tear, rect))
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
		this.nameBox.before(position(node, r))
	}

	private draw() {
		const gauge = Option.flatMap(this.extra, extra => extra.gauge())
		this.mini.g.canvas.hidden = hand.open || !(hand.corner || Option.isSome(gauge))
		if (!hand.open) {
			this.mini.g.clearRect(0, 0, 118, 38)
			Option.match(gauge, {
				onNone: () => {
					if (hand.corner) this.speed.small(this.mini)
				},
				onSome: draws => {
					draws(this.mini)
				}
			})
			return
		}
		this.pen.g.clearRect(0, 0, this.plan.wide, this.plan.high)
		this.pen.seed = 1194
		const tab = this.opened
		Option.map(this.extra, extra => {
			this.strip.g.clearRect(0, 0, 726, 340)
			extra.strip(this.strip, this.plan, tab)
		})
		if (tab === 'fight' || tab === 'world') {
			for (const part of this.parts) part.draw(this.pen, this.device === 'keys')
		} else if (tab === 'settings') {
			this.pen.stroke(this.plan.camera, hand.camera)
			this.pen.stroke(this.plan.sound, hand.sound)
			if (this.device === 'touch') this.square(this.plan.left, {on: hand.left, words: ['LEFT-', 'HANDED']})
			this.square(this.doorway, {on: hand.dev, words: ['DEV', 'MODE']})
			this.nameField(this.plan.name)
			this.paintWarpPanel()
			this.forLandmarks((landmark, rect, unlocked) => {
				const [x, y, w, h] = rect
				this.pen.line([x + 4, y + h - 8, x + w - 8, y + h - 9], unlocked ? 2.6 : 1.4, unlocked ? RED : '#9c8f7d')
				this.pen.write(landmark.label, x + 6, y + 10, {
					colour: unlocked ? INK : '#9c8f7d',
					unit: this.plan.unit * 0.72,
					width: 1.15
				})
			})
		} else {
			this.speed.draw(this.pen, this.plan, this.first, this.memory)
			if (hand.corner) this.pen.tick(this.plan.corner[0] + 5, this.plan.corner[1] + 6)
		}
	}
	// Which thumb steers is asked only of thumbs: without them Dev mode stands in its place.
	private get doorway() {
		if (this.device === 'touch') return this.plan.dev
		return Tuple.make(this.plan.left[0], this.plan.left[1], this.plan.dev[2], this.plan.dev[3])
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
		const cx =
			startX +
			pipe(
				text,
				String.split(''),
				Array.map(letter => glyphStep(letter, unit)),
				Number.sumAll
			) +
			2
		this.pen.line([cx, y, cx, y + 7 * unit], 2.4, RED)
	}
	private syncName() {
		const current = currentName()
		if (this.seenName === current) return
		this.seenName = current
		if (this.typingName) return
		this.draftName = current
		this.nameBox.value = current
		if (hand.open && this.opened === 'settings') this.draw()
	}
	private syncReached() {
		const mask = this.reached()
		if (mask === this.lastReached) return
		this.lastReached = mask
		if (hand.open && this.opened === 'settings') this.controls()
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
			if (this.opened !== 'speed') this.controls()
		}
		this.syncName()
		this.first = metrics.first
		this.memory = metrics.memory
		if (edges.wide > 0 && (this.width !== edges.wide || this.height !== edges.high)) this.layout(edges)
		const shift = edges.high < 600 ? 0.3 : 0.17
		const gap = (this.box.hidden === true ? 0 : shift) - this.down
		this.down += Math.abs(gap) < 0.004 ? gap : gap * (1 - Math.exp(-smaller(dt, 50) * 0.006))
		if (this.speed.picture(at, metrics) && (!hand.open || this.opened === 'speed')) this.draw()
		this.syncReached()
		if (hand.open && Option.exists(this.extra, extra => extra.state() !== this.state)) this.redraw()
	}
	spent(ms: number) {
		this.speed.cost(ms)
	}
}
