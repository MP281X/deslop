import {Effect, Function, Option, Schema, SchemaGetter, String, pipe} from 'effect'

import {Rpc, RpcGroup} from 'effect/rpc'

import {AuthError, RpcMember} from '@deslop/runtime/shared/auth'
import {LocalCause} from '@deslop/runtime/shared/cause'
import {RuntimeConfig} from '@deslop/runtime/shared/schema'
import {DateTimeUtcFromFiniteMillis, DurationFromFiniteMillis, TimeFrame} from '@deslop/runtime/shared/time'

import {DeployError} from '#machine/contract.ts'

export type ItemId = typeof ItemId.Type
export const ItemId = Schema.brand('DeployItemId')(Schema.String)
export type AppId = typeof AppId.Type
export const AppId = Schema.brand('DeployAppId')(Schema.String)
export type UnitId = typeof UnitId.Type
export const UnitId = Schema.brand('DeployUnitId')(Schema.String)
export type ProcessId = typeof ProcessId.Type
export const ProcessId = Schema.brand('DeployProcessId')(Schema.Int)
export type ExposureName = typeof ExposureName.Type
export const ExposureName = Schema.brand('DeployExposureName')(Schema.String)

// Some collector records require a string key even when there is no value.
export type TextFromEmpty = typeof TextFromEmpty.Type
export const TextFromEmpty = pipe(
	Schema.String,
	Schema.decodeTo(Schema.Option(Schema.String), {
		decode: SchemaGetter.transform(value => Option.liftPredicate(value, String.isNonEmpty)),
		encode: SchemaGetter.transform(value => Option.getOrElse(value, Function.constant('')))
	})
)

export type OptionalTextFromEmpty = typeof OptionalTextFromEmpty.Type
export const OptionalTextFromEmpty = pipe(
	Schema.OptionFromOptionalKey(Schema.String),
	Schema.decodeTo(Schema.Option(Schema.String), {
		decode: SchemaGetter.transform(value => Option.filter(value, String.isNonEmpty)),
		encode: SchemaGetter.transform(Function.identity)
	})
)

export class ProcessLabel extends Schema.Class<ProcessLabel, {readonly brand: unique symbol}>('deploy/ProcessLabel')({
	// What the process is, from its executable rather than the command line.
	detail: Schema.String,
	name: Schema.String
}) {}

// Only executable-derived history keys and labels are safe to publish.
export const EXECUTABLE_TRACK_PREFIX = 'executable:'
export const INSTANCE_TRACK_PREFIX = `${EXECUTABLE_TRACK_PREFIX}instance:`

export class Process extends Schema.Class<Process, {readonly brand: unique symbol}>('deploy/Process')({
	cpu: Schema.OptionFromOptionalKey(Schema.Finite),
	instance: pipe(Schema.OptionFromOptionalKey(Schema.String), Schema.withConstructorDefault(Effect.succeedNone)),
	label: ProcessLabel,
	memory: Schema.Finite,
	name: Schema.String,
	parent: ProcessId,
	pid: ProcessId
}) {}

// A missing parent key means we observed no parent in this workload. Never infer one from a label.
export class ProcessTrack extends Schema.Class<ProcessTrack, {readonly brand: unique symbol}>('deploy/ProcessTrack')({
	cpu: Process.fields.cpu,
	key: Schema.String,
	label: ProcessLabel,
	memory: Process.fields.memory,
	parentKey: pipe(Schema.OptionFromOptionalKey(Schema.String), Schema.withConstructorDefault(Effect.succeedNone))
}) {}

// Which systemd manager runs a unit.
export type ServiceScope = typeof ServiceScope.Type
export const ServiceScope = Schema.Literals(['user', 'system'])

