import {
	Array,
	Cause,
	Context,
	DateTime,
	Duration,
	Effect,
	Function,
	Layer,
	Number,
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
import {dayBeats, figureWidget} from '@deslop/components/widget'
import {isTailnetAddress} from '@deslop/runtime/server/machine'
import {AuthError} from '@deslop/runtime/shared/auth'
import type {IdentifyRequest, Member, UserId} from '@deslop/runtime/shared/auth'
import {answered} from '@deslop/runtime/shared/spans'
import {WallError} from '@deslop/runtime/shared/wall'

import {appTiles} from './apps.ts'
import {deviceTiles} from './devices.ts'
import {keyTiles} from './keys.ts'
import {GUEST_TILE, SEE_AS, SEE_NO_MORE, personOf, personTiles} from './people.ts'
import {MONTH_HOURS, inLastDay, spendText} from './shared.ts'

import {UseSum} from '#ai-metering/contract.ts'
import {AiMetering} from '#ai-metering/server.ts'
import {AiKeyId, AiKeySecret, AiProvider, PROVIDERS, keyProvider, keyTile, providerKeys} from '#ai-proxy/contract.ts'
import {AiProxy} from '#ai-proxy/server.ts'
import {Impersonations} from '#impersonations/server.ts'
import {adminOf} from '#people/admin.ts'
import {Decision, Given} from '#people/contract.ts'
import {People} from '#people/server.ts'
import type {CookieSession} from '#sessions/contract.ts'
import {Sessions} from '#sessions/server.ts'
import {Tailnet} from '#tailnet/server.ts'

function asWallError(message: string) {
	return Effect.mapError((cause: AuthError) =>
		answered(WallError.make({cause: Option.some(cause), message}), Option.some(cause))
	)
}

const HOUR = Duration.toMillis(Duration.hours(1))

// Fires at the start of each clock hour after now.
const clockHours = DateTime.now.pipe(
	Effect.map(DateTime.toEpochMillis),
	Effect.flatMap(at => Effect.sleep(Duration.millis(Number.increment(Math.floor(at / HOUR)) * HOUR - at))),
	Stream.fromEffect,
	Stream.forever
)

// Read again whenever `keys` change, and on `ticks`, as hours pass or sessions run out without a word. What changes during a read or the second after it is read once.
function live<A>(
	keys: Parameters<typeof Reactivity.stream>[1],
	read: Effect.Effect<A, AuthError>,
	ticks: Stream.Stream<void> = Stream.drop(Stream.tick(Duration.minutes(1)), 1)
) {
	return Reactivity.stream(Effect.void, keys).pipe(
		Stream.merge(ticks),
		Stream.buffer({capacity: 1, strategy: 'sliding'}),
		Stream.flatMap(() => Stream.concat(Stream.fromEffect(read), Stream.fromEffectDrain(Effect.sleep('1 second'))))
	)
}

// Who and what uses the AI, how much, and whether keys and sign-ins are fine: the whole screen, and what its tiles do. Everyone sees their own; the people who asked for access are the admin's alone.
export class GatewayWall extends Context.Service<GatewayWall>()('@deslop/gateway/wall/server/GatewayWall', {
	make: Effect.gen(function* () {
		const ai = yield* AiProxy
		const impersonations = yield* Impersonations
		const metering = yield* AiMetering
		const people = yield* People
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
		const devices = Effect.fnUntraced(function* (id: UserId, secret: Option.Option<string>) {
			const rows = yield* sessions.list(id, secret)
			const hosts = yield* Effect.all(
				Array.map(rows, row => hostOf(row.session.address)),
				{concurrency: 4}
			)
			return deviceTiles(
				Array.zipWith(rows, hosts, (row, host) => Struct.assign(row, {host})),
				yield* DateTime.now
			)
		})

		const everyone = Effect.fnUntraced(function* (member: Member, request: IdentifyRequest) {
			const admin = yield* adminOf(member)
			const shown = yield* Effect.all(
				{
					grants: people.roles(admin),
					people: people.list(admin),
					seen: impersonations.seenAs(request),
					times: impersonations.latest(admin)
				},
				{concurrency: 1}
			)
			return personTiles(shown, yield* DateTime.now)
		})

		// Decides about somebody, makes them something in an app, or makes this device them or its owner's again.
		const decide = Effect.fnUntraced(
			function* (member: Member, tile: string, action: TilePress['action'], request: IdentifyRequest) {
				const admin = yield* adminOf(member)
				if (action === SEE_NO_MORE.id) return yield* impersonations.end(admin, request)
				const person = Option.filter(personOf(tile), () => tile !== GUEST_TILE)
				if (action === SEE_AS.id) return yield* impersonations.start(admin, person, request)
				const id = yield* Effect.fromOption(person)
				const given = Schema.decodeUnknownOption(Given)(action)
				if (Option.isSome(given)) {
					const [app, , role] = given.value
					return yield* people.give(admin, id, app, role === 'nothing' ? Option.none() : Option.some(role))
				}
				return yield* people.decide(admin, id, yield* Schema.decodeUnknownEffect(Decision)(action))
			},
			Effect.catchTag(['NoSuchElementError', 'SchemaError'], () =>
				AuthError.make({message: 'Unknown decision', reason: 'Invalid'})
			)
		)

		function use(id: UserId) {
			return Effect.all(
				{calls: metering.hours(id, {hours: MONTH_HOURS}), keys: ai.keys(id), now: DateTime.now},
				{concurrency: 'unbounded'}
			)
		}

		return {
			// Saves the key pasted on a provider's tile, deletes the one named, decides about a person or opens the apps as them, or signs a browser out.
			act: Effect.fn('GatewayWall.act')(function* (
				member: Member,
				input: {readonly action: TilePress['action']; readonly pasted: TilePress['pasted']; readonly tile: string},
				request: IdentifyRequest
			) {
				if (Option.isSome(personOf(input.tile))) {
					return yield* Effect.mapError(decide(member, input.tile, input.action, request), cause =>
						answered(
							WallError.make({
								cause: Option.some(cause),
								message:
									input.action === SEE_AS.id
										? 'This device is still yours. They may be gone, or sign out of Gateway here and in again.'
										: 'Nothing was changed. This may already be decided.'
							}),
							Option.some(cause)
						)
					)
				}
				const provider = Option.getOrUndefined(
					Array.findFirst(AiProvider.literals, found => keyTile(found) === input.tile)
				)
				if (Predicate.isUndefined(provider)) {
					return yield* pipe(
						sessions.remove(member.id, input.tile),
						asWallError('Couldn’t sign it out. It may already be gone, or still be signed in.')
					)
				}
				const name = PROVIDERS[provider].name
				if (input.action !== PASTE) {
					return yield* pipe(
						ai.removeKey(member.id, AiKeyId.make(input.action)),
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
				if (
					!(yield* pipe(ai.setKey(member.id, Redacted.make(secret)), asWallError(`Couldn’t save the ${name} key.`)))
				) {
					return yield* answered(WallError.make({message: 'That is the key already saved here.'}))
				}
			}),
			// Each provider's key and, when usage can be read, its tile, from one key read.
			keys: Effect.fn('GatewayWall.keys')(function* (id: UserId) {
				const keys = yield* ai.keys(id)
				const calls = yield* metering.hours(id, {hours: MONTH_HOURS}).pipe(
					Effect.asSome,
					Effect.catchCauseIf(
						cause => !Cause.hasInterruptsOnly(cause),
						Effect.fnUntraced(function* (cause) {
							yield* Effect.logError('The picture of list_ai_keys failed', cause)
							return Option.none()
						})
					)
				)
				const now = yield* DateTime.now
				return {keys: providerKeys(keys), tiles: Option.map(calls, hours => keyTiles(keys, hours, now))}
			}),
			// `request` is the asking browser's, whose own session's tile says so, as does who it is in the apps.
			watch: (member: Member, request: IdentifyRequest) =>
				pipe(
					live({aiKeys: [member.id], aiUsage: [member.id]}, use(member.id), clockHours),
					// Apart, as every use of a signed-in browser changes this one and none of the thirty days of calls.
					Stream.zipLatestWith(
						live({sessions: []}, devices(member.id, Option.map(request.session, Redacted.value))),
						(found, browsers) => ({browsers, found})
					),
					Stream.zipLatestWith(
						member.kind === 'admin'
							? live({impersonations: [], people: []}, everyone(member, request))
							: Stream.succeed([]),
						(own, asked) =>
							Wall.make({
								tiles: [
									...appTiles(own.found.calls, own.found.now),
									...keyTiles(own.found.keys, own.found.calls, own.found.now),
									...asked,
									...own.browsers
								]
							})
					),
					Stream.provideService(Reactivity.Reactivity, reactivity),
					Stream.changesWith(Schema.toEquivalence(Wall)),
					Stream.buffer({capacity: 1, strategy: 'sliding'}),
					Stream.mapError(cause =>
						WallError.make({cause: Option.some(cause), message: 'Gateway’s storage could not be read.'})
					),
					Stream.withSpan('GatewayWall.watch', {attributes: {'rpc.stream': true}})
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
