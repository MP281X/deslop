import {assert, it} from '@effect/vitest'

import {MutableRef} from 'effect'

import {pageSignIn} from '#web/client.ts'

it('keeps the previous page only for manual sign-in', () => {
	const navigation = MutableRef.make('')
	const page = {
		assign: (url: string) => MutableRef.set(navigation, `assign ${url}`),
		href: 'https://trips.example.test/flight/7?pane=detail',
		replace: (url: string) => MutableRef.set(navigation, `replace ${url}`)
	}
	const target =
		'https://trips.example.test/auth/sign-in?next=https%3A%2F%2Ftrips.example.test%2Fflight%2F7%3Fpane%3Ddetail'
	pageSignIn(page, 'manual')
	assert.strictEqual(MutableRef.get(navigation), `assign ${target}`)
	pageSignIn(page, 'automatic')
	assert.strictEqual(MutableRef.get(navigation), `replace ${target}`)
})
