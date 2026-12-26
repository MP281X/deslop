// The small canvas under one mark. It is drawn again only when what it shows is new, so at rest nothing is drawn at all.
import {Array, Number, Option, Predicate} from 'effect'

export const INK = '#080706'
export const BONE = '#f2ecdd'
export const RED = '#d8210f'
// What shines for a moment: a loss, a warning.
export const PALE = '#fffaf0'

export type Part = {readonly fill: string; readonly path: Path2D}

export class Sheet {
	private readonly canvas = document.createElement('canvas')
	private density = 1
	private half = 0
	private readonly ink = Option.fromNullishOr(this.canvas.getContext('2d'))
	private key = ''
	private low = 0
	private place = ''
	private seen = ''

	constructor(host: HTMLElement) {
		this.canvas.setAttribute('aria-hidden', 'true')
		this.canvas.style.cssText =
			'position:absolute;left:0;top:0;pointer-events:none;opacity:0;display:block;touch-action:none;will-change:transform,opacity'
		host.append(this.canvas)
	}

	// `half` and `low` are half its width and height, in points.
	size(density: number, half: number, low = half) {
		this.density = density
		this.half = half
		this.low = low
		this.canvas.width = Number.round(half * 2 * density, 0)
		this.canvas.height = Number.round(low * 2 * density, 0)
		this.canvas.style.width = `${this.canvas.width / density}px`
		this.canvas.style.height = `${this.canvas.height / density}px`
		this.key = ''
	}

	// Its middle, on whole pixels, or the edge goes soft.
	put(x: number, y: number) {
		const left = Number.round((x - this.half) * this.density, 0) / this.density
		const top = Number.round((y - this.low) * this.density, 0) / this.density
		const place = `translate(${left}px,${top}px)`
		if (place === this.place) return
		this.place = place
		this.canvas.style.transform = place
	}

	show(strength: number, ms = 0) {
		const seen = `${strength} ${ms}`
		if (seen === this.seen) return
		this.seen = seen
		// oxlint-disable-next-line @deslop/lint/no-restricted-syntax -- A length of time for the browser, not for a reader.
		this.canvas.style.transition = ms > 0 ? `opacity ${ms}ms ease-out` : 'none'
		this.canvas.style.opacity = `${strength}`
	}

	draw(key: string, paint: () => void) {
		if (key === this.key) return
		this.key = key
		Option.map(this.ink, ink => {
			ink.setTransform(1, 0, 0, 1, 0, 0)
			ink.clearRect(0, 0, this.canvas.width, this.canvas.height)
			ink.setTransform(this.density, 0, 0, this.density, this.half * this.density, this.low * this.density)
		})
		paint()
	}

	forget() {
		this.key = ''
	}

	line(path: Path2D, colour: string, wide: number) {
		const ink = Option.getOrUndefined(this.ink)
		if (Predicate.isUndefined(ink)) return
		ink.lineJoin = 'round'
		ink.lineWidth = wide
		ink.strokeStyle = colour
		ink.stroke(path)
	}

	flood(path: Path2D, colour: string) {
		const ink = Option.getOrUndefined(this.ink)
		if (Predicate.isUndefined(ink)) return
		ink.fillStyle = colour
		// oxlint-disable-next-line @deslop/lint/no-native-method-call -- CanvasRenderingContext2D.fill is the 2D canvas API, not Array.prototype.fill.
		ink.fill(path)
	}

	// All marks of a sheet are one cut-out: every edge first, then every fill.
	cut(parts: readonly Part[]) {
		Array.forEach(parts, part => {
			this.line(part.path, INK, 7)
		})
		Array.forEach(parts, part => {
			this.line(part.path, BONE, 4.6)
		})
		Array.forEach(parts, part => {
			this.flood(part.path, part.fill)
		})
	}
}
