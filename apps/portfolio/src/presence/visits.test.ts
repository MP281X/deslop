import {assert, it} from '@effect/vitest'

import {Array, DateTime, Duration, Option, Struct, pipe} from 'effect'

import {spanOf} from '@deslop/components/format'

import {portfolioNotices} from './notifications.ts'
import {NO_VISITS, VisitLog} from './visits.ts'
import type {Visits} from './visits.ts'

import {VisitReport, VisitorId} from '#presence/contract.ts'

const START = DateTime.makeUnsafe('2026-12-18T10:00:00Z')

function at(seconds: number) {
	return DateTime.addDuration(START, Duration.seconds(seconds))
}

const read = VisitReport.make({
	device: 'phone',
	opened: false,
	printed: false,
	referrer: Option.some('LinkedIn'),
	sections: {contact: 0, education: 0, experience: 200, profile: 40, projects: 10, skills: 0}
})

// A reading visitor: joined at zero, its tab reported what it read, then the room settled at the given second.
function reading(visits: Visits, id: string, seconds: number, report = read) {
	const visitor = VisitorId.make(id)
	return pipe(
		VisitLog.report(VisitLog.enter(visitor, START, {quiet: false})(visits), visitor, report, START, {verified: true}),
		Option.getOrThrow,
		VisitLog.settle(at(seconds))
	)
}

function noticesAt(visits: Visits, seconds: number) {
	return portfolioNotices(
		VisitLog.told(VisitLog.settle(at(seconds))(visits)),
		at(seconds),
		'https://portfolio.example/'
	)
}

it('tells a reading visitor only after twenty seconds, by site and device', () => {
	assert.deepStrictEqual(noticesAt(reading(NO_VISITS, 'a', 5), 5), [])
	const [live] = noticesAt(reading(NO_VISITS, 'a', 5), 120)
	assert.strictEqual(live?.title, 'Someone from LinkedIn is reading your CV')
	assert.strictEqual(live?.body, `On a phone · ${spanOf(Duration.minutes(2))} so far`)
	assert.strictEqual(live?.level, 'passive')
	assert.strictEqual(live?.id, 'visit:a')
	assert.deepStrictEqual(live?.link, Option.some('https://portfolio.example/'))
})

it('never tells a visit that showed no person, nor the owner', () => {
	const bot = VisitLog.enter(VisitorId.make('bot'), START, {quiet: false})(NO_VISITS)
	const owner = VisitLog.enter(VisitorId.make('owner'), START, {quiet: true})(NO_VISITS)
	assert.deepStrictEqual(noticesAt(bot, 60), [])
	assert.deepStrictEqual(noticesAt(VisitLog.human(VisitorId.make('owner'))(owner), 60), [])
})

it('replaces the live notice with a summary that is active only when the CV was printed', () => {
	const [quiet] = noticesAt(VisitLog.leave(VisitorId.make('a'))(reading(NO_VISITS, 'a', 30)), 180)
	assert.strictEqual(quiet?.id, 'visit:a')
	assert.strictEqual(quiet?.title, `Visitor from LinkedIn left after ${spanOf(Duration.minutes(3))}`)
	assert.strictEqual(
		quiet?.body,
		`Read experience ${spanOf(Duration.minutes(3))}, profile ${spanOf(Duration.minutes(1))}`
	)
	assert.strictEqual(quiet?.level, 'passive')
	assert.isTrue(quiet?.replaces)

	const [summary] = noticesAt(
		VisitLog.leave(VisitorId.make('b'))(reading(NO_VISITS, 'b', 30, Struct.assign(read, {printed: true}))),
		60
	)
	assert.strictEqual(summary?.level, 'active')
	assert.match(summary?.body ?? '', /printed the CV$/u)
})

it('forgets a visit that left before it counted, and an ended one after ten minutes', () => {
	const brief = VisitLog.leave(VisitorId.make('a'))(reading(NO_VISITS, 'a', 5))
	assert.deepStrictEqual(brief.visits, {})
	const ended = VisitLog.settle(at(60))(VisitLog.leave(VisitorId.make('a'))(reading(NO_VISITS, 'a', 30)))
	assert.lengthOf(noticesAt(ended, 600), 1)
	assert.deepStrictEqual(VisitLog.settle(at(660))(ended).visits, {})
})

it('takes a tab report at most every five seconds', () => {
	const visits = reading(NO_VISITS, 'a', 30)
	assert.isTrue(Option.isNone(VisitLog.report(visits, VisitorId.make('a'), read, at(2), {verified: true})))
	assert.isTrue(Option.isSome(VisitLog.report(visits, VisitorId.make('a'), read, at(5), {verified: true})))
})

it('folds the fourth visit of an hour and later ones into one digest that stays', () => {
	const notices = noticesAt(
		Array.reduce(['a', 'b', 'c', 'd', 'e'], NO_VISITS, (all, id) => reading(all, id, 30)),
		60
	)
	assert.deepStrictEqual(Array.map(notices, Struct.get('id')), [
		'visit:a',
		'visit:b',
		'visit:c',
		'digest:1797588000000'
	])
	const digest = notices[3]
	assert.match(digest?.title ?? '', /^5 visits since /u)
	assert.strictEqual(digest?.body, 'LinkedIn 5')
	assert.isTrue(digest?.lasting)
	assert.strictEqual(digest.level, 'passive')
	assert.deepStrictEqual(noticesAt(reading(NO_VISITS, 'a', 30), 60).length, 1)
})
