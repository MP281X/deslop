import {Array, Effect, Number, Option, Predicate, String, Struct} from 'effect'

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

function caption(pen: Pen, text: string, rect: Rect, look: {readonly colour?: string; readonly scale?: number} = {}) {
	const [x, y, w, h] = rect
	const unit = smaller(look.scale ?? 2.2, (w - 14) / textWidth(text, 1))
	pen.write(text, x + (w - textWidth(text, unit)) / 2, y + h / 2 - 3 * unit, {
		colour: look.colour ?? INK,
		unit,
		width: WEIGHT.letter
	})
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

	// The row he picked may have left, or all may have while the line was cut.
	private keep(meets: {readonly same: boolean}) {
		Option.map(this.selected, selected => {
			if (!meets.same) {
				this.message = 'DISCONNECTED'
				this.pending = false
			}
			if (!meets.same || this.pending) return
			const row = Array.findFirst(this.rows, one => one.visitor.visit === selected.visit)
			if (Option.isNone(row)) this.message = 'FRIEND LEFT'
			else this.selected = Option.map(row, Struct.get('visitor'))
		})
	}

	sync() {
		const roster = this.link.roster()
		if (roster === this.roster) return
		const meet = Option.map(this.roster, Struct.get('meet'))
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
		this.keep({same: Option.getOrUndefined(roster)?.meet === Option.getOrUndefined(meet)})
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

	private title() {
		if (this.pending) return 'TRAVELLING'
		return String.isNonEmpty(this.message) ? this.message : 'TELEPORT TO'
	}

	private confirm(pen: Pen, visitor: LobbyVisitor, area: Rect) {
		const [x, y, w, h] = area
		const half = (h - ROW) / 2
		const actions: Rect = [x, y + h - ROW, w, ROW]
		const warning = String.isNonEmpty(this.message)
		caption(pen, this.title(), [x, y, w, half], {colour: warning ? RED : INK, scale: 1.9})
		caption(pen, visitor.name, [x, y + half, w, half], {scale: 2.8})
		if (this.pending) return
		const back = warning ? actions : cell(actions, 2, 0)
		position(this.cancel, back)
		this.cancel.ariaLabel = warning ? 'Back' : 'Cancel'
		caption(pen, warning ? 'BACK' : 'CANCEL', back)
		if (warning) return
		position(this.travel, cell(actions, 2, 1))
		caption(pen, 'TELEPORT', cell(actions, 2, 1), {colour: RED})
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
		caption(pen, 'TELEPORT TO', [x, y, w, heading], {scale: 1.9})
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
