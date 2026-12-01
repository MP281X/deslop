import {Array, Option, Order, pipe} from 'effect'

import {PortOwner} from './contract.ts'
import type {InventoryItem} from './contract.ts'
import type {ReadSocket} from './listeners.ts'
import {ipv4Reachable} from './shared.ts'

export type PortSources = {readonly containers: readonly InventoryItem[]; readonly listeners: readonly ReadSocket[]}

function ambiguous(port: number) {
	return PortOwner.cases.Unavailable.make({reason: `The owner of port ${port} could not be established`})
}

// Docker can implement a published port with NAT or a proxy socket; neither is the owner.
export function portOwner(sources: PortSources, port: number): PortOwner {
	const bindings = Array.filter(sources.containers, item =>
		Option.exists(item.bindings, values =>
			Array.some(
				values,
				binding => binding.protocol === 'tcp' && binding.port === port && ipv4Reachable(binding.address)
			)
		)
	)
	if (Array.isReadonlyArrayNonEmpty(bindings)) {
		if (bindings.length === 1) {
			return PortOwner.cases.Found.make({owner: `container:${bindings[0].name}`, stamp: bindings[0].id})
		}
		return ambiguous(port)
	}
	const local = Array.filter(
		sources.listeners,
		socket =>
			Option.contains(socket.item.port, port) &&
			Option.contains(socket.item.protocol, 'tcp') &&
			Option.exists(socket.item.address, ipv4Reachable)
	)
	if (Array.isReadonlyArrayEmpty(local)) return PortOwner.cases.Absent.make({})
	const identities = Array.flatMap(local, socket =>
		Array.match(socket.identities, {onEmpty: () => [Option.none()], onNonEmpty: Array.fromIterable})
	)
	const read = Array.getSomes(identities)
	const names = Array.dedupe(Array.map(read, entry => entry.owner))
	if (read.length !== identities.length || !Array.isReadonlyArrayNonEmpty(names) || names.length !== 1) {
		return ambiguous(port)
	}
	return PortOwner.cases.Found.make({
		owner: names[0],
		stamp: pipe(
			Array.map(read, entry => entry.stamp),
			Array.dedupe,
			Array.sort(Order.String),
			Array.join(',')
		)
	})
}
