import {assert, it} from '@effect/vitest'

import {Array, Cause, DateTime, Option, Struct} from 'effect'

import {AsyncResult} from 'effect/reactivity'

import {inZone} from '@deslop/components/format'
import {AuthError, AuthReason} from '@deslop/runtime/shared/auth'

import {lookingOf} from './screen.ts'
import type {LookingRead} from './screen.ts'

import {Looker, Looking, VisitorId} from '#presence/contract.ts'

const AT = DateTime.makeUnsafe('2026-12-18T10:42:00Z')

function person(name: string, pages: {readonly onCv: boolean; readonly onProfile: boolean}) {
	return Looker.make({github: false, id: VisitorId.make(`v-${name}`), name, ...pages})
}

const looking = Looking.make({
	visitors: [
		person('public-login', {onCv: true, onProfile: false}),
		person('Guest-3fa2c1', {onCv: false, onProfile: true}),
		person('Guest-91be04', {onCv: true, onProfile: true})
	]
})

it('heads the page with how many look now and how many have the CV open, and names them', () => {
	const found = lookingOf(AsyncResult.success(looking), Option.some(AT))
	assert.strictEqual(found.line, 'Live · 3 looking now · 2 on CV')
	assert.deepStrictEqual(found.summary, Option.some('3 looking now · 2 on CV'))
	assert.strictEqual(found.title, '3 looking now')
	assert.strictEqual(found.subtitle, 'public-login, Guest-3fa2c1, and Guest-91be04')
	assert.strictEqual(found.tap, 'toggle')
	assert.deepStrictEqual(Array.map(found.people, Struct.get('where')), ['CV', 'Profile', 'Profile and CV'])
})

it('names three and counts the rest', () => {
	const many = Looking.make({
		visitors: Array.map(['a', 'b', 'c', 'd', 'e'], name => person(name, {onCv: false, onProfile: true}))
	})
	assert.strictEqual(lookingOf(AsyncResult.success(many), Option.none()).subtitle, 'a, b, c and 2 more')
})

it('says nobody is looking without opening anything, and keeps the row in place', () => {
	const found = lookingOf(AsyncResult.success(Looking.make({visitors: []})), Option.some(AT))
	assert.strictEqual(found.line, 'Live · No visitors now')
	assert.strictEqual(found.title, 'No visitors now')
	assert.strictEqual(found.tap, 'none')
})

it('keeps the last answer through an outage, marked with when it came', () => {
	const outage: LookingRead = AsyncResult.failure(
		Cause.fail(AuthError.make({message: 'down', reason: AuthReason.cases.Unavailable.make({})})),
		{previousSuccess: Option.some(AsyncResult.success(looking))}
	)
	const found = lookingOf(outage, Option.some(AT))
	assert.strictEqual(found.line, `Updated ${inZone(AT, 'minute')} · 3 looking now · 2 on CV`)
	assert.strictEqual(found.tap, 'toggle')
})

it('asks the owner to sign in when the server does, and never replaces the CV', () => {
	const signIn: LookingRead = AsyncResult.failure(
		Cause.fail(AuthError.make({message: 'Sign in', reason: AuthReason.cases.SignIn.make({})}))
	)
	const found = lookingOf(signIn, Option.none())
	assert.strictEqual(found.line, 'Offline')
	assert.strictEqual(found.tap, 'signIn')
	assert.isTrue(Option.isNone(found.summary))
})

it('tells an account that is not the owner that visitors are the owner’s', () => {
	const refused: LookingRead = AsyncResult.failure(
		Cause.fail(AuthError.make({message: 'Admins only', reason: AuthReason.cases.Refused.make({})}))
	)
	assert.strictEqual(lookingOf(refused, Option.none()).tap, 'none')
	assert.strictEqual(lookingOf(refused, Option.none()).title, 'Only the owner sees who is looking')
})
