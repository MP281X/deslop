// All that is drawn of the world but the fighters: the authored shore, the land around it and the sky. The engine asks for
// it pass by pass.
import {Array, Effect} from 'effect'

import {uploadBook, uploadClouds, uploadPlate} from './brushwork.ts'
import type {CastRenderer} from './cast.ts'
import commonWgsl from './common.wgsl?raw'
import {Cove} from './cove.ts'
import type {Engine, Journey} from './engine.ts'
import {AIR, Environment, STEP} from './environment.ts'
import {readGrove, uploadGrove} from './grove.ts'
import hills from './highlands.wgsl?raw'
import lagoon from './lagoon.wgsl?raw'
import {Land} from './land.ts'
import {Paper, buildPrint, drawSheet} from './paper.ts'
import type {Page} from './paper.ts'
import type {Passes} from './passes.ts'
import {buildPrograms} from './programs.ts'
import type {Programs} from './programs.ts'
import {Shader} from './shader.ts'
import sketchbook from './sketchbook.wgsl?raw'
import {numbers} from './words.ts'

import groveParcel from '#bin/grove.bin?url'
import parcel from '#bin/lagoon.bin?url'
import sanctuary from '#bin/sanctuary.bin?url'
import book from '#bin/sketchbook.bin?url'
import stratus from '#bin/stratus.bin?url'
import {readLagoon} from '#rules/lagoon.ts'
import {KIND} from '#rules/structures.ts'
import {loadParcel} from '#stretch/loader.ts'

// Clouds of spray at the falls of the cove and around its lamps, then the pollen that is everywhere.
const MIST = {cove: 27, land: 144}

export type SceneryParts = {
	readonly cove: Cove
	readonly engine: Engine
	readonly environment: Environment
	readonly land: Land
	readonly paper: Paper
	readonly plates: {readonly clouds: GPUTexture; readonly ground: GPUTexture; readonly strokes: GPUTexture}
	readonly programs: Programs
}

// What the land reads beside the picture's own numbers.
function airOf(parts: SceneryParts) {
	const device: GPUDevice = parts.engine.device
	const buffer = device.createBuffer({size: AIR.words * 4, usage: GPUBufferUsage.UNIFORM + GPUBufferUsage.COPY_DST})
	return {
		buffer,
		group: device.createBindGroup({
			entries: [
				{binding: 0, resource: parts.plates.ground.createView()},
				{binding: 1, resource: {buffer}},
				{binding: 2, resource: parts.plates.strokes.createView()},
				{
					binding: 3,
					resource: device.createSampler({magFilter: 'linear', minFilter: 'linear', mipmapFilter: 'linear'})
				},
				{binding: 4, resource: parts.plates.clouds.createView()}
			],
			layout: parts.programs.plates
		})
	}
}

export class Scenery {
	readonly paper: Paper
	private readonly authored: Cove
	private readonly environment: Environment
	private readonly land: Land
	private readonly programs: Programs
	private readonly queue: GPUQueue
	// The air of this picture, and as it was when the sun's map was turned.
	private readonly live: ReturnType<typeof airOf>
	private readonly turned: ReturnType<typeof airOf>

	constructor(parts: SceneryParts) {
		this.authored = parts.cove
		this.environment = parts.environment
		this.land = parts.land
		this.paper = parts.paper
		this.programs = parts.programs
		this.queue = parts.engine.device.queue
		this.live = airOf(parts)
		this.turned = airOf(parts)
	}

	// Whether the authored shore is near enough to be drawn.
	get cove() {
		return this.land.cove
	}

	// The newest steps of everyone around, on wet ground and dry.
	get heels() {
		return this.environment.contacts
	}

	// Whether all that this picture needs of the land is here.
	step(x: number, z: number, journey: Journey) {
		return this.land.step(x, z, journey)
	}

	light(passes: Passes) {
		return this.land.props.light(passes, {cove: this.cove})
	}

