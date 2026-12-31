// The sources that are heard, how many there may be, and how a value moves without a click.
// Clearing from t=0 after anchoring the intrinsic value keeps AudioParam timelines O(1)
// across multi-minute sessions in both WebKit and Chromium with zero audible clicks.
import {Array, Function, MutableHashMap, MutableHashSet, Option, pipe} from 'effect'

import type {Ear} from './ear.ts'

import {larger} from '#rules/math.ts'

// The part of an AudioParam that is used here.
export type AutomatedParam = {
	readonly cancelScheduledValues: (from: number) => unknown
	readonly exponentialRampToValueAtTime: (value: number, at: number) => unknown
	readonly setTargetAtTime: (value: number, from: number, eases: number) => unknown
	readonly setValueAtTime: (value: number, at: number) => unknown
	value: number
}
export type Joined = {readonly disconnect: () => void}
export type TrackableSource = Joined & {
	readonly addEventListener: (type: 'ended', listener: () => void, options: {readonly once?: boolean}) => void
}

export type SoundStats = {
	readonly created: number
	readonly nodes: number
	readonly peakNodes: number
	readonly peakVoices: number
	readonly voices: number
}

export const EMPTY_SOUND_STATS: SoundStats = {created: 0, nodes: 0, peakNodes: 0, peakVoices: 0, voices: 0}

function anchor(param: AutomatedParam, value: number, now: number) {
	const p = param
	p.value = value
	p.cancelScheduledValues(0)
	p.setValueAtTime(value, now)
}

export function slewParam(param: AutomatedParam, target: number, now: number, timeConstant: number) {
	anchor(param, param.value, now)
	param.setTargetAtTime(target, now, timeConstant)
}

export function rampExpParam(param: AutomatedParam, target: number, now: number, endTime: number) {
	anchor(param, larger(0.001, param.value), now)
	param.exponentialRampToValueAtTime(target, endTime)
}

export class VoiceTracker {
	private created = 0
	private nodes = 0
	private peakNodes = 0
	private peakVoices = 0
	private voices = 0
	private readonly releases = MutableHashSet.empty<() => void>()
	// The nodes that are there as long as the sound is.
	private readonly fixed: number

	constructor(fixed: number) {
		this.fixed = fixed
	}

	// Reserve the last eight sources for four simultaneous layered contacts.
	room(count: number, options: {readonly contact?: boolean} = {}) {
		return this.voices + count <= (options.contact === true ? 32 : 24)
	}

	private count(voices: number, nodes: number) {
		this.voices += voices
		this.nodes += nodes
		this.peakVoices = larger(this.peakVoices, this.voices)
		this.peakNodes = larger(this.peakNodes, this.nodes)
	}

	// Lets go of the nodes once, as soon as the last of its sources is over or whoever is given this ends it.
	track(sources: readonly TrackableSource[], nodes: readonly Joined[], done: () => void) {
		const left = {sources: sources.length}
		const release = () => {
			if (!MutableHashSet.has(this.releases, release)) return
			MutableHashSet.remove(this.releases, release)
			for (const node of nodes) node.disconnect()
			this.count(-sources.length, -nodes.length)
			done()
		}
		MutableHashSet.add(this.releases, release)
		this.count(sources.length, nodes.length)
		this.created += 1
		for (const source of sources) {
			source.addEventListener(
				'ended',
				() => {
					left.sources -= 1
					if (left.sources === 0) release()
				},
				{once: true}
			)
		}
		return release
	}

	releaseAll() {
		for (const release of Array.fromIterable(this.releases)) release()
	}

	snapshot(window: {readonly ends: boolean}) {
		const result = {
			created: this.created,
			nodes: this.fixed + this.nodes,
			peakNodes: this.fixed + this.peakNodes,
			peakVoices: this.peakVoices,
			voices: this.voices
		} satisfies SoundStats
		if (window.ends) {
			this.created = 0
			this.peakVoices = this.voices
			this.peakNodes = this.nodes
		}
		return result
	}
}

// Where a sound goes, and for whose ear.
export type Out = {
	readonly audio: AudioContext
	readonly ear: Ear
	readonly to: AudioNode
	readonly tracker: VoiceTracker
}

export type SourceOptions = {
	readonly delay?: number
	// Seconds into the sample.
	readonly from?: number
	readonly gain: number
	readonly loop?: boolean
	// None for what stands in the middle and stays there.
	readonly pan: Option.Option<number>
	readonly rate: number
}

