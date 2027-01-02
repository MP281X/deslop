import {geteuid} from 'node:process'

import {Array, Context, Effect, FileSystem, Function, Layer, Option, Redacted, String, pipe} from 'effect'

import {SecureRandom} from 'effect/crypto'
import {Base64Url} from 'effect/encoding'
import type {Headers} from 'effect/http'
import {ChildProcessSpawner} from 'effect/process'

import {isApp, isMachine, machineKeyPath} from '@deslop/runtime/server/machine'
import {executeProcess} from '@deslop/runtime/server/process'
import {SLICE} from '@deslop/runtime/server/services'
import {dataDirectory} from '@deslop/runtime/server/store'
import {AuthError, CLIENT_HEADER, outageUnlessRefused} from '@deslop/runtime/shared/auth'
import type {IdentifyRequest} from '@deslop/runtime/shared/auth'

const Asked = Symbol('@deslop/gateway/machine/server/AppCall')

// Proof that an app on this machine is asking. Only `app` makes one, so Gateway's machine-only answers cannot be served to anyone else.
export type AppCall = {readonly [Asked]: true}

// Whether every line `ss` wrote of a connection says that it stands and was opened from a scope of this account's login: what an agent, a terminal or a browser runs in. A service runs by itself and may fetch what others tell it to, as an app does, so none counts, nor anything in the apps' own slice. The kernel notes the scope as the socket is made, so handing the socket on changes nothing.
export function socketProof(lines: string, account: number) {
	const found = pipe(lines, String.split('\n'), Array.filter(String.isNonEmpty))
	if (!Array.isReadonlyArrayNonEmpty(found) || String.isEmpty(String.trim(lines))) return 'absent'
	if (
		Array.every(found, line =>
			pipe(
				line,
				String.match(/^ESTAB\s.*\scgroup:(?<path>\/\S+\.scope)\s*$/u),
				Option.flatMap(match => Option.fromUndefinedOr(match.groups?.['path'])),
				Option.exists(
					group =>
						String.startsWith(group, `/user.slice/user-${account}.slice/`) && !String.includes(group, `/${SLICE}/`)
				)
			)
		)
	) {
		return 'login'
	}
	if (found.length > 1) return 'ambiguous'
	return Option.isSome(String.match(Array.headNonEmpty(found), /^ESTAB\s/u)) ? 'disallowed' : 'not-established'
}

// Tells who on this machine calls through the public door, where its address alone says nothing: an app can be made to fetch an address of ours for whoever uses it.
export class Machine extends Context.Service<Machine>()('@deslop/gateway/machine/server/Machine', {
	make: Effect.fnUntraced(function* (key: Redacted.Redacted) {
		const spawner = yield* ChildProcessSpawner.ChildProcessSpawner
		return {
			app: Effect.fnUntraced(function* (headers: Headers.Headers, message: string) {
				if (isApp(headers, key)) return {[Asked]: true} satisfies AppCall
				// An app of another release than Gateway's names no key: an outage, or it would take its people for refused.
				const reason = isMachine(headers[CLIENT_HEADER] ?? '') ? 'Unavailable' : 'Refused'
				return yield* AuthError.make({message, reason})
			}),
			// Whether whoever holds the port a call came from is the admin at work here. Asked for each call, as the port may be another's the next moment.
			isAdmin: Effect.fnUntraced(
				function* (request: IdentifyRequest) {
					const proof =
						Option.isNone(request.address) || Option.isNone(request.port)
							? 'missing-endpoint'
							: socketProof(
									yield* executeProcess('ss', [
										'--tcp',
										'--numeric',
										'--no-header',
										'--cgroup',
										'state',
										'connected',
										'exclude',
										'time-wait',
										`src [${request.address.value}]:${request.port.value} and dport = :443`
									]),
									geteuid?.() ?? 0
								)
					yield* Effect.annotateCurrentSpan({'machine.socket': proof})
					return proof === 'login'
				},
				Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, spawner),
				outageUnlessRefused('Cannot tell who on this machine calls')
			),
			isApp: (headers: Headers.Headers) => isApp(headers, key)
		}
	})
}) {
	static readonly layer = Layer.effect(
		this,
		Effect.gen(function* () {
			const fs = yield* FileSystem.FileSystem
			yield* dataDirectory
			const file = yield* machineKeyPath
			const kept = Option.getOrElse(yield* Effect.option(fs.readFileString(file)), Function.constant(''))
			if (String.isNonEmpty(kept)) return yield* Machine.make(Redacted.make(kept))
			const key = Base64Url.encode(yield* (yield* SecureRandom.SecureRandom).randomBytes(32))
			yield* fs.writeFileString(file, key, {mode: 0o600})
			return yield* Machine.make(Redacted.make(key))
		})
	)
}
