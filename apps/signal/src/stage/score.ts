// Plays the parts of the figure and the bar as one, by the share of the work that is done.
import {Array, Number, Option, Result, Tuple} from 'effect'

// The milliseconds in which a stretch of work shows once it is done, and the looks a part's curve is drawn through.
const STRETCH = 160
const LOOKS = 32

// A part comes in while the work goes `from` … `to`; `look` says how it looks `u` of the way. One that is only passing is gone again at the end.
export type Part = {
	readonly el: HTMLElement
	readonly from: number
	readonly look: (u: number) => {readonly opacity: number; readonly transform: string}
	readonly passing: boolean
	readonly to: number
}

// From one share of the work to the next, begun `at` milliseconds into the score. Only ever up to work that is done, never towards a deadline for the next.
type Stretch = {readonly at: number; readonly from: number; readonly to: number}

// The looks of `part` in this stretch, each with its share of the stretch.
function curve(part: Part, stretch: Stretch) {
	if (stretch.to < part.from) return []
	const shares = Array.filterMap(Array.range(0, LOOKS), k => {
		const share = part.from + ((part.to - part.from) * k) / LOOKS
		return share > stretch.from && share <= stretch.to ? Result.succeed(share) : Result.failVoid
	})
	return Array.map([stretch.from, ...shares, ...(stretch.to < part.to ? [stretch.to] : [])], share =>
		Tuple.make(
			(share - stretch.from) / (stretch.to - stretch.from),
			part.look(Number.clamp((share - part.from) / (part.to - part.from), {maximum: 1, minimum: 0}))
		)
	)
}

export class Score {
	private readonly bar: HTMLElement
	private readonly parts: readonly Part[]
	private readonly still: boolean
	private begun = performance.now()
	private heldAt = Option.none<number>()
	private playing: readonly Animation[] = []
	private stretch: Stretch = {at: 0, from: 0, to: 0.045}

	constructor(options: {readonly bar: HTMLElement; readonly parts: readonly Part[]; readonly still: boolean}) {
		this.bar = options.bar
		this.parts = options.parts
		this.still = options.still
		this.plays(this.stretch)
	}

	// The share of the work that shows.
	get share() {
		const gone = Option.getOrElse(this.heldAt, () => performance.now()) - this.begun - this.stretch.at
		return (
			this.stretch.from + (this.stretch.to - this.stretch.from) * Number.clamp(gone / STRETCH, {maximum: 1, minimum: 0})
		)
	}
	get goal() {
		return this.stretch.to
	}

	goesTo(share: number) {
		return this.plays({at: performance.now() - this.begun, from: this.share, to: share})
	}

	hold() {
		if (Option.isSome(this.heldAt)) return
		this.heldAt = Option.some(performance.now())
		for (const animation of this.playing) animation.pause()
	}
	goesOn() {
		Option.map(this.heldAt, at => {
			this.begun += performance.now() - at
			this.heldAt = Option.none()
			for (const animation of this.playing) animation.startTime = this.begun + this.stretch.at
		})
	}

	private plays(stretch: Stretch) {
		const before = this.playing
		this.stretch = stretch
		const bar = this.moves(this.bar, STRETCH, [
			{transform: `translate3d(${Number.decrement(stretch.from) * 100}%,0,0)`},
			{transform: `translate3d(${Number.decrement(stretch.to) * 100}%,0,0)`}
		])
		this.playing = [bar, ...Array.getSomes(Array.map(this.parts, part => this.comes(part)))]
		for (const animation of before) animation.cancel()
		return bar
	}

	private comes(part: Part) {
		if (this.still || this.stretch.from >= part.to) {
			// Without motion a part is simply there once its time has come.
			const here = !this.still || this.stretch.from >= part.from || this.stretch.to === 1
			part.el.style.setProperty('transform', 'none')
			part.el.style.setProperty('opacity', here && !part.passing ? '1' : '0')
			return Option.none()
		}
		const looks = curve(part, this.stretch)
		return Option.map(Array.last(looks), end =>
			this.moves(
				part.el,
				STRETCH * end[0],
				Array.map(looks, look => ({...look[1], offset: look[0] / end[0]}))
			)
		)
	}

	private moves(el: HTMLElement, duration: number, looks: Keyframe[]) {
		const animation = el.animate(looks, {duration, fill: 'both'})
		animation.startTime = this.begun + this.stretch.at
		return animation
	}
}
