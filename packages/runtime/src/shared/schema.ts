import {Array, Effect, Number, Option, Result, Schema} from 'effect'

import {Url} from 'effect/http'

export const Origin = Schema.String.check(
	Schema.makeFilter(
		value =>
			Option.exists(
				Result.getSuccess(Url.fromString(value)),
				url => Array.contains(['http:', 'https:'], url.protocol) && url.origin === value
			),
		{expected: 'an HTTP(S) origin, without credentials, a path, a query or a fragment'}
	)
)

export const Hostname = Schema.String.check(
	Schema.isMaxLength(253),
	Schema.isPattern(/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z](?:[a-z0-9-]{0,61}[a-z0-9])?$/u)
)

export const Port = Schema.String.check(
	Schema.isPattern(/^\d{1,5}$/u),
	Schema.makeFilter(value => Option.exists(Number.parse(value), Number.between({maximum: 65_535, minimum: 1})), {
		expected: 'a port between 1 and 65535'
	})
)

export type AppVersion = typeof AppVersion.Type
export const AppVersion = Schema.String.check(Schema.isPattern(/^(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)$/u))

export const RUNTIME_PATH = '/api/runtime'

export const ACCOUNT_PATH = '/api/account'
export const SIGN_OUT_PATH = '/auth/sign-out'

export class RuntimeConfig extends Schema.Class<RuntimeConfig, {readonly brand: unique symbol}>(
	'runtime/RuntimeConfig'
)({
	gateway: Schema.OptionFromOptionalKey(Origin),
	hostname: Schema.OptionFromOptionalKey(Hostname).pipe(Schema.withConstructorDefault(Effect.succeedNone)),
	name: Schema.String.check(Schema.isPattern(/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/u)),
	traces: Schema.OptionFromOptionalKey(Origin),
	version: AppVersion
}) {}

export const RPC_PATH = '/api/rpc'

export const MCP_PATH = '/mcp'

// The browser's installable web app manifest.
export const MANIFEST_PATH = '/manifest.webmanifest'

export class PackageMetadata extends Schema.Class<PackageMetadata, {readonly brand: unique symbol}>(
	'runtime/PackageMetadata'
)({
	config: Schema.Struct({
		hostname: Schema.OptionFromOptionalKey(Hostname),
		port: Schema.Int,
		testFlight: Schema.OptionFromOptionalKey(Schema.String),
		title: Schema.String
	}),
	name: Schema.String,
	version: AppVersion
}) {}
