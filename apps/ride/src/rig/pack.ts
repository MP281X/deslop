// How a figure's numbers lie in its file, so that gzip halves them: the first byte of every corner, then the second of every corner, and so on. Of its first numbers, two bytes each, only the step from the corner before is kept.
import {Array, Number} from 'effect'

const ROUND = 65_536

// Bytes a corner, which of its numbers are kept as steps, and which bytes stay as they are.
export type Lay = {readonly bytes: readonly number[]; readonly stride: number; readonly words: readonly number[]}

// Where a corner is, then what it looks like.
export const CORNERS: Lay = {bytes: [6, 7, 8, 9, 10, 11, 12, 13, 14, 15], stride: 16, words: [0, 1, 2]}
// The corners of the triangles.
export const TRIANGLES: Lay = {bytes: [], stride: 2, words: [0]}

// Small steps to either side become small numbers.
function folded(step: number) {
	const short = ((step + ROUND * 1.5) % ROUND) - ROUND / 2
	return short < 0 ? Number.decrement(-2 * short) : 2 * short
}

// Runs once in src/sculpt.
export function packed(bytes: Uint8Array, lay: Lay) {
	const count = bytes.length / lay.stride
	const words = new Uint16Array(Uint8Array.from(bytes).buffer)
	return Uint8Array.from(
		Array.makeBy(bytes.length, n => {
			const plane = Math.floor(n / count)
			const corner = n % count
			if (plane >= lay.words.length * 2) return bytes[corner * lay.stride + plane] ?? 0
			const at = (corner * lay.stride) / 2 + Math.floor(plane / 2)
			const step = folded((words[at] ?? 0) - (words[at - lay.stride / 2] ?? 0))
			return plane % 2 === 0 ? step % 256 : Math.floor(step / 256)
		})
	)
}

// Lays them as the graphics chip takes them.
export class Unpacking {
	readonly bytes: Uint8Array<ArrayBuffer>
	private readonly count: number
	private readonly lay: Lay
	private readonly planes: Uint8Array
	private readonly words: Uint16Array
	private at = 0

	constructor(planes: Uint8Array, lay: Lay) {
		this.bytes = new Uint8Array(planes.length)
		this.count = planes.length / lay.stride
		this.lay = lay
		this.planes = planes
		this.words = new Uint16Array(this.bytes.buffer)
	}

	private byte(plane: number) {
		return this.planes[plane * this.count + this.at] ?? 0
	}

	// So many corners further. Says whether there are more.
	step(many: number) {
		const to = Number.min(this.count, this.at + many)
		const half = this.lay.stride / 2
		while (this.at < to) {
			for (const word of this.lay.words) {
				const step = this.byte(word * 2) + this.byte(Number.increment(word * 2)) * 256
				const at = this.at * half + word
				this.words[at] = (this.words[at - half] ?? 0) + (step % 2 === 0 ? step / 2 : -Number.increment(step) / 2)
			}
			for (const plane of this.lay.bytes) this.bytes[this.at * this.lay.stride + plane] = this.byte(plane)
			this.at += 1
		}
		return this.at < this.count
	}
}
