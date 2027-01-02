import {assert, it} from '@effect/vitest'

import {Array, Function, Option} from 'effect'

import {startPath} from './start.ts'

function answers(path: string) {
	return Array.contains(['/', '/chapter', '/ride'], path)
}
const none = {left: Option.none(), link: Option.none(), tapped: Option.none()}

it('opens a tapped notification over a restart and a link', () => {
	const restarted = Option.some('/chapter')
	const link = Option.some('/ride')
	assert.strictEqual(startPath({left: restarted, link, tapped: Option.some('/')}, answers), '/')
	assert.strictEqual(startPath({left: restarted, link, tapped: Option.some('/gone')}, answers), '/chapter')
	assert.strictEqual(startPath({...none, link}, answers), '/ride')
	assert.strictEqual(startPath({...none, left: restarted}, answers), '/chapter')
})

it('opens home where nothing the app still answers was left', () => {
	assert.strictEqual(startPath(none, answers), '/')
	assert.strictEqual(startPath({...none, left: Option.some('/gone')}, answers), '/')
	assert.strictEqual(
		startPath({...none, left: Option.some('~/chapter'), link: Option.some('/ride')}, Function.constTrue),
		'/ride'
	)
})
