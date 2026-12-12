import {
	Array,
	Context,
	Duration,
	Effect,
	FileSystem,
	Function,
	Layer,
	Option,
	Path,
	Schedule,
	Schema,
	String,
	pipe
} from 'effect'

import {FetchHttpClient, HttpClient, HttpClientRequest, HttpClientResponse} from 'effect/http'
import {ChildProcessSpawner} from 'effect/process'

import {AppError, ToolPath, executeProcess} from '@deslop/runtime/server/process'
import {installService} from '@deslop/runtime/server/services'
import {fetchDecoded} from '@deslop/runtime/shared/fetch'
import {RUNTIME_PATH, RuntimeConfig} from '@deslop/runtime/shared/schema'

import {Serve, TailnetStatus} from './contract.ts'

import type {Exposure} from '#exposures/contract.ts'
import {CADDY_UNIT} from '#inventory/shared.ts'
import {DeployError} from '#machine/contract.ts'

// The Caddyfile binds Caddy's management listener here, on loopback.
export const CADDY_ADMIN_PORT = 20_219

function asDeployError<A, E, R>(effect: Effect.Effect<A, E, R>) {
	return Effect.mapError(effect, cause =>
		DeployError.make({
			cause: Option.some(cause),
			message: 'Tailscale Serve could not be read or changed; check permissions and its status'
		})
	)
}

// The Deslop runtime a port's server reports, if it answers as one. A local server need not speak Deslop, but a redirect cannot attest to the local origin.
export const readRuntime = Effect.fn('Proxies.readRuntime')(function* (
	http: Context.Context<HttpClient.HttpClient>,
	port: number
) {
	return yield* fetchDecoded(
		HttpClientRequest.get(`http://127.0.0.1:${port}${RUNTIME_PATH}`),
		Effect.fnUntraced(function* (response: HttpClientResponse.HttpClientResponse) {
			if (response.status < 200 || (response.status >= 300 && response.status < 400) || response.status >= 500) {
				return yield* DeployError.make({
					cause: Option.none(),
					message: 'The local runtime probe did not get a definitive answer'
				})
			}
			if (response.status >= 400 || !String.includes(response.headers['content-type'] ?? '', 'json')) {
				return Option.none<RuntimeConfig>()
			}
			return Option.some(yield* HttpClientResponse.schemaBodyJson(RuntimeConfig)(response))
		}),
		Duration.seconds(2)
	).pipe(
		Effect.provideService(FetchHttpClient.RequestInit, {redirect: 'manual'}),
		Effect.provideService(HttpClient.TracerDisabledWhen, Function.constTrue),
		Effect.provideContext(http),
		Effect.mapError(cause =>
			DeployError.make({cause: Option.some(cause), message: 'Could not verify what answers on the local port'})
		)
	)
})

// This worker's HTTPS front: Caddy for public hostnames, Tailscale Serve for tailnet ports, and what a port's server says it is.
export class Proxies extends Context.Service<
	Proxies,
	{
		// Caddy serves exactly these public rows.
		readonly apply: (rows: readonly Exposure[]) => Effect.Effect<void, DeployError>
		// The Deslop runtime a port's server reports, if it answers as one.
		readonly runtime: (port: number) => Effect.Effect<Option.Option<RuntimeConfig>, DeployError>
		readonly serve: (port: number) => Effect.Effect<void, DeployError>
		readonly serveStatus: Effect.Effect<Serve, DeployError>
		// This worker's Tailscale DNS name, without its trailing dot.
		readonly tailnetName: Effect.Effect<Option.Option<string>, DeployError>
		readonly unserve: (port: number) => Effect.Effect<void, DeployError>
		// Caddy accepts these public rows; nothing changes.
		readonly validate: (rows: readonly Exposure[]) => Effect.Effect<void, DeployError>
	}
