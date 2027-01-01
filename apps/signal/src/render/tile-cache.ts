// A worker can reuse the last view on the next visit. Nothing here is authoritative:
// absent, busy or unavailable storage just means doing the same bake again.
import {Array, Effect, Option, Predicate, Schema} from 'effect'

import {Baked, CELLS} from './terrain.ts'
import type {PlotRequest} from './terrain.ts'

const STORE = 'tiles'
// Direct mapped by grid and level. The key after the slot must match in full,
// including the bundle that built the meshes and the country it drew them from.
function slot(job: PlotRequest) {
	const side = job.step === 1 || job.step === 2 ? 14 : 22
	const span = job.step === 0 ? 1 : job.step * CELLS
	function at(n: number) {
		return (((n / span) % side) + side) % side
	}
	return [job.step, at(job.x), at(job.z)]
}

export class TileCache {
	private db = Option.none<IDBDatabase>()
	private readonly version: string
	private readonly seed: number
	constructor(version: string, seed: number) {
		this.version = version
		this.seed = seed
		Option.map(Option.liftThrowable(() => indexedDB.open('signal-land', 1))(), request => {
			request.addEventListener('upgradeneeded', () => {
				request.result.createObjectStore(STORE)
			})
			request.addEventListener('success', () => {
				this.db = Option.some(request.result)
			})
		})
	}
	private key(job: PlotRequest) {
		return [...slot(job), this.version, this.seed, job.x, job.z]
	}

	read(jobs: readonly PlotRequest[]) {
		return Effect.timeoutOrElse(
			Effect.callback<readonly Option.Option<Baked>[]>(resume => {
				const tx = Option.getOrUndefined(
					Option.flatMap(
						this.db,
						Option.liftThrowable(db => db.transaction(STORE))
					)
				)
				if (Predicate.isUndefined(tx)) return resume(Effect.succeed([]))
				const store = tx.objectStore(STORE)
				const requests = Array.map(jobs, job => store.get(this.key(job)))
				tx.addEventListener('abort', () => {
					resume(Effect.succeed([]))
				})
				tx.addEventListener('complete', () => {
					resume(Effect.succeed(Array.map(requests, request => Schema.decodeUnknownOption(Baked)(request.result))))
				})
			}),
			{duration: '40 millis', orElse: () => Effect.succeed([])}
		)
	}

	write(tiles: readonly {readonly baked: Baked; readonly job: PlotRequest}[]) {
		if (Array.isReadonlyArrayEmpty(tiles)) return
		Option.map(
			this.db,
			Option.liftThrowable(db => {
				const store = db.transaction(STORE, 'readwrite', {durability: 'relaxed'}).objectStore(STORE)
				for (const tile of tiles) {
					const from = slot(tile.job)
					store.delete(IDBKeyRange.bound(from, [...from, []]))
					store.put(tile.baked, this.key(tile.job))
				}
			})
		)
	}
}
