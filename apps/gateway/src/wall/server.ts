import {
	Array,
	Context,
	DateTime,
	Duration,
	Effect,
	Function,
	Layer,
	Option,
	Predicate,
	Redacted,
	Schema,
	Stream,
	String,
	Struct,
	pipe
} from 'effect'

import {Reactivity} from 'effect/reactivity'

import {PASTE, Wall} from '@deslop/components/wall'
import type {TilePress} from '@deslop/components/wall'
import {dayBeats, figureWidget} from '@deslop/runtime/server/widget'
import type {AuthError, UserId} from '@deslop/runtime/shared/auth'
import {answered} from '@deslop/runtime/shared/spans'
import {WallError} from '@deslop/runtime/shared/wall'

import {appTiles} from './apps.ts'
import {deviceTiles} from './devices.ts'
import {keyTiles} from './keys.ts'
import {MONTH_HOURS, inLastDay, spendText} from './shared.ts'

import {UseSum} from '#ai-metering/contract.ts'
import {AiMetering} from '#ai-metering/server.ts'
import {AiKeyId, AiKeySecret, AiProvider, PROVIDERS, keyProvider, keyTile} from '#ai-proxy/contract.ts'
import {AiProxy} from '#ai-proxy/server.ts'
import type {CookieSession} from '#sessions/contract.ts'
import {Sessions} from '#sessions/server.ts'
import {Tailnet, isTailnetAddress} from '#tailnet/server.ts'

function asWallError(message: string) {
	return Effect.mapError((cause: AuthError) =>
		answered(WallError.make({cause: Option.some(cause), message}), Option.some(cause))
	)
}

// Read again whenever `keys` change, and each minute, as hours pass and sessions run out without a word. What changes during a read or the second after it is read once.
function live<A>(keys: Parameters<typeof Reactivity.stream>[1], read: Effect.Effect<A, AuthError>) {
	return Reactivity.stream(Effect.void, keys).pipe(
		Stream.merge(Stream.drop(Stream.tick(Duration.minutes(1)), 1)),
		Stream.buffer({capacity: 1, strategy: 'sliding'}),
		Stream.flatMap(() => Stream.concat(Stream.fromEffect(read), Stream.fromEffectDrain(Effect.sleep('1 second'))))
	)
}

// Who and what uses the AI, how much, and whether keys and sign-ins are fine: the whole screen, and what its tiles do.
export class GatewayWall extends Context.Service<GatewayWall>()('@deslop/gateway/wall/server/GatewayWall', {
	make: Effect.gen(function* () {
		const ai = yield* AiProxy
		const metering = yield* AiMetering
		const sessions = yield* Sessions
		const tailnet = yield* Tailnet
		const reactivity = yield* Reactivity.Reactivity

		// The name of the tailnet device a browser signed in from.
		const hostOf = Effect.fnUntraced(function* (from: CookieSession['address']) {
			const address = yield* pipe(from, Option.filter(isTailnetAddress), Effect.fromOption)
			const node = (yield* tailnet.whois(address)).Node
			return yield* pipe(
				[node.ComputedName, Option.map(node.Name, dns => String.split(dns, '.')[0])],
				Array.getSomes,
				Array.findFirst(String.isNonEmpty),
				Effect.fromOption
			)
		}, Effect.option)
		const devices = Effect.fnUntraced(function* (secret: Option.Option<string>) {
			const rows = yield* sessions.list(secret)
			const hosts = yield* Effect.all(
				Array.map(rows, row => hostOf(row.session.address)),
				{concurrency: 4}
			)
			return deviceTiles(
				Array.zipWith(rows, hosts, (row, host) => Struct.assign(row, {host})),
				yield* DateTime.now
			)
		})

		function use(id: UserId) {
			return Effect.all(
				{calls: metering.hours(id, {hours: MONTH_HOURS}), keys: ai.keys(id), now: DateTime.now},
				{concurrency: 'unbounded'}
			)
		}

		return {
			// Saves the key pasted on a provider's tile, deletes the one named, or signs a browser out.
			act: Effect.fn('GatewayWall.act')(function* (
				id: UserId,
				input: {readonly action: TilePress['action']; readonly pasted: TilePress['pasted']; readonly tile: string}
			) {
				const provider = Option.getOrUndefined(
					Array.findFirst(AiProvider.literals, found => keyTile(found) === input.tile)
				)
				if (Predicate.isUndefined(provider)) {
					return yield* pipe(
						sessions.remove(input.tile),
						asWallError('Couldn’t sign it out. It may already be gone, or still be signed in.')
					)
				}
				const name = PROVIDERS[provider].name
				if (input.action !== PASTE) {
					return yield* pipe(
						ai.removeKey(id, AiKeyId.make(input.action)),
						asWallError(`Couldn’t delete the ${name} key. It may already be gone, or still work.`)
					)
				}
				// The words never repeat what was pasted.
				const secret = String.trim(Option.match(input.pasted, {onNone: Function.constant(''), onSome: Redacted.value}))
				if (!Schema.is(AiKeySecret)(secret)) {
					return yield* answered(
						WallError.make({message: `That is not an ${name} key. One starts with ${PROVIDERS[provider].prefix}`})
					)
				}
				const pasted = keyProvider(secret)
				if (pasted !== provider) {
					return yield* answered(
						WallError.make({message: `That is an ${PROVIDERS[pasted].name} key, not an ${name} one.`})
					)
				}
				if (!(yield* pipe(ai.setKey(id, Redacted.make(secret)), asWallError(`Couldn’t save the ${name} key.`)))) {
					return yield* answered(WallError.make({message: 'That is the key already saved here.'}))
				}
			}),
			// Each provider's key as its tile shows it.
			keys: Effect.fn('GatewayWall.keys')(function* (id: UserId) {
				const found = yield* use(id)
				return keyTiles(found.keys, found.calls, found.now)
			}),
			// `secret` is the asking browser's own session, whose tile says so.
			watch: (id: UserId, secret: Option.Option<string>) =>
				pipe(
					live({aiKeys: [id], aiUsage: [id]}, use(id)),
					// Apart, as every use of a signed-in browser changes this one and none of the thirty days of calls.
					Stream.zipLatestWith(live({sessions: []}, devices(secret)), (found, browsers) =>
						Wall.make({
							tiles: [...appTiles(found.calls, found.now), ...keyTiles(found.keys, found.calls, found.now), ...browsers]
						})
					),
					Stream.provideService(Reactivity.Reactivity, reactivity),
					Stream.changesWith(Schema.toEquivalence(Wall)),
					Stream.buffer({capacity: 1, strategy: 'sliding'}),
					Stream.mapError(cause =>
						WallError.make({cause: Option.some(cause), message: 'Gateway’s storage could not be read.'})
					),
					Stream.withSpan('GatewayWall.watch', {attributes: {'rpc.stream': true, userId: id}})
				),
			// What a phone's Home Screen shows of the wall.
			widget: Effect.fn('GatewayWall.widget')(function* (id: UserId) {
				const found = yield* use(id)
				const apps = appTiles(found.calls, found.now)
				return figureWidget(
					[...apps, ...keyTiles(found.keys, found.calls, found.now)],
					{figure: spendText(UseSum.combineAll(Array.filter(found.calls, inLastDay))), words: '24h'},
					dayBeats(apps)
				)
			})
		}
	})
}) {
	static readonly layer = Layer.effect(this, this.make)
}
