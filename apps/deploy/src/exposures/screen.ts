import {Array, Function, Option, Schema, String, pipe} from 'effect'

import {AsyncResult} from 'effect/reactivity'

import type {ToolbarActionOptions} from '@deslop/components/model'

import {ReachInput} from './contract.ts'

import {InventoryItem} from '#inventory/contract.ts'
import type {InventoryRead} from '#inventory/screen.ts'
import {machineHost} from '#machine/screen.ts'

// The sheet that publishes a port, and the messages that fill it.
export const exposuresDialogs = {Expose: {kind: ReachInput.fields.kind, port: InventoryItem}}
export const exposuresMessages = {
	Expose: {},
	ExposureKind: {kind: ReachInput.fields.kind},
	OpenedExposure: {kind: ReachInput.fields.kind, port: InventoryItem},
	OpenedUrl: {url: Schema.String}
}

export type ExposeDialog = {readonly _tag: 'Expose'} & Schema.Struct.Type<typeof exposuresDialogs.Expose>

// Who can reach a port: Public only for an app with Auth.
export function reachKinds(port: InventoryItem) {
	return Array.filter(ReachInput.fields.kind.literals, kind => kind === 'tailnet' || Option.isSome(port.publicHost))
}

export function exposureInput(dialog: ExposeDialog) {
	return {kind: dialog.kind, port: Option.getOrElse(dialog.port.port, Function.constant(0))}
}

// The menu that picks who can reach the port.
export function reachAction(dialog: ExposeDialog, state: {readonly pending: boolean}) {
	return {
		disabled: state.pending,
		id: 'reach',
		label: 'Who can reach the port',
		menu: Array.map(reachKinds(dialog.port), kind => ({
			checked: dialog.kind === kind,
			id: kind,
			label: String.capitalize(kind)
		})),
		symbol: 'chevron.down'
	} satisfies ToolbarActionOptions
}

export function exposeSheet(
	inventory: InventoryRead,
	dialog: ExposeDialog,
	state: {readonly pending: boolean},
	toolbar: readonly ToolbarActionOptions[]
) {
	const input = exposureInput(dialog)
	// Where the sheet would publish the port: the machine's tailnet name and the port, or the app's own name on its Auth domain.
	const address =
		dialog.kind === 'public'
			? Option.map(dialog.port.publicHost, host => `https://${host}`)
			: pipe(
					AsyncResult.value(inventory),
					Option.flatMap(machineHost),
					Option.map(host => `https://${host}:${input.port}`)
				)
	return {
		...dialog,
		disabled: state.pending || Option.isNone(address) || !Schema.is(ReachInput)(input),
		kinds: reachKinds(dialog.port),
		label: `Expose ${Option.getOrElse(dialog.port.process, () => dialog.port.name)}`,
		pending: state.pending,
		subtitle: `Port ${input.port} · ${String.capitalize(dialog.kind)}`,
		text: Option.getOrElse(address, Function.constant('No tailnet address')),
		toolbar
	}
}
