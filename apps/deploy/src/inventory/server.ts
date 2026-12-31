import {hostname, userInfo} from 'node:os'

import {Array, Context, DateTime, Duration, Effect, FileSystem, Layer, Option, Ref, String, Struct} from 'effect'

import {ChildProcessSpawner} from 'effect/process'

import {ageOf} from '@deslop/components/format'
import {round} from '@deslop/runtime/server/rounds'

import {inventorySources} from './collection.ts'
import type {Snapshot} from './contract.ts'
import {Docker} from './docker.ts'
import {followJournal} from './journal.ts'
import {heldPorts} from './listeners.ts'
import {commandRunner} from './sources.ts'

import {Exposures} from '#exposures/server.ts'

export class Inventory extends Context.Service<Inventory>()('@deslop/deploy/inventory/server/Inventory', {
	make: Effect.gen(function* () {
		const fs = yield* FileSystem.FileSystem
		const spawner = yield* ChildProcessSpawner.ChildProcessSpawner
		const command = commandRunner(spawner)
		const host = Array.headNonEmpty(String.split(hostname(), '.'))
		const journal = yield* followJournal(spawner, userInfo().uid)
		const machineSources = yield* inventorySources(command, yield* Docker, journal.heard)
		const exposures = yield* Exposures

		const failing = yield* Ref.make(0)
		// One look serves everyone who asks within four seconds, so each five-second round takes its own.
		const scan = yield* Effect.gen(function* () {
			const [units, docker] = yield* Effect.all([machineSources.services, machineSources.docker], {
				concurrency: 'unbounded'
			})
			const sources = [...units, docker]
			const items = Array.flatMap(sources, Struct.get('items'))
			yield* Effect.annotateCurrentSpan('failed', Array.countBy(items, Struct.get('failed')))
			const errors = Array.flatMap(sources, Struct.get('errors'))
			// A source that is read again after it failed is news, or Scope would never see it end.
			const healed = (yield* Ref.getAndSet(failing, errors.length)) > errors.length
			return {errors, healed, host, items}
		}).pipe(
			// Every viewer shares it, so it is no part of the request that happened to ask first.
			look => round('Inventory.snapshot', {changed: Struct.get('healed')}, look),
			Effect.cachedWithTTL(Duration.seconds(4))
		)
		const sites = yield* Ref.make<{readonly at: DateTime.Utc; readonly items: Snapshot['exposures']}>({
			at: yield* DateTime.now,
			items: []
		})
		return {
			// The last words of a unit's last run, or of the one before it, for the server alone.
			log: Effect.fn('Inventory.log')((of: {readonly previous: boolean; readonly unit: string}) =>
				command(
					'journalctl',
					[
						'--quiet',
						'--no-pager',
						'--output=cat',
						'--lines=80',
						`--invocation=${of.previous ? -1 : 0}`,
						`--user-unit=${of.unit}`
					],
					{timeout: '3 seconds'}
				)
			),
			// The ports each service holds, which only an agent's list shows.
			ports: heldPorts(command, fs),

			// The exposures as they stand now, the last ones read while they cannot be, or an app whose site is down would look fine.
			snapshot: Effect.gen(function* () {
				const found = yield* scan
				const now = yield* DateTime.now
				const items = yield* Effect.option(exposures.items)
				if (Option.isSome(items)) yield* Ref.set(sites, {at: now, items: items.value})
				const last = yield* Ref.get(sites)
				return {
					...found,
					errors: Option.isSome(items) ? found.errors : [...found.errors, `Exposures: ${ageOf(last.at, now)}`],
					exposures: last.items
				} satisfies Snapshot
			}),
			starts: journal.starts
		}
	})
}) {
	static readonly layer = Layer.provide(Layer.effect(this, this.make), Docker.layer)
}
