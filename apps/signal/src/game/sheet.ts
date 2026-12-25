// A flat sheet over the picture, drawn on in points at the screen's own sharpness.
import {Number, Option} from 'effect'

export class Sheet {
	w = 1
	h = 1
	protected d = 1
	protected readonly ctx: Option.Option<CanvasRenderingContext2D>
	private readonly cv: HTMLCanvasElement

	constructor(cv: HTMLCanvasElement) {
		this.cv = cv
		this.ctx = Option.fromNullishOr(cv.getContext('2d'))
	}

	size(w: number, h: number, d: number) {
		this.w = Number.max(1, w)
		this.h = Number.max(1, h)
		this.d = d
		this.cv.width = Number.round(this.w * d, 0)
		this.cv.height = Number.round(this.h * d, 0)
	}
}
