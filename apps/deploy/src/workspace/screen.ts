import {Array, Cause, DateTime, Duration, Option, Schema, String, Struct, pipe} from 'effect'

import {AsyncResult} from 'effect/reactivity'
import {UiSchema} from 'effect/ui'

import {RECONNECTING, agoOf, couldNotLoad} from '@deslop/components/format'
import {SignedIn} from '@deslop/components/model'
import {LOADING, READY} from '@deslop/components/panes'
import {Range} from '@deslop/components/range'
import {blockingFailure, failedPane, isDeniedCause, isDropped} from '@deslop/runtime/client/live-stream'
import {readState} from '@deslop/runtime/client/shell'
import {isSavedRead} from '@deslop/runtime/client/snapshot'

import {DeployRoute, appOf, rangeOf} from '#reads'

import {FailureCount, ItemId, MACHINE} from '#inventory/contract.ts'
import {absenceConfirmed, inventoryFields, inventoryMessages, rowsOf} from '#inventory/screen.ts'
import type {InventoryRead} from '#inventory/screen.ts'
import {boardOf, boardOfHistory, historyNotice, machineDetail} from '#machine/screen.ts'
import {metricsFields, metricsMessages} from '#metrics/screen.ts'
import type {MetricsRead} from '#metrics/screen.ts'
import {overviewOf} from '#overview/screen.ts'

// Why the inventory is not there, under “Couldn’t load apps”, or why it stopped refreshing, in the list's bar.
const CHECK_SERVICE = 'Check the Deploy service.'
const LIST_STATUS = {
	failed: `${couldNotLoad('apps')}. ${CHECK_SERVICE}`,
	stale: `Couldn’t refresh apps. ${CHECK_SERVICE}`
} as const

export type Model = typeof Model.Type
// oxlint-disable-next-line @deslop/lint/schema-class -- an Effect UI model is a plain struct that $.evolve and restore copy field by field.
export const Model = Schema.Struct({
	...inventoryFields,
	...metricsFields,
	failures: Schema.Option(Schema.Array(FailureCount)),
	// What this launch opened on, held for as long as it runs: an app that recovers never takes the page away.
	opened: Schema.Option(ItemId),
	route: DeployRoute,
	// Whether the live reads have decided it.
	settled: Schema.Boolean,
	signedIn: Schema.OptionFromUndefinedOr(SignedIn)
})

export type Message = typeof Message.Type
export const Message = UiSchema.TaggedEnum({
	...inventoryMessages,
	...metricsMessages,
	Account: {signedIn: Schema.OptionFromUndefinedOr(SignedIn)},
	CopyAddress: {url: Schema.String},
	Failures: {counts: Schema.Option(Schema.Array(FailureCount)), range: Range},
	OpenedUrl: {url: Schema.String},
	PickRange: {range: Range},
	Route: {route: DeployRoute},
	Show: {id: ItemId},
	ShowPage: {}
})

// When the list shown was read, once it isn't live: a saved view, or the last read kept through an outage. The list says only how old it is.
export function inventoryAge(inventory: InventoryRead, now: DateTime.Utc) {
	return pipe(
		AsyncResult.value(inventory),
		Option.filter(
			found =>
				isSavedRead(inventory) ||
				!AsyncResult.isSuccess(inventory) ||
				// A stream stays waiting for its next emission, including immediately after a fresh reading.
				Duration.toSeconds(DateTime.distance(found.time, now)) > 30
		),
		Option.map(found => agoOf(found.time, now))
	)
}

// Why the inventory can't be trusted whole, said under the list's title: a read that failed, or sources it couldn't read.
export function inventoryStatus(inventory: InventoryRead) {
	if (isSavedRead(inventory)) return Option.none<string>()
	if (AsyncResult.isFailure(inventory) && Option.exists(Cause.findErrorOption(inventory.cause), isDropped)) {
		return Option.some(RECONNECTING)
	}
	if (!AsyncResult.isSuccess(inventory)) return Option.map(readState([inventory]), state => LIST_STATUS[state])
	const failed = pipe(
		inventory.value.sources,
		Array.filter(source => Option.isSome(source.error)),
		Array.map(Struct.get('name'))
	)
	return Array.isArrayEmpty(failed) ? Option.none<string>() : Option.some(`Unavailable · ${Array.join(failed, ', ')}`)
}

