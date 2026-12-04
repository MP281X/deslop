// oxlint-disable import/no-relative-parent-imports -- A workspace-only proof reads the shipped contracts without adding package dependencies.
// oxlint-disable-next-line effecttsgo/node-builtin-import -- Spawn the exact built app and create an ephemeral OpenSSL issuer.
import {spawn, execFileSync} from 'node:child_process'
// oxlint-disable-next-line effecttsgo/node-builtin-import -- Generate a fresh scratch session and loopback port without external credentials.
import {randomInt, randomUUID} from 'node:crypto'
import {once} from 'node:events'
// oxlint-disable-next-line effecttsgo/node-builtin-import -- Stage the exact built package in a private Node scratch directory.
import {copyFileSync, cpSync, mkdtempDisposableSync, readFileSync} from 'node:fs'
// oxlint-disable-next-line effecttsgo/node-builtin-import -- Node handles the local CONNECT tunnel; it never dials the requested upstream.
import http from 'node:http'
// oxlint-disable-next-line effecttsgo/node-builtin-import -- The fixture serves the exact TLS endpoint expected by the unmodified app.
import https from 'node:https'
import {connect} from 'node:net'
import {tmpdir} from 'node:os'
// oxlint-disable-next-line effecttsgo/node-builtin-import -- Resolve the files owned by the disposable package.
import {join} from 'node:path'
import {execPath} from 'node:process'

import {
	Array,
	BigInt,
	Clock,
	Effect,
	Function,
	Layer,
	MutableRef,
	Number,
	Option,
	Schema,
	Stream,
	String,
	pipe
} from 'effect'

import {HttpClient, HttpClientRequest, HttpClientResponse} from 'effect/http'
import {RpcClient} from 'effect/rpc'
import {Socket} from 'effect/socket'

import {AppName, TelemetryRpcs} from '../../apps/scope/src/telemetry/contract.ts'
import {layerSocketProtocol} from '../../packages/runtime/src/client/protocol.ts'
import {IDENTIFY_PATH, IdentifyRequest, SESSION_COOKIE, UserId} from '../../packages/runtime/src/shared/auth.ts'
import {RpcStream} from '../../packages/runtime/src/shared/rpc.ts'
import {Account} from '../../packages/runtime/src/shared/schema.ts'

const ISSUER_HOST = 'auth.verify.invalid'
const TRACES_PER_OPERATION = 20
const account = Account.make({admin: false, id: UserId.make('github:42'), name: 'verify-fixture', signOut: true})

class MeasureError extends Schema.TaggedError<MeasureError>()('MeasureError', {
	cause: Schema.optionalKey(Schema.Defect()),
	message: Schema.String
}) {}

function elapsed(start: bigint, end: bigint) {
	return (
		Option.getOrElse(BigInt.toNumber(end - start), () => {
			throw MeasureError.make({message: 'Timing does not fit in a number'})
		}) / 1e6
	)
}

function loopback(server: http.Server, port: number) {
	return Effect.tryPromise({
		catch: cause => MeasureError.make({cause, message: `Cannot start the local Auth fixture on ${port}`}),
		try: () => {
			const listening = once(server, 'listening')
			server.listen(port, '127.0.0.1')
			return listening
		}
	})
}

function fixtureIssuer(directory: string, port: number, session: string) {
	return Effect.gen(function* () {
		const cert = join(directory, 'issuer.pem')
		const key = join(directory, 'issuer.key')
		execFileSync(
			'openssl',
			[
				'req',
				'-x509',
				'-newkey',
				'ec',
				'-pkeyopt',
				'ec_paramgen_curve:prime256v1',
				'-nodes',
				'-days',
				'1',
				'-subj',
				`/CN=${ISSUER_HOST}`,
				'-addext',
				`subjectAltName=DNS:${ISSUER_HOST}`,
				'-keyout',
				key,
				'-out',
				cert
			],
			{stdio: 'ignore'}
		)
		const answer = yield* Schema.encodeEffect(Schema.fromJsonString(Account))(account)
		const issuer = https.createServer({cert: readFileSync(cert), key: readFileSync(key)}, (request, response) => {
			const body = MutableRef.make('')
			request.setEncoding('utf8')
			request.on('data', (text: string) => {
				MutableRef.update(body, current => current + text)
			})
			request.on('end', () => {
				if (request.method !== 'POST' || request.url !== IDENTIFY_PATH) {
					response.writeHead(404).end()
					return
				}
				if (
					Option.exists(Schema.decodeOption(Schema.fromJsonString(IdentifyRequest))(MutableRef.get(body)), input =>
						Option.contains(input.session, session)
					)
				) {
					response.writeHead(200, {'content-type': 'application/json'}).end(answer)
					return
				}
				response.writeHead(401).end('Sign in first')
			})
		})
		const proxy = http.createServer((_request, response) => {
			response.writeHead(403).end()
		})
		proxy.on('connect', (request, downstream, head) => {
			if (request.url !== `${ISSUER_HOST}:443`) {
				downstream.end('HTTP/1.1 403 Forbidden\r\n\r\n')
				return
			}
			const upstream = connect(port, '127.0.0.1', () => {
				downstream.write('HTTP/1.1 200 Connection Established\r\n\r\n')
				upstream.write(head)
				// oxlint-disable-next-line eslint/no-restricted-properties -- Node Duplex.pipe forwards the private TLS tunnel, not an Effect pipeline.
				downstream.pipe(upstream)
				// oxlint-disable-next-line eslint/no-restricted-properties -- Node Duplex.pipe forwards the signed issuer's TLS response.
				upstream.pipe(downstream)
			})
			upstream.on('error', () => {
				downstream.destroy()
			})
			downstream.on('error', () => {
				upstream.destroy()
			})
			downstream.on('close', () => {
				upstream.destroy()
			})
		})
		yield* Effect.addFinalizer(() =>
			Effect.sync(() => {
				proxy.close()
				issuer.close()
				issuer.closeAllConnections()
			})
		)
		yield* loopback(issuer, port)
		yield* loopback(proxy, port + 1)
		return {cert, proxy: `http://127.0.0.1:${port + 1}`}
	})
}

