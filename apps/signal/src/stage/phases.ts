// How the page opened: its phases one after the other, what each waited for, and the graphics programs it built.
import type {Exit} from 'effect'
import {Array, Function, Number, Option, Record, String, pipe} from 'effect'

import type {Attributes, Spans} from './spans.ts'

import {larger} from '#rules/math.ts'

// A first opening brings at least this much; a later one finds it in the browser.
const FIRST_BYTES = 200_000
const MEASURE = 'signal:'

type Phase = {readonly at: number; readonly end: number; readonly name: string}
export type Compile = {readonly at: number; readonly count: number; readonly group: string; readonly ms: number}

// Times one part of the opening, in the browser's own timeline too.
export function timed(name: string, start: number) {
	performance.measure(`${MEASURE}${name}`, {end: performance.now(), start})
}

function tellDownloads(spans: Spans, parent: ReturnType<Spans['tell']>, files: readonly PerformanceResourceTiming[]) {
	for (const file of files) {
		spans.tell('Open.download', {
			attributes: {
				bytes: file.transferSize,
				// Without its query, which may name who asks.
				file: pipe(String.split(new URL(file.name).pathname, '/'), Array.last, Option.getOrElse(Function.constant('')))
			},
			from: file.startTime,
			// A worker's own file ends on the worker's clock.
			ms: larger(0, file.duration),
			parent
		})
	}
}

export class Phases {
	// When the first picture was there, since the page was asked for.
	private first = 0
	private phase = {at: 0, name: 'page'}
	private ended: readonly Phase[] = []
	private compiles: readonly Compile[] = []
	// Milliseconds waited, by reason.
	private waits: Readonly<Record<string, number>> = {}
	// Graphics programs built, when the last one was, and the longest wait for one.
	private built = 0
	private builtAt = 0
	private silence = 0

	// The phase that starts now ends the one before it.
	opens(name: string) {
		const at = performance.now()
		if (name === 'uncover' && this.first === 0) this.first = at
		this.ended = Array.append(this.ended, {...this.phase, end: at})
		this.phase = {at, name}
	}

	waited(reason: string, ms: number) {
		this.waits = {...this.waits, [reason]: (this.waits[reason] ?? 0) + ms}
	}

	compiled(compile: Compile) {
		this.compiles = Array.append(this.compiles, compile)
	}

	// One more graphics program is there. Whether they come one by one or all at the end says how long silence may last.
	builds() {
		this.silence = this.longestSilence
		this.builtAt = performance.now()
		this.built += 1
	}

	private get longestSilence() {
		if (this.phase.name !== 'graphics') return this.silence
		return larger(this.silence, performance.now() - larger(this.builtAt, this.phase.at))
	}

	// `more` is what the play knows of itself by now.
	tell(spans: Spans, outcome: string, exit: Exit.Exit<void, unknown>, more: Attributes) {
		const now = performance.now()
		const files = Array.filter(
			performance.getEntriesByType('resource'),
			entry => entry instanceof PerformanceResourceTiming
		)
		const bytes = Number.sumAll(Array.map(files, file => file.transferSize))
		const attributes = {
			...more,
			...Record.fromIterableWith(Record.toEntries(this.waits), entry => [
				`gate.${entry[0]}`,
				Number.round(entry[1], 1)
			]),
			...Record.fromIterableWith(this.compiles, one => [`compile.${one.group}`, one.ms]),
			bytes,
			first: Number.round(this.first, 2),
			outcome,
			play: spans.play,
			programs: this.built,
			silence: Number.round(this.longestSilence, 2),
			step: this.phase.name
		}
		const name = bytes < FIRST_BYTES ? 'Play.openAgain' : 'Play.open'
		const root = spans.tell(outcome === 'waiting' ? 'Play.openWaits' : name, {attributes, exit, from: 0, ms: now})
		const phases = Array.append(this.ended, {...this.phase, end: now})
		for (const phase of phases) {
			spans.tell(`Open.${phase.name}`, {from: phase.at, ms: phase.end - phase.at, parent: root})
		}
		for (const one of this.compiles) {
			spans.tell(`Open.compile.${one.group}`, {
				attributes: {count: one.count, target: one.group},
				from: one.at,
				ms: one.ms,
				parent: root
			})
		}
		for (const entry of performance.getEntriesByType('measure')) {
			if (String.startsWith(entry.name, MEASURE)) {
				spans.tell(`Open.${String.replace(entry.name, MEASURE, '')}`, {
					from: entry.startTime,
					ms: entry.duration,
					parent: root
				})
			}
		}
		tellDownloads(spans, root, files)
		spans.say(root, `Play ${spans.play}: ${outcome} after ${Number.round(now / 1000, 1)} s of opening`, {
			...attributes,
			...Record.fromIterableWith(phases, phase => [`open.${phase.name}`, Number.round(phase.end - phase.at, 2)])
		})
	}
}
