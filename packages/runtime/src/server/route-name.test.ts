import {assert, it} from '@effect/vitest'

import {routeName} from './route-name.ts'

const ROUTES = [
	{method: 'GET', path: '/v1/traces'},
	{method: 'POST', path: '/v1/*'},
	{method: 'GET', path: '/api/files/:id'},
	{method: 'GET', path: '/ai/*'},
	{method: '*', path: '/mcp'}
]

it('names a request after the most specific matching route template', () => {
	assert.strictEqual(routeName(ROUTES, 'GET', '/v1/traces?x=1'), 'GET /v1/traces')
	assert.strictEqual(routeName(ROUTES, 'POST', '/v1/logs'), 'POST /v1/*')
	assert.strictEqual(routeName(ROUTES, 'GET', '/api/files/abc'), 'GET /api/files/:id')
	assert.strictEqual(routeName(ROUTES, 'DELETE', '/mcp'), 'DELETE /mcp')
	assert.strictEqual(routeName(ROUTES, 'HEAD', '/v1/traces'), 'HEAD /v1/traces')
	assert.strictEqual(routeName(ROUTES, 'GET', '/elsewhere'), 'GET')
})
