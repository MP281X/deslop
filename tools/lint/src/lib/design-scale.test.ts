import {assert, it} from '@effect/vitest'

import {Array, Struct, pipe} from 'effect'

import {stylesheetFindings} from '#lib/design-scale.ts'

it('rejects light-dark() between amounts, and accepts it between colours', () => {
	const rejected = stylesheetFindings(':root {\n\t--tone-ink: light-dark(35%, 0%);\n}\n')
	assert.deepStrictEqual(Array.map(rejected, Struct.get('line')), [2])
	const accepted = stylesheetFindings(
		'.ui-chip {\n\tcolor: light-dark(color-mix(in srgb, var(--error), var(--ink) 35%), var(--error));\n}\n'
	)
	assert.deepStrictEqual(accepted, [])
})

it('keeps color-scheme on the root, except the dark scheme the reader pins', () => {
	assert.deepStrictEqual(stylesheetFindings(':root {\n\tcolor-scheme: light dark;\n}\n'), [])
	assert.deepStrictEqual(stylesheetFindings('.ui-reader {\n\tcolor-scheme: dark;\n}\n'), [])
	assert.deepStrictEqual(
		Array.map(stylesheetFindings('.ui-reader {\n\tcolor-scheme: light;\n}\n'), Struct.get('line')),
		[2]
	)
	assert.deepStrictEqual(
		Array.map(stylesheetFindings('.ui-card {\n\tcolor-scheme: dark;\n}\n'), Struct.get('line')),
		[2]
	)
})

it("gives the round corner to the page's panel alone", () => {
	assert.deepStrictEqual(
		stylesheetFindings('.ui-shell[data-bar]::after {\n\tborder-radius: var(--page-corner);\n}\n'),
		[]
	)
	assert.deepStrictEqual(
		pipe(
			['var(--page-corner)', 'var( --page-corner )', 'var(--page-corner, 0px)'],
			Array.flatMap(corner => stylesheetFindings(`.ui-menu {\n\tborder-radius: ${corner};\n}\n`)),
			Array.map(Struct.get('line'))
		),
		[2, 2, 2]
	)
	assert.deepStrictEqual(
		Array.map(stylesheetFindings('.ui-shell[data-bar]::after {\n\tborder-radius: 10px;\n}\n'), Struct.get('line')),
		[2]
	)
})
