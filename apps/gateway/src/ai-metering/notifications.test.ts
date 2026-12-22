import {assert, it} from '@effect/vitest'

import {Array, DateTime, Duration, Option, Predicate, Schema, Struct} from 'effect'

import {noticePayload} from '@deslop/runtime/server/notifications'
import {SessionId, UserId} from '@deslop/runtime/shared/auth'

import {AccessNotice, NewSession, RefusedKey, Spend, Waiting, gatewayNotices, unusualSpend} from './notifications.ts'

const NOTHING = {keys: [], sessions: [], spend: [], waiting: []}
const owner = UserId.make('github:1')

it('requires both a material amount and a spike above the payer’s normal hourly spend', () => {
	assert.isFalse(unusualSpend(4.99, 0))
	assert.isFalse(unusualSpend(6, 48))
	assert.isTrue(unusualSpend(6.01, 48))
	assert.isTrue(unusualSpend(5, 0))
})

it('asks the admins about each waiting person, time-sensitive, with Approve and Deny on that person', () => {
	const [request] = gatewayNotices({
		...NOTHING,
		waiting: [
			Waiting.make({
				id: UserId.make('github:9'),
				name: 'river-fox',
				requestedAt: DateTime.makeUnsafe('2026-12-18T16:38:00Z')
			})
		]
	})
	if (Predicate.isUndefined(request)) return assert.fail('Expected a request')
	assert.deepStrictEqual(
		[request.audience, request.level, request.title, request.subject, request.path],
		[
			'admin',
			'time-sensitive',
			'river-fox wants access',
			Option.some('github:9'),
			Option.some(
				`/?request=github%3A9&requested=${DateTime.toEpochMillis(DateTime.makeUnsafe('2026-12-18T16:38:00Z'))}`
			)
		]
	)
	assert.strictEqual(noticePayload(request).aps.category, 'deslop.access')
})

it('names each request apart, so a notification from an earlier one answers nothing when the person asks again', () => {
	const ids = Array.flatMap(['2026-12-18T16:38:00Z', '2026-12-19T08:00:00Z'], at => {
		const person = Waiting.make({id: UserId.make('github:9'), name: 'river-fox', requestedAt: DateTime.makeUnsafe(at)})
		return Array.map(gatewayNotices({...NOTHING, waiting: [person]}), Struct.get('id'))
	})
	assert.lengthOf(Array.dedupe(ids), 2)
	// Its answer carries that request's own time back.
	assert.deepStrictEqual(
		Array.map(ids, id => {
			const asked = Schema.decodeUnknownSync(AccessNotice)(id)
			return [asked[1], DateTime.formatIso(asked[3])]
		}),
		[
			['github:9', '2026-12-18T16:38:00.000Z'],
			['github:9', '2026-12-19T08:00:00.000Z']
		]
	)
})

it('words a spike with its multiple, its biggest provider and app, and ~ while estimated, at most every three hours', () => {
	const notices = gatewayNotices({
		...NOTHING,
		spend: [
			Spend.make({
				app: Option.some('stash'),
				estimated: true,
				owner,
				previous: 33.6,
				provider: Option.some('anthropic'),
				recent: 5.2
			}),
			Spend.make({
				app: Option.none(),
				estimated: false,
				owner: UserId.make('github:2'),
				previous: 48,
				provider: Option.none(),
				recent: 6
			})
		]
	})
	assert.deepStrictEqual(
		Array.map(notices, notice => [notice.title, notice.body, notice.audience]),
		[['Unusual AI spend', '~$5.20 in the last hour · 3× your usual · mostly Anthropic · called by Stash', {owner}]]
	)
	// It opens the spend over the day it happened in.
	assert.deepStrictEqual(notices[0]?.path, Option.some('/?range=24h'))
	assert.deepStrictEqual(Option.map(notices[0]?.reopen ?? Option.none(), Duration.toHours), Option.some(3))
})

it('tells a payer of a refused key, and of a sign-in from outside the tailnet but not to the phone that made it', () => {
	const away = SessionId.make('away')
	const notices = gatewayNotices({
		...NOTHING,
		keys: [RefusedKey.make({owner, provider: 'anthropic'})],
		sessions: [
			NewSession.make({
				address: Option.some('203.0.113.4'),
				browser: 'Mozilla/5.0 (X11; Linux x86_64; rv:140.0) Gecko/20100101 Firefox/140.0',
				id: away,
				userId: owner
			}),
			NewSession.make({
				address: Option.some('100.64.0.7'),
				browser: 'Safari/605',
				id: SessionId.make('home'),
				userId: owner
			})
		]
	})
	assert.deepStrictEqual(
		Array.map(notices, notice => [notice.id, notice.title, notice.actions, notice.except, notice.path]),
		[
			['key:anthropic', 'Anthropic key stopped working', Option.none(), Option.none(), Option.some('/')],
			[
				'session:away',
				'New sign-in on Firefox, Linux',
				Option.some('session'),
				Option.some(away),
				Option.some('/?person=github%3A1')
			]
		]
	)
})
