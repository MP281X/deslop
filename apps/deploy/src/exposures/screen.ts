import {Array, Function, Option, Schema, pipe} from 'effect'

import {AsyncResult} from 'effect/reactivity'

import {ReachInput} from './contract.ts'

import {InventoryItem} from '#inventory/contract.ts'
import type {InventoryRead} from '#inventory/screen.ts'
import {machineHost} from '#machine/screen.ts'

// The sheet that publishes a port, and the messages that fill it.
export const exposuresDialogs = {Expose: {kind: ReachInput.fields.kind, port: InventoryItem}}
export const exposuresMessages = {
	Expose: {},
	ExposureKind: {kind: ReachInput.fields.kind},
	OpenedExposure: {port: InventoryItem},
	OpenedUrl: {url: Schema.String}
}

export type ExposeDialog = {readonly _tag: 'Expose'} & Schema.Struct.Type<typeof exposuresDialogs.Expose>

// Who can reach a port: Public only for an app with Auth.
export function reachKinds(port: InventoryItem) {
	return Array.filter(ReachInput.fields.kind.literals, kind => kind === 'tailnet' || Option.isSome(port.publicHost))
}

// What the sheet would publish, none while its port is not one Deploy may publish.
export function exposureInput(dialog: ExposeDialog) {
	return Option.flatMap(dialog.port.port, port => ReachInput.makeOption({kind: dialog.kind, port}))
}

// The one sheet that publishes a port: who can reach it, asked once and only when there is a choice, and the address it gets.
export function exposeSheet(
	inventory: InventoryRead,
	dialog: ExposeDialog,
	state: {readonly exposable: boolean; readonly pending: boolean}
) {
	const input = exposureInput(dialog)
	const port = Option.getOrElse(dialog.port.port, Function.constant(0))
	// Where the sheet would publish the port: the machine's tailnet name and the port, or the app's own name on its Auth domain.
	const address =
		dialog.kind === 'public'
			? Option.map(dialog.port.publicHost, host => `https://${host}`)
			: pipe(
					AsyncResult.value(inventory),
					Option.flatMap(machineHost),
					Option.map(host => `https://${host}:${port}`)
				)
	return {
		...dialog,
		disabled: !state.exposable || state.pending || Option.isNone(address) || Option.isNone(input),
		kinds: reachKinds(dialog.port),
		label: `Expose ${Option.getOrElse(dialog.port.process, () => dialog.port.name)}`,
		pending: state.pending,
		text: state.exposable
			? Option.getOrElse(address, Function.constant('No tailnet address'))
			: 'Waiting for current port ownership'
	}
}
