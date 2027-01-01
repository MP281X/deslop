// oxlint-disable-next-line effecttsgo/node-builtin-import -- Effect's server and client know no CONNECT, which is all a proxy is asked for https.
import http from 'node:http'
// oxlint-disable-next-line effecttsgo/node-builtin-import -- the same, to a proxy that is asked over https itself.
import https from 'node:https'
import net from 'node:net'
// oxlint-disable-next-line effecttsgo/node-builtin-import -- joins two of Node's own sockets, so that either end closes both.
import {pipeline} from 'node:stream'
// oxlint-disable-next-line effecttsgo/node-builtin-import -- what Node hands over for a tunnel.
import type {Duplex} from 'node:stream'

import {Context, Effect, FiberSet, Function, Number, Option, Predicate, Schema, Struct, pipe} from 'effect'

import {SecureRandom} from 'effect/crypto'
import {Base64} from 'effect/encoding'
import {NetAddress} from 'effect/net'
import type {Dns} from 'effect/net'

import type {Origins} from '@deslop/runtime/server/origins'

import {MediaError} from './contract.ts'

import {parseUrl, publicUrl} from '#notes/content.ts'

// What a request that does not name the run, one that may not be made, and one whose host does not answer, are told.
const UNNAMED = 407
const REFUSED = 403
const UNREACHABLE = 502

// The link with the checked address of its host, as it is now.
function checked(link: string) {
	return pipe(parseUrl(link), Effect.fromOption, Effect.flatMap(publicUrl))
}

// A request to the proxy that Stash reads sources through.
function askExit(
	exit: string,
	path: string,
	options: {readonly headers: http.OutgoingHttpHeaders; readonly method?: string | undefined}
) {
	const proxy = new URL(exit)
	const login = Base64.encode(`${decodeURIComponent(proxy.username)}:${decodeURIComponent(proxy.password)}`)
	const asked = {
		...options,
		headers: {...options.headers, 'proxy-authorization': `Basic ${login}`},
		host: proxy.hostname,
		path,
		port: proxy.port
	}
	return proxy.protocol === 'https:' ? https.request(asked) : http.request(asked)
}

// One plain request, sent on to the address that was checked, or through the proxy.
const forward = Effect.fnUntraced(function* (exit: Option.Option<string>, request: http.IncomingMessage) {
	const target = yield* checked(request.url ?? '')
	const options = {
		headers: Struct.omit(request.headers, ['proxy-authorization', 'proxy-connection']),
		method: request.method
	}
	if (Option.isSome(exit)) return askExit(exit.value, target.url.href, options)
	return http.request({
		...options,
		host: NetAddress.formatIp(target.address),
		path: `${target.url.pathname}${target.url.search}`,
		port: target.url.port
	})
})

// A connection to the address that was checked, or through the proxy; the status of one that is not made.
const tunnel = Effect.fnUntraced(function* (exit: Option.Option<string>, host: string) {
	const target = yield* checked(`https://${host}`)
	const port = Option.getOrElse(Number.parse(target.url.port), Function.constant(443))
	return yield* Effect.callback<Duplex, number>(resume => {
		function fail(answer: {readonly statusCode?: number | undefined}) {
			const status = answer.statusCode ?? UNREACHABLE
			resume(Effect.fail(status >= 300 ? status : UNREACHABLE))
		}
		const name = `${target.url.hostname}:${port}`
		Option.match(exit, {
			onNone: () => {
				const socket = net.connect(port, NetAddress.formatIp(target.address))
				socket.on('error', () => fail({})).once('connect', () => resume(Effect.succeed(socket)))
			},
			onSome: proxy => {
				askExit(proxy, name, {headers: {host: name}, method: 'CONNECT'})
					.on('error', () => fail({}))
					.once('response', fail)
					.once('connect', (answer, socket) => {
						// CONNECT transfers the socket even on refusal. Cover the handoff to pipeline too.
						socket.on('error', Function.constVoid)
						if (answer.statusCode !== 200) {
							socket.destroy()
							return fail(answer)
						}
						return resume(Effect.succeed(socket))
					})
					.end()
			}
		})
	})
})

// Node accepts some answers it cannot send (e.g. 099, or Trailer with a fixed length).
// A throw in the response handler would escape the reader's Effect.
const sendHead = Option.liftThrowable((response: http.ServerResponse, answer: http.IncomingMessage) =>
	response.writeHead(answer.statusCode ?? UNREACHABLE, Struct.omit(answer.headers, ['trailer']))
)

const openGate = Effect.fnUntraced(function* (exit: Option.Option<string>) {
	const run = yield* FiberSet.makeRuntime<Dns.Dns | Origins>()
	// Only the run it is open for knows it, or anything on this machine could go out through Stash's proxy.
	const login = `yt-dlp:${SecureRandom.uuidV4Unsafe()}`
	function isNamed(request: http.IncomingMessage) {
		return request.headers['proxy-authorization'] === `Basic ${Base64.encode(login)}`
	}
	const server = http.createServer((request, response) => {
		function refuse(status: number) {
			if (response.headersSent) response.destroy()
			else response.writeHead(status).end()
		}
		if (!isNamed(request)) return refuse(UNNAMED)
		run(
			Effect.match(forward(exit, request), {
				onFailure: () => refuse(REFUSED),
				onSuccess: asked => {
					asked
						.on('error', () => refuse(UNREACHABLE))
						.on('response', answer => {
							if (Option.isNone(sendHead(response, answer))) {
								answer.destroy()
								return refuse(UNREACHABLE)
							}
							pipeline(answer, response, Function.constVoid)
						})
					response.on('close', () => {
						asked.destroy()
					})
					pipeline(request, asked, Function.constVoid)
				}
			})
		)
	})
	server.on('connect', (request: http.IncomingMessage, socket: Duplex, head: Uint8Array) => {
		socket.on('error', Function.constVoid)
		function refuse(status: number) {
			socket.end(`HTTP/1.1 ${status} Refused\r\n\r\n`)
		}
		if (!isNamed(request)) return refuse(UNNAMED)
		run(
			Effect.match(tunnel(exit, request.url ?? ''), {
				onFailure: cause => refuse(Predicate.isNumber(cause) ? cause : REFUSED),
				onSuccess: far => {
					socket.write('HTTP/1.1 200 Connected\r\n\r\n')
					far.write(head)
					pipeline(socket, far, socket, Function.constVoid)
				}
			})
		)
	})
	yield* Effect.acquireRelease(
		Effect.callback<void, MediaError>(resume => {
			server
				.once('error', cause =>
					resume(MediaError.make({cause: Option.some(cause), message: 'The way out for yt-dlp cannot be opened.'}))
				)
				.listen(0, '127.0.0.1', () => resume(Effect.void))
		}),
		() =>
			Effect.sync(() => {
				server.close()
				server.closeAllConnections()
			})
	)
	// A server that listens on TCP always has a port.
	return yield* Effect.map(
		Schema.decodeUnknownEffect(Schema.Struct({port: Schema.Int}))(server.address()),
		at => `http://${login}@127.0.0.1:${at.port}`
	)
})

// The only way out for yt-dlp, which resolves names and follows redirects by itself: a proxy of our own on this machine, open for one run and to nobody else. It holds each connection, as it is made, to the rule every link is read under, and makes it to the very address that was checked, or by name through Stash's proxy, which resolves it outside this network. A test names another way.
export const Gate = Context.Reference<typeof openGate>('@deslop/stash/media/gate/Gate', {
	defaultValue: Function.constant(openGate)
})
