// oxlint-disable-next-line @deslop/lint/test-boundaries -- which hosts are refused is decided per connection, so connections are what is judged.
import net from 'node:net'

import {assert, it} from '@effect/vitest'

import {Array, Effect, Number, Option, Ref, Result, String} from 'effect'

import {Base64} from 'effect/encoding'
import {Dns, NetAddress} from 'effect/net'

import {Origins, originsOn} from '@deslop/runtime/server/origins'

import {Gate} from './gate.ts'

// How the gate answers one request, for a tunnel or for a page, as yt-dlp asks for them.
function asked(
	gate: string,
	line: string,
	login = decodeURIComponent(`${new URL(gate).username}:${new URL(gate).password}`)
) {
	return Effect.callback<string>(resume => {
		net
			.connect(Option.getOrThrow(Number.parse(new URL(gate).port)), '127.0.0.1')
			.setEncoding('utf8')
			.once('data', answer => resume(Effect.succeed(String.slice(answer.toString(), 0, 12))))
			.end(`${line} HTTP/1.1\r\nhost: gate\r\nproxy-authorization: Basic ${Base64.encode(login)}\r\n\r\n`)
	})
}

it.effect(
	'yt-dlp gets out only to a public host that is not ours, checked at each connection, with a proxy or without',
	Effect.fnUntraced(function* () {
		// The first answer is public, as the one a link is checked by; what it changes to after that is this machine.
		const answers = yield* Ref.make(['93.184.216.34'])
		const fixed: Record<string, string> = {'mail.example': '93.184.216.34', 'tailnet.example': '100.100.100.100'}
		const dns = Dns.make({
			lookup: Effect.fnUntraced(function* (host) {
				const kept = yield* Ref.getAndSet(answers, [])
				const address = fixed[host] ?? kept[0] ?? '127.0.0.1'
				return [Result.getOrThrow(NetAddress.ipFromString(address))]
			})
		})
		yield* dns.lookup('rebinds.example')
		const open = yield* Gate
		const gates = yield* Effect.forEach(
			[Option.none(), Option.some('http://reader:secret@127.0.0.1:9')],
			exit =>
				open(exit).pipe(
					Effect.provideService(Dns.Dns, dns),
					Effect.provideService(Origins, originsOn('example.test', 'stash'))
				),
			{concurrency: 1}
		)
		for (const gate of gates) {
			for (const host of Array.make('rebinds.example', 'tailnet.example', 'stash.example.test', '127.0.0.1', '[::1]')) {
				assert.strictEqual(yield* asked(gate, `CONNECT ${host}:443`), 'HTTP/1.1 403', host)
				assert.strictEqual(yield* asked(gate, `GET http://${host}/`), 'HTTP/1.1 403', host)
			}
			// A public host, but no web page.
			assert.strictEqual(yield* asked(gate, 'CONNECT mail.example:25'), 'HTTP/1.1 403')
			assert.strictEqual(yield* asked(gate, 'GET http://mail.example:5108/'), 'HTTP/1.1 403')
			// Another program on this machine, which does not know the run's own word.
			assert.strictEqual(yield* asked(gate, 'CONNECT mail.example:443', 'yt-dlp:guess'), 'HTTP/1.1 407')
			assert.strictEqual(yield* asked(gate, 'GET http://mail.example/', 'yt-dlp:guess'), 'HTTP/1.1 407')
		}
	}, Effect.scoped)
)
