import {Array, Effect, Option, pipe} from 'effect'

import {groupOf, layoutOf} from '#render/bindings.ts'
import {uploadImages} from '#render/brushwork.ts'
import {bufferOf} from '#render/buffers.ts'
import type {GlassPassInfo} from '#render/engine.ts'
import {Held} from '#render/meter.ts'
import {makeProgram, packed} from '#render/programs.ts'
import type {ProgramOptions} from '#render/programs.ts'
// What lies over the picture is drawn by brushes: one program, one buffer of its strokes, and a few numbers they share.
import {Shader} from '#render/shader.ts'

export type Brush = {
	readonly draw: (
		pass: GPURenderPassEncoder,
		strokes: {readonly count: number; readonly data: Float32Array<ArrayBuffer>; readonly lettering?: number},
		shared: Float32Array<ArrayBuffer>
	) => void
}

export const makeBrush = Effect.fnUntraced(function* (options: {
	readonly art?: OffscreenCanvas
	readonly code: string
	// Of one stroke.
	readonly corners: number
	readonly device: GPUDevice
	readonly glass: GlassPassInfo
	readonly name: string
	readonly onto: ProgramOptions['onto']
	// How many numbers each part of a stroke has, or of a corner.
	readonly parts: readonly number[]
	// Numbers of all strokes together, and those they share.
	readonly room: number
	readonly shared: number
	readonly step: GPUVertexStepMode
}) {
	const drawn = new Shader(options.device, options.name, options.code)
	const art = pipe(
		Option.fromUndefinedOr(options.art),
		Option.map(source => uploadImages(options.device, [source], {held: Held.Effect, premultipliedAlpha: true})),
		Option.toArray
	)
	const layout = layoutOf(
		options.device,
		Array.isReadonlyArrayEmpty(art) ? ['numbers'] : ['numbers', 'picture', 'sampler']
	)
	const shared = bufferOf(options.device, Held.Effect, GPUBufferUsage.UNIFORM, options.shared * 4)
	const strip = bufferOf(options.device, Held.Effect, GPUBufferUsage.VERTEX, options.room * 4)
	const bind = groupOf(options.device, layout, [
		shared,
		...Array.flatMap(art, sheet => [sheet, options.device.createSampler({magFilter: 'linear', minFilter: 'linear'})])
	])
	const row = packed(options.parts, options.step)
	const program = yield* makeProgram(
		{device: options.device, glass: options.glass, shader: drawn},
		{buffers: [row], fragment: 'ink', onto: options.onto, topology: 'triangle-strip', vertex: 'line'},
		[layout]
	)
	return {
		draw(pass, strokes, numbers) {
			if (strokes.count === 0) return
			options.device.queue.writeBuffer(shared, 0, numbers)
			options.device.queue.writeBuffer(strip, 0, strokes.data, 0, (strokes.count * row.arrayStride) / 4)
			pass.setPipeline(program)
			pass.setBindGroup(0, bind)
			pass.setVertexBuffer(0, strip)
			if (options.step === 'instance') {
				pass.draw(options.corners, strokes.count)
				// Repeat just the lettering with the next strip of vertices: colour over the complete silhouette.
				const first = strokes.lettering ?? strokes.count
				if (first < strokes.count) pass.draw(options.corners, strokes.count - first, options.corners, first)
			} else {
				pass.draw(strokes.count)
			}
		}
	} satisfies Brush
})
