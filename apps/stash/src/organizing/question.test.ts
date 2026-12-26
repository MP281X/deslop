import {assert, it} from '@effect/vitest'

import {Array, Option, String} from 'effect'

import {askedOf} from './question.ts'

const PAGE = '\n\n## Docs\n\nhttps://example.com/docs\n\n'

it('asks about each page and picture once, by the numbers of those it sends', () => {
	// The second picture is not shown and the third is the first again.
	const drawn = [Option.some(0), Option.none(), Option.some(0), Option.some(3)]
	const words = Array.join(
		[
			'![Slide 1 of 2](picture:0) ![Lost](picture:1) ![Slide 2 of 2](picture:2)',
			`${PAGE}Words ![Chart](picture:3)`,
			`${PAGE}Words again`
		],
		''
	)
	const asked = askedOf(words, drawn)
	assert.strictEqual(asked.markdown, `![](picture:0) Lost ![](picture:0)${PAGE}Words ![Chart](picture:3)`)
	assert.deepStrictEqual(asked.numbers, [Option.some(0), Option.none(), Option.some(0), Option.some(3)])
})

it('cuts a page the post led to before the post, and stops where the question is full', () => {
	const long = String.repeat('a ', 150_000)
	assert.isBelow(String.length(askedOf(`Post${PAGE}${long}`, []).markdown), 41_000)
	const full = askedOf(`${long}![Chart](picture:0)${PAGE}Words`, [Option.some(0)])
	assert.isTrue(String.endsWith(full.markdown, '\n[cut here]'))
	assert.deepStrictEqual(full.numbers, [Option.none()])
})