>()('@deslop/deploy/proxies/server/Proxies') {
	// The Caddyfile and Caddy's certificates live in `directory`.
	static readonly layer = (directory: string) =>
		Layer.effect(
			this,
			Effect.gen(function* () {
				const fs = yield* FileSystem.FileSystem
				const spawner = yield* ChildProcessSpawner.ChildProcessSpawner
				const path = yield* Path.Path
				const http = yield* Effect.context<HttpClient.HttpClient>()
				yield* fs.makeDirectory(directory, {mode: 0o700, recursive: true})
				// A Deploy killed during a reload leaves its staging entry behind; the startup Caddyfile has no dot after its name.
				yield* Effect.flatMap(
					fs.readDirectory(directory),
					Effect.forEach(
						name =>
							String.startsWith(name, 'Caddyfile.')
								? fs.remove(path.join(directory, name), {force: true, recursive: true})
								: Effect.void,
						{discard: true}
					)
				)
				// Unpacked on the first public exposure, not on every start.
				const caddy = (yield* ToolPath)('caddy').pipe(
					Effect.provideService(FileSystem.FileSystem, fs),
					Effect.provideService(Path.Path, path)
				)
				const configFile = path.join(directory, 'Caddyfile')
				function run(program: string, args: string[]) {
					return executeProcess(program, args).pipe(
						Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, spawner),
						Effect.timeout(Duration.seconds(30))
					)
				}
				// Each call stages in a file of its own, so a validation never overwrites the rows another call is about to load.
				const written = Effect.fnUntraced(function* (rows: readonly Exposure[]) {
					const binary = yield* caddy
					yield* fs.makeDirectory(path.join(directory, 'caddy'), {mode: 0o700, recursive: true})
					const staged = yield* fs.makeTempFileScoped({directory, prefix: 'Caddyfile.'})
					yield* fs.chmod(staged, 0o600)
					// A stop waits at most ten seconds for open connections such as WebSockets, never forever.
					yield* fs.writeFileString(
						staged,
						`{\n\tadmin 127.0.0.1:${CADDY_ADMIN_PORT}\n\tgrace_period 10s\n\tpersist_config off\n\tstorage file_system {\n\t\troot ${yield* Schema.encodeEffect(Schema.fromJsonString(Schema.String))(path.join(directory, 'caddy'))}\n\t}\n}\n\n${pipe(
							rows,
							Array.filter(row => row.kind === 'public'),
							Array.map(row => `${row.hostname} {\n\tencode\n\treverse_proxy 127.0.0.1:${row.port}\n}\n`),
							Array.join('\n')
						)}`
					)
					yield* run(binary, ['validate', '--config', staged, '--adapter', 'caddyfile'])
					return {binary, staged}
				})
				return Proxies.of({
					apply: Effect.fn('Proxies.apply')(
						function* (rows) {
							const config = yield* written(rows)
							yield* fs.rename(config.staged, configFile)
							// A reload keeps Caddy's process, so one still running an earlier release's binary restarts onto this one.
							const running = yield* run('systemctl', [
								'--user',
								'show',
								'--property=MainPID',
								'--value',
								CADDY_UNIT
							]).pipe(
								Effect.map(String.trim),
								Effect.flatMap(pid => (pid === '0' ? Effect.succeed('') : fs.readLink(`/proc/${pid}/exe`))),
								Effect.option
							)
							yield* installService(
								'deploy-caddy',
								[config.binary, 'run', '--config', configFile, '--adapter', 'caddyfile'],
								pipe(
									running,
									Option.filter(current => current === config.binary),
									Option.match({onNone: Function.constUndefined, onSome: () => ({restart: false as const})})
								)
							).pipe(
								Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, spawner),
								Effect.provideService(FileSystem.FileSystem, fs),
								Effect.provideService(Path.Path, path)
							)
							yield* Effect.retry(
								run(config.binary, [
									'reload',
									'--address',
									`127.0.0.1:${CADDY_ADMIN_PORT}`,
									'--config',
									configFile,
									'--adapter',
									'caddyfile'
								]),
								{schedule: Schedule.spaced(Duration.millis(200)), times: 10, while: Schema.is(AppError)}
							)
						},
						Effect.scoped,
						Effect.mapError(cause =>
							DeployError.make({cause: Option.some(cause), message: 'Caddy did not load the owned public exposures'})
						)
					),
					runtime: Effect.fn('Proxies.runtime')(port => readRuntime(http, port)),
					serve: Effect.fn('Proxies.serve')(function* (port) {
						yield* asDeployError(run('tailscale', ['serve', '--bg', `--https=${port}`, `http://127.0.0.1:${port}`]))
					}),
					serveStatus: run('tailscale', ['serve', 'status', '--json']).pipe(
						Effect.flatMap(Schema.decodeUnknownEffect(Schema.fromJsonString(Serve))),
						asDeployError
					),
					tailnetName: run('tailscale', ['status', '--json']).pipe(
						Effect.flatMap(Schema.decodeEffect(Schema.fromJsonString(TailnetStatus))),
						Effect.map(status => Option.map(status.Self, self => String.replace(self.DNSName, /\.$/u, ''))),
						asDeployError
					),
					unserve: Effect.fn('Proxies.unserve')(function* (port) {
						yield* asDeployError(run('tailscale', ['serve', `--https=${port}`, 'off']))
					}),
					validate: Effect.fn('Proxies.validate')(
						function* (rows) {
							yield* written(rows)
						},
						Effect.scoped,
						Effect.mapError(cause =>
							DeployError.make({cause: Option.some(cause), message: 'Caddy refused this public exposure'})
						)
					)
				})
			})
		)
}