export type InventoryFields = typeof InventoryFields.Type
// oxlint-disable-next-line @deslop/lint/schema-class -- the fields every inventory kind shares; each kind overrides some inside one Union, and the snapshot's port variant keeps its own wire encoding of the unit.
export const InventoryFields = Schema.Struct({
	active: pipe(Schema.Boolean, Schema.withConstructorDefault(Effect.succeed(false))),
	address: pipe(Schema.OptionFromOptionalKey(Schema.String), Schema.withConstructorDefault(Effect.succeedNone)),
	bindings: pipe(
		Schema.OptionFromOptionalKey(
			Schema.Array(Schema.Struct({address: Schema.String, port: Schema.Int, protocol: Schema.Literals(['tcp', 'udp'])}))
		),
		Schema.withConstructorDefault(Effect.succeedNone)
	),
	detail: Schema.String,
	// Why a failed service stopped, and when, in epoch milliseconds.
	failure: pipe(
		Schema.OptionFromOptionalKey(
			Schema.Struct({at: Schema.OptionFromOptionalKey(DateTimeUtcFromFiniteMillis), reason: Schema.String})
		),
		Schema.withConstructorDefault(Effect.succeedNone)
	),
	health: pipe(
		Schema.Literals(['quiet', 'warning', 'error']),
		Schema.withConstructorDefault(Effect.succeed('quiet' as const))
	),
	hostname: pipe(Schema.OptionFromOptionalKey(Schema.String), Schema.withConstructorDefault(Effect.succeedNone)),
	http: pipe(Schema.OptionFromOptionalKey(Schema.Boolean), Schema.withConstructorDefault(Effect.succeedNone)),
	id: ItemId,
	kind: Schema.Literals(['service', 'container', 'port', 'exposure', 'peer']),
	links: pipe(
		Schema.OptionFromOptionalKey(Schema.Array(Schema.String)),
		Schema.withConstructorDefault(Effect.succeedNone)
	),
	name: Schema.String,
	// When its timer next starts a scheduled service, in epoch milliseconds.
	next: pipe(
		Schema.OptionFromOptionalKey(DateTimeUtcFromFiniteMillis),
		Schema.withConstructorDefault(Effect.succeedNone)
	),
	owned: pipe(Schema.OptionFromOptionalKey(Schema.Boolean), Schema.withConstructorDefault(Effect.succeedNone)),
	// A service whose unit file a system package installed, such as the desktop session's D-Bus helpers.
	packaged: pipe(Schema.OptionFromOptionalKey(Schema.Boolean), Schema.withConstructorDefault(Effect.succeedNone)),
	port: pipe(Schema.OptionFromOptionalKey(Schema.Int), Schema.withConstructorDefault(Effect.succeedNone)),
	process: pipe(OptionalTextFromEmpty, Schema.withConstructorDefault(Effect.succeedNone)),
	processes: pipe(
		Schema.OptionFromOptionalKey(Schema.Array(ProcessTrack)),
		Schema.withConstructorDefault(Effect.succeedNone)
	),
	processesAt: pipe(
		Schema.OptionFromOptionalKey(DateTimeUtcFromFiniteMillis),
		Schema.withConstructorDefault(Effect.succeedNone)
	),
	protocol: pipe(
		Schema.OptionFromOptionalKey(Schema.Literals(['tcp', 'udp'])),
		Schema.withConstructorDefault(Effect.succeedNone)
	),
	publicAccess: pipe(Schema.OptionFromOptionalKey(Schema.Boolean), Schema.withConstructorDefault(Effect.succeedNone)),
	// Where Public would serve a listener: its Deslop app's own name on its domain, only for an app that runs with one.
	publicHost: pipe(Schema.OptionFromOptionalKey(Schema.String), Schema.withConstructorDefault(Effect.succeedNone)),
	running: pipe(Schema.Boolean, Schema.withConstructorDefault(Effect.succeed(false))),
	scheduled: pipe(Schema.OptionFromOptionalKey(Schema.Boolean), Schema.withConstructorDefault(Effect.succeedNone)),
	scope: pipe(Schema.OptionFromOptionalKey(ServiceScope), Schema.withConstructorDefault(Effect.succeedNone)),
	self: pipe(Schema.OptionFromOptionalKey(Schema.Boolean), Schema.withConstructorDefault(Effect.succeedNone)),
	// When its current run began, in epoch milliseconds; absent while it isn't running or the start wasn't read.
	started: pipe(
		Schema.OptionFromOptionalKey(DateTimeUtcFromFiniteMillis),
		Schema.withConstructorDefault(Effect.succeedNone)
	),
	state: Schema.String,
	ui: pipe(Schema.OptionFromOptionalKey(Schema.Boolean), Schema.withConstructorDefault(Effect.succeedNone)),
	unit: pipe(
		OptionalTextFromEmpty,
		Schema.decodeTo(Schema.Option(UnitId)),
		Schema.withConstructorDefault(Effect.succeedNone)
	),
	url: TextFromEmpty
})

export type NonPortItem = typeof NonPortItem.Type
export const NonPortItem = Schema.Union([
	InventoryFields.mapFields(fields => ({...fields, kind: Schema.Literal('service'), name: UnitId})),
	InventoryFields.mapFields(fields => ({...fields, kind: Schema.Literal('exposure'), name: ExposureName})),
	InventoryFields.mapFields(fields => ({...fields, kind: Schema.Literals(['container', 'peer'])}))
])

// Socket collectors always emit the process text, including an empty string when unavailable.
export type PortItem = typeof PortItem.Type
// oxlint-disable-next-line @deslop/lint/schema-class -- each inventory kind overrides these fields inside one Union, and the snapshot's port variant keeps its own wire encoding of the unit.
export const PortItem = InventoryFields.mapFields(fields => ({
	...fields,
	kind: Schema.Literal('port'),
	process: pipe(
		Schema.OptionFromOptionalKey(TextFromEmpty),
		Schema.decodeTo(Schema.Option(Schema.String), {
			decode: SchemaGetter.transform(Option.flatten),
			encode: SchemaGetter.transform(Option.some)
		}),
		Schema.withConstructorDefault(Effect.succeedNone)
	)
}))

