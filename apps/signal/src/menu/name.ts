// The name he goes by. He types into a field that is not seen, and the pen writes it on the paper.
import {Option, String} from 'effect'

import type {Rect} from './controls.ts'
import {textWidth} from './glyphs.ts'
import {INK, RED, WEIGHT} from './ink.ts'
import type {Pen} from './pen.ts'
import {hand} from './settings.ts'

import {smaller} from '#rules/math.ts'
import {NAME_MAX, NAME_MIN, cleanName, scrubTypedName} from '#rules/names.ts'

function current() {
	return String.isNonEmpty(hand.shownName) ? hand.shownName : hand.name
}

export class NameBox {
	readonly node = document.createElement('input')
	typing = false
	private readonly draw: () => void
	private edited = false
	private readonly rename: (name: string) => void
	private seen = current()

	constructor(draw: () => void, rename: (name: string) => void) {
		this.draw = draw
		this.rename = rename
		this.node.type = 'text'
		this.node.ariaLabel = 'Name'
		this.node.maxLength = NAME_MAX
		this.node.autocomplete = 'off'
		this.node.autocapitalize = 'characters'
		this.node.spellcheck = false
		this.node.enterKeyHint = 'done'
		this.node.value = this.seen
		this.node.addEventListener('focus', () => {
			this.typing = true
			this.forget()
			this.draw()
		})
		this.node.addEventListener('input', () => {
			const scrubbed = scrubTypedName(this.node.value)
			if (this.node.value !== scrubbed) this.node.value = scrubbed
			this.edited = true
			this.draw()
		})
		this.node.addEventListener('blur', () => {
			this.typing = false
			if (this.edited) this.commit(this.node.value)
			this.forget()
			this.draw()
		})
		this.node.addEventListener('keydown', event => {
			event.stopPropagation()
			if (event.isComposing || (event.key !== 'Escape' && event.key !== 'Enter')) return
			event.preventDefault()
			if (event.key === 'Escape') this.forget()
			this.node.blur()
		})
	}

	private forget() {
		this.edited = false
		this.node.value = current()
	}

	private commit(name: string) {
		if (name.length < NAME_MIN || Option.isNone(cleanName(name)) || name === current()) return
		this.rename(name)
		this.seen = current()
	}

	// Whether the server has just given him another name than the one that is written.
	renamed() {
		const now = current()
		if (this.seen === now) return false
		this.seen = now
		if (!this.typing) this.node.value = now
		return !this.typing
	}

	write(pen: Pen, rect: Rect, scale: number) {
		const [x, y, w] = rect
		const text = this.typing ? this.node.value : current()
		const unit = smaller(scale * 1.36, (w - 14) / 55)
		pen.reset(83)
		pen.write('NAME', x + 4, y + 4, {colour: INK, unit: scale, width: 1.1})
		pen.line([x + 4, y + 46, x + w - 4, y + 45], this.typing ? WEIGHT.edge : WEIGHT.rule, this.typing ? RED : INK)
		pen.write(text, x + 6, y + 25, {colour: INK, unit, width: 1.25})
		if (!this.typing) return
		const end = x + 8 + textWidth(text, unit) + 1.45 * unit
		pen.line([end, y + 24, end, y + 24 + 7 * unit], 2.4, RED)
	}
}
