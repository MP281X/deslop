import {Array, Effect, Option, Predicate, Record, Schema, String, pipe} from 'effect'

import {Rpc, RpcGroup} from 'effect/rpc'

import {AuthError, RpcAdmin, RpcMember, UserId} from '@deslop/runtime/shared/auth'

// Tailscale's user ids exceed JavaScript's safe integers, so every number in its answers is read as the decimal text it wrote.
function exactNumbers(_key: string, value: unknown, context: {readonly source?: string}) {
	if (Predicate.isNumber(value)) return context.source
	return value
}

export type TailnetUserId = typeof TailnetUserId.Type
export const TailnetUserId = Schema.String.check(Schema.isPattern(/^\d+$/u))

export class Profile extends Schema.Class<Profile, {readonly brand: unique symbol}>('gateway/Profile')({
	DisplayName: Schema.String,
	ID: TailnetUserId,
	LoginName: Schema.String
}) {}

export class Node extends Schema.Class<Node, {readonly brand: unique symbol}>('gateway/Node')({
	ComputedName: Schema.OptionFromOptionalNullOr(Schema.String).pipe(Schema.withConstructorDefault(Effect.succeedNone)),
	Name: Schema.OptionFromOptionalNullOr(Schema.String).pipe(Schema.withConstructorDefault(Effect.succeedNone)),
	Tags: Schema.OptionFromOptionalNullOr(Schema.Array(Schema.String))
}) {}

export class Whois extends Schema.Class<Whois, {readonly brand: unique symbol}>('gateway/Whois')({
	Node,
	UserProfile: Profile
}) {}

export type WhoisJson = typeof WhoisJson.Type
export const WhoisJson = Schema.fromJsonString(Whois, {reviver: exactNumbers})

// Decode peers independently. A change to the inventory must never block caller identification.
class Peer extends Schema.Class<Peer, {readonly brand: unique symbol}>('gateway/Peer')({
	DNSName: Schema.String,
	InNetworkMap: Schema.Boolean,
	OS: Schema.String,
	Online: Schema.Boolean,
	ShareeNode: Schema.OptionFromOptional(Schema.Boolean),
	Tags: Node.fields.Tags,
	UserID: TailnetUserId
}) {}

export class SelfNode extends Schema.Class<SelfNode, {readonly brand: unique symbol}>('gateway/SelfNode')({
	...Node.fields,
	DNSName: Node.fields.Name,
	UserID: TailnetUserId
}) {}

export class Status extends Schema.Class<Status, {readonly brand: unique symbol}>('gateway/Status')({
	Peer: Schema.OptionFromOptionalNullOr(Schema.Record(Schema.String, Schema.Unknown)).pipe(
		Schema.withConstructorDefault(Effect.succeedNone)
	),
	Self: SelfNode,
	User: Schema.Record(TailnetUserId, Profile)
}) {}

// Shared-in peers belong to a different DNS suffix. A sharee can also appear in the map.
export function onlinePeers(status: Status) {
	const domain = Option.map(status.Self.DNSName, name => pipe(name, String.split('.'), Array.drop(1), Array.join('.')))
	return pipe(
		status.Peer,
		Option.getOrElse(() => ({})),
		Record.values,
		Array.map(raw =>
			Option.flatMap(Schema.decodeUnknownOption(Peer)(raw), peer => {
				const [name, ...suffix] = String.split(peer.DNSName, '.')
				if (
					!peer.InNetworkMap ||
					!peer.Online ||
					Option.contains(peer.ShareeNode, true) ||
					Option.exists(peer.Tags, Array.isReadonlyArrayNonEmpty) ||
					String.isEmpty(name) ||
					!Option.exists(domain, found => String.isNonEmpty(found) && found === Array.join(suffix, '.'))
				) {
					return Option.none()
				}
				return pipe(
					status.User,
					Record.get(peer.UserID),
					Option.map(profile => ({name, os: peer.OS, profile}))
				)
			})
		),
		Array.getSomes
	)
}

export type StatusJson = typeof StatusJson.Type
export const StatusJson = Schema.fromJsonString(Status, {reviver: exactNumbers})

export class OnlineDevice extends Schema.Class<OnlineDevice, {readonly brand: unique symbol}>('gateway/OnlineDevice')({
	name: Schema.NonEmptyString,
	os: Schema.String,
	owner: Schema.String,
	ownerId: UserId
}) {}

export const DeviceRpcs = RpcGroup.make(
	Rpc.make('tailnet.devices', {error: AuthError, stream: true, success: Schema.Array(OnlineDevice)}).middleware(
		RpcAdmin
	)
).middleware(RpcMember)