// One sound as it plays: its samples at one speed, how loud and on which side.
export class Voice {
	readonly gain: GainNode
	readonly source: AudioBufferSourceNode
	private level: number
	private readonly pan: Option.Option<StereoPannerNode>
	private side: number

	constructor(out: Out, samples: readonly [AudioBuffer, ...AudioBuffer[]], start: SourceOptions, done: () => void) {
		const [first, ...more] = samples
		this.level = start.gain
		this.side = Option.getOrElse(start.pan, Function.constant(0))
		this.gain = out.audio.createGain()
		this.gain.gain.value = start.gain
		this.pan = Option.map(start.pan, side => {
			const pan = out.audio.createStereoPanner()
			pan.pan.value = side
			this.gain.connect(pan)
			pan.connect(out.to)
			return pan
		})
		if (Option.isNone(this.pan)) this.gain.connect(out.to)
		const play = (sample: AudioBuffer) => {
			const source = out.audio.createBufferSource()
			source.buffer = sample
			source.loop = start.loop === true
			source.playbackRate.value = start.rate
			source.connect(this.gain)
			source.start(out.audio.currentTime + (start.delay ?? 0), start.from ?? 0)
			return source
		}
		this.source = play(first)
		const sources = [this.source, ...Array.map(more, play)]
		out.tracker.track(sources, [...sources, this.gain, ...Option.toArray(this.pan)], done)
	}

	// As loud as this from now on, unless that is hardly a change.
	loud(level: number, now: number, eases: number, least = 0) {
		if (Math.abs(level - this.level) < least) return
		this.level = level
		slewParam(this.gain.gain, level, now, eases)
	}

	turn(side: number, now: number, eases: number, least = 0) {
		if (Math.abs(side - this.side) < least) return
		this.side = side
		Option.map(this.pan, pan => {
			slewParam(pan.pan, side, now, eases)
		})
	}

	// Fades out and is over a while later.
	hush(now: number, eases: number, till: number) {
		this.loud(0, now, eases)
		this.source.stop(now + till)
	}
}

export type Loop = {quiet: number; readonly voice: Voice}

// What goes on and on in a place, by its name: there while it can be heard, and it keeps its beat while it fades.
export class Loops<Name extends string> {
	private readonly all = MutableHashMap.empty<Name, Loop>()
	private readonly out: Out
	// The level below which nothing is heard.
	private readonly quiet: number

	constructor(out: Out, quiet: number) {
		this.out = out
		this.quiet = quiet
	}

	has(name: Name) {
		return MutableHashMap.has(this.all, name)
	}

	begin(name: Name, sample: () => Option.Option<AudioBuffer>, start: (sample: AudioBuffer) => Partial<SourceOptions>) {
		if (!this.out.tracker.room(1)) return Option.none<Loop>()
		return Option.map(sample(), buffer => {
			const how = {gain: 0, pan: Option.some(0), rate: 1, ...start(buffer)}
			const voice = new Voice(this.out, [buffer], how, () => {
				if (
					pipe(
						this.all,
						MutableHashMap.get(name),
						Option.exists(loop => loop.voice === voice)
					)
				) {
					MutableHashMap.remove(this.all, name)
				}
			})
			const loop: Loop = {quiet: Infinity, voice}
			MutableHashMap.set(this.all, name, loop)
			return loop
		})
	}

	hold(
		name: Name,
		place: {readonly gain: number; readonly pan: number},
		eases: {readonly fades: number; readonly swells: number},
		begin: () => Option.Option<Loop>
	) {
		const now: number = this.out.audio.currentTime
		if (place.gain < this.quiet) {
			this.rest(name, now, eases.fades)
			return
		}
		pipe(
			this.all,
			MutableHashMap.get(name),
			Option.orElse(begin),
			Option.map(loop => {
				const held = loop
				held.quiet = Infinity
				loop.voice.loud(place.gain, now, eases.swells)
				loop.voice.turn(place.pan, now, 0.07)
			})
		)
	}

	private rest(name: Name, now: number, fades: number) {
		pipe(
			this.all,
			MutableHashMap.get(name),
			Option.map(loop => {
				const held = loop
				if (loop.quiet === Infinity) {
					held.quiet = now + fades * 6
					loop.voice.loud(0, now, fades)
				} else if (now >= loop.quiet) {
					MutableHashMap.remove(this.all, name)
					loop.voice.source.stop()
				}
			})
		)
	}

	hush(name: Name, now: number, fades: number) {
		pipe(
			this.all,
			MutableHashMap.get(name),
			Option.map(loop => {
				MutableHashMap.remove(this.all, name)
				loop.voice.hush(now, fades, fades * 6)
			})
		)
	}
}
