import {assert, it} from '@effect/vitest'

import {Array, Effect, Function, Option, Result, Schema, String, pipe} from 'effect'

import {AppVersion, RuntimeConfig} from '@deslop/runtime/shared/schema'

import {ExposeInput, Exposure} from './contract.ts'
import {admit, publicHost, seenOf, siteOf, sitesIn, trouble} from './policy.ts'

import {ExposureName} from '#inventory/contract.ts'
import {loopbackSockets, unitProperties} from '#inventory/parse.ts'

const STASH = Exposure.make({hostname: 'stash.example.com', name: ExposureName.make('stash'), port: 5108})

// One line of `ss` for a listener on Stash's port, with the processes behind it.
function line(address: string, ...pids: readonly number[]) {
	const holders = pipe(
		pids,
		Array.map(pid => `("node",pid=${pid},fd=21)`),
		Array.join(',')
	)
	return `tcp LISTEN 0 511 ${address}:5108 0.0.0.0:* ${String.isEmpty(holders) ? '' : `users:(${holders})`}`
}

function runtime(name: string, domain = Option.some('example.com'), hostname = Option.none<string>()) {
	return RuntimeConfig.make({
		gateway: Option.map(domain, value => `https://gateway.${value}`),
		hostname,
		name,
		traces: Option.none(),
		version: AppVersion.make('0.1.1')
	})
}

// What a look at `app` finds with these lines of `ss` while Stash's service runs as process 41.
function seen(
	lines: readonly string[],
	answer: Option.Option<RuntimeConfig>,
	options: {readonly connects?: boolean; readonly main?: number} = {}
) {
	return seenOf(
		STASH,
		{connects: options.connects ?? Option.isSome(answer), runtime: answer},
		{
			sockets: Option.getOrThrow(loopbackSockets(Array.join(lines, '\n'))),
			units: unitProperties(
				`MainPID=7\nId=deslop-trips.service\n\nMainPID=${options.main ?? 41}\nId=deslop-stash.service\n`
			)
		}
	)
}

it.each([
	['its service answers', seen([line('127.0.0.1', 41)], Option.some(runtime('stash'))), 'served'],
	[
		'another program elsewhere on the port',
		seen([line('127.0.0.1', 41), line('[::1]', 42)], Option.some(runtime('stash'))),
		'served'
	],
	['it restarts', seen([], Option.none(), {main: 0}), 'waits: Nothing listens'],
	['it is busy', seen([line('127.0.0.1', 41)], Option.none()), 'waits: stash does not answer'],
	[
		'another program that claims its name',
		seen([line('127.0.0.1', 42)], Option.some(runtime('stash'))),
		'closed: Port 5108 is not held'
	],
	['another program that says nothing', seen([line('127.0.0.1', 42)], Option.none()), 'closed: Port 5108 is not held'],
	[
		'a second program that shares the port',
		seen([line('127.0.0.1', 41, 42)], Option.some(runtime('stash'))),
		'closed: Port 5108 is not'
	],
	[
		'any program while its service is stopped',
		seen([line('127.0.0.1', 42)], Option.none(), {main: 0}),
		'closed: Port 5108 is not held'
	],
	[
		'a container on the port',
		seen([line('127.0.0.1')], Option.some(runtime('stash'))),
		'closed: Port 5108 is not held'
	],
	['an answer nothing here listens for', seen([], Option.some(runtime('stash'))), 'closed: Port 5108 is not held'],
	['a silence nothing here listens for', seen([], Option.none(), {connects: true}), 'closed: Port 5108 is not held'],
	['another program under an IPv6 name', seen([line('[::ffff:127.0.0.1]', 42)], Option.none()), 'closed: Port 5108'],
	[
		'its service without a domain',
		seen([line('127.0.0.1', 41)], Option.some(runtime('stash', Option.none()))),
		'closed: Port 5108 no'
	],
	[
		'its service on another domain',
		seen([line('127.0.0.1', 41)], Option.some(runtime('stash', Option.some('b.com')))),
		'closed: Port'
	],
	[
		'its service claiming its own domain',
		seen([line('127.0.0.1', 41)], Option.some(runtime('stash', Option.some('example.com'), Option.some('own.it')))),
		'closed: Port 5108 no longer answers as stash.example.com'
	]
] as const)('keeps a public app open only over its own service: %s', (_, look, answer) => {
	assert.include(
		Option.match(trouble(STASH, look), {
			onNone: Function.constant('served'),
			onSome: found => `${found.passes ? 'waits' : 'closed'}: ${found.reason}`
		}),
		answer
	)
})

