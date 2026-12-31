// Which country a place belongs to. Broad fields that cross a border over some eighty metres, read by everything that
// grows, stands or is built there.
import {larger, smooth} from './math.ts'
import {noise} from './watershed.ts'

export function climateAt(x: number, z: number, seed: number) {
	const head = noise(x, z, 610, seed + 61) + noise(x, z, 170, seed + 62) * 0.22
	const cold = noise(x, z, 730, seed + 63) + noise(x, z, 190, seed + 64) * 0.2
	const split = smooth(head, 0.02, 0.3)
	const comb = smooth(cold, 0.12, 0.42) * (1 - split)
	const root = smooth(-cold, 0.12, 0.42) * (1 - split)
	return {comb, open: larger(0, 1 - split - comb - root), root, split}
}