export function missingApp(route: DeployRoute, inventory: InventoryRead) {
	return Option.exists(appOf(route), id => id !== MACHINE && absenceConfirmed(inventory, id))
}

function historyState(read: MetricsRead) {
	if (Option.isSome(blockingFailure(read))) return 'failed' as const
	if (Option.isNone(AsyncResult.value(read))) return 'pending' as const
	return 'read' as const
}

// What the reads hold for a screen: the machine, its board over the span, and how old or incomplete they are.
function heldOf(model: Model, now: DateTime.Utc) {
	const denied = Option.exists(blockingFailure(model.inventory), isDeniedCause)
	const snapshot = denied ? Option.none() : AsyncResult.value(model.inventory)
	const history = Option.isSome(blockingFailure(model.metrics)) ? Option.none() : AsyncResult.value(model.metrics)
	const range = rangeOf(model.route)
	return {
		age: denied ? Option.none<string>() : inventoryAge(model.inventory, now),
		// The inventory can arrive before the machine's samples: an empty board keeps the same rows and charts in place while they load.
		board: Option.match(history, {
			onNone: () =>
				boardOf(
					{
						disks: [],
						error: Option.none(),
						points: [],
						stale: false,
						time: Option.match(snapshot, {onNone: () => now, onSome: Struct.get('time')})
					},
					range
				),
			onSome: read => boardOfHistory(read, range)
		}),
		denied,
		history: historyState(model.metrics),
		machine: Option.map(snapshot, value => machineDetail(value, history)),
		range,
		snapshot,
		warning: historyNotice(model.metrics, now)
	}
}

export function screenOf(model: Model, now: DateTime.Utc) {
	const read = heldOf(model, now)
	const rows = rowsOf(model.inventory)
	// The item on show: the one chosen, else what the launch opened on while it is still there, else the machine.
	const chosen = appOf(model.route)
	const shown = pipe(
		chosen,
		Option.orElse(() => Option.filter(model.opened, opened => Array.some(rows, row => row.item.id === opened))),
		Option.getOrElse(() => MACHINE)
	)
	const listStatus = read.denied ? Option.some('Inventory access denied') : inventoryStatus(model.inventory)
	const startsFailure =
		AsyncResult.isFailure(model.starts) ||
		Option.exists(AsyncResult.value(model.starts), found => Option.isSome(found.error))
	// The sidebar's items and the page of the one on show, once the launch knows what to open on.
	const overview = pipe(
		read.machine,
		Option.filter(() => Option.isSome(model.opened) || Option.isSome(chosen)),
		Option.map(machine =>
			overviewOf(
				model.inventory,
				{
					board: read.board,
					failures: model.failures,
					history: read.history,
					machine,
					now,
					scopeOrigin: Option.flatMap(read.snapshot, Struct.get('scopeOrigin')),
					starts: model.starts
				},
				shown
			)
		)
	)
	return {
		inventoryRead: Option.isSome(read.snapshot)
			? READY
			: Option.match(listStatus, {
					onNone: () => LOADING,
					onSome: message =>
						failedPane(
							Option.getOrElse(blockingFailure(model.inventory), () => Cause.empty),
							{app: 'Deploy', noun: 'apps', why: message === LIST_STATUS.failed ? CHECK_SERVICE : message}
						)
				}),
		notice: Option.isSome(read.snapshot)
			? Option.getOrUndefined(
					Option.orElse(listStatus, () => {
						if (read.history === 'failed') return read.warning
						if (Option.isSome(read.age)) return Option.map(read.age, value => `Last read ${String.uncapitalize(value)}`)
						if (startsFailure) return Option.some(couldNotLoad('app starts'))
						if (Option.isNone(model.failures)) return Option.some('Scope unavailable')
						return read.warning
					})
				)
			: undefined,
		overview,
		// The item the person picked, which a folded web page opens over its list; none is the list.
		picked: chosen,
		range: read.range,
		reads: [model.inventory, model.metrics, model.starts],
		routeMissing: missingApp(model.route, model.inventory) || DeployRoute.isAnyOf(['NotFound'])(model.route)
	}
}
