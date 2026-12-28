// From navigation to the first picture, working controls and the end of the opening.
import {Array, Number, Predicate} from 'effect'

export function markStartPhase(label: string) {
	performance.mark(`signal:${label}`)
}

export class StartTracker {
	private workMs = 0
	private firstMs = 0
	private gpuMs = 0
	private loadMs = 0

	private readyMs = 0
	private runsMs = 0

	noteGpu() {
		if (this.gpuMs === 0) this.gpuMs = Number.round(performance.now(), 0)
	}

	notePart(workMs: number) {
		this.workMs += workMs
	}

	noteLoad() {
		if (this.loadMs === 0) this.loadMs = Number.round(performance.now(), 0)
	}

	noteFirst() {
		if (this.firstMs === 0) this.firstMs = Number.round(performance.now(), 0)
	}

	noteRuns() {
		if (this.runsMs === 0) this.runsMs = Number.round(performance.now(), 0)
	}

	noteReady() {
		if (this.readyMs === 0) this.readyMs = Number.round(performance.now(), 0)
	}

	get first() {
		return this.firstMs
	}
	get ready() {
		return this.readyMs > 0
	}

	snapshot() {
		return {
			bytes: Array.reduce(performance.getEntries(), 0, (total, entry) =>
				entry instanceof PerformanceResourceTiming ? total + entry.transferSize : total
			),
			first: this.firstMs,
			gpu: this.gpuMs,
			kept:
				Predicate.hasProperty(navigator, 'serviceWorker') && Predicate.isNotNull(navigator.serviceWorker.controller),
			load: this.loadMs,
			ready: this.readyMs,
			runs: this.runsMs,
			work: Number.round(this.workMs, 0)
		}
	}
}