export type InventoryItem = typeof InventoryItem.Type
export const InventoryItem = Schema.Union([...NonPortItem.members, PortItem])

// A collector that failed says why; the others leave the error empty.
export class SourceRead extends Schema.Class<SourceRead, {readonly brand: unique symbol}>('deploy/SourceRead')({
	error: TextFromEmpty,
	name: Schema.String
}) {}

export type PortOwner = typeof PortOwner.Type
export const PortOwner = Schema.TaggedUnion({
	Absent: {},
	Found: {owner: Schema.String, stamp: Schema.String},
	Unavailable: {reason: Schema.String}
})

export class Snapshot extends Schema.Class<Snapshot, {readonly brand: unique symbol}>('deploy/Snapshot')({
	// Unlike synthesized view listeners, the collectors always send a port's unit key, even when empty.
	items: Schema.Array(
		Schema.Union([
			...NonPortItem.members,
			PortItem.mapFields(fields => ({
				...fields,
				unit: pipe(
					Schema.OptionFromOptionalKey(pipe(TextFromEmpty, Schema.decodeTo(Schema.Option(UnitId)))),
					Schema.decodeTo(Schema.Option(Schema.toType(UnitId)), {
						decode: SchemaGetter.transform(Option.flatten),
						encode: SchemaGetter.transform(Option.some)
					}),
					Schema.withConstructorDefault(Effect.succeedNone)
				)
			}))
		])
	),
	sources: Schema.Array(SourceRead),
	time: DateTimeUtcFromFiniteMillis
}) {}

// The snapshot with where Scope answers, which a server run without a domain has none of.
export class InventoryWatch extends Snapshot.extend<InventoryWatch>('deploy/InventoryWatch')({
	scopeOrigin: RuntimeConfig.fields.traces
}) {}

export class AppRequest extends Schema.Class<AppRequest, {readonly brand: unique symbol}>('deploy/AppRequest')({
	id: AppId
}) {}

export const LOG_LINES = 200
export const LOG_CHARS = 200_000
export class LogFrame extends Schema.Class<LogFrame, {readonly brand: unique symbol}>('deploy/LogFrame')({
	lines: Schema.Array(Schema.String),
	revision: Schema.Natural
}) {}

export class FailureCount extends Schema.Class<FailureCount, {readonly brand: unique symbol}>('deploy/FailureCount')({
	app: Schema.String,
	count: Schema.Int
}) {}

export const InventoryRpcs = RpcGroup.make(
	Rpc.make('inventory.failures', {
		payload: TimeFrame,
		stream: true,
		success: Schema.Option(Schema.Array(FailureCount))
	}),
	Rpc.make('inventory.watch', {error: Schema.Union([AuthError, DeployError]), stream: true, success: InventoryWatch})
).middleware(RpcMember)

export type JobName = typeof JobName.Type
export const JobName = Schema.brand('DeployJobName')(Schema.String)

// Where a list_apps page ended: its section and row, as JSON so no name can collide with a separator. The inventory is live, so rows can come and go between pages.
export type InventoryCursor = typeof InventoryCursor.Type
export const InventoryCursor = Schema.fromJsonString(
	Schema.Tuple([Schema.Literals(['apps', 'exposures', 'jobs']), ItemId])
)

export class InventoryQuery extends Schema.Class<InventoryQuery, {readonly brand: unique symbol}>(
	'deploy/InventoryQuery'
)({
	app: Schema.OptionFromOptionalKey(
		Schema.String.annotate({description: "A substring of an app or unit name; returns that app's process tree."})
	),
	failing: Schema.OptionFromOptionalKey(Schema.Boolean.annotate({description: 'Only failed or warning items.'}))
}) {}

type ProcessSummaryEncoded = {
	readonly children?: readonly ProcessSummaryEncoded[]
	readonly cpu?: number
	readonly detail?: string
	readonly mib: number
	readonly name: string
	readonly program: string
}
export class ProcessSummary extends Schema.Class<ProcessSummary, {readonly brand: unique symbol}>(
	'deploy/ProcessSummary'
)({
	children: Schema.OptionFromOptionalKey(
		Schema.Array(Schema.suspend((): Schema.Codec<ProcessSummary, ProcessSummaryEncoded> => ProcessSummary))
	),
	cpu: Schema.OptionFromOptionalKey(Schema.Finite),
	detail: Schema.OptionFromOptionalKey(Schema.String),
	mib: Schema.Int,
	name: Schema.String,
	// The executable behind the name, so a numbered `Claude Code 2` keeps Claude's brand.
	program: Schema.String
}) {}

