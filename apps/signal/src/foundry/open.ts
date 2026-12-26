// The foundry: a city in the glow of a river of metal, drawn as stone, smoke and one painted vault.
import {Effect, Number, Option, pipe} from 'effect'

import type {HttpClient} from 'effect/http'
import {BufferGeometry, Mesh, Scene, Vector2, Vector3} from 'three'
import type {Object3D, Texture} from 'three'

import cityUrl from './city.bin?url'
import {readCity} from './city.ts'
import type {City} from './city.ts'
import {Falling, warning} from './fracture.ts'
import {AIR} from './light.ts'
import {Scenery, airMesh, foundryMaterials, numbersTexture, skyMesh} from './scenery.ts'
import type {FoundryMaterials} from './scenery.ts'
import {foundrySheets, plateSlots} from './sheets.ts'
import type {SheetName} from './sheets.ts'
import {STYLES, Styles} from './styles.ts'
import tilesUrl from './tiles.webp?url'

import type {Body} from '#rules/body.ts'
import type {Vec3} from '#rules/math.ts'
import type {Drawing, Stage} from '#stage/drawing.ts'
import {fetchUnpacked} from '#worlds/files.ts'
import {View} from '#worlds/frame.ts'
import {lightNearest} from '#worlds/lamps.ts'
import {awaited, lightOf, newUniforms} from '#worlds/light.ts'
import {openPictures, vellumSheet} from '#worlds/pictures.ts'

// No more pixels than this: beyond it a phone cannot keep up.
const MOST_PIXELS = 2.1e6

function foundryUniforms() {
	return {
		...warning(),
		...newUniforms(new Vector3(0.5015, 0.6018, -0.6219)),
		uBreath: awaited(),
		uDot: {value: 8},
		uGlow: awaited(),
		uInk: {value: 1},
		uNet: {value: new Vector2(1, 1)},
		uPaint: awaited(),
		uPlate: awaited(),
		uSheet: awaited(),
		uSkin: awaited(),
		uSlot: {value: plateSlots()},
		uSplash: awaited(),
		uSweep: awaited(),
		uVault: awaited()
	}
}

class Foundry {
	readonly vellum = {value: Option.none<Texture>()}
	private city = Option.none<City>()
	private readonly materials: FoundryMaterials
	private scenery = Option.none<Scenery>()
	private readonly stage: Stage
	private readonly styles: Styles
	private readonly uniforms: ReturnType<typeof foundryUniforms>
	private readonly view: View

	constructor(stage: Stage, uniforms: ReturnType<typeof foundryUniforms>, materials: FoundryMaterials) {
		this.stage = stage
		this.uniforms = uniforms
		this.materials = materials
		this.view = new View(stage, uniforms)
		this.styles = new Styles(stage, materials, uniforms)
	}

	// Sends the programs off before anything is there to be drawn with them.
	link() {
		const room = new Scene()
		const shape = new BufferGeometry()
		room.add(
			new Mesh(shape, this.materials.stone),
			new Mesh(shape, this.materials.air),
			new Mesh(shape, this.materials.sky)
		)
		return Effect.promise(() => this.stage.renderer.compileAsync(room, this.stage.camera))
	}

	build(city: City) {
		const [glowWidth, glowHeight] = city.head.glow
		const [probeWidth, probeHeight, x, z, wide, deep] = city.head.probe
		this.uniforms.uGlow.value = numbersTexture(city.glow, glowWidth, glowHeight)
		this.uniforms.uNet.value.set(2048 / glowWidth, 2048 / glowHeight)
		this.uniforms.uProbe.value = numbersTexture(city.probe, probeWidth, probeHeight)
		this.uniforms.uProbeAt.value.set(x, z, 1 / wide, 1 / deep)
		const scenery = new Scenery(city, this.materials.stone)
		this.stage.scene.add(...scenery.parts, airMesh(city.air, this.materials.air), skyMesh(this.materials.sky))
		this.city = Option.some(city)
		this.scenery = Option.some(scenery)
	}

