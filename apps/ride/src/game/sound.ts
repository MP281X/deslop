// Procedural Web Audio synthesis: two ingredients (a puff of noise and a tone) plus battle drums.
import {Array, Function, Number, Option, Predicate, Tuple, pipe} from 'effect'

export type PuffOptions = {
	readonly dry?: boolean
	readonly in?: number
	readonly type?: BiquadFilterType
	readonly wait?: number
}

export type ToneOptions = {readonly dry?: boolean; readonly in?: number; readonly wait?: number}

type SoundCue = (s: Sound, k: number) => void

function generateImpulse(length: number, sampleRate: number, initialSeed: number) {
	return pipe(
		Array.makeBy(length, Function.identity),
		Array.mapAccum(initialSeed, (seed, i) => {
			const next = (seed * 16_807) % 2_147_483_647
			return [next, Number.decrement(next / 1_073_741_823) * Math.exp((-i / sampleRate) * 3.4)]
		}),
		result => Tuple.make(result[0], new Float32Array(result[1]))
	)
}

const CUES: Readonly<Record<string, SoundCue>> = {
	cash: (s, k) => {
		s.puff(3600, 0.6, 0.2, k, 500)
		s.tone(Number.max(30, 74 - s.step * 3), 0.7 + s.step * 0.08, 1.1 * k, 25, 'triangle')
		const notes = [0, 4, 7, 12, 16, 19] as const
		const count = Number.min(s.step, notes.length)
		for (const i of Array.makeBy(count, Function.identity)) {
			const f = 392 * 2 ** ((notes[i] ?? 0) / 12)
			s.tone(f, 0.9, 0.09 * k, f, 'triangle', {wait: i * 0.028})
		}
	},
	chop: (s, k) => {
		s.puff(2600, 0.7, 0.1, k, 700)
		s.puff(420, 0.6, 0.35, k, 90)
		s.tone(105, 0.34, k, 36, 'triangle')
		s.tone(1180, 0.22, 0.1 * k, 1120, 'square')
	},
	clang: (s, k) => {
		for (const partial of [
			[1870, 0.2],
			[2790, 0.13],
			[4310, 0.08]
		] as const) {
			s.tone(partial[0], 0.34, partial[1] * k, partial[0] * 0.985, 'triangle')
		}
		s.puff(5200, 1.4, 0.05, 0.7 * k, 2600)
	},
	clean: (s, k) => {
		s.puff(2400, 1, 0.14, 0.3 * k, 4600, {dry: true})
	},
	cut: (s, k) => {
		s.puff(3400, 0.8, 0.07, 0.8 * k, 1200)
		s.puff(700, 0.7, 0.16, 0.7 * k, 180)
		s.tone(160, 0.13, 0.7 * k, 52, 'triangle')
	},
	dead: s => {
		s.tone(70, 2.6, 1, 22)
		s.puff(200, 0.5, 2.2, 1, 40)
		const notes = [262, 392, 523, 784] as const
		for (const i of Array.makeBy(notes.length, Function.identity)) {
			const f = notes[i] ?? 262
			s.tone(f, 2.6, 0.12, f, 'triangle', {wait: 0.9 + i * 0.12})
		}
	},
	dodge: (s, k) => {
		s.puff(600, 0.9, 0.17, 0.5 * k, 2400, {dry: true, in: 0.012})
	},
	down: s => {
		s.tone(140, 1, 0.8, 32, 'triangle')
		s.puff(500, 0.6, 0.6, 0.8, 80)
	},
	drum: (s, k) => {
		s.tone(82, 0.32, 0.62 * k, 40, 'sine', {dry: false})
		s.puff(190, 0.8, 0.1, 0.3 * k, 90)
	},
	dry: s => {
		s.puff(1900, 3, 0.03, 0.22, 1700, {dry: true})
	},
	finish: (s, k) => {
		s.puff(3000, 0.6, 0.14, k, 500)
		s.puff(300, 0.5, 0.9, k, 50)
		s.tone(80, 0.9, k, 27, 'triangle')
		for (const f of [523, 784, 1174] as const) s.tone(f, 1.4, 0.07 * k, f * 0.996, 'triangle')
	},
	fizz: (s, k) => {
		s.tone(300, 0.4, 0.25 * k, 90, 'triangle')
		s.puff(900, 1, 0.3, 0.3 * k, 200)
	},
	foot: (s, k) => {
		s.puff(900, 1.1, 0.05, 0.13 * k, 500, {dry: true})
	},
	heave: (s, k) => {
		s.puff(420, 1.2, 0.26, 0.7 * k, 1900, {in: 0.05})
		s.tone(90, 0.2, 0.25 * k, 60)
	},
	hop: (s, k) => {
		s.tone(210, 0.16, 0.5 * k, 520, 'triangle')
		s.puff(700, 1, 0.1, 0.5 * k, 1700, {dry: true})
	},
	hurt: s => {
		s.tone(190, 0.28, 0.8, 60, 'triangle')
		s.puff(1500, 0.8, 0.2, 0.9, 200)
		s.puff(4200, 2, 0.12, 0.3, 3000, {wait: 0.03})
	},
	jab: (s, k) => {
		s.puff(1500, 0.8, 0.2, 0.9 * k, 300)
		s.tone(110, 0.3, 0.8 * k, 40, 'triangle')
	},
	jump: (s, k) => {
		s.puff(420, 1, 0.13, 0.35 * k, 1300, {dry: true})
		s.tone(150, 0.1, 0.14 * k, 250, 'triangle')
	},
	kneel: (s, k) => {
		s.tone(52, 1.2, 1.1 * k, 26)
		s.puff(190, 0.6, 0.9, k, 50)
		s.tone(440, 1.1, 0.12 * k, 436, 'triangle')
		s.tone(660, 1.1, 0.08 * k, 655, 'triangle')
	},
	knock: (s, k) => {
		s.tone(330, 0.2, 0.4 * k, 300, 'triangle')
		s.puff(1200, 1, 0.08, 0.6 * k)
	},
	land: (s, k) => {
		s.puff(260, 0.8, 0.13, 0.5 * k, 110)
		s.tone(90, 0.12, 0.4 * k, 45)
	},
	learned: (s, k) => {
		s.tone(311, 0.7, 0.3 * k, 466, 'triangle', {in: 0.05})
		s.tone(98, 0.6, 0.35 * k, 74, 'sawtooth', {in: 0.08})
	},
	link: (s, k) => {
		const f =
			392 *
			2 **
				(([0, 2, 4, 7, 9, 12, 14, 16, 19, 21][Number.clamp(Number.decrement(s.step), {maximum: 9, minimum: 0})] ?? 0) /
					12)
		s.tone(f, 0.4, 0.2 * k, f, 'triangle')
		s.tone(f * 2, 0.22, 0.07 * k, f * 2)
	},
	lit: (s, k) => {
		s.tone(640, 0.4, 0.34 * k, 655, 'square', {in: 0.006})
		s.tone(963, 0.34, 0.2 * k, 970, 'triangle')
	},
	low: (s, k) => {
		s.tone(41, 1.9, 0.34 * k, 40.5, 'triangle', {in: 0.2})
	},
	mended: (s, k) => {
		s.tone(523, 0.4, 0.14 * k, 523, 'triangle')
		s.tone(784, 0.5, 0.1 * k, 784, 'triangle', {wait: 0.06})
	},
	parry: (s, k) => {
		for (const partial of [
			[1318, 0.3],
			[1976, 0.22],
			[3136, 0.12]
		] as const) {
			s.tone(partial[0], 0.9, partial[1] * k, partial[0] * 0.997, 'triangle')
		}
		s.puff(6000, 0.8, 0.09, k, 1500)
		s.tone(120, 0.3, 0.8 * k, 50)
	},
	plate: (s, k) => {
		s.puff(2700, 0.7, 0.3, 0.9 * k, 800)
		s.tone(230, 0.4, 0.4 * k, 80, 'square')
		s.puff(500, 0.7, 0.3, 0.6 * k, 120, {wait: 0.28})
	},
	raised: (s, k) => {
		const notes = [392, 523, 784] as const
		for (const i of Array.makeBy(notes.length, Function.identity)) {
			const f = notes[i] ?? 392
			s.tone(f, 0.6, 0.2 * k, f, 'triangle', {wait: i * 0.06})
		}
	},
	rim: (s, k) => {
		s.puff(1700, 3, 0.05, 0.2 * k, 1500)
	},
	roar: (s, k) => {
		s.tone(88, 1.5, 0.45 * k, 40, 'sawtooth', {in: 0.1})
		s.tone(133, 1.3, 0.3 * k, 61, 'sawtooth', {in: 0.15})
		s.puff(420, 0.8, 1.5, 0.8 * k, 130, {in: 0.1})
	},
	rope: (s, k) => {
		s.puff(1500, 1.5, 0.12, 0.6 * k, 5200, {dry: true})
		s.tone(420, 0.2, 0.2 * k, 1100, 'triangle', {wait: 0.05})
	},
	shut: (s, k) => {
		s.puff(420, 0.8, 0.2, 0.8 * k, 130)
		s.tone(94, 0.24, 0.8 * k, 48, 'triangle')
	},
	slam: (s, k) => {
		s.puff(240, 0.5, 0.7, 1.1 * k, 45)
		s.tone(66, 0.8, 1.1 * k, 25)
		s.puff(2100, 0.6, 0.18, 0.55 * k, 500)
	},
	slide: (s, k) => {
		s.puff(500, 0.6, 0.95, 0.9 * k, 260, {in: 0.05})
		s.puff(3100, 2, 0.8, 0.22 * k, 2100)
	},
	slip: (s, k) => {
		s.puff(1500, 2, 0.16, 0.3 * k, 420)
	},
	stone: (s, k) => {
		s.puff(1300, 0.7, 0.13, k, 260)
		s.tone(118, 0.16, 0.8 * k, 60, 'triangle')
		s.puff(3000, 2.4, 0.22, 0.25 * k, 1500, {wait: 0.05})
	},
	sweep: (s, k) => {
		s.puff(260, 0.8, 0.42, k, 1100, {in: 0.08})
		s.tone(75, 0.4, 0.5 * k, 48, 'sawtooth')
	},
	swing: (s, k) => {
		s.puff(900, 1.4, 0.15, 0.4 * k, 3200, {dry: true, in: 0.03})
	},
	tell: (s, k) => {
		s.puff(170, 1.2, 0.45, 0.6 * k, 320, {in: 0.15})
		s.tone(70, 0.4, 0.3 * k, 95, 'sawtooth', {in: 0.12})
	},
	wood: (s, k) => {
		s.tone(236, 0.13, 0.9 * k, 158, 'triangle')
		s.tone(412, 0.07, 0.4 * k, 330, 'square')
		s.puff(760, 1.6, 0.1, 0.8 * k, 300)
	}
}

