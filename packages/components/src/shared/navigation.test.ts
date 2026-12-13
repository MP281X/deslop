import {assert, it} from '@effect/vitest'

import {Number, Array, Option, String} from 'effect'

import {move, routeDecision} from '#src/shared/navigation.ts'
import type {AppHistory, AppLocation} from '#src/shared/navigation.ts'

const decision = {
	depth: (path: string) => {
		if (path === '/') return Option.some(0)
		if (String.startsWith(path, '/detail/')) return Option.some(1)
		return Option.none()
	},
	equal: (left: string, right: string) => left === right
}

it('keeps a replaced entry at the start of the history', () => {
	assert.deepStrictEqual(
		move(
			{base: 0, entries: ['/detail/first'], index: 0, seq: 0},
			{action: 'replace', index: 0, seq: 1, url: '/detail/second'}
		),
		{base: 0, entries: ['/detail/second'], index: 0, seq: 1}
	)
})

it('keeps the previous entry when replacing a pushed entry', () => {
	const replaced = move(
		move({base: 0, entries: ['/'], index: 0, seq: 0}, {action: 'push', index: 1, seq: 1, url: '/detail/first'}),
		{action: 'replace', index: 1, seq: 2, url: '/detail/second'}
	)
	assert.deepStrictEqual(replaced, {base: 0, entries: ['/', '/detail/second'], index: 1, seq: 2})

	const back = move(replaced, {action: 'pop', index: 0, seq: 3, url: '/'})
	assert.strictEqual(back.index, 0)
	assert.strictEqual(move(back, {action: 'pop', index: 1, seq: 4, url: '/detail/second'}).index, 1)
})

it('keeps the history when Back lands on a route visited twice', () => {
	const visited = ['/', '/detail/first', '/detail/second', '/detail/first']
	const last = {base: 0, entries: visited, index: 3, seq: 3}
	const back = move(last, {action: 'pop', index: 2, seq: 4, url: '/detail/second'})
	assert.deepStrictEqual(back, {base: 0, entries: visited, index: 2, seq: 4})
	const again = move(back, {action: 'pop', index: 1, seq: 5, url: '/detail/first'})
	assert.deepStrictEqual(again, {base: 0, entries: visited, index: 1, seq: 5})
	assert.strictEqual(
		routeDecision('back', '/detail/first', '/', Array.get(again.entries, Number.decrement(again.index)), decision),
		'back'
	)
})

it('counts entries from where a reloaded history started and starts over before it', () => {
	const reloaded = {base: 5, entries: ['/detail/first'], index: 0, seq: 0}
	const pushed = move(reloaded, {action: 'push', index: 6, seq: 1, url: '/detail/second'})
	assert.strictEqual(move(pushed, {action: 'pop', index: 5, seq: 2, url: '/detail/first'}).index, 0)
	assert.deepStrictEqual(move(reloaded, {action: 'pop', index: 4, seq: 1, url: '/'}), {
		base: 4,
		entries: ['/'],
		index: 0,
		seq: 1
	})
	assert.deepStrictEqual(move(reloaded, {action: 'pop', index: 6, seq: 1, url: '/detail/second'}), {
		base: 6,
		entries: ['/detail/second'],
		index: 0,
		seq: 1
	})
})

it('follows the Router index through in-page fragment moves that keep seq', () => {
	const back = Array.reduce<AppLocation, AppHistory>(
		[
			{action: 'push', index: 1, seq: 1, url: '/flight/a'},
			{action: 'push', index: 2, seq: 1, url: '/flight/a#one'},
			{action: 'push', index: 3, seq: 1, url: '/flight/a#two'},
			{action: 'push', index: 4, seq: 2, url: '/flight/b'},
			{action: 'push', index: 5, seq: 3, url: '/flight/c'},
			{action: 'pop', index: 4, seq: 4, url: '/flight/b'}
		] as const satisfies readonly AppLocation[],
		{base: 0, entries: ['/'], index: 0, seq: 0} satisfies AppHistory,
		move
	)
	assert.deepStrictEqual(back, {
		base: 0,
		entries: ['/', '/flight/a', '/flight/a#one', '/flight/a#two', '/flight/b', '/flight/c'],
		index: 4,
		seq: 4
	})
	const fragment = move(back, {action: 'pop', index: 3, seq: 4, url: '/flight/a#two'})
	assert.strictEqual(fragment.index, 3)
	const replaced = move(fragment, {action: 'replace', index: 3, seq: 4, url: '/flight/a#three'})
	assert.deepStrictEqual(replaced.entries, [
		'/',
		'/flight/a',
		'/flight/a#one',
		'/flight/a#three',
		'/flight/b',
		'/flight/c'
	])
})

it('pushes only a new selection level and does not navigate from an unhandled URL', () => {
	assert.strictEqual(routeDecision('select', '/', '/detail/first', Option.none(), decision), 'push')
	assert.strictEqual(routeDecision('select', '/detail/first', '/detail/second', Option.some('/'), decision), 'replace')
	assert.isUndefined(routeDecision('select', '/detail/second', '/detail/second', Option.some('/'), decision))
	assert.isUndefined(routeDecision('select', '/unhandled', '/detail/second', Option.none(), decision))
	assert.isUndefined(routeDecision('change', '/', '/unhandled', Option.none(), decision))
})

it('replaces a cold detail on Back, then reuses a known parent after Back and Forward', () => {
	const first = '/detail/first'
	const cold = {base: 0, entries: [first], index: 0, seq: 0}
	function back(state: Parameters<typeof move>[0]) {
		return routeDecision('back', first, '/', Array.get(state.entries, Number.decrement(state.index)), decision)
	}
	assert.strictEqual(back(cold), 'replace')

	const opened = move(move(cold, {action: 'replace', index: 0, seq: 1, url: '/'}), {
		action: 'push',
		index: 1,
		seq: 2,
		url: '/detail/first'
	})
	assert.strictEqual(back(opened), 'back')
	const popped = move(opened, {action: 'pop', index: 0, seq: 3, url: '/'})
	assert.strictEqual(popped.index, 0)
	assert.strictEqual(back(move(popped, {action: 'pop', index: 1, seq: 4, url: '/detail/first'})), 'back')
})

it('appends a fragment move after a replace, which the Router reports with the replace action and the same seq', () => {
	const opened = Array.reduce<AppLocation, AppHistory>(
		[
			{action: 'push', index: 1, seq: 1, url: '/flight/a'},
			{action: 'replace', index: 1, seq: 2, url: '/flight/b'},
			{action: 'replace', index: 2, seq: 2, url: '/flight/b'}
		] as const satisfies readonly AppLocation[],
		{base: 0, entries: ['/'], index: 0, seq: 0} satisfies AppHistory,
		move
	)
	assert.deepStrictEqual(opened, {base: 0, entries: ['/', '/flight/b', '/flight/b'], index: 2, seq: 2})
	assert.strictEqual(move(opened, {action: 'pop', index: 1, seq: 3, url: '/flight/b'}).index, 1)
})