	shade(pass: GPURenderPassEncoder, options: {readonly turned: boolean}) {
		if (options.turned) this.queue.writeBuffer(this.turned.buffer, 0, this.environment.words)
		pass.setBindGroup(1, this.turned.group)
		if (this.cove) this.authored.shade(pass, this.programs)
		this.land.shade(pass, this.programs)
	}

	echo(pass: GPURenderPassEncoder) {
		pass.setBindGroup(1, this.live.group)
		this.authored.echo(pass, this.programs)
		pass.setPipeline(this.programs.echoSky)
		pass.draw(3)
	}

	// The record of the picture. Whoever fights is drawn first: a body hides much and costs little to lay down, and nothing
	// behind it is then painted. Of a crowded place the first half finds out what the second half can leave out.
	draw(passes: Passes, page: Page, cast: CastRenderer) {
		const props = this.land.props
		this.queue.writeBuffer(this.live.buffer, 0, this.environment.words)
		props.cull(passes, page.depth)
		drawSheet(passes, page, 'scene', pass => {
			cast.draw(pass)
			this.solids(pass)
			if (!props.dense) this.rest(pass, cast)
		})
		if (!props.dense) return
		props.recall(passes)
		drawSheet(passes, page, 'late', pass => {
			pass.setBindGroup(1, this.live.group)
			pass.setPipeline(this.programs.solid)
			props.recalled(pass, 'solid')
			this.rest(pass, cast)
		})
	}

	private solids(pass: GPURenderPassEncoder) {
		pass.setBindGroup(1, this.live.group)
		if (this.cove) this.authored.solids(pass, this.programs)
		this.land.solids(pass, this.programs)
	}

	private rest(pass: GPURenderPassEncoder, cast: CastRenderer) {
		const programs = this.programs
		if (this.cove) this.authored.plants(pass, programs)
		this.land.growth(pass, programs)
		pass.setPipeline(programs.sky)
		pass.draw(3)
		if (this.cove) this.authored.lines(pass, programs)
		cast.reveal(pass)
		cast.lines(pass)
		pass.setBindGroup(1, this.live.group)
		this.haze(pass)
	}

	private haze(pass: GPURenderPassEncoder) {
		const cove = this.cove ? MIST.cove : 0
		pass.setPipeline(this.programs.mist)
		pass.draw(4, cove + MIST.land, 0, MIST.cove - cove)
		this.land.spray(pass, this.programs)
		pass.setPipeline(this.programs.droplets)
		// Of each wet step.
		pass.draw(4, 32 * this.heels.length)
	}

	stop() {
		this.land.stop()
	}
}

export const openScenery = Effect.fn('Signal.openScenery')(function* (engine: Engine, failed: () => void) {
	const device: GPUDevice = engine.device
	const shader = new Shader(
		device,
		'Signal landscape',
		Array.join([commonWgsl, STEP.wgsl, AIR.wgsl, numbers(KIND), lagoon, hills, sketchbook], '\n')
	)
	const loaded = yield* Effect.all(
		{
			asset: Effect.flatMap(loadParcel(parcel), readLagoon),
			book: Effect.flatMap(loadParcel(book), bytes => uploadBook(device, bytes)),
			clouds: Effect.map(loadParcel(stratus), plate => uploadClouds(device, plate)),
			groves: Effect.all(
				Array.map([groveParcel, sanctuary], url => Effect.flatMap(loadParcel(url), readGrove)),
				{concurrency: 'unbounded'}
			),
			print: buildPrint(engine, shader),
			programs: buildPrograms(engine, shader)
		},
		{concurrency: 'unbounded'}
	)
	const environment = new Environment()
	const vertices: Uint8Array = loaded.asset.terrain.vertices
	const scenery = new Scenery({
		cove: new Cove(device, loaded.asset),
		engine,
		environment,
		land: new Land(engine, loaded.programs, {
			country: loaded.asset.country,
			failed,
			// Its first rows are the ground.
			grid: Int16Array.from(new Int16Array(vertices.buffer, vertices.byteOffset, 51 * 51 * 10)),
			grove: uploadGrove(device, Array.flatten(loaded.groves))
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
			scenery.stop()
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