	show(name: SheetName, texture: Texture) {
		this.uniforms[name].value = texture
	}

	showVellum(texture: Texture) {
		this.vellum.value = Option.some(texture)
	}

	solids() {
		return Option.match(this.city, {
			onNone: () => ({index: new Uint32Array(0), position: new Float32Array(0)}),
			onSome: city => city.solids
		})
	}

	castFrom(figure: Object3D) {
		this.view.shadow.castFrom(figure)
		this.styles.dress(figure)
	}

	castNoMore(figure: Object3D) {
		this.view.shadow.castNoMore(figure)
	}

	want(style: string) {
		this.styles.want(style)
	}

	frame(me: Body, foe: Vec3, focus: number) {
		this.view.tell(me, foe, focus)
		for (const scenery of Option.toArray(this.scenery)) scenery.move(me.clock)
	}

	render(me: Body) {
		this.styles.advance()
		for (const city of Option.toArray(this.city)) lightNearest(this.uniforms.uLamp.value, city.head.lamps, me)
		this.view.render(me)
	}

	dispose() {
		this.view.shadow.dispose()
		this.styles.dispose()
		this.materials.air.dispose()
		this.materials.sky.dispose()
		this.materials.stone.dispose()
	}
}

// Its solids are there once it is opened.
export const openFoundry = Effect.fn('Foundry.openFoundry')(function* (stage: Stage) {
	const context = yield* Effect.context<HttpClient.HttpClient>()
	const isPressed = stage.renderer.extensions.has('WEBGL_compressed_texture_astc')
	const uniforms = foundryUniforms()
	const materials = foundryMaterials(uniforms)
	const falling = new Falling()
	stage.scene.add(falling.mesh)
	const foundry = new Foundry(stage, uniforms, materials)
	const pictures = yield* openPictures(
		stage,
		[
			vellumSheet(texture => {
				foundry.showVellum(texture)
			}),
			...foundrySheets(
				(name, texture) => {
					foundry.show(name, texture)
				},
				{isPressed}
			)
		],
		{isPressed}
	)
	return {
		castFrom: figure => {
			foundry.castFrom(figure)
		},
		castNoMore: figure => {
			foundry.castNoMore(figure)
		},
		dispose: () => {
			falling.dispose()
			foundry.dispose()
			pictures.dispose()
		},
		frame: (_dt, me, foe, focus, enemy) => {
			falling.step(enemy, uniforms)
			foundry.frame(me, foe, focus)
		},
		hand: 'foundry',
		light: lightOf({air: AIR, lit: 'vec3(1.02, .70, .50)', shaded: 'vec3(.170, .098, .185)'}, uniforms),
		opened: pipe(
			Effect.all(
				[
					foundry.link(),
					pictures.tint(tilesUrl),
					pipe(
						fetchUnpacked(cityUrl),
						Effect.flatMap(readCity),
						Effect.map(city => {
							foundry.build(city)
						})
					)
				],
				{concurrency: 'unbounded', discard: true}
			),
			Effect.provideContext(context),
			// oxlint-disable-next-line @deslop/lint/recover-named-failures -- Without its own files a world cannot be drawn, and nobody can answer for them.
			Effect.orDie
		),
		paint: materials.stone,
		render: (_dt, me) => {
			foundry.render(me)
		},
		setStyle: id => {
			foundry.want(id)
		},
		sharpened: pipe(
			pictures.sharpen(),
			Effect.provideContext(context),
			// oxlint-disable-next-line @deslop/lint/recover-named-failures -- The small tiles stay on the screen; the page reports why.
			Effect.orDie
		),
		sharpness: (width, height) => Number.min(devicePixelRatio, Math.sqrt(MOST_PIXELS / (width * height))),
		get solids() {
			return foundry.solids()
		},
		styles: STYLES,
		uniforms,
		vellum: foundry.vellum
	} satisfies Drawing
})
