import {execFileSync} from 'node:child_process'

/** @typedef {{add: number[][], chg: number[][], del: number[][], end: number, key: string, kind?: string, label: string, parts: number[][], press?: number, rect?: number[], start: number}} Mark */
/** @typedef {{result: {build: string, marks: Mark[], outcomes: string[], viewport: number[]}, startedAt: string, video: string}} Recording */
/** @typedef {{after: Recording, before?: Recording, out: string}} Cut */
/** @typedef {{build: string, name: string, scale: number, steps: Mark[], video: string, viewport: number[]}} Side */
/** @typedef {[number | undefined, number | undefined, number, number]} Pair */
/** @typedef {{a?: number, aAt: number, b?: number, bAt: number, duration: number, from: number}} Column */

export const HOLD = 1.5

/** @param {string} name @param {Recording} recording @returns {Side} */
export function load(name, recording) {
	const {build} = recording.result
	if (!/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/u.test(build)) throw new Error(`${name}: missing capture build ID`)
	const failed = recording.result.outcomes.find(outcome => outcome.includes(': failed,'))
	if (failed) throw new Error(`${name}: ${failed}`)
	if (!recording.result.marks.length) throw new Error(`${name}: no recorded steps`)
	const width = Number(
		execFileSync(
			'ffprobe',
			['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width', '-of', 'csv=p=0', recording.video],
			{encoding: 'utf8'}
		).trim()
	)
	const zero = Date.parse(recording.startedAt)
	/** @param {number} epoch */
	function at(epoch) {
		return (epoch - zero) / 1000
	}
	const steps = recording.result.marks.map(mark => ({
		...mark,
		end: at(mark.end),
		press: mark.press && at(mark.press),
		start: at(mark.start)
	}))
	return {
		build,
		name,
		scale: width / recording.result.viewport[0],
		steps,
		video: recording.video,
		viewport: recording.result.viewport
	}
}

// Keep matching gestures side by side: the same action can produce a different result.
/** @param {number | undefined} b @param {number | undefined} a @param {number} bAt @param {number} aAt @returns {Pair} */
function slot(b, a, bAt, aAt) {
	return [b, a, bAt, aAt]
}
/** @param {string[]} a @param {string[]} b @returns {Pair[]} */
function columns(a, b) {
	/** @type {number[][]} */
	const table = Array.from({length: a.length + 1}, () => new Array(b.length + 1).fill(0))
	/** @param {number} i @param {number} j @returns {number} */
	function score(i, j) {
		if (a[i] === b[j]) return table[i + 1][j + 1] + 1
		return Math.max(table[i + 1][j], table[i][j + 1])
	}
	a.map((_, n) => a.length - 1 - n).forEach(i => {
		b.map((_, n) => b.length - 1 - n).forEach(j => {
			table[i][j] = score(i, j)
		})
	})
	/** @param {number} i @param {number} j @param {number[]} dels @returns {[number, number[]]} */
	function dropped(i, j, dels) {
		if (i >= a.length || (j < b.length && (a[i] === b[j] || table[i + 1][j] < table[i][j + 1]))) return [i, dels]
		return dropped(i + 1, j, [...dels, i])
	}
	/** @param {number} i @param {number} j @param {number[]} adds @returns {[number, number[]]} */
	function added(i, j, adds) {
		if (j >= b.length || (i < a.length && (a[i] === b[j] || table[i][j + 1] < table[i + 1][j]))) return [j, adds]
		return added(i, j + 1, [...adds, j])
	}
	/** @param {number} i @param {number} j @returns {Pair[]} */
	function walk(i, j) {
		if (i >= a.length && j >= b.length) return []
		if (i < a.length && j < b.length && a[i] === b[j]) return [slot(i, j, i, j), ...walk(i + 1, j + 1)]
		const [nextI, dels] = dropped(i, j, [])
		const [nextJ, adds] = added(nextI, j, [])
		// A step that ties both ways is taken from a, so the walk always moves.
		if (dels.length + adds.length === 0) return [slot(i, undefined, i, j), ...walk(i + 1, j)]
		return [
			...Array.from({length: Math.max(dels.length, adds.length)}, (_, n) =>
				slot(dels[n], adds[n], dels[n] ?? nextI, adds[n] ?? nextJ)
			),
			...walk(nextI, nextJ)
		]
	}
	return walk(0, 0)
}

/** @param {Side | undefined} side @param {number | undefined} step */
export function labelOf(side, step) {
	if (!side || step === undefined) return ''
	return side.steps[step].label
}

/** @param {Side | undefined} side @param {number | undefined} step */
function length(side, step) {
	if (!side || step === undefined) return 0
	const mark = side.steps[step]
	return mark.end - mark.start + HOLD * Number([...mark.add, ...mark.chg, ...mark.del].length > 0)
}

/** @param {Side | undefined} before @param {Side} after @returns {Pair[]} */
function align(before, after) {
	if (!before) return after.steps.map((_, j) => slot(undefined, j, 0, j))
	return columns(
		before.steps.map(step => step.key),
		after.steps.map(step => step.key)
	)
}
// Before's and After's steps in one run of columns, with how long each column lasts and the whole cut.
/** @param {Side | undefined} before @param {Side} after */
export function timelineOf(before, after) {
	if (!after.steps.length || (before && !before.steps.length)) throw new Error('Empty recording')
	let clock = 0
	const timeline = align(before, after).map(([b, a, bAt, aAt]) => {
		const from = clock
		const duration = Math.max(length(before, b), length(after, a))
		clock += duration
		return {a, aAt, b, bAt, duration, from}
	})
	return {clock, timeline, total: clock + HOLD}
}
