// What the graphics device holds and what each picture asks of it. Counted at the device itself, so no asset, upload
// or draw can be forgotten: whoever makes a resource only names what it is for in its label.
import {Array, MutableRef, Number, Predicate, Record, String, Tuple} from 'effect'

import {f64, forRange, larger} from '#rules/math.ts'
import {Step} from '#stage/steps.ts'

// Of one texel. Everything else here has four bytes.
const TEXEL: Readonly<Record<string, number>> = {'astc-4x4-unorm': 1, depth16unorm: 2, r8unorm: 1, rg8unorm: 2}
// Labels of resources. One without any is a uniform or a clock.
export const Held = {
	Atlas: 'atlases',
	Effect: 'effects',
	Figure: 'figures',
	Prop: 'props',
	Shadow: 'shadows',
	Sheet: 'sheets',
	Target: 'targets',
	Terrain: 'terrain'
} as const

export const Count = {
	ActorsCulled: 0,
	ActorsDrawn: 1,
	CrownsDrawn: 2,
	Draws: 3,
	GrassCulled: 4,
	GrassDrawn: 5,
	Instances: 6,
	PropCandidates: 7,
	TilesCulled: 8,
	TilesDrawn: 9,
	TilesEvicted: 10,
	TilesGenerated: 11,
	TilesReused: 12,
	UploadBytes: 13,
	Vertices: 14
} as const
const COUNTS = Array.map(Record.keys(Count), name => String.toLowerCase(String.replaceAll(name, /\B(?=[A-Z])/gu, '.')))
// Rare work: a window tells all of it, not its mean.
const RARE: readonly number[] = [Count.TilesEvicted, Count.TilesGenerated, Count.TilesReused]
const NOTHING = new Float64Array(COUNTS.length)

export type Texels = {
	readonly format: GPUTextureFormat
	readonly height: number
	readonly mipLevelCount: number
	readonly sampleCount: number
	readonly width: number
}

export function textureBytes(texture: Texels) {
	const block = String.startsWith(texture.format, 'astc') ? 4 : 1
	function side(size: number, level: number) {
		return Math.ceil(larger(1, Math.floor(size / 2 ** level)) / block) * block
	}
	return Number.sumAll(
		Array.makeBy(
			texture.mipLevelCount,
			level =>
				side(texture.width, level) * side(texture.height, level) * texture.sampleCount * (TEXEL[texture.format] ?? 4)
		)
	)
}

// Who times the steps of a picture.
export type Timer = {readonly mark: (step: number) => void; readonly spent: (step: number, ms: number) => void}

// The calls of a device that make or fill something.
export type Metered = {
	createBuffer: GPUDevice['createBuffer']
	createTexture: GPUDevice['createTexture']
	readonly queue: {
		copyExternalImageToTexture: GPUQueue['copyExternalImageToTexture']
		writeBuffer: GPUQueue['writeBuffer']
		writeTexture: GPUQueue['writeTexture']
	}
}

export class Meter {
	readonly held: Record<string, number> = {...Record.fromIterableWith(Record.values(Held), name => [name, 0]), other: 0}
	private tiles = {live: 0, spare: 0}
	buffers = 0
	textures = 0
	private readonly device: Metered
	private readonly watch: Timer
	private readonly now = new Float64Array(COUNTS.length)
	private readonly last = new Float64Array(COUNTS.length)
	private readonly sums = new Float64Array(COUNTS.length)
	private readonly peaks = new Float64Array(COUNTS.length)
	private pictures = 0

	constructor(device: Metered, watch: Timer) {
		this.device = device
		this.watch = watch
		this.countResources()
		this.countUploads()
	}

	private countResources() {
		const makeBuffer = this.device.createBuffer.bind(this.device)
		const makeTexture = this.device.createTexture.bind(this.device)
		this.device.createBuffer = descriptor => {
			const made = makeBuffer(descriptor)
			this.buffers += made.size
			if (descriptor.mappedAtCreation === true) this.add(Count.UploadBytes, made.size)
			made.destroy = this.hold(made, made.size, () => {
				this.buffers -= made.size
			})
			return made
		}
		this.device.createTexture = descriptor => {
			const made = makeTexture(descriptor)
			const bytes = textureBytes(made)
			this.textures += bytes
			made.destroy = this.hold(made, bytes, () => {
				this.textures -= bytes
			})
			return made
		}
	}

