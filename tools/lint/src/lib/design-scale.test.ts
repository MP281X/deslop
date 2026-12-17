import {assert, it} from '@effect/vitest'

import {Array, Struct} from 'effect'

import {stylesheetFindings} from '#lib/design-scale.ts'

it('rejects light-dark() between amounts, and accepts it between colours', () => {
	const rejected = stylesheetFindings(':root {\n\t--tone-ink: light-dark(35%, 0%);\n}\n')
	assert.deepStrictEqual(Array.map(rejected, Struct.get('line')), [2])
	const accepted = stylesheetFindings(
		'.ui-chip {\n\tcolor: light-dark(color-mix(in srgb, var(--error), var(--ink) 35%), var(--error));\n}\n'
	)
	assert.deepStrictEqual(accepted, [])
})