export class Sound {
	step = 1
	muted = false

	private ctx: Option.Option<AudioContext> = Option.none()
	private out: Option.Option<GainNode> = Option.none()
	private room: Option.Option<GainNode> = Option.none()
	private noise: Option.Option<AudioBuffer> = Option.none()
	private pan = 0
	private at: Option.Option<number> = Option.none()

	get isOpen() {
		return Option.isSome(this.ctx)
	}

	wake() {
		if (Option.isNone(this.ctx)) {
			try {
				const audio = new AudioContext({latencyHint: 'interactive'})
				this.ctx = Option.some(audio)
				this.open(audio)
			} catch {
				return
			}
		}
		Option.map(this.ctx, audio => {
			if (audio.state !== 'running') {
				// oxlint-disable-next-line @deslop/lint/no-native-method-call -- Web Audio resume() returns a DOM Promise ignored when gesture-blocked.
				audio.resume().catch(Function.constUndefined)
			}
		})
	}

	toggleMute() {
		this.muted = !this.muted
		const out = Option.getOrUndefined(this.out)
		if (Predicate.isNotUndefined(out)) {
			out.gain.value = this.muted ? 0 : 0.62
		}
	}

	private open(A: AudioContext) {
		const out = A.createGain()
		out.gain.value = this.muted ? 0 : 0.62
		const limiter = A.createDynamicsCompressor()
		limiter.threshold.value = -14
		limiter.ratio.value = 8
		limiter.attack.value = 0.002
		out.connect(limiter).connect(A.destination)
		const buf = A.createBuffer(1, A.sampleRate * 2, A.sampleRate)
		const [seedAfterNoise, noiseSamples] = pipe(
			Array.makeBy(A.sampleRate * 2, Function.identity),
			Array.mapAccum(7, seed => {
				const next = (seed * 16_807) % 2_147_483_647
				return [next, Number.decrement(next / 1_073_741_823)]
			}),
			result => Tuple.make(result[0], new Float32Array(result[1]))
		)
		buf.copyToChannel(noiseSamples, 0)
		const irLength = Math.floor(A.sampleRate * 1.7)
		const ir = A.createBuffer(2, irLength, A.sampleRate)
		const [seedAfterLeft, leftImpulse] = generateImpulse(irLength, A.sampleRate, seedAfterNoise)
		const [, rightImpulse] = generateImpulse(irLength, A.sampleRate, seedAfterLeft)
		ir.copyToChannel(leftImpulse, 0)
		ir.copyToChannel(rightImpulse, 1)
		const conv = A.createConvolver()
		conv.buffer = ir
		const room = A.createGain()
		room.gain.value = 0.16
		room.connect(conv).connect(limiter)
		this.out = Option.some(out)
		this.room = Option.some(room)
		this.noise = Option.some(buf)
	}

