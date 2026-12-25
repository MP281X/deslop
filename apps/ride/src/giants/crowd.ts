// The giants along the way: the same for everybody, whoever broke what.
import {MutableHashSet, Number} from 'effect'

import type {Giant, GiantKind} from './giant.ts'
import {GIANTS} from './list.ts'

import type {Ground, Stand} from '#land/ground.ts'
import {hash} from '#rig/space.ts'

export class Crowd {
	public readonly broke = MutableHashSet.empty<number>()
	private all: Giant[] = []
	private stands: Stand[] = []
	private readonly land: Ground
	private kinds: readonly GiantKind[] = [GIANTS[0]]
	private ahead = 0

	public constructor(land: Ground) {
		this.land = land
	}

	// Other giants or another land: everybody stands up anew.
	public choose(kinds: readonly GiantKind[]) {
		this.kinds = kinds
		this.all = []
		this.stands = []
	}

	private stand(n: number) {
		return (this.stands[n] ??= this.land.stand(n))
	}

	private raise(n: number) {
		return (this.kinds[Math.floor(hash(n * 11 + 5) * this.kinds.length)] ?? GIANTS[0]).giant(n, this.stand(n))
	}

	public get(n: number) {
		return (this.all[n] ??= this.raise(n))
	}

	public next(s: number) {
		while (this.ahead > 0 && this.stand(Number.decrement(this.ahead)).s >= s) this.ahead -= 1
		while (this.stand(this.ahead).s < s) this.ahead += 1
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
