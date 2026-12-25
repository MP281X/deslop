// The giants along the way: the same for everybody, whoever broke what.
import {MutableHashMap, MutableHashSet, Number, Option, pipe} from 'effect'

import type {Giant, GiantKind} from './giant.ts'
import {GIANTS} from './list.ts'

import type {Ground} from '#land/ground.ts'
import {hash} from '#rig/space.ts'

export class Crowd {
	public readonly broke = MutableHashSet.empty<number>()
	private readonly all = MutableHashMap.empty<number, Giant>()
	private readonly land: Ground
	private kinds: readonly GiantKind[] = [GIANTS[0]]
	private ahead = 0

	public constructor(land: Ground) {
		this.land = land
	}

	// Other giants or another land: everybody stands up anew.
	public choose(kinds: readonly GiantKind[]) {
		this.kinds = kinds
		MutableHashMap.clear(this.all)
	}

	private raise(n: number) {
		const giant = (this.kinds[Math.floor(hash(n * 11 + 5) * this.kinds.length)] ?? GIANTS[0]).giant(
			n,
			this.land.stand(n)
		)
		MutableHashMap.set(this.all, n, giant)
		return giant
	}

	public get(n: number) {
		return pipe(
			this.all,
			MutableHashMap.get(n),
			Option.getOrElse(() => this.raise(n))
		)
	}

	public next(s: number) {
		while (this.ahead > 0 && this.land.stand(Number.decrement(this.ahead)).s >= s) this.ahead -= 1
		while (this.land.stand(this.ahead).s < s) this.ahead += 1
		// One that walks may be on the other side of this place than where it stood.
		const before = this.ahead > 0 ? this.get(Number.decrement(this.ahead)) : this.get(this.ahead)
		if (before.s >= s) return before
		const here = this.get(this.ahead)
		return here.s < s ? this.get(Number.increment(this.ahead)) : here
	}

	public isBroken(giant: Giant) {
		return MutableHashSet.has(this.broke, giant.n)
	}
}
