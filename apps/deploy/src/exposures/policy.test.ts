import {assert, it} from '@effect/vitest'

import {Array, Function, Option, String, pipe} from 'effect'

import {AppVersion, RuntimeConfig} from '@deslop/runtime/shared/schema'

import {Exposure} from './contract.ts'
import {Listener, ownedConflict, publicHost, publishable, refusal, restoreRefusal} from './policy.ts'

import {ExposureName} from '#inventory/contract.ts'

function app(name: string, domain: Option.Option<string>) {
	// Checks stay off so a name the runtime schema would refuse still reaches the hostname guard.
	return Option.some(
		RuntimeConfig.make(
			{
				gateway: Option.map(domain, value => `https://gateway.${value}`),
				name,
				traces: Option.none(),
				version: AppVersion.make('0.1.1')
			},
			{disableChecks: true}
		)
	)
}

function exposure(name: string, hostname: string, port = 5104) {
	return Exposure.make({hostname, name: ExposureName.make(name), owner: `user:${name}.service`, port, state: 'active'})
}

function found(owner: string, runtime: Option.Option<RuntimeConfig> = Option.none()) {
	return Listener.cases.Found.make({owner, runtime, stamp: 'fixture'})
}

const STASH = found('user:deslop-stash.service', app('stash', Option.some('example.com')))

it.each([
	['its own name and hostname', exposure('stash', 'stash.example.com'), STASH, 'published'],
	['Caddy’s admin port', exposure('stash', 'stash.example.com', 20_219), STASH, 'admin port'],
	['another name', exposure('notes', 'stash.example.com'), STASH, 'only under the name stash'],
	['another hostname', exposure('stash', 'notes.example.com'), STASH, 'only at stash.example.com'],
	[
		'a runtime that is not its service’s',
		exposure('stash', 'stash.example.com'),
		found('user:deslop-trips.service', app('stash', Option.some('example.com'))),
		'does not match its service'
	],
	[
		'an app without a domain',
		exposure('stash', 'stash.example.com'),
		found('user:deslop-stash.service', app('stash', Option.none())),
		'runs with a domain'
	],
	[
		'a service that does not say how it runs',
		exposure('grafana', 'grafana.example.com'),
		found('container:grafana'),
		'runs with a domain'
	]
] as const)('publishes an app only at its own name on its domain: %s', (_, wanted, listener, answer) => {
	assert.include(Option.getOrElse(refusal(wanted, listener), Function.constant('published')), answer)
})

it('serves a public app at its own name on its domain, and an app without one nowhere', () => {
	assert.deepStrictEqual(
		publicHost(Option.getOrThrow(app('stash', Option.some('example.com')))),
		Option.some('stash.example.com')
	)
	assert.deepStrictEqual(publicHost(Option.getOrThrow(app('stash', Option.none()))), Option.none())
})

function publishes(name: string) {
	const hostname = app(name, Option.some('example.com')).pipe(Option.getOrThrow, publicHost, Option.getOrThrow)
	return Option.isSome(
		publishable({hostname, name: ExposureName.make(name), owner: 'user:web.service', port: 5104, state: 'active'})
	)
}

it('refuses a hostname DNS cannot carry without throwing, and keeps a valid app unchanged', () => {
	assert.isTrue(publishes('stash'))
	assert.isTrue(publishes(String.repeat('a', 63)))
	assert.isFalse(publishes(String.repeat('a', 64)))
	assert.isFalse(publishes('Bad_App'))
	assert.isFalse(publishes(pipe(String.repeat('a', 63), Array.replicate(4), Array.join('.'))))
})

it('does not restore a row whose port is empty or now belongs to another owner', () => {
	const row = exposure('web', 'web.example.com')
	assert.isTrue(Option.isSome(restoreRefusal(row, found('user:other.service'))))
	assert.isTrue(Option.isNone(restoreRefusal(row, found('user:web.service'))))
	assert.isTrue(Option.isSome(restoreRefusal(row, Listener.cases.Absent.make({}))))
})

it('saves an exposure only under a free name, on a hostname no other holds', () => {
	assert.deepStrictEqual(
		Array.map(
			[
				exposure('web', 'other.example.com'),
				exposure('admin', 'web.example.com', 8443),
				exposure('grafana', 'grafana.example.com', 9443)
			],
			candidate => Option.isSome(ownedConflict([exposure('web', 'web.example.com')], candidate))
		),
		[true, true, false]
	)
})
