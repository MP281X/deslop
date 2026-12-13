// node compare.js <cut.json>: cuts a Before and an After recording into one video, Before above After when the part of the page the steps use is wider than a phone's, else side by side; the tap and each step's `add`, `chg` and `del` boxes are dashed as in the prototype's cards; beside `out` it writes `-strip.png`, how After's screen changed frame by frame, and `-coverage.png`, what each After step touched; see Recording in ../SKILL.md.
import {readFileSync} from 'node:fs'

import {labelOf, load, timelineOf} from './compare-align.js'
import {writeReport} from './compare-report.js'
import {cutVideo} from './compare-video.js'

/** @typedef {import('./compare-align.js').Recording} Recording */
/** @typedef {import('./compare-align.js').Cut} Cut */

/** @type {Cut} */
const cut = JSON.parse(readFileSync(process.argv[2], 'utf8'))

const after = load('after', cut.after)
const before = cut.before && load('before', cut.before)
const sides = [before, after].filter(side => side !== undefined)
const schedule = timelineOf(before, after)
cutVideo(cut.out, sides, schedule)
const report = writeReport(cut.out, after)

console.log(
	JSON.stringify({
		builds: Object.fromEntries(sides.map(side => [side.name, side.build])),
		columns: schedule.timeline.map(col => [labelOf(before, col.b), labelOf(after, col.a)]),
		coverage: report.coverage,
		out: cut.out,
		seconds: schedule.total,
		strip: report.strip
	})
)
