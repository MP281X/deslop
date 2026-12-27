// The sounds of a fight, made in code, without files. Five things must be told apart with eyes shut: it landed (a low body and a crunch of bronze), it felled (a stop, then a boom and pieces falling), it was blocked (short, dry, high, no body), it missed (air only), somebody was hit (low, muffled, a tear).
import {Array, Number, Option, Schema} from 'effect'

import {Dice} from './colours.ts'

// Tones that do not agree; the high ones die first.
const STEEL = [1, 1.48, 2.09, 2.76, 3.9]
// What is left of an enemy, coming down.
const PIECES = [820, 1190, 740, 1310, 900, 680, 1120, 630]
// The end of a heavy blow: splinters, by when and how high.
const SPLINTERS = [
	[0.146, 2400],
	[0.193, 2860],
	[0.227, 3320],
	[0.294, 2400]
] as const

export type VoiceName = typeof VoiceName.Type
export const VoiceName = Schema.Literals([
	'blocked',
	'strain',
	'snap',
	'died',
	'dodged',
	'foot',
	'heavy',
	'hurt',
	'killed',
	'landed',
	'missed',
	'parried',
	'red',
	'swing',
	'white'
])

type ToneOptions = {readonly type?: OscillatorType}
type AirOptions = {readonly rise?: number; readonly sharpness?: number; readonly type?: BiquadFilterType}
// From which pitch to which, how long and how loud.
type Slide = readonly [from: number, to: number, lasts: number, peak: number]

export type Studio = {readonly context: BaseAudioContext; readonly noise: AudioBuffer; readonly out: AudioNode}

// One sound on its way out.
class Voice {
	private readonly studio: Studio

	constructor(studio: Studio) {
		this.studio = studio
	}

	private swell(at: number, peak: number, lasts: number, rise: number) {
		const gain = this.studio.context.createGain()
		gain.gain.setValueAtTime(1e-4, at)
		gain.gain.linearRampToValueAtTime(peak, at + rise)
		gain.gain.exponentialRampToValueAtTime(1e-4, at + lasts)
		gain.connect(this.studio.out)
		return gain
	}

	// A tone that slides.
	tone(at: number, slide: Slide, options: ToneOptions = {}) {
		const source = this.studio.context.createOscillator()
		source.type = options.type ?? 'sine'
		source.frequency.setValueAtTime(slide[0], at)
		source.frequency.exponentialRampToValueAtTime(slide[1], at + slide[2])
		source.connect(this.swell(at, slide[3], slide[2], 0.002))
		source.start(at)
		source.stop(at + slide[2] + 0.02)
	}

	// A breath of noise through a filter that slides.
	air(at: number, slide: Slide, options: AirOptions = {}) {
		const source = this.studio.context.createBufferSource()
		const filter = this.studio.context.createBiquadFilter()
		source.buffer = this.studio.noise
		filter.type = options.type ?? 'bandpass'
		filter.Q.value = options.sharpness ?? 1
		filter.frequency.setValueAtTime(slide[0], at)
		filter.frequency.exponentialRampToValueAtTime(slide[1], at + slide[2])
		source.connect(filter).connect(this.swell(at, slide[3], slide[2], options.rise ?? 0.002))
		source.start(at, (at * 7.3) % 0.3)
		source.stop(at + slide[2] + 0.02)
	}

	metal(at: number, base: number, lasts: number, peak: number, parts: readonly number[] = STEEL) {
		Array.forEach(parts, (part, i) => {
			this.tone(at, [base * part, base * part * 0.985, lasts / (1 + i * 0.45), peak / (1 + i * 0.6)], {
				type: i === 0 ? 'triangle' : 'sine'
			})
		})
	}
}

// How heavy a foot falls, and when an edge arrives.
export type Say = {readonly arrives: number; readonly isHeavy: boolean; readonly weight: number}

