import {Effect, Option, Record, Schema, String, Struct, pipe} from 'effect'

import {Model} from 'effect/schema'

import {AuthError, AuthReason} from '@deslop/runtime/shared/auth'
import {DateTimeUtcFromFiniteMillis, DurationFromSeconds, TimeFrame} from '@deslop/runtime/shared/time'

import {Connection, ServerId, ServerUrl} from '#connections/contract.ts'

export type OAuthClientId = typeof OAuthClientId.Type
export const OAuthClientId = pipe(Schema.NonEmptyString, Schema.brand('OAuthClientId'))
export type ConnectionOAuthState = typeof ConnectionOAuthState.Type
export const ConnectionOAuthState = pipe(Schema.NonEmptyString, Schema.brand('GatewayOAuthState'))
export type OAuthCode = typeof OAuthCode.Type
export const OAuthCode = pipe(Schema.NonEmptyString, Schema.brand('GatewayOAuthCode'))

export class ServerParams extends Schema.Class<ServerParams, {readonly brand: unique symbol}>('gateway/ServerParams')({
	id: ServerId
}) {}
export class ConnectParams extends Schema.Class<ConnectParams, {readonly brand: unique symbol}>(
	'gateway/ConnectParams'
)({...ServerParams.fields, native: Schema.OptionFromOptional(Schema.Literal('1')), period: TimeFrame}) {}

export const CONNECT_PATH = '/oauth/connect'

export function connectPath(target: {readonly id: ServerId; readonly period: TimeFrame}) {
	return `${CONNECT_PATH}?${new URLSearchParams(target)}`
}

export type ConnectOutcome = typeof ConnectOutcome.Type
export const ConnectOutcome = Schema.Literals(['connected', 'cancelled', 'failed', 'superseded'])

export class ConnectReturn extends Schema.Class<ConnectReturn, {readonly brand: unique symbol}>(
	'gateway/ConnectReturn'
)({connection: ServerId, outcome: ConnectOutcome, period: TimeFrame}) {
	// Where a finished connect returns: the app by its scheme, or the page.
	static url(result: ConnectReturn, options: {readonly native: boolean}) {
		const query = new URLSearchParams({connection: result.connection, outcome: result.outcome, period: result.period})
		return options.native ? `gateway://?${query}` : `/?${query}`
	}

	static fromNativeUrl(url: string) {
		if (!String.startsWith(url, 'gateway://?')) return Option.none<ConnectReturn>()
		return Schema.decodeUnknownOption(ConnectReturn)(Record.fromEntries(new URL(url).searchParams))
	}
}

export class ServerMetadata extends Schema.Class<ServerMetadata, {readonly brand: unique symbol}>(
	'gateway/ServerMetadata'
)({
	authorization_endpoint: ServerUrl,
	authorization_response_iss_parameter_supported: Schema.OptionFromOptionalKey(Schema.Boolean),
	client_id_metadata_document_supported: Schema.OptionFromOptionalKey(Schema.Boolean),
	code_challenge_methods_supported: Schema.OptionFromOptionalKey(Schema.Array(Schema.String)),
	issuer: ServerUrl,
	registration_endpoint: Schema.OptionFromOptionalKey(ServerUrl),
	response_types_supported: Schema.OptionFromOptionalKey(Schema.Array(Schema.String)),
	token_endpoint: ServerUrl
}) {}

export class RegistrationBody extends Schema.Class<RegistrationBody, {readonly brand: unique symbol}>(
	'gateway/RegistrationBody'
)({
	client_name: Schema.String,
	grant_types: Schema.Array(Schema.String),
	redirect_uris: Schema.Array(Schema.String),
	response_types: Schema.Array(Schema.String),
	token_endpoint_auth_method: Schema.String
}) {}

export class Registration extends Schema.Class<Registration, {readonly brand: unique symbol}>('gateway/Registration')({
	client_id: OAuthClientId
}) {}
export class Token extends Schema.Class<Token, {readonly brand: unique symbol}>('gateway/Token')({
	access_token: Schema.RedactedFromValue(Schema.NonEmptyString),
	expires_in: Schema.OptionFromOptionalKey(
		pipe(Schema.Finite.check(Schema.isGreaterThan(0)), Schema.decodeTo(DurationFromSeconds))
	),
	refresh_token: Schema.OptionFromOptionalKey(Schema.RedactedFromValue(Schema.NonEmptyString)),
	token_type: Schema.String.check(Schema.isPattern(/^Bearer$/iu))
}) {}

