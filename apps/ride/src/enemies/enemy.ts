// A small enemy: one file per kind, one line in list.ts.
export type EnemySpec = {
	readonly id: string
	readonly long: number
	readonly name: string
	readonly pieces: number
	readonly respawn: number
	readonly wind: number
}
