import {String, Array, Effect, Number, Option, Result, Schema} from 'effect'

import {Url} from 'effect/http'

import {User} from '#shared/auth.ts'

export type Origin = typeof Origin.Type
export const Origin = Schema.String.check(
	Schema.makeFilter(
		(value: string) =>
			Option.exists(
				Result.getSuccess(Url.fromString(value)),
				url =>
					Array.contains(['http:', 'https:'], url.protocol) &&
					String.isEmpty(url.username) &&
					String.isEmpty(url.password) &&
					String.isEmpty(url.hash)
			),
		{expected: 'an HTTP(S) URL without credentials or a fragment'}
	),
	Schema.makeFilter(
		(value: string) =>
			Option.exists(
				Result.getSuccess(Url.fromString(value)),
				url => url.pathname === '/' && String.isEmpty(url.search)
			),
		{expected: 'an HTTP(S) origin without a path or query'}
	)
)

export type Port = typeof Port.Type
export const Port = Schema.String.check(
	Schema.isPattern(/^\d{1,5}$/u),
	Schema.makeFilter(
		(value: string) => Option.exists(Number.parse(value), Number.between({maximum: 65_535, minimum: 1})),
		{expected: 'a port between 1 and 65535'}
	)
)

export type AppVersion = typeof AppVersion.Type
export const AppVersion = Schema.String.check(Schema.isPattern(/^(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)$/u))

export const RUNTIME_PATH = '/api/runtime'

export const ACCOUNT_PATH = '/api/account'
export const GUEST_PATH = '/api/guest'
export const SIGN_OUT_PATH = '/auth/sign-out'

export class RuntimeConfig extends Schema.Class<RuntimeConfig, {readonly brand: unique symbol}>(
	'runtime/RuntimeConfig'
)({
	gateway: Schema.OptionFromOptionalKey(Origin),
	name: Schema.String.check(Schema.isPattern(/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/u)),
	traces: Schema.OptionFromOptionalKey(Origin),
	version: AppVersion
}) {}

export const RPC_PATH = '/api/rpc'

export const MCP_PATH = '/mcp'

// The browser's installable web app manifest.
export const MANIFEST_PATH = '/manifest.webmanifest'

// `signOut` is true only for a browser signed in at Gateway; the developer and tailnet callers have nothing to end.
export class Account extends User.extend<Account>('runtime/Account')({
	// A Gateway from before one person also names people it does not call an admin: their answer must not read. An app from before reads it too.
	admin: Schema.Literal(true).pipe(Schema.withConstructorDefault(Effect.succeed(true as const))),
	signOut: Schema.Boolean
}) {}

export class PackageMetadata extends Schema.Class<PackageMetadata, {readonly brand: unique symbol}>(
	'runtime/PackageMetadata'
)({
	config: Schema.Struct({
		port: Schema.Int,
		title: Schema.String,
		// The colour around a web page with a design of its own once it is installed; the house's pages take the browser's.
		web: Schema.OptionFromOptionalKey(Schema.Struct({color: Schema.OptionFromOptionalKey(Schema.String)}))
	}),
	name: Schema.String,
	version: AppVersion
}) {}
