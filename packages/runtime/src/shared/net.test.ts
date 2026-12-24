import {assert, it} from '@effect/vitest'

import {Array} from 'effect'

import {NetAddress} from 'effect/net'

import {isPublicIp} from '#shared/net.ts'

function publicAddress(address: string) {
	return isPublicIp(NetAddress.ipFromStringUnsafe(address))
}

it('permits public destinations and refuses local or reserved addresses, an IPv4-mapped one read as its IPv4', () => {
	assert.isTrue(Array.every(['8.8.8.8', '2606:4700::1111', '::ffff:8.8.8.8'], publicAddress))
	assert.isFalse(
		Array.some(
			[
				'127.0.0.1',
				'192.168.1.2',
				'::1',
				'::ffff:10.0.0.1',
				'::ffff:127.0.0.1',
				'192.0.2.1',
				// Cloud metadata, then the tailnet's own addresses.
				'169.254.169.254',
				'100.100.100.100',
				'fd7a:115c:a1e0::1'
			],
			publicAddress
		)
	)
})