	private countUploads() {
		const writeBuffer = this.device.queue.writeBuffer.bind(this.device.queue)
		const writeTexture = this.device.queue.writeTexture.bind(this.device.queue)
		this.device.queue.writeBuffer = (buffer, offset, source, from, size) => {
			// Both are in elements of the array.
			const unit =
				Predicate.hasProperty(source, 'BYTES_PER_ELEMENT') && Predicate.isNumber(source.BYTES_PER_ELEMENT)
					? source.BYTES_PER_ELEMENT
					: 1
			this.uploads(Predicate.isUndefined(size) ? source.byteLength - (from ?? 0) * unit : size * unit, () => {
				writeBuffer(buffer, offset, source, from, size)
			})
		}
		this.device.queue.writeTexture = (destination, source, layout, size) => {
			this.uploads(source.byteLength, () => {
				writeTexture(destination, source, layout, Predicate.isIterable(size) ? Array.fromIterable(size) : size)
			})
		}
		const copyImage = this.device.queue.copyExternalImageToTexture.bind(this.device.queue)
		this.device.queue.copyExternalImageToTexture = (source, destination, size) => {
			const [width = 1, height = 1] = Predicate.isIterable(size) ? size : [size.width, size.height]
			this.uploads(
				textureBytes({format: destination.texture.format, height, mipLevelCount: 1, sampleCount: 1, width}),
				() => {
					copyImage(source, destination, [width, height])
				}
			)
		}
	}

	// Its bytes are given back once, however often it is destroyed.
	private hold(made: GPUBuffer | GPUTexture, bytes: number, gone: () => void) {
		const name = Record.has(this.held, made.label) ? made.label : 'other'
		this.held[name] = (this.held[name] ?? 0) + bytes
		const destroy = made.destroy.bind(made)
		const kept = MutableRef.make(true)
		return () => {
			if (!MutableRef.getAndSet(kept, false)) return
			this.held[name] = (this.held[name] ?? 0) - bytes
			gone()
			destroy()
		}
	}

	private uploads(bytes: number, write: () => void) {
		const at = performance.now()
		write()
		this.watch.spent(Step.Upload, performance.now() - at)
		this.add(Count.UploadBytes, bytes)
	}

	// A render pass that counts what is drawn in it.
	pass(encoder: GPUCommandEncoder, descriptor: GPURenderPassDescriptor) {
		const pass = encoder.beginRenderPass(descriptor)
		const draw = pass.draw.bind(pass)
		pass.draw = (corners, instances = 1, corner = 0, first = 0) => {
			this.draws(corners, instances)
			draw(corners, instances, corner, first)
		}
		const drawIndexed = pass.drawIndexed.bind(pass)
		pass.drawIndexed = (corners, instances = 1, corner = 0, base = 0, first = 0) => {
			this.draws(corners, instances)
			drawIndexed(corners, instances, corner, base, first)
		}
		// Indirect counts stay on the GPU. Report their draws and input candidates,
		// not a guessed vertex or survivor count.
		const indexed = pass.drawIndexedIndirect.bind(pass)
		pass.drawIndexedIndirect = (args, offset) => {
			this.add(Count.Draws, 1)
			indexed(args, offset)
		}
		const indirect = pass.drawIndirect.bind(pass)
		pass.drawIndirect = (args, offset) => {
			this.add(Count.Draws, 1)
			indirect(args, offset)
		}
		return pass
	}

	private draws(corners: number, instances: number) {
		this.add(Count.Draws, 1)
		this.add(Count.Instances, instances)
		this.add(Count.Vertices, corners * instances)
	}

	add(count: number, by: number) {
		this.now[count] = f64(this.now, count) + by
	}

	// Tiles of land that are in reach, and buffers waiting for the next one.
	keeps(tiles: {readonly live: number; readonly spare: number}) {
		this.tiles = tiles
	}

	// What passed since the last mark was this step.
	mark(step: number) {
		this.watch.mark(step)
	}

	// The picture is drawn. What is counted from now on belongs to the next one.
	picture() {
		this.last.set(this.now)
		this.now.set(NOTHING)
		this.pictures += 1
		forRange(0, COUNTS.length, i => {
			this.sums[i] = f64(this.sums, i) + f64(this.last, i)
			this.peaks[i] = larger(f64(this.peaks, i), f64(this.last, i))
		})
	}

	get counts() {
		return Record.fromEntries(Array.map(COUNTS, (name, i) => Tuple.make(name, f64(this.last, i))))
	}

	get memory() {
		return Record.mapEntries(this.held, (bytes, name) => [`memory.${name}`, Number.round(bytes / 1e6, 2)])
	}

	// Of the pictures since the last window ended.
	told(window: {readonly ends: boolean}) {
		const n = larger(1, this.pictures)
		const told = Record.fromEntries(
			Array.flatMap(COUNTS, (name, i) =>
				Array.contains(RARE, i)
					? [Tuple.make(name, f64(this.sums, i))]
					: [
							Tuple.make(`${name}.max`, f64(this.peaks, i)),
							Tuple.make(`${name}.mean`, Number.round(f64(this.sums, i) / n, 1))
						]
			)
		)
		if (window.ends) {
			this.pictures = 0
			this.sums.set(NOTHING)
			this.peaks.set(NOTHING)
		}
		return {...told, ...this.memory, 'tiles.live': this.tiles.live, 'tiles.spare': this.tiles.spare}
	}
}
