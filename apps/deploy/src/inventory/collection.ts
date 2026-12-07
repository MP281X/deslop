import {Duration, Ref, Array, Boolean, Effect, Function, Number, Option, Record, Schema, String, pipe} from 'effect'

import {ExposureName, InventoryItem, ItemId} from './contract.ts'
import {dockerSource} from './docker.ts'
import {units} from './sources.ts'
import type {Command} from './sources.ts'

import {Serve, TailnetStatus} from '#proxies/contract.ts'

function collect<E extends {readonly message: string}, R>(
	name: string,
	effect: Effect.Effect<InventoryItem[], E, R>,
	settled: Ref.Ref<Readonly<Record<string, InventoryItem[]>>>
) {
	return pipe(
		effect,
		Effect.timeout(Duration.seconds(10)),
		Effect.withSpan('Inventory.collect', {attributes: {source: name}}),
		Effect.matchEffect({
			onFailure: cause =>
				Effect.map(Ref.get(settled), previous => ({
					items: previous[name] ?? [],
					source: {error: Option.some(cause.message), name}
				})),
			onSuccess: Effect.fnUntraced(function* (items) {
				yield* Ref.update(settled, Record.set(name, items))
				return {items, source: {error: Option.none<string>(), name}}
			})
		})
	)
}

export function inventorySources(
	command: Command,
	listeners: Effect.Effect<InventoryItem[], {readonly message: string}>,
	settled: Ref.Ref<Readonly<Record<string, InventoryItem[]>>>
) {
	return [
		collect('User services', units(command, false), settled),
		collect('System services', units(command, true), settled),
		collect('Docker', dockerSource(command), settled),
		collect('Listening ports', listeners, settled),

		collect(
			'Tailnet',
			pipe(
				command('tailscale', ['status', '--json']),
				Effect.flatMap(Schema.decodeEffect(Schema.fromJsonString(TailnetStatus))),
				Effect.map(status =>
					Array.map(Option.toArray(status.Self), peer =>
						InventoryItem.make({
							detail: `${peer.OS} · ${Array.join(peer.TailscaleIPs, ', ')}`,
							hostname: Option.some(String.replace(peer.DNSName, /\.$/u, '')),
							id: ItemId.make(`peer:${peer.DNSName}`),
							kind: 'peer',
							name: peer.HostName,
							self: Option.some(true),
							state: Boolean.match(peer.Online, {
								onFalse: Function.constant('offline'),
								onTrue: Function.constant('online')
							}),
							url: Option.none()
						})
					)
				)
			),
			settled
		),
		collect(
			'Tailscale Serve',
			pipe(
				command('tailscale', ['serve', 'status', '--json']),
				Effect.flatMap(Schema.decodeEffect(Schema.fromJsonString(Serve))),
				Effect.map(status => {
					const grants = Option.getOrUndefined(status.AllowFunnel)
					return pipe(
						Record.toEntries(Option.getOrUndefined(status.Web) ?? {}),
						Array.flatMap(site => Array.map(Record.toEntries(site[1].Handlers), handler => ({handler, site: site[0]}))),
						Array.map(entry => {
							const allowed = grants?.[entry.site] === true
							return InventoryItem.make({
								detail: `${Boolean.match(allowed, {
									onFalse: Function.constant('tailnet'),
									onTrue: Function.constant('Funnel permitted (public)')
								})} → ${Option.getOrElse(entry.handler[1].Proxy, Function.constant('non-proxy handler'))}`,
								health: Boolean.match(allowed, {
									onFalse: Function.constant('quiet' as const),
									onTrue: Function.constant('warning' as const)
								}),
								id: ItemId.make(`tailscale:${entry.site}:${entry.handler[0]}`),
								kind: 'exposure',
								name: ExposureName.make(`${entry.site}${entry.handler[0]}`),
								owned: Option.some(false),
								port: pipe(
									entry.handler[1].Proxy,
									Option.flatMap(String.match(/^http:\/\/(?:127\.0\.0\.1|localhost):(?<port>[0-9]+)/u)),
									Option.flatMap(match => Number.parse(match.groups?.['port'] ?? ''))
								),
								publicAccess: Option.some(allowed),
								state: 'observed',
								// A root handler's address is the site's own, as an owned exposure writes it, so a row shows the two as one.
								url: Option.some(`https://${entry.site}${String.replace(entry.handler[0], /^\/$/u, '')}`)
							})
						})
					)
				})
			),
			settled
		)
	]
}
