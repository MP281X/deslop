import {Schema} from 'effect'

// Where Deploy states the active service and machine faults it is already alerting on, for Scope on the same machine.
export const DEPLOY_FAULTS_PATH = '/api/faults'

// One managed app (or the proxy) Deploy is actively alerting on right now.
export class ActiveServiceFault extends Schema.Class<ActiveServiceFault, {readonly brand: unique symbol}>(
	'runtime/ActiveServiceFault'
)({
	// App name (such as `trips` or `gateway`) or `proxy` for Caddy.
	app: Schema.NonEmptyString,
	at: Schema.DateTimeUtcFromMillis,
	kind: Schema.Literals(['crash', 'down', 'address']),
	reason: Schema.String,
	since: Schema.DateTimeUtcFromMillis,
	version: Schema.OptionFromOptionalKey(Schema.String)
}) {}

// Every active fault Deploy is alerting on right now; nothing private.
export class ActiveFaults extends Schema.Class<ActiveFaults, {readonly brand: unique symbol}>('runtime/ActiveFaults')({
	apps: Schema.Array(ActiveServiceFault),
	disk: Schema.Boolean,
	ram: Schema.Boolean
}) {}
