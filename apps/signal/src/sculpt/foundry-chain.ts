import {MutableHashMap, Option} from 'effect'

// Things that belong together, by the name of one that speaks for all.
export class Chain<Name extends number | string> {
	private readonly up = MutableHashMap.empty<Name, Name>()

	root(one: Name): Name {
		return this.up.pipe(
			MutableHashMap.get(one),
			Option.match({
				onNone: () => one,
				onSome: up => {
					const root = this.root(up)
					MutableHashMap.set(this.up, one, root)
					return root
				}
			})
		)
	}

	join(a: Name, b: Name) {
		const from = this.root(a)
		const to = this.root(b)
		if (from !== to) MutableHashMap.set(this.up, from, to)
	}
}
