import {Array, Effect, Number, Option, Predicate, String} from 'effect'

import {makeButton, position} from './controls.ts'
import type {Rect} from './controls.ts'
import {textWidth} from './glyphs.ts'
import {sign} from './icons.ts'
import {GREY, INK, RED, WEIGHT} from './ink.ts'
import {canvasOf} from './pen.ts'
import type {Pen} from './pen.ts'
import {cell} from './plans.ts'
import type {Plan} from './plans.ts'

import type {Roster} from '#lobby/client.ts'
import type {LobbyVisitor} from '#lobby/contract.ts'
import {larger, smaller} from '#rules/math.ts'

const ROW = 52

export type Visits = {readonly roster: () => Option.Option<Roster>; readonly run: (effect: Effect.Effect<void>) => void}

function caption(pen: Pen, text: string, rect: Rect, colour = INK, scale = 2.2) {
	const [x, y, w, h] = rect
	const unit = smaller(scale, (w - 14) / textWidth(text, 1))
	pen.write(text, x + (w - textWidth(text, unit)) / 2, y + h / 2 - 3 * unit, {colour, unit, width: WEIGHT.letter})
}

export class Friends {
	private readonly list = document.createElement('div')
	private readonly ink = canvasOf(1, 1)
	private roster = Option.none<Roster>()
	private rows: readonly {readonly button: HTMLButtonElement; readonly visitor: LobbyVisitor}[] = []
	private selected = Option.none<LobbyVisitor>()
	private message = ''
	private pending = false
	private readonly cancel = makeButton('Cancel', () => {
		this.clear()
		this.draw()
	})
	private readonly travel = makeButton('Teleport', () => this.go())

	private readonly link: Visits
	private readonly draw: () => void
	private readonly close: () => void
	constructor(link: Visits, draw: () => void, close: () => void) {
		this.link = link
		this.draw = draw
		this.close = close
		this.list.className = 'visitors'
		this.list.append(this.ink.g.canvas)
	}

	clear() {
		this.selected = Option.none()
		this.message = ''
		this.pending = false
	}

	mount(anchor: HTMLElement) {
		anchor.before(this.list, this.cancel, this.travel)
		return (pen: Pen, plan: Plan) => {
			this.page(pen, plan)
		}
	}

	sync() {
		const roster = this.link.roster()
		if (roster === this.roster) return
		const reconnected = Option.getOrUndefined(roster)?.meet !== Option.getOrUndefined(this.roster)?.meet
		this.roster = roster
		// A pressed row must never turn into the next arrival under the thumb.
		for (const row of this.rows) row.button.remove()
		this.rows = Array.map(Option.getOrUndefined(roster)?.visitors ?? [], visitor => {
			const button = makeButton(visitor.name, () => {
				this.selected = Option.some(visitor)
				this.draw()
				this.cancel.focus({preventScroll: true})
			})
			this.list.append(button)
			return {button, visitor}
		})
		const selected = Option.getOrUndefined(this.selected)
		if (Predicate.isNotUndefined(selected) && reconnected) {
			this.message = 'DISCONNECTED'
			this.pending = false
		} else if (Predicate.isNotUndefined(selected) && !this.pending) {
			const current = Option.getOrUndefined(Array.findFirst(this.rows, row => row.visitor.visit === selected.visit))
			if (Predicate.isNotUndefined(current)) this.selected = Option.some(current.visitor)
			else this.message = 'FRIEND LEFT'
		}
		this.draw()
	}

	private go() {
		const selected = Option.getOrUndefined(this.selected)
		const roster = Option.getOrUndefined(this.link.roster())
		if (
			this.pending ||
			Predicate.isUndefined(selected) ||
			Predicate.isUndefined(roster) ||
			String.isNonEmpty(this.message)
		) {
			return
		}
		if (roster.meet !== Option.getOrUndefined(this.roster)?.meet) {
			this.sync()
			return
		}
		this.pending = true
		this.draw()
		this.link.run(
			Effect.map(roster.meet(selected.visit), result => {
				if (!this.pending || Option.getOrUndefined(this.selected) !== selected) return
				this.pending = false
				if (result === 'arrived') {
					this.close()
					return
				}
				this.message = {blocked: 'NO SAFE GROUND', gone: 'FRIEND LEFT', offline: 'DISCONNECTED'}[result]
				this.draw()
			})
		)
	}

	private confirm(pen: Pen, visitor: LobbyVisitor, area: Rect) {
		const [x, y, w, h] = area
		const warning = String.isNonEmpty(this.message)
		const verb = this.pending ? 'TRAVELLING' : 'TELEPORT TO'
		caption(pen, warning ? this.message : verb, [x, y, w, (h - ROW) / 2], warning ? RED : INK, 1.9)
		caption(pen, visitor.name, [x, y + (h - ROW) / 2, w, (h - ROW) / 2], INK, 2.8)
		const actions: Rect = [x, y + h - ROW, w, ROW]
		if (!this.pending) {
			const back = warning ? actions : cell(actions, 2, 0)
			position(this.cancel, back)
			this.cancel.ariaLabel = warning ? 'Back' : 'Cancel'
			caption(pen, warning ? 'BACK' : 'CANCEL', back)
		}
		if (!warning && !this.pending) {
			const go = cell(actions, 2, 1)
			position(this.travel, go)
			caption(pen, 'TELEPORT', go, RED)
		}
	}

	private page(pen: Pen, plan: Plan) {
		const [x, bottom, w] = plan.tabs
		const y = plan.settings[1]
		const h = bottom - y - 6
		const visitor = Option.getOrUndefined(this.selected)
		this.list.hidden = Predicate.isNotUndefined(visitor) || Array.isReadonlyArrayEmpty(this.rows)
		this.cancel.hidden = Predicate.isUndefined(visitor) || this.pending
		this.travel.hidden = this.cancel.hidden || String.isNonEmpty(this.message)
		if (Predicate.isNotUndefined(visitor)) {
			this.confirm(pen, visitor, [x, y, w, h])
			return
		}
		if (this.list.hidden) {
			sign(pen, 'friends', {x: x + w / 2 - 20, y: y + h / 2 - 40}, 1.2)
			caption(pen, Option.isNone(this.roster) ? 'CONNECTING' : 'NO FRIENDS ONLINE', [x, y + 22, w, h])
			return
		}
		const heading = smaller(44, h - ROW)
		caption(pen, 'TELEPORT TO', [x, y, w, heading], INK, 1.9)
		position(this.list, [x, y + heading, w, h - heading])
		const columns = this.rows.length > 4 ? 2 : 1
		const height = Math.ceil(this.rows.length / columns) * ROW
		this.ink.resize(w, height)
		this.ink.reset(71)
		this.ink.g.canvas.style.setProperty('height', `${height}px`)
		Array.forEach(this.rows, (item, index) => {
			const row = cell([0, Math.floor(index / columns) * ROW, w, ROW], columns, index % columns, 10)
			position(item.button, row)
			const [left, top, width] = row
			const end = left + width - 9
			this.ink.line([left + 4, top + 2, end, Number.increment(top)], WEIGHT.fine, GREY)
			this.ink.line([end - 10, top + 19, end, top + 26, end - 11, top + 34], 3, RED)
			const unit = smaller(2.4, (width - 34) / larger(1, textWidth(item.visitor.name, 1)))
			this.ink.write(item.visitor.name, left + 9, top + 26 - 3 * unit, {colour: INK, unit, width: WEIGHT.letter})
		})
	}
}
