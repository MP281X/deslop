import {assert, it} from '@effect/vitest'

import {routeNames} from '#server/router.ts'

const names = routeNames()
names.add([
	{method: 'GET', path: '/v1/traces'},
	{method: 'POST', path: '/v1/*'},
	{method: 'GET', path: '/api/files/:id'},
	{method: 'GET', path: '/ai/*'},
	{method: '*', path: '/mcp'},
	{method: 'GET', path: '*'}
])

it('names a request after the most specific matching route template', () => {
	assert.strictEqual(names.name('GET', '/v1/traces?x=1'), 'GET /v1/traces')
	assert.strictEqual(names.name('POST', '/v1/logs'), 'POST /v1/*')
	assert.strictEqual(names.name('POST', '/v1'), 'POST /v1/*')
	assert.strictEqual(names.name('GET', '/api/files/abc'), 'GET /api/files/:id')
	assert.strictEqual(names.name('DELETE', '/mcp'), 'DELETE /mcp')
	assert.strictEqual(names.name('HEAD', '/v1/traces'), 'HEAD /v1/traces')
	assert.strictEqual(names.name('GET', '/elsewhere'), 'GET')
})