function scopeServer(directory: string, port: number, authority: {cert: string; proxy: string}) {
	return Effect.gen(function* () {
		const started = yield* Clock.currentTimeNanos
		const child = yield* Effect.acquireRelease(
			Effect.sync(() =>
				spawn(execPath, ['dist/server.js', '--domain', 'verify.invalid', '--port', `${port}`], {
					cwd: directory,
					env: {
						HOME: directory,
						HTTP_PROXY: authority.proxy,
						HTTPS_PROXY: authority.proxy,
						NO_PROXY: '127.0.0.1',
						NODE_EXTRA_CA_CERTS: authority.cert,
						NODE_USE_ENV_PROXY: '1'
					},
					stdio: ['ignore', 'ignore', 'pipe']
				})
			),
			owned =>
				Effect.gen(function* () {
					if (owned.exitCode !== null || owned.signalCode !== null) {
						return
					}
					yield* Effect.promise(() => {
						const stopped = once(owned, 'close')
						owned.kill()
						return stopped
					})
				})
		)
		yield* Effect.timeout(
			Effect.callback<void, MeasureError>(resume => {
				const log = MutableRef.make('')
				child.stderr.setEncoding('utf8')
				child.stderr.on('data', (text: string) => {
					if (
						pipe(
							log,
							MutableRef.updateAndGet(current => current + text),
							String.includes(`Listening on http://127.0.0.1:${port}`)
						)
					) {
						resume(Effect.void)
					}
				})
				child.once('error', cause =>
					resume(Effect.fail(MeasureError.make({cause, message: 'Could not start the built Scope server'})))
				)
				child.once('exit', () => resume(Effect.fail(MeasureError.make({message: MutableRef.get(log)}))))
			}),
			'10 seconds'
		)
		return elapsed(started, yield* Clock.currentTimeNanos)
	})
}

function seedScope(base: string, cookie: string, operations: number) {
	return Effect.gen(function* () {
		const now = yield* Clock.currentTimeNanos
		const resource = {attributes: [{key: 'service.name', value: {stringValue: '@deslop/trips-server'}}]}
		const spans = Array.makeBy(operations * TRACES_PER_OPERATION, index => {
			const secondsAgo = Option.getOrElse(BigInt.fromNumber(index + 10), () => {
				throw MeasureError.make({message: 'Fixture timestamp offset cannot be represented'})
			})
			const start = now - secondsAgo * 1_000_000_000n
			return {
				endTimeUnixNano: `${start + 4_000_000n}`,
				name: `Verify fixture booking ${index % operations}`,
				spanId: '0000000000000001',
				startTimeUnixNano: `${start}`,
				traceId: String.padStart((index + 1).toString(16), 32, '0')
			}
		})
		const logRecords = Array.map(spans, span => ({
			body: {stringValue: 'Verify fixture reservation'},
			severityNumber: 9,
			spanId: span.spanId,
			timeUnixNano: span.endTimeUnixNano,
			traceId: span.traceId
		}))
		const client = yield* HttpClient.HttpClient
		if ((yield* Effect.timeout(client.get(`${base}/api/account`), '5 seconds')).status !== 401) {
			return yield* MeasureError.make({message: 'Unsigned fixture account was not refused'})
		}
		for (const request of [
			HttpClientRequest.bodyJson(HttpClientRequest.post(`${base}/v1/traces`), {
				resourceSpans: [{resource, scopeSpans: [{spans}]}]
			}),
			HttpClientRequest.bodyJson(HttpClientRequest.post(`${base}/v1/logs`), {
				resourceLogs: [{resource, scopeLogs: [{logRecords}]}]
			})
		]) {
			const response = yield* pipe(
				request,
				Effect.map(HttpClientRequest.setHeader('cookie', cookie)),
				Effect.flatMap(client.execute),
				Effect.flatMap(HttpClientResponse.filterStatusOk),
				Effect.flatMap(
					HttpClientResponse.schemaBodyJson(Schema.Struct({partialSuccess: Schema.optionalKey(Schema.Unknown)}))
				),
				Effect.timeout('5 seconds')
			)
			if (response.partialSuccess !== undefined) {
				return yield* MeasureError.make({message: 'Scope rejected fixture records'})
			}
		}
	})
}