const VOICES: Readonly<Record<VoiceName, (voice: Voice, at: number, say: Say) => void>> = {
	// Choked at once.
	blocked: (voice, at) => {
		voice.metal(at, 2350, 0.075, 0.75, [1, 1.31, 1.83])
		voice.air(at, [6200, 5200, 0.02, 0.9], {sharpness: 2, type: 'highpass'})
		voice.tone(at, [1480, 1400, 0.04, 0.3], {type: 'square'})
	},
	// And then the ink runs out of him.
	died: (voice, at, say) => {
		VOICES.hurt(voice, at, say)
		voice.tone(at + 0.16, [210, 62, 0.95, 0.55], {type: 'sawtooth'})
		voice.air(at + 0.3, [420, 1200, 1.25, 0.6], {rise: 0.55, sharpness: 1.2})
	},
	dodged: (voice, at) => {
		voice.air(at, [700, 2100, 0.16, 0.5], {rise: 0.05, sharpness: 1.2})
	},
	foot: (voice, at, say) => {
		const pitch = 1 + 0.08 * Math.sin(33 * at)
		voice.air(at, [1050 * pitch, 260, 0.081, say.weight * 0.37], {sharpness: 0.82})
		voice.air(at + 0.012, [3600 * pitch, 1500, 0.079, say.weight * 0.094], {sharpness: 1.3})
		voice.tone(at, [177 * pitch, 62, 0.094, say.weight * 0.086], {type: 'triangle'})
	},
	// A cracked plate, the weight behind it, then the end of the hit-stop.
	heavy: (voice, at) => {
		voice.air(at, [4800, 1300, 0.068, 1.65], {sharpness: 1.25})
		voice.tone(at, [450, 129, 0.143, 0.46], {type: 'triangle'})
		voice.tone(at + 0.004, [169, 41, 0.32, 0.93])
		voice.air(at, [1190, 285, 0.23, 2.42], {sharpness: 0.69})
		voice.metal(at + 0.007, 536, 0.26, 0.48, [1, 1.67, 2.78, 4.27])
		voice.tone(at + 0.119, [147, 53, 0.34, 0.5], {type: 'triangle'})
		voice.air(at + 0.112, [475, 92, 0.37, 1.47], {rise: 0.016, sharpness: 0.58})
		Array.forEach(SPLINTERS, (splinter, i) => {
			voice.air(at + splinter[0], [splinter[1], 1500, 0.042, 0.42 / (1 + 0.43 * i)], {sharpness: 3})
		})
	},
	hurt: (voice, at) => {
		voice.tone(at, [105, 38, 0.3, 0.6])
		voice.tone(at, [330, 120, 0.34, 0.95], {type: 'sawtooth'})
		voice.tone(at, [247, 92, 0.32, 0.7], {type: 'sawtooth'})
		voice.air(at, [520, 260, 0.3, 1.8], {sharpness: 1.4})
	},
	// A crack, nothing for a tenth of a second, then the boom, and what is left of him comes down.
	killed: (voice, at) => {
		const boom = at + 0.11
		voice.air(at, [4200, 1400, 0.05, 1.6], {sharpness: 0.9})
		voice.metal(at, 820, 0.09, 0.5)
		voice.tone(boom, [120, 30, 0.75, 0.7])
		voice.tone(boom, [460, 70, 0.55, 0.42], {type: 'sawtooth'})
		voice.air(boom, [900, 240, 0.6, 1.05], {sharpness: 0.6})
		Array.forEach(PIECES, (pitch, i) => {
			voice.metal(boom + 0.22 + i * 0.085 + 0.03 * (i % 3), pitch, 0.14, 0.42 * (1 - i * 0.08), [1, 1.51, 2.3])
		})
	},
	// The body, the bronze giving way, two chips.
	landed: (voice, at) => {
		voice.tone(at, [190, 52, 0.15, 0.45])
		voice.tone(at, [520, 150, 0.11, 0.55], {type: 'sawtooth'})
		voice.air(at, [1500, 620, 0.11, 1.3], {sharpness: 0.8})
		voice.air(at + 0.01, [4200, 2300, 0.07, 2.4], {sharpness: 1.2})
		voice.metal(at + 0.012, 980, 0.24, 0.55)
		voice.air(at + 0.1, [3000, 3800, 0.05, 1], {sharpness: 5})
		voice.air(at + 0.16, [3400, 2600, 0.05, 0.8], {sharpness: 5})
	},
	missed: (voice, at) => {
		voice.air(at, [900, 330, 0.28, 0.75], {rise: 0.11, sharpness: 1.2})
	},
	// Rings on.
	parried: (voice, at) => {
		voice.metal(at, 1050, 0.85, 0.3, [1, 1.504, 2.02, 2.68, 3.35, 4.4])
		voice.air(at, [6000, 9000, 0.16, 0.3], {sharpness: 0.8, type: 'highpass'})
		voice.tone(at + 0.01, [1575, 1590, 0.9, 0.1])
		voice.tone(at, [130, 60, 0.1, 0.3])
	},
	red: (voice, at) => {
		voice.tone(at, [185, 118, 0.19, 0.16], {type: 'sawtooth'})
		voice.tone(at, [370, 240, 0.14, 0.1], {type: 'triangle'})
	},
	snap: (voice, at) => {
		voice.tone(at, [172, 43, 0.34, 0.64])
		voice.air(at, [4400, 560, 0.21, 0.97], {sharpness: 1.13})
		voice.metal(at + 0.066, 763, 0.7, 0.39, [1, 1.06, 2.12, 3.98])
	},
	strain: (voice, at) => {
		voice.metal(at, 610, 0.51, 0.42, [1, 1.04, 1.871, 2.34])
		voice.air(at, [1330, 3350, 0.47, 0.54], {rise: 0.31, sharpness: 4})
		voice.tone(at, [84, 131, 0.51, 0.21], {type: 'triangle'})
	},
	// Moving air peaks just before the leading edge, not when the thumb came down.
	swing: (voice, at, say) => {
		// Somebody else's may be told when its edge is almost there: what is over is not made up for.
		function before(lead: number) {
			return at + Number.max(0, (say.arrives > 0 ? say.arrives : 0.19) - lead)
		}
		if (say.isHeavy) {
			voice.air(before(0.102), [260, 1200, 0.19, 0.93], {rise: 0.077, sharpness: 1.1})
			voice.air(before(0.153), [147, 550, 0.245, 1.1], {rise: 0.113, sharpness: 0.66})
			voice.air(before(0.052), [2200, 650, 0.137, 0.41], {rise: 0.039, sharpness: 1.4})
		} else {
			voice.air(before(0.102), [540, 1970, 0.19, 0.41], {rise: 0.077, sharpness: 1.1})
		}
	},
	white: (voice, at) => {
		voice.tone(at, [1720, 2180, 0.09, 0.1])
	}
}

export function speak(studio: Studio, name: VoiceName, at: number, say: Say) {
	VOICES[name](new Voice(studio), at, say)
}

// None where the browser has no sound. All voices share one breath of noise, and a press that keeps loud moments whole.
export function openStudio() {
	try {
		const context = new AudioContext()
		const out = context.createDynamicsCompressor()
		out.threshold.value = -14
		out.ratio.value = 5
		out.attack.value = 0.002
		out.release.value = 0.09
		out.connect(context.destination)
		const length = Math.floor(context.sampleRate * 0.8)
		const noise = context.createBuffer(1, length, context.sampleRate)
		const dice = new Dice(9)
		const breath = Float32Array.from({length}, () => Number.decrement(2 * dice.next()))
		noise.copyToChannel(breath, 0)
		return Option.some({context, noise, out})
	} catch {
		return Option.none()
	}
}
