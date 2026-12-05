import {Array, Boolean, Function, Option, Schema, String, pipe} from 'effect'

import {AsyncResult} from 'effect/reactivity'

import type {ToolbarAction} from '@deslop/components/model'

import {ReachInput} from './contract.ts'

import {InventoryItem, ItemId} from '#inventory/contract.ts'
import type {InventoryRead} from '#inventory/screen.ts'
import {machineHost} from '#machine/screen.ts'

// The sheet that publishes a port, and the messages that fill it.
export const exposuresDialogs = {Expose: {hostname: Schema.String, kind: ReachInput.fields.kind, port: InventoryItem}}
export const exposuresMessages = {
	Expose: {},
	ExposureKind: {kind: ReachInput.fields.kind},
	Hostname: {value: Schema.String},
	OpenedExposure: {kind: ReachInput.fields.kind, port: InventoryItem},
	OpenedUrl: {url: Schema.String}
}

export type Refused = typeof Refused.Type
export const Refused = Schema.Struct({hostname: Schema.String, id: ItemId})

export type ExposeDialog = {readonly _tag: 'Expose'} & Schema.Struct.Type<typeof exposuresDialogs.Expose>

// The hostname a refused Expose was typed with, kept for the next try at the same port.
export function refusal(dialog: ExposeDialog) {
	return {hostname: dialog.hostname, id: dialog.port.id}
}

export function retried(refused: Option.Option<Refused>, port: InventoryItem) {
	return pipe(
		refused,
		Option.filter(attempt => attempt.id === port.id),
		Option.match({onNone: Function.constant(''), onSome: attempt => attempt.hostname})
	)
}

// What the sheet would publish: the machine's tailnet name for a tailnet port, the typed hostname for a public one.
export function exposureInput(inventory: InventoryRead, dialog: ExposeDialog) {
	const snapshot = AsyncResult.value(inventory)
	const publicAccess = dialog.kind === 'public'

	return {
		hostname: Boolean.match(publicAccess, {
			onFalse: () => pipe(snapshot, Option.flatMap(machineHost), Option.getOrElse(Function.constant(''))),
			onTrue: () => pipe(dialog.hostname, String.trim, String.toLowerCase)
		}),
		kind: dialog.kind,
		port: Option.getOrElse(dialog.port.port, Function.constant(0)),
		publicAccess
	}
}

// The menu that picks who can reach the port.
export function reachAction(dialog: ExposeDialog, pending: boolean) {
	return {
		disabled: pending,
		id: 'reach',
		label: 'Who can reach the port',
		menu: Array.map(ReachInput.fields.kind.literals, kind => ({
			checked: dialog.kind === kind,
			id: kind,
			label: String.capitalize(kind)
		})),
		symbol: 'chevron.down'
	} satisfies ToolbarAction
}

export function exposeSheet(
	inventory: InventoryRead,
	dialog: ExposeDialog,
	pending: boolean,
	toolbar: readonly ToolbarAction[]
) {
	const input = exposureInput(inventory, dialog)
	return {
		...dialog,
		disabled: pending || !Schema.is(ReachInput)(input),
		hostname: dialog.hostname,
		label: `Expose ${Option.getOrElse(dialog.port.process, () => dialog.port.name)}`,
		pending,
		subtitle: `Port ${input.port} · ${String.capitalize(dialog.kind)}`,
		text: Boolean.match(input.hostname === '', {
			onFalse: () => `https://${input.hostname}:${input.port}`,
			onTrue: Function.constant('No tailnet address')
		}),
		toolbar
	}
}
