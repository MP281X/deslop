// What a world hands to everybody who draws in it, so knights, crowd and strokes look as if the same hand drew them.
import type {Effect, Option} from 'effect'

import type {IUniform, Material, Object3D, PerspectiveCamera, Scene, Texture, WebGLRenderer} from 'three'

import type {WorldId} from '#places/list.ts'
import type {Body, FoeView} from '#rules/body.ts'
import type {Vec3} from '#rules/math.ts'
import type {Place} from '#rules/place.ts'

export type Uniforms = Record<string, IUniform>

// The one renderer, scene and camera of an open world. Another world gets fresh ones.
export type Stage = {
	readonly camera: PerspectiveCamera
	readonly canvas: HTMLCanvasElement
	readonly place: Place
	readonly renderer: WebGLRenderer
	readonly scene: Scene
}

// How a world lights whatever moves in it.
export type Light = {
	// Shader text that turns the plain colour `c` of a point `world` with normal `n` into this world's.
	readonly finish: string
	readonly prelude: string
	readonly uniforms: Uniforms
}

// A way of drawing the same world, with its small picture for the menu.
export type Style = {readonly id: string; readonly picture: string}

export type Drawing = {
	// This figure throws a real shadow from now on, or no longer.
	readonly castFrom: (figure: Object3D) => void
	readonly castNoMore: (figure: Object3D) => void
	readonly dispose: () => void
	// Moves whatever moves by itself, for the picture at this moment.
	readonly frame: (dt: number, me: Body, foe: Vec3, focus: number, enemy: FoeView) => void
	// Which hand draws the strokes of a fight: the foundry's, the harbour's or the garden's.
	readonly hand: WorldId
	readonly light: Light
	// Everything whose arrival the first picture waits for, then what makes it sharp.
	readonly opened: Effect.Effect<void>
	// The paint of its walls.
	readonly paint: Material
	readonly render: (dt: number, me: Body) => void
	readonly setStyle: (id: string) => void
	readonly sharpened: Effect.Effect<void>
	// Pixels drawn per CSS pixel.
	readonly sharpness: (width: number, height: number) => number
	// Every triangle a camera must not pass.
	readonly solids: {readonly index: ArrayLike<number>; readonly position: Float32Array}
	readonly styles: readonly Style[]
	readonly uniforms: Uniforms
	// The knight's own sheet: small first, sharp later.
	readonly vellum: IUniform<Option.Option<Texture>>
}