// oxlint-disable-next-line typescript/consistent-type-assertions -- Node 26 implements upgrade headers; lib.dom declares only browser subprotocols.
const NodeWebSocket = WebSocket as unknown as new (url: string, options: {headers: {cookie: string}}) => WebSocket

function scopeSamples(base: string, cookie: string, operations: number, socketStart: bigint) {
	const socket = Layer.provide(
		Layer.effect(
			Socket.Socket,
			Socket.makeWebSocket(`ws:${String.slice(base, 5)}/api/rpc`, {openTimeout: '3 seconds'})
		),
		Layer.succeed(Socket.WebSocketConstructor, url => new NodeWebSocket(url, {headers: {cookie}}))
	)
	return pipe(
		Effect.gen(function* () {
			const client = yield* RpcClient.make(TelemetryRpcs.middleware(RpcStream), {flatten: true})
			const first = yield* pipe(
				client('telemetry.watch', '24h'),
				Stream.mapEffect(value => Effect.map(Clock.currentTimeNanos, received => ({received, value}))),
				Stream.runHead,
				Effect.flatMap(Effect.fromOption)
			)
			const firstMs = elapsed(socketStart, first.received)
			const overview = Array.flatMap(first.value.apps, app => app.operations)
			if (
				overview.length !== operations ||
				Number.sumAll(Array.map(overview, op => op.count)) !== operations * TRACES_PER_OPERATION
			) {
				return yield* MeasureError.make({message: 'The initial Scope projection did not contain the fixture'})
			}
			const read = client('telemetry.searchLogs', {
				app: Option.some(AppName.make('trips')),
				range: '24h',
				text: 'fixture reservation'
			})
			yield* Effect.forEach([0, 1, 2], () => read, {concurrency: 1, discard: true})
			const warmStart = yield* Clock.currentTimeNanos
			const logs = yield* read
			const warmMs = elapsed(warmStart, yield* Clock.currentTimeNanos)
			if (
				!Array.isReadonlyArrayNonEmpty(logs) ||
				!Array.every(logs, row => String.includes(row.message, 'fixture reservation'))
			) {
				return yield* MeasureError.make({message: 'Scope did not return fixture logs'})
			}
			return {firstMs, warmMs}
		}),
		Effect.scoped,
		// oxlint-disable-next-line effecttsgo/strict-effect-provide -- Each independent sample owns and closes exactly one socket protocol.
		Effect.provide(layerSocketProtocol(socket)),
		Effect.timeout('5 seconds')
	)
}

export function measureScope(count: number, operations: number) {
	return Effect.gen(function* () {
		const scratch = yield* Effect.acquireRelease(
			Effect.sync(() => mkdtempDisposableSync(join(tmpdir(), 'deslop-measure-'))),
			directory => Effect.sync(() => directory.remove())
		)
		const port = randomInt(20_000, 29_998)
		const base = `http://127.0.0.1:${port}`
		const session = randomUUID()
		const cookie = `${SESSION_COOKIE}=${session}`
		const authority = yield* fixtureIssuer(scratch.path, port + 1, session)
		// Scope picks the nearest workspace for its database, including when TMPDIR is inside a checkout.
		copyFileSync('pnpm-workspace.yaml', join(scratch.path, 'pnpm-workspace.yaml'))
		cpSync('apps/scope/dist', join(scratch.path, 'dist'), {recursive: true})
		copyFileSync('apps/scope/package.json', join(scratch.path, 'package.json'))
		yield* Effect.scoped(
			Effect.andThen(scopeServer(scratch.path, port, authority), seedScope(base, cookie, operations))
		)
		const measurements = yield* pipe(
			count,
			Array.makeBy(Function.identity),
			Effect.forEach(
				() =>
					Effect.scoped(
						Effect.gen(function* () {
							return {
								startupMs: yield* scopeServer(scratch.path, port, authority),
								...(yield* scopeSamples(base, cookie, operations, yield* Clock.currentTimeNanos))
							}
						})
					),
				{concurrency: 1}
			)
		)
		return {measurements, traces: operations * TRACES_PER_OPERATION}
	})
}