export class ManagedApp extends Schema.Class<ManagedApp, {readonly brand: unique symbol}>('deploy/ManagedApp')({
	// The disk space it owns at the newest reading, absent for a workload without a directory Deploy may open or before the first reading.
	diskMib: Schema.OptionFromOptionalKey(Schema.Int),
	failure: Schema.OptionFromOptionalKey(Schema.String),
	id: ItemId,
	name: Schema.String,
	ports: Schema.OptionFromOptionalKey(Schema.Array(Schema.Int)),
	processes: Schema.OptionFromOptionalKey(Schema.Array(ProcessSummary)),
	since: Schema.OptionFromOptionalKey(Schema.DateTimeUtcFromString),
	state: Schema.String,
	url: Schema.OptionFromOptionalKey(Schema.String)
}) {}

export class Job extends Schema.Class<Job, {readonly brand: unique symbol}>('deploy/Job')({
	failure: Schema.OptionFromOptionalKey(Schema.String),
	id: ItemId,
	name: JobName,
	next: Schema.OptionFromOptionalKey(Schema.DateTimeUtcFromString),
	running: Schema.Boolean,
	since: Schema.OptionFromOptionalKey(Schema.DateTimeUtcFromString)
}) {}

export class HttpsExposure extends Schema.Class<HttpsExposure, {readonly brand: unique symbol}>('deploy/HttpsExposure')(
	{
		access: Schema.Literals(['tailnet', 'public']),
		// Why the machine does not yet serve it as saved: a removal still finishing, a failed change Deploy retries, or a port that changed owner.
		failure: Schema.OptionFromOptionalKey(Schema.String),
		id: ItemId,
		name: ExposureName,
		port: Schema.OptionFromOptionalKey(Schema.Int),
		url: Schema.String
	}
) {}

export class AppList extends Schema.Class<AppList, {readonly brand: unique symbol}>('deploy/AppList')({
	apps: Schema.Array(ManagedApp),
	errors: Schema.OptionFromOptionalKey(Schema.Array(Schema.String)),
	exposures: Schema.OptionFromOptionalKey(Schema.Array(HttpsExposure)),
	jobs: Schema.OptionFromOptionalKey(Schema.Array(Job))
}) {}

export type ProcessIdFromString = typeof ProcessIdFromString.Type
export const ProcessIdFromString = pipe(Schema.FiniteFromString, Schema.decodeTo(ProcessId))

export class Timer extends Schema.Class<Timer, {readonly brand: unique symbol}>('deploy/Timer')({
	activates: Schema.OptionFromNullOr(UnitId),
	// systemd reports epoch microseconds, or a sentinel when it has no next start.
	next: Schema.OptionFromOptional(Schema.Unknown)
}) {}

export const APP_LIFECYCLE_MESSAGES = [
	'39f53479d3a045ac8e11786248231fbf',
	'9d1aaa27d60140bd96365438aad20286',
	'5eb034946b58470ab5a336b33729d08b'
] as const

export type AppLifecycleEvent = typeof AppLifecycleEvent.Type
export const AppLifecycleEvent = Schema.fromJsonString(
	Schema.Struct({
		__REALTIME_TIMESTAMP: Schema.FiniteFromString,
		_BOOT_ID: Schema.NonEmptyString,
		MESSAGE_ID: Schema.Literals(APP_LIFECYCLE_MESSAGES),
		USER_INVOCATION_ID: Schema.OptionFromOptional(Schema.String)
	})
)

// Scope's activity.watch binary wire format. Decode all fields, but only forward per-app failure totals.
class Count extends Schema.Class<Count, {readonly brand: unique symbol}>('deploy/Count')({
	at: Schema.Int,
	failures: Schema.Int,
	runs: Schema.Int
}) {}
export class ScopeActivity extends Schema.Class<ScopeActivity, {readonly brand: unique symbol}>('deploy/ScopeActivity')(
	{
		apps: Schema.Array(Schema.Struct({name: Schema.String, slots: Schema.Array(Count)})),
		first: Schema.Int,
		operations: Schema.Array(
			Schema.Struct({
				app: Schema.String,
				name: Schema.String,
				runtime: Schema.Literals(['web', 'mobile', 'server', 'unknown']),
				slots: Schema.Array(Schema.Struct({...Count.fields, p95Ms: DurationFromFiniteMillis}))
			})
		),
		slot: Schema.Finite
	}
) {}
class TelemetryError extends Schema.TaggedError<TelemetryError, {readonly brand: unique symbol}>()('TelemetryError', {
	cause: LocalCause,
	message: Schema.String
}) {}
export const activity = RpcGroup.make(
	Rpc.make('activity.watch', {error: TelemetryError, payload: TimeFrame, stream: true, success: ScopeActivity})
).middleware(RpcMember)
