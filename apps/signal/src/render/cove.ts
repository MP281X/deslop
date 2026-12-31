import type {Effect} from 'effect'

// The authored shore in the middle of the land: its rock and deck, the plants on them, the pool with its fish, the falls,
// and the pen strokes along its edges.
import {bufferOf} from './buffers.ts'
import {Held} from './meter.ts'
import type {Programs} from './programs.ts'
import {ridges} from './ridges.ts'

import type {readLagoon} from '#rules/lagoon.ts'

export type Asset = Effect.Success<ReturnType<typeof readLagoon>>
type Mesh = {readonly count: number; readonly indices: GPUBuffer; readonly vertices: GPUBuffer}

function draw(pass: GPURenderPassEncoder, program: GPURenderPipeline, mesh: Mesh, count = mesh.count) {
	pass.setPipeline(program)
	pass.setVertexBuffer(0, mesh.vertices)
	pass.setIndexBuffer(mesh.indices, 'uint16')
	pass.drawIndexed(count)
}

export class Cove {
	private readonly cards: Mesh
	private readonly edges: GPUBuffer
	private readonly falls: Mesh
	private readonly rock: Mesh
	// Corners of the rock mesh that are the floor of the pool.
	private readonly shore: number

	constructor(device: GPUDevice, asset: Asset) {
		function upload(part: Asset['terrain']) {
			return {
				count: part.count,
				indices: bufferOf(device, Held.Terrain, GPUBufferUsage.INDEX, part.indices),
				vertices: bufferOf(device, Held.Terrain, GPUBufferUsage.VERTEX, part.vertices)
			} satisfies Mesh
		}
		this.cards = upload(asset.foliage)
		this.edges = bufferOf(device, Held.Terrain, GPUBufferUsage.VERTEX, ridges(asset.terrain, asset.ridges))
		this.falls = upload(asset.falls)
		this.rock = upload(asset.terrain)
		this.shore = asset.shore
	}

	shade(pass: GPURenderPassEncoder, programs: Programs) {
		draw(pass, programs.cardShade, this.rock)
		draw(pass, programs.cardShade, this.cards)
	}

	// Upside down, in the pool.
	echo(pass: GPURenderPassEncoder, programs: Programs) {
		draw(pass, programs.echoSeed, this.rock)
		draw(pass, programs.echo, this.rock)
		draw(pass, programs.echo, this.cards)
		draw(pass, programs.echo, this.falls)
	}

	solids(pass: GPURenderPassEncoder, programs: Programs) {
		draw(pass, programs.rockSeed, this.rock)
		draw(pass, programs.poolSeed, this.rock, this.shore)
		// The plants hide much of the rock, and nothing behind them is then painted.
		draw(pass, programs.card, this.cards)
		draw(pass, programs.rock, this.rock)
		draw(pass, programs.pool, this.rock, this.shore)
		draw(pass, programs.falls, this.falls)
	}

	lines(pass: GPURenderPassEncoder, programs: Programs) {
		pass.setPipeline(programs.ridge)
		pass.setVertexBuffer(0, this.edges)
		pass.draw(4, this.edges.size / 32)
	}
}