// How the gateway signs in to a provider while a connection is in progress: a client it registered there with its own callback, or its client metadata document, which needs the provider to name itself in every answer.
export type OAuthClient = typeof OAuthClient.Type
export const OAuthClient = Schema.TaggedUnion({Document: {}, Registered: {clientId: OAuthClientId}})

// A third-party server's authorization: the tokens its provider issued, and the client and endpoint that renew them.
export class ConnectionGrant extends Model.Class<ConnectionGrant>('ConnectionGrant')({
	accessToken: Model.Sensitive(Token.fields.access_token),
	clientId: OAuthClientId,
	// Epoch milliseconds; zero once the provider refused to renew it.
	expiresAt: Model.FieldOption(DateTimeUtcFromFiniteMillis),
	refreshToken: Model.FieldOption(Model.Sensitive(Token.fields.access_token)),
	renewalPending: Schema.BooleanFromBit,
	serverId: ServerId,
	tokenEndpoint: ServerUrl
}) {
	static readonly table = 'connection_grants'
}

// Tokens a provider just issued, before they are saved for a server.
export class IssuedGrant extends Schema.Class<IssuedGrant, {readonly brand: unique symbol}>('gateway/IssuedGrant')(
	Struct.omit(ConnectionGrant.insert.fields, ['renewalPending', 'serverId'])
) {}
// The server a sign-in earned its grant for, as that sign-in read it: the grant lands only while the server is still this one.
export class GrantOwner extends Schema.Class<GrantOwner, {readonly brand: unique symbol}>('gateway/GrantOwner')({
	...Struct.pick(Connection.fields, ['generation', 'id']),
	issuer: ServerUrl,
	scope: Schema.String
}) {}
export type ConnectionAddress = typeof ConnectionAddress.Type
// oxlint-disable-next-line @deslop/lint/schema-class -- a view that the wider connection rows passed for it satisfy
export const ConnectionAddress = Schema.Struct(Struct.pick(Connection.fields, ['generation', 'id', 'url']))
export type ConnectionIssuer = typeof ConnectionIssuer.Type
// oxlint-disable-next-line @deslop/lint/schema-class -- a view that the wider connection rows passed for it satisfy
export const ConnectionIssuer = Schema.Struct(Struct.pick(ConnectionGrant.fields, ['clientId', 'tokenEndpoint']))
// The grant a renewal claimed: its answer, success or refusal, lands only while that claim still stands.
export class ClaimedGrant extends Schema.Class<ClaimedGrant, {readonly brand: unique symbol}>('gateway/ClaimedGrant')({
	...ConnectionIssuer.fields,
	accessToken: Token.fields.access_token,
	serverId: ServerId
}) {}

export class Callback extends Schema.Class<Callback, {readonly brand: unique symbol}>('gateway/Callback')({
	code: Schema.OptionFromOptionalKey(OAuthCode),
	error: Schema.OptionFromOptionalKey(Schema.String),
	iss: Schema.OptionFromOptionalKey(Schema.NonEmptyString),
	state: ConnectionOAuthState
}) {}

export type TokenExchange = typeof TokenExchange.Type
export const TokenExchange = Schema.Union([
	Schema.Struct({
		code: OAuthCode,
		code_verifier: Schema.RedactedFromValue(Schema.String),
		grant_type: Schema.Literal('authorization_code'),
		redirect_uri: Schema.String
	}),
	Schema.Struct({
		grant_type: Schema.Literal('refresh_token'),
		refresh_token: Schema.RedactedFromValue(Schema.NonEmptyString)
	})
])

// A provider that registers clients gets one per connection, with that server's own callback; otherwise it must name itself in its answers.
export const connectable = Effect.fn('Grants.connectable')(function* (metadata: ServerMetadata) {
	if (
		Option.isSome(metadata.registration_endpoint) ||
		(Option.contains(metadata.client_id_metadata_document_supported, true) &&
			Option.contains(metadata.authorization_response_iss_parameter_supported, true))
	) {
		return
	}
	return yield* AuthError.make({
		message:
			'This provider neither registers clients nor names itself in its answers, so the gateway cannot connect to it safely.',
		reason: AuthReason.cases.Failed.make({})
	})
})
