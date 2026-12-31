// How large the drawing is on its screen, and how sharp: with fewer pixels while the graphics chip cannot keep up.
import {Number, Option, Schema, Struct, pipe} from 'effect'

// Pixels an unfolded phone is given at most: all of its own would be 4.5 million.
const PHONE_PIXELS = 1_650_000
// Of its pixels to a side: below this the ink lines break up.
const LEAST = 0.7
const STEP = 0.05
// Milliseconds the graphics chip has a picture: fewer than `cool` leave room for more pixels, more than `slow` ask for less.
const LOADS = {desktop: {cool: 19, slow: 33}, phone: {cool: 4.5, slow: 7.5}}
type Load = {readonly cool: number; readonly slow: number}
// Milliseconds between two looks at that.
const LOOKS = 1500
// Milliseconds a change is left alone: the sums the looks read still hold the pictures before it.
const SETTLES = 3500
// Milliseconds a new size has to last: a window under a dragging hand has another with every picture.
const LASTS = 200

export type Device = typeof Device.Type
const Device = Schema.Literals(Struct.keys(LOADS))

export class Sharpness {
	scale = 1
	private changed = 0
	private looked = 0
	private streak = 0
	private readonly load: Load

	constructor(device: Device) {
		this.load = LOADS[device]
	}

	// `drift` is how much slower the processor got since the start: above 1 it is throttled.
	look(now: number, told: {readonly drift: number; readonly gpuMs: number}) {
		if (now - this.looked < LOOKS) return
		this.looked = now
		if (now - this.changed < SETTLES) return
		const cool = told.gpuMs >= 0 && told.gpuMs < this.load.cool
		this.streak = cool && told.drift < 1.1 ? Number.increment(this.streak) : 0
		// The processor's yardstick is noisy. On its own it takes no pixels from a chip that is cool.
		if (told.gpuMs > this.load.slow || (!cool && told.drift > 1.25)) this.turn(now, -STEP)
		else if (this.streak === 4) this.turn(now, STEP)
	}

	private turn(now: number, by: number) {
		const next = pipe(this.scale + by, Number.clamp({maximum: 1, minimum: LEAST}), Number.round(2))
		if (next !== this.scale) this.changed = now
		this.scale = next
		this.streak = 0
	}
}

export type Size = {readonly height: number; readonly width: number}
export function pixelsOf(
	shown: Size,
	options: {readonly density: number; readonly device: Device; readonly scale: number}
) {
	const phone = options.device === 'phone'
	const density = phone ? Number.min(options.density, 2) : options.density
	const pixels = shown.width * shown.height * density ** 2
	const each = density * options.scale * (phone ? Math.sqrt(Number.min(1, PHONE_PIXELS / pixels)) : 1)
	return {
		height: Number.max(1, Math.floor(shown.height * each)),
		width: Number.max(1, Math.floor(shown.width * each))
	} satisfies Size
}

export class Canvas {
	readonly element = document.createElement('canvas')
	readonly sharpness: Sharpness
	private readonly device: Device
	private readonly resized: () => void
	private readonly screen: HTMLElement
	private next = Option.none<Size & {readonly since: number}>()

	constructor(options: {readonly device: Device; readonly resized: () => void; readonly screen: HTMLElement}) {
		this.device = options.device
		this.resized = options.resized
		this.screen = options.screen
		this.sharpness = new Sharpness(options.device)
		this.element.tabIndex = 0
		this.screen.replaceChildren(this.element)
		this.take(this.wanted)
	}

	private get wanted() {
		return pixelsOf(
			{height: this.screen.clientHeight, width: this.screen.clientWidth},
			{density: devicePixelRatio, device: this.device, scale: this.sharpness.scale}
		)
	}

	// With every picture: takes on the size of its screen once that has settled.
	fit(now: number) {
		const wanted = this.wanted
		if (wanted.width === this.element.width && wanted.height === this.element.height) {
			this.next = Option.none()
			return
		}
		const next = pipe(
			this.next,
			Option.filter(one => one.width === wanted.width && one.height === wanted.height),
			Option.getOrElse(() => ({...wanted, since: now}))
		)
		this.next = Option.some(next)
		if (now - next.since < LASTS) return
		this.take(wanted)
		this.resized()
	}

	private take(size: Size) {
		this.element.width = size.width
		this.element.height = size.height
	}
}
