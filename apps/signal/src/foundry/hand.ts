// What another hand needs to draw the same scene: the text of every program, geometry, light and pictures staying as they are.
import type {Hand} from './stone.ts'

// Whatever is drawn by somebody else keeps its own colours first; `body` then turns its colour `c` into this hand's.
export type Overdraw = {readonly body: string; readonly words: string}

export type StyleTexts = {
	readonly air: string
	readonly others: {
		readonly blow: Overdraw
		readonly hero: Overdraw
		readonly heroLine: Overdraw
		readonly people: Overdraw
		readonly peopleLine: Overdraw
	}
	// The last colour of the soft patch under a foot; `a` is how much of it is there and `r` how far from its middle.
	readonly shadow: string
	readonly sky: string
	readonly stone: Hand
	readonly words: string
}

// The dots' size is fixed to the page, not to the scene.
export const SHARED = `
	uniform float uDot;
	float lum(vec3 c) {
		return dot(c, vec3(.3, .55, .15));
	}
`
