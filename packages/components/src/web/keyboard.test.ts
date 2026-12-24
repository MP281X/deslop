import {assert, it} from '@effect/vitest'

import {Array, Function, Option, Struct} from 'effect'

import {matching} from './keyboard.ts'
import type {Group} from './keyboard.ts'

function entry(group: Group, label: string, terms = '') {
	return {
		control: Option.none(),
		group,
		keys: [],
		kind: group === 'Matches' ? 'Row' : 'App',
		label,
		mark: Option.none(),
		run: Function.constVoid,
		terms
	}
}

const ENTRIES = [
	entry('Matches', 'Tue 22 Dec, SC 405, Roma Termini, 04:51, Bologna Centrale, 05:51', 'Rome Bologna SCR4T5'),
	entry('Matches', 'Thu 24 Dec, SC 401, Milano Centrale, 06:51, Bologna Centrale, 07:51', 'Milan Bologna SCR4T1'),
	entry('Matches', 'Sun 27 Dec, SC 403, Roma Termini, 04:51, Milano Centrale, 06:21', 'Rome Milan SCR4T3'),
	entry('Apps', 'Stash'),
	entry('Apps', 'Portfolio')
]

function found(query: string) {
	return Array.map(matching(ENTRIES, query, {rowsFiltered: false}), Struct.get('label'))
}

it('finds rows by their every word in the order of their list, never by letters strewn through them', () => {
	const [past, next, later] = Array.map(ENTRIES, Struct.get('label'))
	assert.deepStrictEqual(found('rome'), [past, later])
	assert.deepStrictEqual(found('milan rome'), [later])
	assert.deepStrictEqual(found('scr4t1'), [next])
	assert.deepStrictEqual(found('SC 409'), [])
	assert.deepStrictEqual(found('pfo'), ['Portfolio'])
})
