import {assert, it} from '@effect/vitest'

import {Option} from 'effect'

import {menuKeyOf, menuKeys} from './menu.ts'

it('gives each item its first letter still free, keeps the letters that walk and jump, and the delete key to one item', () => {
	const items = [
		{destructive: false, label: 'Open OPM'},
		{destructive: false, label: 'Show in Scope'},
		{destructive: false, label: 'Copy address'},
		{destructive: false, label: 'Open on example.com'},
		{destructive: false, label: 'Go'},
		{destructive: true, label: 'Delete'},
		{destructive: true, label: 'Remove access'}
	]
	assert.deepStrictEqual(menuKeys(items), [
		Option.some('O'),
		Option.some('S'),
		Option.some('C'),
		Option.some('P'),
		Option.none(),
		Option.some('Delete'),
		Option.none()
	])
})

it('reads either delete key as one, and a letter whatever its case', () => {
	assert.strictEqual(menuKeyOf('Backspace'), menuKeyOf('Delete'))
	assert.strictEqual(menuKeyOf('o'), 'O')
	assert.strictEqual(menuKeyOf('Enter'), 'Enter')
})
