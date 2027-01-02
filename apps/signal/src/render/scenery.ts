import {Array, Effect} from 'effect'

import {groupOf} from './bindings.ts'
import blocks from './blocks.wgsl?raw'
import {uploadBook, uploadLevels, uploadPlate} from './brushwork.ts'
import {bufferOf} from './buffers.ts'
import type {Cast} from './cast.ts'
// All that is drawn of the world but the fighters: the authored shore, the land around it and the sky. The engine asks for
// it pass by pass.
import {Masonry} from './citadel.ts'
import commonWgsl from './common.wgsl?raw'
import {Cove} from './cove.ts'
import type {Engine} from './engine.ts'
import {AIR, Environment, STEP} from './environment.ts'
import {readGrove, uploadGrove} from './grove.ts'
import {HAZE_WGSL} from './haze.ts'
import haze from './haze.wgsl?raw'
import hills from './highlands.wgsl?raw'
import lagoon from './lagoon.wgsl?raw'
import {Land} from './land.ts'
import {Held} from './meter.ts'
import {Paper, buildPrint, drawSheet} from './paper.ts'
import type {Page} from './paper.ts'
import type {Passes} from './passes.ts'
import {buildPrograms} from './programs.ts'
import type {Programs} from './programs.ts'
import {wardMesh} from './props.ts'
import {Shader} from './shader.ts'
import sketchbook from './sketchbook.wgsl?raw'
import {Soil} from './soil.ts'
import {numbers} from './words.ts'

import citadel from '#bin/citadel.bin?url'
import groveParcel from '#bin/grove.bin?url'
import parcel from '#bin/lagoon.bin?url'
import quarter from '#bin/quarter.bin?url'
import rooms from '#bin/rooms.bin?url'
import sanctuary from '#bin/sanctuary.bin?url'
import book from '#bin/sketchbook.bin?url'
import stratus from '#bin/stratus.bin?url'
import wilds from '#bin/wilds.bin?url'
import {readLagoon} from '#rules/lagoon.ts'
import {KIND} from '#rules/structures.ts'
import type {Plans} from '#rules/watershed.ts'
import {loadParcel} from '#stretch/loader.ts'

declare const SIGNAL_PLANS: Plans

export type SceneryParts = {
	readonly citadel: ArrayBuffer
	readonly cove: Cove
	readonly engine: Engine
	readonly environment: Environment
	readonly land: Land
	readonly paper: Paper
	readonly plates: {readonly clouds: GPUTexture; readonly ground: GPUTexture; readonly strokes: GPUTexture}
	readonly programs: Programs
}

// What the land reads beside the picture's own numbers.
function airOf(parts: SceneryParts, soil: Soil) {
	const device: GPUDevice = parts.engine.device
	const buffer = bufferOf(device, Held.Other, GPUBufferUsage.UNIFORM, AIR.words * 4)
	return {
		buffer,
		group: groupOf(device, parts.programs.plates, [
			parts.plates.ground,
			buffer,
			parts.plates.strokes,
			device.createSampler({magFilter: 'linear', minFilter: 'linear', mipmapFilter: 'linear'}),
			parts.plates.clouds,
			soil.map
		])
	}
}

export class Scenery {
	readonly masonry: Masonry
	readonly paper: Paper
	private readonly authored: Cove
	readonly environment: Environment
	readonly land: Land
	private readonly soil: Soil
	private readonly programs: Programs
	private readonly queue: GPUQueue
	private readonly air: ReturnType<typeof airOf>

	constructor(parts: SceneryParts) {
		this.masonry = new Masonry(parts.engine.device, parts.citadel)
		this.authored = parts.cove
		this.environment = parts.environment
		this.land = parts.land
		this.paper = parts.paper
		this.programs = parts.programs
		this.queue = parts.engine.device.queue
		this.soil = new Soil(parts.engine.device)
		this.air = airOf(parts, this.soil)
	}

	// The way the wind goes in this picture, and how large it is.
	begin(page: Page) {
		this.land.props.pyramid.fit(page.depth)
		this.queue.writeBuffer(this.air.buffer, 0, this.environment.words)
	}

	// Once the picture's numbers are told: before anything that stands on the land.
	ground(passes: Passes, group: GPUBindGroup) {
		this.soil.lay(passes, pass => {
			pass.setBindGroup(0, group)
			this.land.soil(pass, this.programs)
		})
	}

	shade(pass: GPURenderPassEncoder) {
		pass.setBindGroup(1, this.air.group)
		if (this.land.cove) this.authored.shade(pass, this.programs)
		this.land.shade(pass, this.programs)
	}

