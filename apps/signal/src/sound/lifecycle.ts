// Bounded WebAudio parameter automation and voice/node lifecycle tracking.
// Clearing from t=0 after anchoring the intrinsic value keeps AudioParam timelines O(1)
// across multi-minute sessions in both WebKit and Chromium with zero audible clicks.
import {Array, MutableHashMap, Predicate} from 'effect'

import {isFiniteNumber, larger} from '#rules/math.ts'

export type AutomatedParam = {
	cancelScheduledValues: (cancelTime: number) => unknown
	exponentialRampToValueAtTime: (value: number, endTime: number) => unknown
	setTargetAtTime: (target: number, startTime: number, timeConstant: number) => unknown
	setValueAtTime: (value: number, startTime: number) => unknown
	value: number
}

export type DisconnectableNode = {readonly disconnect: () => void}

export type TrackableSource = DisconnectableNode &
	Pick<AudioBufferSourceNode, 'stop'> & {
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

export function slewParam(param: AutomatedParam, target: number, now: number, timeConstant: number, at = now) {
	const p = param
	const current = isFiniteNumber(p.value) ? p.value : target
	p.value = current
	p.cancelScheduledValues(0)
	p.setValueAtTime(current, now)
	p.setTargetAtTime(target, at, timeConstant)
}

export function rampExpParam(param: AutomatedParam, target: number, now: number, endTime: number, floor = 0.001) {
	const p = param
	const current = larger(floor, isFiniteNumber(p.value) ? p.value : target)
	p.value = current
	p.cancelScheduledValues(0)
	p.setValueAtTime(current, now)
	p.exponentialRampToValueAtTime(larger(floor, target), endTime)
}

export function setParam(param: AutomatedParam, value: number) {
	const p = param
	p.value = value
	p.cancelScheduledValues(0)
}

export function disconnectNode(node: DisconnectableNode) {
	try {
		node.disconnect()
	} catch {
		// Node already disconnected or context closed.
	}
}

export function stopSource(
	src: TrackableSource,
	options: {readonly onError?: () => void; readonly when?: number} = {}
) {
	try {
		if (Predicate.isUndefined(options.when)) src.stop()
		else src.stop(options.when)
	} catch {
		options.onError?.()
	}
}

export class VoiceTracker {
	private activeNodes = 0
	private activeVoices = 0
	private baseNodes = 0
	private created = 0
	private nextId = 0
	private peakNodes = 0
	private peakVoices = 0
	private readonly releases = MutableHashMap.empty<number, () => void>()

	setBaseNodes(count: number) {
		this.baseNodes = count
		this.peakNodes = larger(this.peakNodes, this.baseNodes + this.activeNodes)
	}

	// Reserve the last eight sources for four simultaneous layered contacts.
	room(count: number, options: {readonly contact?: boolean} = {}) {
		return this.activeVoices + count <= (options.contact === true ? 32 : 24)
	}
	private register(nodeCount: number, voices: number) {
		this.activeVoices += voices
		this.activeNodes += nodeCount
		this.created += 1
		this.peakVoices = larger(this.peakVoices, this.activeVoices)
		this.peakNodes = larger(this.peakNodes, this.baseNodes + this.activeNodes)
		this.nextId += 1
		return this.nextId
	}

	private unregister(id: number, nodeCount: number, voices: number) {
		MutableHashMap.remove(this.releases, id)
		this.activeVoices = larger(0, this.activeVoices - voices)
		this.activeNodes = larger(0, this.activeNodes - nodeCount)
	}

	private bindRelease(voices: number, nodes: readonly DisconnectableNode[], options: {readonly onDone?: () => void}) {
		const count = nodes.length
		const id = this.register(count, voices)
		const state = {done: false}
		const release = () => {
			if (state.done) return
			state.done = true
			for (const node of nodes) disconnectNode(node)
			this.unregister(id, count, voices)
			options.onDone?.()
		}
		MutableHashMap.set(this.releases, id, release)
		return release
	}

	track(src: TrackableSource, nodes: readonly DisconnectableNode[], options: {readonly onDone?: () => void} = {}) {
		const release = this.bindRelease(1, nodes, options)
		src.addEventListener('ended', release, {once: true})
		return release
	}

	trackGroup(
		sources: readonly TrackableSource[],
		nodes: readonly DisconnectableNode[],
		options: {readonly onDone?: () => void} = {}
	) {
		const release = this.bindRelease(sources.length, nodes, options)
		if (Array.isReadonlyArrayEmpty(sources)) return release
		const state = {remaining: sources.length}
		for (const src of sources) {
			src.addEventListener(
				'ended',
				() => {
					state.remaining -= 1
					if (state.remaining <= 0) release()
				},
				{once: true}
			)
		}
		return release
	}

	releaseAll() {
		for (const release of Array.fromIterable(MutableHashMap.values(this.releases))) release()
	}

	snapshot(window: {readonly ends: boolean}) {
		const nodes = this.baseNodes + this.activeNodes
		const result = {
			created: this.created,
			nodes,
			peakNodes: larger(this.peakNodes, nodes),
			peakVoices: larger(this.peakVoices, this.activeVoices),
			voices: this.activeVoices
		} satisfies SoundStats
		if (window.ends) {
			this.created = 0
			this.peakVoices = this.activeVoices
			this.peakNodes = nodes
		}
		return result
	}

	reset() {
		this.baseNodes = 0
		this.activeVoices = 0
		this.activeNodes = 0
	}
}
