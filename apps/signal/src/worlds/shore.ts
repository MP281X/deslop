// A world that only stands there, as the harbour and the garden do: a few paints, the shadow of whoever moves, and painted sheets.
import {Array, Effect, Function, Option, pipe} from 'effect'

import type {HttpClient} from 'effect/http'
import type {Material, Mesh, Object3D, Texture} from 'three'

import {View} from './frame.ts'
import {lightNearest} from './lamps.ts'
import type {Lamp} from './lamps.ts'
import type {WorldUniforms} from './light.ts'
import type {Pictures} from './pictures.ts'

import type {Body} from '#rules/body.ts'
import type {Vec3} from '#rules/math.ts'
import type {Drawing, Stage} from '#stage/drawing.ts'

export type Built = {readonly meshes: readonly Mesh[]; readonly solids: Drawing['solids']}

export class Shore {
	solids: Drawing['solids'] = {index: new Uint32Array(0), position: new Float32Array(0)}
	readonly vellum = {value: Option.none<Texture>()}
	private readonly lamps: readonly Lamp[]
	private readonly paints: readonly Material[]
	private readonly stage: Stage
	private readonly uniforms: WorldUniforms
	private readonly view: View

	constructor(stage: Stage, uniforms: WorldUniforms, paints: readonly Material[], lamps: readonly Lamp[]) {
		this.stage = stage
		this.uniforms = uniforms
		this.paints = paints
		this.lamps = lamps
		this.view = new View(stage, uniforms)
	}

	// Puts up what its file holds, and waits until its programs are ready.
	build(built: Built) {
		this.solids = built.solids
		this.stage.scene.add(...built.meshes)
		return Effect.promise(() => this.stage.renderer.compileAsync(this.stage.scene, this.stage.camera))
	}

	showVellum(texture: Texture) {
		this.vellum.value = Option.some(texture)
	}

	frame(me: Body, foe: Vec3, focus: number) {
		this.view.tell(me, foe, focus)
	}

	render(me: Body) {
		if (Array.isReadonlyArrayNonEmpty(this.lamps)) lightNearest(this.uniforms.uLamp.value, this.lamps, me)
		this.view.render(me)
	}

	dispose() {
		this.view.shadow.dispose()
		for (const paint of this.paints) paint.dispose()
	}

	castFrom(figure: Object3D) {
		this.view.shadow.castFrom(figure)
	}

	castNoMore(figure: Object3D) {
		this.view.shadow.castNoMore(figure)
	}
}

export type Own<E> = {
	readonly hand: Drawing['hand']
	readonly light: Drawing['light']
	readonly opened: Effect.Effect<unknown, E, HttpClient.HttpClient>
	readonly paint: Material
	readonly pictures: Pictures
	readonly sharpened: Effect.Effect<unknown, E, HttpClient.HttpClient>
	readonly sharpness: Drawing['sharpness']
	readonly uniforms: Drawing['uniforms']
}

// The drawing of such a world. Its solids are there once it is opened.
export const drawShore = Effect.fn('Shore.drawShore')(function* <E>(shore: Shore, own: Own<E>) {
	const context = yield* Effect.context<HttpClient.HttpClient>()
	return {
		castFrom: figure => {
			shore.castFrom(figure)
		},
		castNoMore: figure => {
			shore.castNoMore(figure)
		},
		dispose: () => {
			shore.dispose()
			own.pictures.dispose()
		},
		frame: (_dt, me, foe, focus) => {
			shore.frame(me, foe, focus)
		},
		hand: own.hand,
		light: own.light,
		opened: pipe(
			own.opened,
			Effect.asVoid,
			Effect.provideContext(context),
			// oxlint-disable-next-line @deslop/lint/recover-named-failures -- Without its own files a world cannot be drawn, and nobody can answer for them.
			Effect.orDie
		),
		paint: own.paint,
		render: (_dt, me) => {
			shore.render(me)
		},
		setStyle: Function.constVoid,
		sharpened: pipe(
			own.sharpened,
			Effect.asVoid,
			Effect.provideContext(context),
			// oxlint-disable-next-line @deslop/lint/recover-named-failures -- The small tiles stay on the screen; the page reports why.
			Effect.orDie
		),
		sharpness: own.sharpness,
		get solids() {
			return shore.solids
		},
		styles: [],
		uniforms: own.uniforms,
		vellum: shore.vellum
	} satisfies Drawing
})
