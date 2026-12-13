// Match actions on a fixed viewport, with the result on the left. Keep diagnostics separate.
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
const sides = [after, before].filter(side => side !== undefined)
const schedule = timelineOf(before, after)
cutVideo(cut.out, sides, schedule)
const report = writeReport(cut.out, after)

console.log(
	JSON.stringify({
		builds: Object.fromEntries(sides.map(side => [side.name, side.build])),
		columns: schedule.timeline.map(col => [labelOf(after, col.a), labelOf(before, col.b)]),
		coverage: report.coverage,
		out: cut.out,
		seconds: schedule.total,
		strip: report.strip
	})
)