	moving(pass: GPURenderPassEncoder) {
		pass.setBindGroup(1, this.air.group)
		this.masonry.draw(pass, this.programs, {shadow: true})
	}
	echo(pass: GPURenderPassEncoder) {
		pass.setBindGroup(1, this.air.group)
		this.authored.echo(pass, this.programs)
		pass.setPipeline(this.programs.echoSky)
		pass.draw(3)
	}

	// The record of the picture. Whoever fights is drawn first: a body hides much and costs little to lay down, and nothing
	// behind it is then painted. The first half finds out what the second can leave out.
	draw(passes: Passes, page: Page, cast: Cast) {
		const programs = this.programs
		const props = this.land.props
		props.cull(passes)
		drawSheet(passes, page, 'scene', pass => {
			cast.draw(pass)
			pass.setBindGroup(1, this.air.group)
			this.masonry.draw(pass, programs, {shadow: false})
			if (this.land.cove) this.authored.solids(pass, programs)
			this.land.solids(pass, programs)
		})
		props.recall(passes)
		drawSheet(passes, page, 'late', pass => {
			pass.setBindGroup(1, this.air.group)
			pass.setPipeline(programs.wood)
			props.trees(pass, {isLate: true})
			pass.setPipeline(programs.solid)
			props.recalled(pass, 'solid')
			this.land.growth(pass, programs)
			pass.setPipeline(programs.sky)
			pass.draw(3)
			if (this.land.cove) this.authored.lines(pass, programs)
			cast.reveal(pass)
			cast.lines(pass)
			pass.setBindGroup(1, this.air.group)
			this.land.air(pass, programs)
		})
	}
}

export const openScenery = Effect.fn('Signal.openScenery')(function* (engine: Engine, failed: () => void) {
	const device: GPUDevice = engine.device
	const shader = new Shader(
		device,
		'Signal landscape',
		Array.join(
			[commonWgsl, STEP.wgsl, AIR.wgsl, numbers(KIND), blocks, HAZE_WGSL, lagoon, hills, haze, sketchbook],
			'\n'
		)
	)
	const loaded = yield* Effect.all(
		{
			asset: Effect.flatMap(loadParcel(parcel), readLagoon),
			book: Effect.flatMap(loadParcel(book), bytes => uploadBook(device, bytes)),
			citadel: loadParcel(citadel),
			clouds: Effect.map(loadParcel(stratus), plate =>
				uploadLevels(device, {format: 'r8unorm', height: 652, held: Held.Atlas, width: 4096}, [plate])
			),
			groves: Effect.all(
				[
					...Array.map([groveParcel, sanctuary], url => Effect.flatMap(loadParcel(url), readGrove)),
					// What towns and small places are made of goes by its own names.
					...Array.map([quarter, rooms, wilds], url =>
						loadParcel(url).pipe(
							Effect.flatMap(readGrove),
							Effect.map(Array.map(piece => ({...piece, name: wardMesh(piece.name)})))
						)
					)
				],
				{concurrency: 'unbounded'}
			),
			print: buildPrint(engine, shader),
			programs: buildPrograms(engine, shader)
		},
		{concurrency: 'unbounded'}
	)
	loaded.asset.country.map.plans = SIGNAL_PLANS
	const grove = yield* uploadGrove(device, Array.flatten(loaded.groves))
	const environment = new Environment()
	const vertices: Uint8Array = loaded.asset.terrain.vertices
	const scenery = new Scenery({
		citadel: loaded.citadel,
		cove: new Cove(device, loaded.asset),
		engine,
		environment,
		land: new Land(engine, loaded.programs, {
			country: loaded.asset.country,
			failed,
			// Its first rows are the ground.
			grid: Int16Array.from(new Int16Array(vertices.buffer, vertices.byteOffset, 51 * 51 * 10)),
			grove,
			steps: environment.contacts.length
		}),
		paper: new Paper(engine, loaded.print, loaded.book.nib),
		plates: {
			clouds: loaded.clouds,
			ground: yield* uploadPlate(device, new Blob([loaded.asset.image])),
			strokes: loaded.book.strokes
		},
		programs: loaded.programs
	})
	yield* Effect.addFinalizer(() =>
		Effect.sync(() => {
			scenery.land.stop()
		})
	)
	return {
		environment,
		foliage: loaded.asset.foliage.vertices,
		land: loaded.asset.land,
		sand: loaded.asset.sand,
		scenery,
		terrain: loaded.asset.terrain
	}
})