it.each([
	['the app itself', 'stash', seen([line('127.0.0.1', 41)], Option.some(runtime('stash'))), 'stash.example.com'],
	[
		'the app at its own domain',
		'stash',
		seen([line('127.0.0.1', 41)], Option.some(runtime('stash', Option.some('example.com'), Option.some('own.it')))),
		'own.it'
	],
	[
		'own domain without Gateway domain',
		'stash',
		seen([line('127.0.0.1', 41)], Option.some(runtime('stash', Option.none(), Option.some('own.it')))),
		'runs with a domain'
	],
	[
		'another app’s name on the shared domain',
		'stash',
		seen(
			[line('127.0.0.1', 41)],
			Option.some(runtime('stash', Option.some('example.com'), Option.some('gateway.example.com')))
		),
		'runs with a domain'
	],
	[
		'the bare shared domain itself',
		'stash',
		seen(
			[line('127.0.0.1', 41)],
			Option.some(runtime('stash', Option.some('example.com'), Option.some('example.com')))
		),
		'runs with a domain'
	],
	['another name', 'notes', seen([line('127.0.0.1', 41)], Option.some(runtime('stash'))), 'only under the name stash'],
	['a second copy', 'stash', seen([line('127.0.0.1', 42)], Option.some(runtime('stash'))), 'only an installed app'],
	['a container', 'stash', seen([line('127.0.0.1')], Option.some(runtime('stash'))), 'only an installed app'],
	[
		'no domain',
		'stash',
		seen([line('127.0.0.1', 41)], Option.some(runtime('stash', Option.none()))),
		'runs with a domain'
	],
	[
		'a domain with a port',
		'stash',
		seen([line('127.0.0.1', 41)], Option.some(runtime('stash', Option.some('a.com:1')))),
		'runs with a domain'
	],
	[
		'a domain with a port claiming a reserved name',
		'stash',
		seen(
			[line('127.0.0.1', 41)],
			Option.some(runtime('stash', Option.some('example.com:8443'), Option.some('gateway.example.com')))
		),
		'runs with a domain'
	],
	['an empty port', 'stash', seen([], Option.none()), 'Nothing listens'],
	['a silent port', 'stash', seen([line('127.0.0.1', 41)], Option.none()), 'Could not verify']
] as const)('publishes only an installed app at its own name: %s', (_, name, look, answer) => {
	assert.include(
		Result.match(admit(ExposeInput.make({name: ExposureName.make(name), port: 5108}), look), {
			onFailure: error => error.message,
			onSuccess: row => row.hostname
		}),
		answer
	)
})

it.effect(
	'Caddy finds an app’s name in what the app really answers, and no other’s',
	Effect.fnUntraced(function* () {
		const looked = new RegExp(
			Option.getOrThrow(String.match(siteOf(STASH), /health_body `(?<pattern>[^`]+)`/u)).groups?.['pattern'] ?? '',
			'u'
		)
		const found = yield* Effect.forEach(
			['stash', 'stash-two', 'my-stash'],
			name =>
				Effect.map(Schema.encodeEffect(Schema.fromJsonString(RuntimeConfig))(runtime(name)), answer =>
					looked.test(answer)
				),
			{concurrency: 1}
		)
		assert.deepStrictEqual(found, [true, false, false])
	})
)

it('serves a public app at its own name or its stated domain, and an app without a domain nowhere', () => {
	assert.deepStrictEqual(publicHost(runtime('stash')), Option.some('stash.example.com'))
	assert.deepStrictEqual(
		publicHost(runtime('stash', Option.some('example.com'), Option.some('stash.example.com'))),
		Option.some('stash.example.com')
	)
	assert.deepStrictEqual(
		publicHost(runtime('stash', Option.some('example.com'), Option.some('own.it'))),
		Option.some('own.it')
	)
	assert.deepStrictEqual(
		publicHost(runtime('stash', Option.some('example.com'), Option.some('opm.example.com'))),
		Option.none()
	)
	assert.deepStrictEqual(
		publicHost(runtime('stash', Option.some('example.com'), Option.some('example.com'))),
		Option.none()
	)
	assert.deepStrictEqual(
		publicHost(
			runtime('stash', Option.some('other.com'), Option.some('gateway.example.com')),
			Option.some('https://gateway.example.com')
		),
		Option.none()
	)
	assert.deepStrictEqual(publicHost(runtime('stash', Option.none())), Option.none())
	assert.deepStrictEqual(publicHost(runtime('stash', Option.none(), Option.some('own.it'))), Option.none())
})

it('reads the sites back from what Caddy’s admin port answers, including an app on its own domain', () => {
	const festival = Exposure.make({
		hostname: 'purcitinostarie.it',
		name: ExposureName.make('purcit-in-ostarie'),
		port: 5110
	})
	const config = `{"apps":{"http":{"servers":{"srv0":{"listen":[":443"],"routes":[{"handle":[{"handler":"subroute","routes":[{"handle":[{"encodings":{"gzip":{},"zstd":{}},"handler":"encode","prefer":["zstd","gzip"]},{"handler":"reverse_proxy","headers":{"request":{"set":{"Proxy-Authorization":["{http.request.proto} {http.request.remote.port}"]}}},"health_checks":{"active":{"expect_body":"\\"name\\":\\"stash\\"","expect_status":200,"headers":{"traceparent":["00-00000000000000000000000000000001-0000000000000001-00"]},"interval":5000000000,"timeout":45000000000,"uri":"/api/runtime"}},"load_balancing":{"try_duration":10000000000},"upstreams":[{"dial":"127.0.0.1:5108"}]}]}]}],"match":[{"host":["stash.example.com"]}],"terminal":true},{"handle":[{"handler":"subroute","routes":[{"handle":[{"encodings":{"gzip":{},"zstd":{}},"handler":"encode","prefer":["zstd","gzip"]},{"handler":"reverse_proxy","health_checks":{"active":{"expect_body":"\\"name\\":\\"purcit-in-ostarie\\"","expect_status":200,"uri":"/api/runtime"}},"upstreams":[{"dial":"127.0.0.1:5110"}]}]}]}],"match":[{"host":["purcitinostarie.it"]}],"terminal":true}]}}}}}`
	assert.deepStrictEqual(sitesIn(config), [STASH, festival])
})