	private route(A: AudioContext, v: GainNode, pan: number, options: {readonly wet: boolean}) {
		const panner = pan === 0 ? undefined : A.createStereoPanner()
		if (Predicate.isNotUndefined(panner)) {
			panner.pan.value = pan
			v.connect(panner)
		}
		const node: AudioNode = panner ?? v
		Option.map(this.out, out => {
			node.connect(out)
		})
		if (options.wet) {
			Option.map(this.room, room => {
				node.connect(room)
			})
		}
	}

	puff(f: number, q: number, len: number, g: number, f2 = f, o: PuffOptions = {}) {
		const audio = Option.getOrUndefined(this.ctx)
		const noise = Option.getOrUndefined(this.noise)
		if (Predicate.isUndefined(audio) || Predicate.isUndefined(noise)) return
		const t = Option.getOrElse(this.at, () => audio.currentTime) + (o.wait ?? 0)
		const s = audio.createBufferSource()
		const l = audio.createBiquadFilter()
		const v = audio.createGain()
		s.buffer = noise
		l.type = o.type ?? 'bandpass'
		l.Q.value = q
		l.frequency.setValueAtTime(f, t)
		l.frequency.exponentialRampToValueAtTime(Number.max(20, f2), t + len)
		v.gain.setValueAtTime(0.0001, t)
		v.gain.exponentialRampToValueAtTime(Number.max(0.0002, g), t + (o.in ?? 0.004))
		v.gain.exponentialRampToValueAtTime(0.0001, t + len)
		s.connect(l).connect(v)
		this.route(audio, v, this.pan, {wet: o.dry !== true})
		s.start(t, (f * 0.137 + t * 0.61) % 1.5)
		s.stop(t + len + 0.02)
	}

