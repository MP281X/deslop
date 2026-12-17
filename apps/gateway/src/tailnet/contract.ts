import {Effect, Predicate, Schema} from 'effect'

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

export class SelfNode extends Schema.Class<SelfNode, {readonly brand: unique symbol}>('gateway/SelfNode')({
	...Node.fields,
	UserID: TailnetUserId
}) {}

export class Status extends Schema.Class<Status, {readonly brand: unique symbol}>('gateway/Status')({
	Self: SelfNode,
	User: Schema.Record(TailnetUserId, Profile)
}) {}

export type StatusJson = typeof StatusJson.Type
export const StatusJson = Schema.fromJsonString(Status, {reviver: exactNumbers})
