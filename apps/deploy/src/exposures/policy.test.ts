import {assert, it} from '@effect/vitest'

import {Array, Option, String, pipe} from 'effect'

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

it('refuses Caddy’s admin port whatever listens on it', () => {
	assert.isTrue(Option.isSome(refusal(exposure('admin', 'admin.example.com', 20_219), STASH)))
})

it('publishes a Deslop app only under its own name and hostname', () => {
	assert.isTrue(Option.isNone(refusal(exposure('stash', 'stash.example.com'), STASH)))
	assert.isTrue(Option.isSome(refusal(exposure('notes', 'stash.example.com'), STASH)))
	assert.isTrue(Option.isSome(refusal(exposure('stash', 'notes.example.com'), STASH)))
})

it('refuses another app’s port, and an app that runs without a domain', () => {
	assert.isTrue(
		Option.isSome(
			refusal(
				exposure('stash', 'stash.example.com'),
				found('user:deslop-trips.service', app('trips', Option.some('example.com')))
			)
		)
	)
	assert.isTrue(
		Option.isSome(
			refusal(
				exposure('deploy', 'deploy.example.com'),
				found('user:deslop-deploy.service', app('deploy', Option.none()))
			)
		)
	)
	// A preview names no Deslop unit but still answers as the app.
	assert.isTrue(
		Option.isSome(
			refusal(exposure('stash', 'stash.example.com'), found('user:preview-stash.service', app('stash', Option.none())))
		)
	)
})

it('refuses a Deslop unit that does not say how it runs, and makes only an app with a domain public', () => {
	assert.isTrue(Option.isSome(refusal(exposure('stash', 'stash.example.com'), found('user:deslop-stash.service'))))
	assert.isTrue(Option.isSome(refusal(exposure('grafana', 'grafana.example.com'), found('container:grafana'))))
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
