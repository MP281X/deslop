import {assert, it} from '@effect/vitest'

import {Array, Function, Option, Struct} from 'effect'

import {Failure, NO_ACTIONS, answered, begun, caughtUp, isShownDone} from './actions.ts'

const NONE = {...NO_ACTIONS, asking: Option.none<string>()}
const DONE = {failure: Option.none<Failure>()}

it('shows an action as done from the press until the server has caught up with its answer', () => {
	const asked = {...NONE, ...begun<string>(NONE, 'delete Rome')}
	assert.isTrue(isShownDone(asked, action => action === 'delete Rome'))
	const kept = {...asked, ...answered(asked, {action: 'delete Rome', ...DONE})}
	assert.deepStrictEqual([kept.writes.count, kept.writes.feedback], [1, 'success'])
	assert.lengthOf(caughtUp(kept, Function.constTrue), 1)
	assert.lengthOf(caughtUp(kept, Function.constFalse), 0)
})

it('lets go of an action with its answer once the server has shown it, also when that has changed again', () => {
	const asked = {...NONE, ...begun<string>(NONE, 'save Rome')}
	const answer = {action: 'save Rome', ...DONE}
	const missed = {...asked, shown: caughtUp(asked, Function.constTrue)}
	assert.lengthOf(answered(missed, answer).shown, 1)
	const seen = {...asked, shown: caughtUp(asked, Function.constFalse)}
	assert.lengthOf(seen.shown, 1)
	const reversed = {...seen, shown: caughtUp(seen, Function.constTrue)}
	assert.isEmpty(answered(reversed, answer).shown)
})

it('takes back only the action the server refused, with why', () => {
	const first = {...NONE, ...begun<string>(NONE, 'delete Rome')}
	const both = {...first, ...begun(first, 'delete Oslo')}
	const failure = Option.some(Failure.make({cause: 'Trips can’t be reached.'}))
	const refused = {...both, ...answered(both, {action: 'delete Rome', failure})}
	assert.deepStrictEqual(Array.map(refused.shown, Struct.get('action')), ['delete Oslo'])
	assert.deepStrictEqual(refused.failure, failure)
	// The one that went well leaves the reason standing.
	const rest = {...refused, ...answered(refused, {action: 'delete Oslo', ...DONE})}
	assert.deepStrictEqual(rest.failure, failure)
	assert.strictEqual(rest.writes.count, 2)
})
