import {assert, describe, it} from '@effect/vitest'

import {Array, MutableRef, Schema} from 'effect'

import {VoiceTracker, rampExpParam, setParam, slewParam, stopSource} from './lifecycle.ts'
import type {AutomatedParam, DisconnectableNode, TrackableSource} from './lifecycle.ts'

import {forRange} from '#rules/math.ts'

class FakeParam implements AutomatedParam {
	value: number
	readonly events: {readonly kind: string; readonly time: number; readonly value: number}[] = []
	maxEvents = 0
	private readonly calls: string[] = []

	constructor(initial: number) {
		this.value = initial
	}

	cancelScheduledValues(from: number) {
		this.calls[this.calls.length] = `cancel:${from}:${this.value}`
		const kept = Array.filter(this.events, event => event.time < from)
		this.events.length = 0
		for (const event of kept) this.events[this.events.length] = event
	}

	setValueAtTime(value: number, time: number) {
		this.calls[this.calls.length] = `set:${time}:${value}`
		this.events[this.events.length] = {kind: 'set', time, value}
		if (this.events.length > this.maxEvents) this.maxEvents = this.events.length
	}

	setTargetAtTime(target: number, time: number, _timeConstant: number) {
		this.calls[this.calls.length] = `target:${time}:${target}`
		this.events[this.events.length] = {kind: 'target', time, value: target}
		if (this.events.length > this.maxEvents) this.maxEvents = this.events.length
		this.value = target
	}

	exponentialRampToValueAtTime(target: number, time: number) {
		this.calls[this.calls.length] = `exp:${time}:${target}`
		this.events[this.events.length] = {kind: 'exp', time, value: target}
		if (this.events.length > this.maxEvents) this.maxEvents = this.events.length
		this.value = target
	}

	get history() {
		return this.calls
	}
}

class FakeNode implements DisconnectableNode {
	disconnected = 0

	disconnect() {
		this.disconnected += 1
	}
}

class StopError extends Schema.TaggedError<StopError, {readonly brand: unique symbol}>()('StopError', {}) {}

class FakeSource extends FakeNode implements TrackableSource {
	stopped = false
	private readonly failStop: boolean
	private readonly listeners: (() => void)[] = []

	constructor(options: {readonly failStop?: boolean} = {}) {
		super()
		this.failStop = options.failStop ?? false
	}

	addEventListener(_type: 'ended', listener: () => void) {
		this.listeners[this.listeners.length] = listener
	}

	stop() {
		if (this.failStop) throw StopError.make({})
		this.stopped = true
		this.finish()
	}

	finish() {
		const queued = [...this.listeners]
		this.listeners.length = 0
		for (const listener of queued) listener()
	}
}

describe('webAudio parameter automation and voice lifecycle', () => {
	it('keeps AudioParam timeline strictly bounded while anchoring intrinsic value before cancel', () => {
		const param = new FakeParam(0.25)

		forRange(1, 500, step => {
			slewParam(param, 0.1 + (step % 5) * 0.15, step * 0.05, 0.09)
		})
		assert.isAtMost(param.maxEvents, 2)
		assert.isAtMost(param.events.length, 2)
		assert.strictEqual(param.history[0], 'cancel:0:0.25')

		// Reapplying a scheduled fade after a slew keeps its start time and bounds the timeline.
		slewParam(param, 0, 10, 0.012, 10.25)
		assert.strictEqual(param.events.length, 2)
		assert.strictEqual(param.events[0]?.time, 10)
		assert.strictEqual(param.events[1]?.time, 10.25)
		slewParam(param, 0.85, 10.15, 0.03)
		param.setTargetAtTime(0, 10.25, 0.012)
		assert.strictEqual(param.events.length, 3)
		assert.strictEqual(param.events[2]?.time, 10.25)
		assert.strictEqual(param.events[2]?.value, 0)

		const freq = new FakeParam(20_000)
		forRange(1, 100, step => {
			rampExpParam(freq, step % 2 === 0 ? 520 : 20_000, step, step + 0.1, 200)
		})
		assert.isAtMost(freq.maxEvents, 2)
		assert.isAtMost(freq.events.length, 2)

		setParam(freq, 1.25)
		assert.strictEqual(freq.events.length, 0)
		assert.strictEqual(freq.value, 1.25)
	})

	it('disconnects every tracked voice and group exactly once and returns counts to baseline', () => {
		const tracker = new VoiceTracker()
		tracker.setBaseNodes(3)

		const sources = Array.empty<FakeSource>()
		const nodes = Array.empty<FakeNode>()
		forRange(0, 200, () => {
			const src = new FakeSource()
			const gain = new FakeNode()
			const pan = new FakeNode()
			sources[sources.length] = src
			nodes[nodes.length] = src
			nodes[nodes.length] = gain
			nodes[nodes.length] = pan
			tracker.track(src, [src, gain, pan])
		})

		const during = tracker.snapshot({ends: false})
		assert.strictEqual(during.voices, 200)
		assert.strictEqual(during.nodes, 603)
		assert.strictEqual(during.peakVoices, 200)
		assert.strictEqual(during.created, 200)

		for (const src of sources) src.finish()
		const after = tracker.snapshot({ends: true})
		assert.strictEqual(after.voices, 0)
		assert.strictEqual(after.nodes, 3)
		assert.strictEqual(after.peakVoices, 200)
		assert.strictEqual(after.created, 200)
		assert.isTrue(Array.every(nodes, node => node.disconnected === 1))

		const nextWindow = tracker.snapshot({ends: false})
		assert.strictEqual(nextWindow.created, 0)
		assert.strictEqual(nextWindow.peakVoices, 0)
		assert.strictEqual(nextWindow.peakNodes, 3)

		// Group tracking waits for all sources to finish, and releaseAll cleans up immediately.
		const sA = new FakeSource()
		const sB = new FakeSource()
		const gA = new FakeNode()
		const gB = new FakeNode()
		const sharedPan = new FakeNode()
		tracker.trackGroup([sA, sB], [sA, gA, sB, gB, sharedPan])
		assert.strictEqual(tracker.snapshot({ends: false}).voices, 2)
		sA.finish()
		assert.strictEqual(tracker.snapshot({ends: false}).voices, 2)
		assert.strictEqual(sharedPan.disconnected, 0)
		tracker.releaseAll()
		assert.strictEqual(tracker.snapshot({ends: false}).voices, 0)
		assert.strictEqual(tracker.snapshot({ends: false}).nodes, 3)
		assert.strictEqual(sharedPan.disconnected, 1)

		// Calling stopSource on an already-stopped source invokes onError fallback cleanly.
		const broken = new FakeSource({failStop: true})
		const fallback = MutableRef.make(0)
		stopSource(broken, {
			onError: () => {
				MutableRef.increment(fallback)
			},
			when: 0.1
		})
		assert.strictEqual(fallback.current, 1)
	})
})

it('reserves four layered strikes when other sources fill the mix', () => {
	const tracker = new VoiceTracker()
	forRange(0, 24, () => {
		const src = new FakeSource()
		tracker.track(src, [src])
	})
	assert.isFalse(tracker.room(1))
	forRange(0, 4, () => {
		assert.isTrue(tracker.room(2, {contact: true}))
		const pair = [new FakeSource(), new FakeSource()]
		tracker.trackGroup(pair, pair)
	})
	assert.isFalse(tracker.room(1, {contact: true}))
	tracker.releaseAll()
	assert.strictEqual(tracker.snapshot({ends: true}).peakVoices, 32)
	assert.isTrue(tracker.room(1))
})
