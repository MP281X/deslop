import {Array, Boolean, Effect, Function, Number, Option, Schema, String, pipe} from 'effect'

import {InventoryItem, ItemId} from './contract.ts'
import type {Command} from './sources.ts'

type ContainerId = typeof ContainerId.Type

const ContainerId = Schema.brand('DeployContainerId')(Schema.String)

type Container = typeof Container.Type

const Container = Schema.Struct({
	ID: ContainerId,
	Labels: Schema.OptionFromOptionalKey(Schema.String),
	Names: Schema.String,
	Ports: Schema.String,
	State: Schema.String,
	Status: Schema.String
})

// One JSON container per line of `docker ps --format '{{json .}}'`.

export function dockerSource(command: Command) {
	return pipe(
		command('docker', ['ps', '--all', '--format', '{{json .}}']),
		Effect.flatMap((listing: string) =>
			pipe(
				listing,
				String.split('\n'),
				Array.filter(String.isNonEmpty),
				Effect.forEach(line => Schema.decodeEffect(Schema.fromJsonString(Container))(line), {concurrency: 1})
			)
		),
		Effect.map(rows =>
			Array.map(rows, row =>
				InventoryItem.make({
					active: Array.contains(['running', 'restarting', 'paused'], row.State),
					bindings: Option.some(
						Array.filter(
							[
								...Array.map(
									Array.fromIterable(
										pipe(
											row.Labels,
											Option.getOrElse(Function.constant('')),
											String.matchAll(/traefik\.http\.services\.[^=,]+\.loadbalancer\.server\.port=(?<port>[0-9]+)/gu)
										)
									),
									match => ({
										address: 'container',
										port: Option.getOrElse(Number.parse(match.groups?.['port'] ?? ''), Function.constant(0)),
										protocol: 'tcp' as const
									})
								),
								...Array.map(
									Array.fromIterable(
										String.matchAll(
											row.Ports,
											/(?<host>[0-9.]+|\[[0-9a-f:]+\]):(?<port>[0-9]+)->[0-9]+\/(?<protocol>tcp|udp)/giu
										)
									),
									match => ({
										address: `${match.groups?.['host']}:${match.groups?.['port']}`,
										port: Option.getOrElse(Number.parse(match.groups?.['port'] ?? ''), Function.constant(0)),
										protocol: Boolean.match(match.groups?.['protocol'] === 'udp', {
											onFalse: Function.constant('tcp' as const),
											onTrue: Function.constant('udp' as const)
										})
									})
								)
							],
							binding => binding.port > 0 && binding.port <= 65_535
						)
					),
					detail: row.Status,
					health: Boolean.match(
						String.includes(row.Status, 'unhealthy') || Option.isSome(String.match(row.Status, /Exited \([1-9]/u)),
						{
							onFalse: () =>
								Boolean.match(row.State === 'restarting', {
									onFalse: Function.constant('quiet' as const),
									onTrue: Function.constant('warning' as const)
								}),
							onTrue: Function.constant('error' as const)
						}
					),
					id: ItemId.make(`docker:${row.ID}`),
					kind: 'container',
					links: Option.some(
						Array.dedupe(
							Array.map(
								Array.fromIterable(
									pipe(
										row.Labels,
										Option.getOrElse(Function.constant('')),
										String.matchAll(/Host\(`(?<host>[^`]+)`\)/gu)
									)
								),
								match => `https://${match.groups?.['host']}`
							)
						)
					),
					name: row.Names,
					state: pipe(
						row.Status,
						String.includes('unhealthy'),
						Boolean.match({onFalse: () => row.State, onTrue: Function.constant('unhealthy')})
					),
					url: Option.none()
				})
			)
		)
	)
}
