import {assert, it} from '@effect/vitest'

import {Array, Function, Option, Struct} from 'effect'

import {Failure, NO_ACTIONS, answered, begun, caughtUp, isShownDone} from './actions.ts'

const NONE = {...NO_ACTIONS, asking: Option.none<string>()}
const DONE = {failure: Option.none<Failure>()}

it('shows an action as done from the press until the server has caught up with its answer', () => {
	const asked = {...NONE, ...begun<string>(NONE, 'delete Rome')}
	assert.isTrue(isShownDone(asked, action => action === 'delete Rome'))
	// What the server says before it answers may still lack it.
	assert.lengthOf(caughtUp(asked, Function.constFalse), 1)
	const kept = {...asked, ...answered(asked, {action: 'delete Rome', ...DONE}, Function.constFalse)}
	assert.deepStrictEqual([kept.writes.count, kept.writes.feedback], [1, 'success'])
	assert.lengthOf(caughtUp(kept, Function.constTrue), 1)
	assert.lengthOf(caughtUp(kept, Function.constFalse), 0)
})

it('lets go of an action with its answer when the server spoke of it before, unless it is still missed there', () => {
	const asked = {...NONE, ...begun<string>(NONE, 'save Rome')}
	const heard = {...asked, shown: caughtUp(asked, Function.constFalse)}
	const answer = {action: 'save Rome', ...DONE}
	assert.isEmpty(answered(heard, answer, Function.constFalse).shown)
	assert.lengthOf(answered(heard, answer, Function.constTrue).shown, 1)
})

it('takes back only the action the server refused, with why', () => {
	const first = {...NONE, ...begun<string>(NONE, 'delete Rome')}
	const both = {...first, ...begun(first, 'delete Oslo')}
	const failure = Option.some(Failure.make({cause: 'Trips can’t be reached.'}))
	const refused = {...both, ...answered(both, {action: 'delete Rome', failure}, Function.constTrue)}
	assert.deepStrictEqual(Array.map(refused.shown, Struct.get('action')), ['delete Oslo'])
	assert.deepStrictEqual(refused.failure, failure)
	// The one that went well leaves the reason standing.
	const rest = {...refused, ...answered(refused, {action: 'delete Oslo', ...DONE}, Function.constTrue)}
	assert.deepStrictEqual(rest.failure, failure)
	assert.strictEqual(rest.writes.count, 2)
})
