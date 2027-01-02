import {Array, Effect, Option, Predicate, Schema, String} from 'effect'

// Tailscale's user ids exceed JavaScript's safe integers, so every number in its answers is read as the decimal text it wrote.
function exactNumbers(_key: string, value: unknown, context: {readonly source?: string}) {
	if (Predicate.isNumber(value)) return context.source
	return value
}

export const TailnetUserId = Schema.String.check(Schema.isPattern(/^\d+$/u))

export class Profile extends Schema.Class<Profile, {readonly brand: unique symbol}>('gateway/Profile')({
	DisplayName: Schema.String,
	ID: TailnetUserId,
	LoginName: Schema.String
}) {
	// The name the account menu shows: a GitHub login as GitHub writes it.
	static nameOf(profile: Profile) {
		if (String.endsWith(profile.LoginName, '@github')) return String.slice(profile.LoginName, 0, -7)
		return String.isNonEmpty(profile.DisplayName) ? profile.DisplayName : profile.LoginName
	}
}

export const Tags = Schema.OptionFromOptionalNullOr(Schema.Array(Schema.String))

export class Node extends Schema.Class<Node, {readonly brand: unique symbol}>('gateway/Node')({
	ComputedName: Schema.OptionFromOptionalNullOr(Schema.String).pipe(Schema.withConstructorDefault(Effect.succeedNone)),
	Hostinfo: Schema.OptionFromOptionalNullOr(
		Schema.Struct({OS: Schema.OptionFromOptional(Schema.String), ShareeNode: Schema.OptionFromOptional(Schema.Boolean)})
	),
	Name: Schema.OptionFromOptionalNullOr(Schema.String).pipe(Schema.withConstructorDefault(Effect.succeedNone)),
	// Who shared the device into this tailnet, for one that belongs to another.
	Sharer: Schema.OptionFromOptionalNullOr(TailnetUserId),
	// The same for as long as the device is in the tailnet, whatever it is called.
	StableID: Schema.OptionFromOptionalNullOr(Schema.String).pipe(Schema.withConstructorDefault(Effect.succeedNone)),
	Tags,
	User: TailnetUserId
}) {}

export class Whois extends Schema.Class<Whois, {readonly brand: unique symbol}>('gateway/Whois')({
	Node,
	UserProfile: Profile
}) {}

export const WhoisJson = Schema.fromJsonString(Whois, {reviver: exactNumbers})

export class Status extends Schema.Class<Status, {readonly brand: unique symbol}>('gateway/Status')({
	Self: Schema.Struct({Tags, UserID: TailnetUserId}),
	User: Schema.Record(TailnetUserId, Profile)
}) {}

export const StatusJson = Schema.fromJsonString(Status, {reviver: exactNumbers})

// A tag takes a device away from its account, so a tagged machine vouches for no one, itself included.
export function isTrusted(self: Status['Self']) {
	return !Option.exists(self.Tags, Array.isReadonlyArrayNonEmpty)
}

// Whether a device belongs to the very Tailscale account this machine does. A tagged device belongs to nobody, and one shared across tailnets is not the owner's, whoever it names.
export function isOwn(self: Status['Self'], device: Whois) {
	return (
		isTrusted(self) &&
		device.Node.User === self.UserID &&
		device.UserProfile.ID === self.UserID &&
		!Option.exists(device.Node.Tags, Array.isReadonlyArrayNonEmpty) &&
		!Option.exists(device.Node.Sharer, sharer => sharer !== '0') &&
		!Option.exists(device.Node.Hostinfo, host => Option.contains(host.ShareeNode, true))
	)
}
