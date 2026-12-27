import type {DateTime} from 'effect'
import {Duration, Effect, Number, Option, Schema, pipe} from 'effect'

export type ItemId = typeof ItemId.Type
export const ItemId = Schema.brand('DeployItemId')(Schema.String)
// The machine itself, chosen like any item of the list.
export const MACHINE = ItemId.make('machine')
export type AppId = typeof AppId.Type
export const AppId = Schema.brand('DeployAppId')(Schema.String)
export type ProcessId = typeof ProcessId.Type
export const ProcessId = Schema.brand('DeployProcessId')(Schema.Int)
export type ExposureName = typeof ExposureName.Type
export const ExposureName = Schema.brand('DeployExposureName')(Schema.String)

// Which systemd manager runs a unit.
export type ServiceScope = typeof ServiceScope.Type
export const ServiceScope = Schema.Literals(['user', 'system'])

// What may be unknown of an item, and is left out where it is made.
function maybe<S extends Schema.Top>(schema: S) {
	return pipe(Schema.Option(schema), Schema.withConstructorDefault(Effect.succeedNone))
}

const IsSo = pipe(Schema.Boolean, Schema.withConstructorDefault(Effect.succeed(false)))

// A service or a container of the machine.
export class InventoryItem extends Schema.Class<InventoryItem, {readonly brand: unique symbol}>('deploy/InventoryItem')(
	{
		active: IsSo,
		// The Deslop app it runs, such as `trips`.
		app: maybe(Schema.String),
		failed: IsSo,
		// Why it failed, and when.
		failure: maybe(Schema.Struct({at: Schema.Option(Schema.DateTimeUtc), reason: Schema.String})),
		id: ItemId,
		// What a container was made from, such as `postgres:16-alpine`.
		image: maybe(Schema.String),
		kind: Schema.Literals(['service', 'container']),
		name: Schema.String,
		// When its timer next starts a scheduled service.
		next: maybe(Schema.DateTimeUtc),
		// A service that came with the system: one of its own manager, or one whose unit file a package installed, such as the desktop session's D-Bus helpers.
		packaged: IsSo,
		// The ports a container publishes.
		ports: pipe(Schema.Array(Schema.Int), Schema.withConstructorDefault(Effect.succeed([]))),
		running: IsSo,
		scheduled: IsSo,
		stale: IsSo,
		// When its current run began; none while it isn't running or the start wasn't read.
		started: maybe(Schema.DateTimeUtc),
		state: Schema.String
	}
) {}

export class InventoryQuery extends Schema.Class<InventoryQuery, {readonly brand: unique symbol}>(
	'deploy/InventoryQuery'
)({
	app: Schema.OptionFromOptionalKey(Schema.String.annotate({description: 'A substring of an app or unit name.'})),
	failing: Schema.OptionFromOptionalKey(Schema.Boolean.annotate({description: 'Only failed or warning items.'}))
}) {}

// A run that ended: when, why, the most memory it held and how long it ran, as far as systemd recorded them.
export type AppStop = {
	readonly at: DateTime.Utc
	readonly memory: Option.Option<number>
	readonly ran: Option.Option<Duration.Duration>
	readonly reason: string
}

// The starts recorded in the last hour of every app Deploy owns, and how its runs ended, the newest first, read together so the list marks each at first glance, with those something went wrong in for as long as a failure counts. An app with none of them is absent.
export type AppStarts = readonly {
	readonly app: string
	readonly at: readonly DateTime.Utc[]
	readonly crashes: readonly AppStop[]
	readonly stops: readonly AppStop[]
}[]

// A run that ended, as an agent asks why an app came back or stopped.
export class EndedRun extends Schema.Class<EndedRun, {readonly brand: unique symbol}>('deploy/EndedRun')({
	at: Schema.DateTimeUtcFromString,
	// The most memory it held.
	mib: Schema.OptionFromOptionalKey(Schema.Int),
	ranSeconds: Schema.OptionFromOptionalKey(Schema.Int),
	reason: Schema.String
}) {
	static of(stop: AppStop) {
		return EndedRun.make({
			at: stop.at,
			mib: Option.map(stop.memory, bytes => Number.round(bytes / 1024 ** 2, 0)),
			ranSeconds: Option.map(stop.ran, ran => Number.round(Duration.toSeconds(ran), 0)),
			reason: stop.reason
		})
	}
}