	tone(f: number, len: number, g: number, f2 = f, type: OscillatorType = 'sine', o: ToneOptions = {}) {
		const audio = Option.getOrUndefined(this.ctx)
		if (Predicate.isUndefined(audio)) return
		const t = Option.getOrElse(this.at, () => audio.currentTime) + (o.wait ?? 0)
		const s = audio.createOscillator()
		const v = audio.createGain()
		s.type = type
		s.frequency.setValueAtTime(f, t)
		s.frequency.exponentialRampToValueAtTime(Number.max(20, f2), t + len)
		v.gain.setValueAtTime(0.0001, t)
		v.gain.exponentialRampToValueAtTime(Number.max(0.0002, g), t + (o.in ?? 0.003))
		v.gain.exponentialRampToValueAtTime(0.0001, t + len)
		s.connect(v)
		this.route(audio, v, this.pan, {wet: o.dry !== true})
		s.start(t)
		s.stop(t + len + 0.02)
	}

	play(name: string, k = 1, pan = 0, at: Option.Option<number> = Option.none()) {
		if (Option.isNone(this.ctx) || k < 0.03) return
		this.pan = pan
		this.at = at
		const cue = CUES[name]
		if (Predicate.isNotUndefined(cue)) cue(this, Number.min(1.2, k))
	}
}
