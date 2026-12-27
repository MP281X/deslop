import {assert, it} from '@effect/vitest'

import {Array, Option} from 'effect'

import {startPath} from './start.ts'

function answers(path: string) {
	return Array.contains(['/', '/chapter', '/ride'], path)
}
const none = {left: Option.none(), link: Option.none(), tapped: Option.none()}

it('opens a tapped notification over a restart, a link and the place left', () => {
	const restarted = Option.some({path: '/chapter', restarted: true})
	const link = Option.some('/ride')
	assert.strictEqual(startPath({left: restarted, link, tapped: Option.some('/')}, answers), '/')
	assert.strictEqual(startPath({left: restarted, link, tapped: Option.some('/gone')}, answers), '/chapter')
	assert.strictEqual(
		startPath({...none, left: Option.some({path: '/chapter', restarted: false}), link}, answers),
		'/ride'
	)
	assert.strictEqual(startPath({...none, left: Option.some({path: '/chapter', restarted: false})}, answers), '/chapter')
})

it('opens home where nothing the app still answers was left', () => {
	assert.strictEqual(startPath(none, answers), '/')
	assert.strictEqual(startPath({...none, left: Option.some({path: '/gone', restarted: true})}, answers), '/')
})
