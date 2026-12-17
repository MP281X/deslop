import {assert, it} from '@effect/vitest'

import {Array, Option, String, Struct, pipe} from 'effect'

import {AppVersion, RuntimeConfig} from '@deslop/runtime/shared/schema'

import {Exposure} from './contract.ts'
import {Listener, ownedConflict, ownsMapping, publicHost, publishable, refusal, restoreRefusal} from './policy.ts'

import {ExposureName} from '#inventory/contract.ts'
import {Serve} from '#proxies/contract.ts'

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
	return {hostname, kind: 'public' as const, name: ExposureName.make(name), port}
}

function saved(owner: Option.Option<string>) {
	return Exposure.make({...exposure('web', 'web.example.com'), owner, state: 'active'})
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
	assert.isTrue(Option.isNone(refusal({...exposure('stash', 'desktop.tail.ts.net'), kind: 'tailnet'}, STASH)))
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
	const grafana = exposure('grafana', 'grafana.example.com')
	assert.isTrue(Option.isSome(refusal(exposure('stash', 'stash.example.com'), found('user:deslop-stash.service'))))
	assert.isTrue(Option.isSome(refusal(grafana, found('container:grafana'))))
	assert.isTrue(Option.isNone(refusal({...grafana, kind: 'tailnet'}, found('container:grafana'))))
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
	return Option.isSome(publishable({...exposure(name, hostname), owner: Option.none(), state: 'active'}))
}

it('refuses a hostname DNS cannot carry without throwing, and keeps a valid app unchanged', () => {
	assert.isTrue(publishes('stash'))
	assert.isTrue(publishes(String.repeat('a', 63)))
	assert.isFalse(publishes(String.repeat('a', 64)))
	assert.isFalse(publishes('Bad_App'))
	assert.isFalse(publishes(pipe(String.repeat('a', 63), Array.replicate(4), Array.join('.'))))
})

it('does not restore a row whose port is empty or now belongs to another owner, and checks a row saved without one only by policy', () => {
	const row = saved(Option.some('user:web.service'))
	const listener = found('user:other.service')
	const absent = Listener.cases.Absent.make({})
	assert.isTrue(Option.isSome(restoreRefusal(row, listener)))
	assert.isTrue(Option.isNone(restoreRefusal(row, found('user:web.service'))))
	assert.isTrue(Option.isSome(restoreRefusal(row, absent)))
	assert.isTrue(Option.isSome(restoreRefusal(saved(Option.none()), absent)))
	assert.isTrue(Option.isNone(restoreRefusal(saved(Option.none()), listener)))
})

function tailnet(name: string, port: number) {
	return Exposure.make({
		...exposure(name, 'web.example.com', port),
		kind: 'tailnet',
		owner: Option.none(),
		state: 'active'
	})
}

it('saves an exposure only under a free name, on a hostname no public site or same-port mapping holds', () => {
	assert.deepStrictEqual(
		Array.map(
			[
				ownedConflict(
					[saved(Option.none())],
					Exposure.make({...exposure('web', 'other.example.com'), owner: Option.none(), state: 'active'})
				),
				ownedConflict([saved(Option.none())], tailnet('admin', 8443)),
				ownedConflict([tailnet('admin', 8443)], tailnet('grafana', 8443)),
				ownedConflict([tailnet('admin', 8443)], tailnet('grafana', 9443))
			],
			Option.isSome
		),
		[true, true, true, false]
	)
})

it('owns a Tailscale Serve mapping only while its port holds just its own local proxy, without Funnel', () => {
	const row = saved(Option.none())
	const own = {'/': {Proxy: Option.some(`http://127.0.0.1:${row.port}`)}}
	function serving(handlers: Record<string, {Proxy: Option.Option<string>}>) {
		return Serve.make({
			AllowFunnel: Option.none(),
			TCP: Option.none(),
			Web: Option.some({[`${row.hostname}:${row.port}`]: {Handlers: handlers}})
		})
	}
	assert.isTrue(ownsMapping(serving(own), row))
	assert.isFalse(ownsMapping(serving({'/': {Proxy: Option.some('http://127.0.0.1:9')}}), row))
	assert.isFalse(ownsMapping(serving({...own, '/api': {Proxy: Option.some('http://127.0.0.1:9')}}), row))
	assert.isFalse(
		ownsMapping(
			Serve.make(Struct.assign(serving(own), {AllowFunnel: Option.some({[`${row.hostname}:${row.port}`]: true})})),
			row
		)
	)
	assert.isFalse(ownsMapping(Serve.make({AllowFunnel: Option.none(), TCP: Option.none(), Web: Option.none()}), row))
})
