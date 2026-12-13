import {Schema} from 'effect'

// What `tailscale status --json` says about this machine.
export class TailnetStatus extends Schema.Class<TailnetStatus, {readonly brand: unique symbol}>('deploy/TailnetStatus')(
	{
		Self: Schema.OptionFromOptionalKey(
			Schema.Struct({
				DNSName: Schema.String,
				HostName: Schema.String,
				OS: Schema.String,
				Online: Schema.Boolean,
				TailscaleIPs: Schema.Array(Schema.String)
			})
		)
	}
) {}

// What `tailscale serve status --json` holds: funnel switches, raw TCP forwards and each HTTPS site's handlers.
export class Serve extends Schema.Class<Serve, {readonly brand: unique symbol}>('deploy/Serve')({
	AllowFunnel: Schema.OptionFromOptionalKey(Schema.Record(Schema.String, Schema.Boolean)),
	TCP: Schema.OptionFromOptionalKey(Schema.Record(Schema.String, Schema.Json)),
	Web: Schema.OptionFromOptionalKey(
		Schema.Record(
			Schema.String,
			Schema.Struct({
				Handlers: Schema.Record(Schema.String, Schema.Struct({Proxy: Schema.OptionFromOptionalKey(Schema.String)}))
			})
		)
	)
}) {}
