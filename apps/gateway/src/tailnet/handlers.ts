import {
	Array,
	Deferred,
	Duration,
	Effect,
	Option,
	Order,
	Schema,
	Stream,
	String,
	Struct,
	pipe,
	Record,
	Tuple
} from 'effect'

import {UserId} from '@deslop/runtime/shared/auth'

import {OnlineDevice, DeviceRpcs, onlinePeers} from './contract.ts'
import type {Profile} from './contract.ts'
import {Tailnet} from './server.ts'

import {People} from '#people/server.ts'

function profileName(profile: Profile) {
	return String.isNonEmpty(profile.DisplayName) ? profile.DisplayName : profile.LoginName
}

// The page draws once it knows the devices, so a slow Tailscale holds it no longer than this and its devices join late.
const PATIENCE = Duration.seconds(1)

// Read the same minute-cached status as identity, only while an admin is watching.
// Looking at a peer never registers a person or resolves a GitHub login again.
export const deviceHandlers = DeviceRpcs.toLayer(
	Effect.gen(function* () {
		const tailnet = yield* Tailnet
		const people = yield* People
		const ownerOf = Effect.fnUntraced(function* (profile: Profile) {
			const member = yield* String.endsWith(profile.LoginName, '@github')
				? people.bound(profile.ID)
				: people.find(UserId.make(`tailnet:${profile.LoginName}`))
			return Tuple.make(
				profile.ID,
				Option.match(member, {
					onNone: () => ({owner: profileName(profile), ownerId: UserId.make(`peer:${profile.ID}`)}),
					onSome: person => ({owner: person.name, ownerId: person.id})
				})
			)
		})
		const list = Effect.gen(function* () {
			const peers = onlinePeers(yield* tailnet.status)
			const owners = yield* pipe(
				peers,
				Array.map(Struct.get('profile')),
				Array.dedupeWith((a, b) => a.ID === b.ID),
				Effect.forEach(ownerOf, {concurrency: 1}),
				Effect.map(Record.fromEntries)
			)
			return pipe(
				peers,
				Array.map(peer =>
					OnlineDevice.make({
						name: peer.name,
						os: peer.os,
						...(owners[peer.profile.ID] ?? {
							owner: profileName(peer.profile),
							ownerId: UserId.make(`peer:${peer.profile.ID}`)
						})
					})
				),
				Array.sortWith(Struct.get('name'), Order.String)
			)
		})
		return {
			'tailnet.devices': () =>
				Effect.map(Deferred.make<void>(), known =>
					Stream.tick('1 minute').pipe(
						Stream.mapEffect(() => Effect.ensuring(list, Deferred.succeed(known, undefined))),
						Stream.merge(
							Stream.interruptWhen(
								Stream.fromEffect(Effect.as(Effect.sleep(PATIENCE), Array.empty<OnlineDevice>())),
								Deferred.await(known)
							)
						)
					)
				).pipe(Stream.unwrap, Stream.changesWith(Schema.toEquivalence(Schema.Array(OnlineDevice))))
		}
	})
)