export class ManagedApp extends Schema.Class<ManagedApp, {readonly brand: unique symbol}>('deploy/ManagedApp')({
	// Its runs that ended in the last hour, the newest first, once the app is named.
	ended: Schema.OptionFromOptionalKey(Schema.Array(EndedRun)),
	failure: Schema.OptionFromOptionalKey(Schema.String),
	id: ItemId,
	installed: Schema.OptionFromOptionalKey(Schema.DateTimeUtcFromString),
	name: Schema.String,
	ports: Schema.OptionFromOptionalKey(Schema.Array(Schema.Int)),
	running: Schema.OptionFromOptionalKey(Schema.Boolean),
	since: Schema.OptionFromOptionalKey(Schema.DateTimeUtcFromString),
	started: Schema.OptionFromOptionalKey(Schema.DateTimeUtcFromString),
	state: Schema.String,
	url: Schema.OptionFromOptionalKey(Schema.String),
	version: Schema.OptionFromOptionalKey(
		Schema.String.annotate({description: 'Installed version, not necessarily running.'})
	)
}) {}

export class Job extends Schema.Class<Job, {readonly brand: unique symbol}>('deploy/Job')({
	failure: Schema.OptionFromOptionalKey(Schema.String),
	id: ItemId,
	name: Schema.String,
	next: Schema.OptionFromOptionalKey(Schema.DateTimeUtcFromString),
	running: Schema.OptionFromOptionalKey(Schema.Boolean),
	since: Schema.OptionFromOptionalKey(Schema.DateTimeUtcFromString)
}) {}

export class HttpsExposure extends Schema.Class<HttpsExposure, {readonly brand: unique symbol}>('deploy/HttpsExposure')(
	{
		// Why the machine does not yet serve it as saved: a removal still finishing, a failed change Deploy retries, or a port that changed owner.
		failure: Schema.OptionFromOptionalKey(Schema.String),
		id: ItemId,
		name: ExposureName,
		port: Schema.Int,
		url: Schema.String
	}
) {}

export class AppList extends Schema.Class<AppList, {readonly brand: unique symbol}>('deploy/AppList')({
	apps: Schema.Array(ManagedApp),
	errors: Schema.OptionFromOptionalKey(Schema.Array(Schema.String)),
	exposures: Schema.OptionFromOptionalKey(Schema.Array(HttpsExposure)),
	jobs: Schema.OptionFromOptionalKey(Schema.Array(Job))
}) {}

export const ProcessIdFromString = pipe(Schema.FiniteFromString, Schema.decodeTo(ProcessId))

// Everything the collectors read and the addresses Deploy owns, with what could not be read and why.
export type Snapshot = {
	readonly errors: readonly string[]
	readonly exposures: readonly HttpsExposure[]
	// The machine's own name.
	readonly host: string
	readonly items: readonly InventoryItem[]
}

export class Timer extends Schema.Class<Timer, {readonly brand: unique symbol}>('deploy/Timer')({
	activates: Schema.String,
	// systemd reports epoch microseconds, or a sentinel when it has no next start.
	next: Schema.OptionFromOptional(Schema.Unknown)
}) {}

// What systemd writes of a unit's runs: started, stopped, restart scheduled, main process ended, failed, and what the run used.
export const APP_LIFECYCLE_MESSAGES = [
	'39f53479d3a045ac8e11786248231fbf',
	'9d1aaa27d60140bd96365438aad20286',
	'5eb03494b6584870a536b337290809b3',
	'98e322203f7a4ed290d09fe03c09fe15',
	'd9b373ed55a64feb8242e02dbe79a49c',
	'ae8f7b866b0347b9af31fe1c80b127c0'
] as const

export type AppLifecycleEvent = typeof AppLifecycleEvent.Type
export const AppLifecycleEvent = Schema.fromJsonString(
	Schema.Struct({
		__REALTIME_TIMESTAMP: Schema.FiniteFromString,
		_BOOT_ID: Schema.NonEmptyString,
		EXIT_STATUS: Schema.OptionFromOptional(Schema.FiniteFromString),
		MEMORY_PEAK: Schema.OptionFromOptional(Schema.FiniteFromString),
		MESSAGE_ID: Schema.Literals(APP_LIFECYCLE_MESSAGES),
		UNIT_RESULT: Schema.OptionFromOptional(Schema.String),
		USER_INVOCATION_ID: Schema.OptionFromOptional(Schema.String),
		USER_UNIT: Schema.NonEmptyString
	})
)
