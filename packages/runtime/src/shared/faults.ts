import {Effect, Schema} from 'effect'

// Where Deploy states the active and recently-resolved faults it alerts on, for Scope on the same machine.
export const DEPLOY_FAULTS_PATH = '/api/faults'
// Deploy's installed loopback port, used by Scope so it still reaches Deploy when Caddy is down.
export const DEPLOY_LOCAL_PORT = 5102

// One managed app (or the proxy) Deploy is actively alerting on, or cleared within the quiet window.
export class ActiveServiceFault extends Schema.Class<ActiveServiceFault, {readonly brand: unique symbol}>(
	'runtime/ActiveServiceFault'
)({
	// App name (such as `trips` or `gateway`) or `proxy` for Caddy.
	app: Schema.NonEmptyString,
	at: Schema.DateTimeUtcFromMillis,
	kind: Schema.Literals(['crash', 'down', 'address']),
	reason: Schema.String,
	// Set once Deploy has cleared this fault; kept past Scope's quiet window so an already-recovered outage never fires late.
	resolvedAt: Schema.OptionFromOptionalKey(Schema.DateTimeUtcFromMillis).pipe(
		Schema.withConstructorDefault(Effect.succeedNone)
	),
	since: Schema.DateTimeUtcFromMillis,
	version: Schema.OptionFromOptionalKey(Schema.String).pipe(Schema.withConstructorDefault(Effect.succeedNone))
}) {}

// Every active (and recently cleared) fault Deploy owns right now; nothing private.
export class ActiveFaults extends Schema.Class<ActiveFaults, {readonly brand: unique symbol}>('runtime/ActiveFaults')({
	apps: Schema.Array(ActiveServiceFault),
	disk: Schema.Boolean,
	diskResolvedAt: Schema.OptionFromOptionalKey(Schema.DateTimeUtcFromMillis).pipe(
		Schema.withConstructorDefault(Effect.succeedNone)
	),
	ram: Schema.Boolean
}) {}
