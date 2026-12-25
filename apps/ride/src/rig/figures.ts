// Loads CC0 figure and motion binaries and provides shared skinning math and GPU geometry upload.
import {Array, Cause, Effect, MutableRef, Number, Option, Predicate, Schema} from 'effect'

import {HttpClientError, HttpClientRequest, HttpClientResponse} from 'effect/http'

import {fetchDecoded} from '@deslop/runtime/shared/fetch'

import {CLIPS} from './motion.ts'

import doormanBinUrl from '#figures/doorman.bin?url'
import heroBinUrl from '#figures/hero.bin?url'
import motionBinUrl from '#figures/motion.bin?url'
import type {LookAssets} from '#looks/shaders.ts'
import type {Mat4, Program, Stage} from '#looks/stage.ts'
import {clamp, lerp} from '#rules/math.ts'
import type {Vec3} from '#rules/math.ts'

const H = Math.SQRT1_2

export const DEPTH_FS = `#version 300 es
precision highp float;
void main(){}`

export class FigureLoadError extends Schema.TaggedError<FigureLoadError, {readonly brand: unique symbol}>()(
	'FigureLoadError',
	{
		cause: Schema.Union([Schema.declare(HttpClientError.isHttpClientError), Schema.declare(Cause.isTimeoutError)]),
		url: Schema.String
	}
) {}

export type FigureAssets = {
	readonly doormanBin: ArrayBuffer
	readonly heroBin: ArrayBuffer
	readonly motion: Int16Array<ArrayBuffer>
}

function fetchBytes(url: string) {
	return Effect.mapError(
		fetchDecoded(
			HttpClientRequest.get(url),
			response => Effect.flatMap(HttpClientResponse.filterStatusOk(response), ok => ok.arrayBuffer),
			'15 seconds'
		),
		cause => FigureLoadError.make({cause, url})
	)
}

export const loadFigures = Effect.map(
	Effect.all(
		{doormanBin: fetchBytes(doormanBinUrl), heroBin: fetchBytes(heroBinUrl), motionBin: fetchBytes(motionBinUrl)},
		{concurrency: 'unbounded'}
	),
	loaded =>
		({
			doormanBin: loaded.doormanBin,
			heroBin: loaded.heroBin,
			motion: new Int16Array(loaded.motionBin)
		}) satisfies FigureAssets
)

export type SkinnedMeshGpu = {
	readonly bodyIndices: number
	readonly ibo: WebGLBuffer
	readonly rawBytes: ArrayBuffer
	readonly size: number
	readonly totalIndices: number
	readonly vao: WebGLVertexArrayObject
	readonly vbo: WebGLBuffer
	readonly vertCount: number
}

export function at(arr: ArrayLike<number>, index: number, fallback = 0) {
	return arr[index] ?? fallback
}

export function nonZero(value: number, fallback = 1) {
	return value === 0 ? fallback : value
}

export function forRange(start: number, end: number, step: number, visit: (index: number) => void) {
	const cursor = MutableRef.make(start)
	while (MutableRef.get(cursor) < end) {
		const i = MutableRef.get(cursor)
		visit(i)
		MutableRef.set(cursor, i + step)
	}
}

export function fillFloat64(arr: Float64Array, value: number) {
	const dst = arr
	forRange(0, dst.length, 1, i => {
		dst[i] = value
	})
	return dst
}

export function normalizeQuatAt(arr: Float64Array, offset: number) {
	const dst = arr
	const x = at(dst, offset)
	const y = at(dst, Number.increment(offset))
	const z = at(dst, offset + 2)
	const w = at(dst, offset + 3, 1)
	const l = nonZero(Math.hypot(x, y, z, w))
	dst[offset] = x / l
	dst[Number.increment(offset)] = y / l
	dst[offset + 2] = z / l
	dst[offset + 3] = w / l
}

type AttribSpec = readonly [index: number, size: number, type: number, normalized: boolean, offset: number]

type MeshUploadSpec = {
	readonly attribs: readonly AttribSpec[]
	readonly hullOffset: number
	readonly label: string
	readonly sizeScale: number
	readonly stride: number
}

function buildDoubleVertices(buf: ArrayBuffer, vertCount: number, stride: number, hullOffset: number) {
	const two = new Uint8Array(vertCount * 2 * stride)
	if (stride === 28) {
		const src = new Uint8Array(buf, 16, vertCount * 28)
		two.set(src, 0)
		two.set(src, vertCount * 28)
	} else {
		forRange(0, vertCount * 2, 1, i => {
			two.set(new Uint8Array(buf, 16 + (i % vertCount) * 28, 28), i * stride)
		})
	}
	forRange(0, vertCount * 2, 1, i => {
		two[i * stride + hullOffset] = i >= vertCount ? 255 : 0
	})
	return two
}

function uploadSkinnedMesh(gl: WebGL2RenderingContext, buf: ArrayBuffer, spec: MeshUploadSpec) {
	const view = new DataView(buf)
	const n = view.getUint32(0, true)
	const ni = view.getUint32(4, true)
	const size = view.getFloat32(8, true) * spec.sizeScale
	const two = buildDoubleVertices(buf, n, spec.stride, spec.hullOffset)
	const i0 = new Uint32Array(buf, 16 + n * 28, ni)
	const indices = new Uint32Array(ni * 2)
	indices.set(i0)
	forRange(0, ni, 3, i => {
		indices[ni + i] = at(i0, i) + n
		indices[Number.increment(ni + i)] = at(i0, i + 2) + n
		indices[ni + i + 2] = at(i0, Number.increment(i)) + n
	})

	const vao = gl.createVertexArray()
	const vbo = gl.createBuffer()
	const ibo = gl.createBuffer()
	if (Predicate.isNull(vao) || Predicate.isNull(vbo) || Predicate.isNull(ibo)) {
		throw new RangeError(`Failed to create ${spec.label} VAO`)
	}

	gl.bindVertexArray(vao)
	gl.bindBuffer(gl.ARRAY_BUFFER, vbo)
	gl.bufferData(gl.ARRAY_BUFFER, two, gl.STATIC_DRAW)

	for (const attrib of spec.attribs) {
		gl.enableVertexAttribArray(attrib[0])
		gl.vertexAttribPointer(attrib[0], attrib[1], attrib[2], attrib[3], spec.stride, attrib[4])
	}

	gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ibo)
	gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, indices, gl.STATIC_DRAW)
	// oxlint-disable-next-line unicorn/no-null -- WebGL unbind requires null
	gl.bindVertexArray(null)
	return {
		bodyIndices: ni,
		ibo,
		rawBytes: buf,
		size,
		totalIndices: ni * 2,
		vao,
		vbo,
		vertCount: n
	} satisfies SkinnedMeshGpu
}

// Builds a single VAO holding front triangles [0..ni) and inside-out outline triangles [ni..2*ni).
export function uploadHeroGeometry(gl: WebGL2RenderingContext, buf: ArrayBuffer) {
	return uploadSkinnedMesh(gl, buf, {
		attribs: [
			[0, 3, gl.SHORT, true, 0],
			[1, 4, gl.SHORT, true, 0],
			[2, 3, gl.BYTE, true, 8],
			[3, 3, gl.BYTE, true, 12],
			[4, 4, gl.UNSIGNED_BYTE, true, 16],
			[5, 4, gl.UNSIGNED_BYTE, false, 20],
			[6, 4, gl.UNSIGNED_BYTE, true, 24],
			[7, 1, gl.UNSIGNED_BYTE, true, 28]
		],
		hullOffset: 28,
		label: 'hero',
		sizeScale: 1,
		stride: 32
	})
}

export function uploadDoormanGeometry(gl: WebGL2RenderingContext, buf: ArrayBuffer) {
	return uploadSkinnedMesh(gl, buf, {
		attribs: [
			[0, 3, gl.SHORT, true, 0],
			[1, 3, gl.BYTE, true, 8],
			[2, 1, gl.BYTE, true, 11],
			[3, 4, gl.UNSIGNED_BYTE, true, 12],
			[4, 4, gl.UNSIGNED_BYTE, false, 16],
			[5, 4, gl.UNSIGNED_BYTE, true, 20],
			[6, 1, gl.UNSIGNED_BYTE, true, 24]
		],
		hullOffset: 24,
		label: 'doorman',
		sizeScale: 32_767,
		stride: 28
	})
}

export function createRgba32fTexture(stage: Stage, width: number, height: number, texels: Float32Array<ArrayBuffer>) {
	return stage.createDataTexture(width, height, texels, {
		clamp: true,
		format: stage.gl.RGBA,
		internalFormat: stage.gl.RGBA32F,
		linear: false,
		type: stage.gl.FLOAT
	})
}

export function uploadRgba32fTexture(
	gl: WebGL2RenderingContext,
	tex: WebGLTexture,
	width: number,
	height: number,
	texels: Float32Array
) {
	gl.bindTexture(gl.TEXTURE_2D, tex)
	gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, width, height, gl.RGBA, gl.FLOAT, texels)
}

export function drawSkinnedColor(
	stage: Stage,
	program: Program,
	mesh: SkinnedMeshGpu,
	assets: LookAssets,
	boneTex: WebGLTexture,
	bindExtra: () => void
) {
	stage.gl.enable(stage.gl.CULL_FACE)
	stage.gl.cullFace(stage.gl.BACK)
	stage.gl.depthMask(true)
	stage.gl.depthFunc(stage.gl.LEQUAL)
	program.use()
	assets.bindCommon(program, stage)
	program.uTex('uBones', 6, boneTex)
	program.u1f('uSize', mesh.size)
	bindExtra()
	stage.gl.bindVertexArray(mesh.vao)
	stage.gl.drawElements(stage.gl.TRIANGLES, mesh.totalIndices, stage.gl.UNSIGNED_INT, 0)
	stage.gl.disable(stage.gl.CULL_FACE)
}

export function drawSkinnedShadow(
	stage: Stage,
	program: Program,
	mesh: SkinnedMeshGpu,
	boneTex: WebGLTexture,
	lightViewProj: Mat4,
	options: {readonly bindExtra?: () => void} = {}
) {
	program.use()
	program.uMat4('uViewProj', lightViewProj)
	program.uTex('uBones', 6, boneTex)
	program.u1f('uSize', mesh.size)
	if (Predicate.isNotUndefined(options.bindExtra)) options.bindExtra()
	stage.gl.bindVertexArray(mesh.vao)
	stage.gl.drawElements(stage.gl.TRIANGLES, mesh.bodyIndices, stage.gl.UNSIGNED_INT, 0)
}

export type CoreRestSpec = {
	readonly ankle: number
	readonly ankleZ: number
	readonly chest: Vec3
	readonly fore: number
	readonly hand: number
	readonly head: Vec3
	readonly hipX: number
	readonly hipY: number
	readonly hips: Vec3
	readonly kneeY: number
	readonly neck: Vec3
	readonly spine: Vec3
	readonly sw: number
	readonly sy: number
	readonly sz: number
	readonly toe: number
	readonly up: number
}

export function buildCoreRest(spec: CoreRestSpec): readonly Vec3[] {
	const armL: Vec3 = [spec.sw, spec.sy, spec.sz]
	const foreL: Vec3 = [armL[0] + spec.up * H, armL[1] - spec.up * H, spec.sz]
	const handL: Vec3 = [armL[0] + (spec.up + spec.fore) * H, armL[1] - (spec.up + spec.fore) * H, spec.sz]
	const armR: Vec3 = [-spec.sw, spec.sy, spec.sz]
	const foreR: Vec3 = [armR[0] - spec.up * H, armR[1] - spec.up * H, spec.sz]
	const handR: Vec3 = [armR[0] - (spec.up + spec.fore) * H, armR[1] - (spec.up + spec.fore) * H, spec.sz]
	return [
		spec.hips,
		spec.spine,
		spec.chest,
		spec.neck,
		spec.head,
		[spec.sw * 0.2, spec.sy, spec.sz],
		armL,
		foreL,
		handL,
		[-spec.sw * 0.2, spec.sy, spec.sz],
		armR,
		foreR,
		handR,
		[spec.hipX, spec.hipY, 0],
		[spec.hipX, spec.kneeY, 0],
		[spec.hipX, spec.ankle, spec.ankleZ],
		[spec.hipX, spec.ankle * 0.35, spec.toe],
		[-spec.hipX, spec.hipY, 0],
		[-spec.hipX, spec.kneeY, 0],
		[-spec.hipX, spec.ankle, spec.ankleZ],
		[-spec.hipX, spec.ankle * 0.35, spec.toe],
		[handL[0] + 0.09 * spec.hand * H, handL[1] - 0.09 * spec.hand * H, handL[2]],
		[handL[0] + 0.135 * spec.hand * H, handL[1] - 0.135 * spec.hand * H, handL[2]]
	]
}

export const CORE_BONES = 21
export const SAMPLE_WIDTH = CORE_BONES * 4 + 4

function writeQuat(out: Float64Array, i: number, x: number, y: number, z: number, w: number) {
	const dst = out
	dst[i] = x
	dst[Number.increment(i)] = y
	dst[i + 2] = z
	dst[i + 3] = w
}

export function mulq(
	out: Float64Array,
	i: number,
	a: Float64Array | readonly number[],
	j: number,
	b: Float64Array | readonly number[],
	k: number
) {
	const ax = at(a, j)
	const ay = at(a, Number.increment(j))
	const az = at(a, j + 2)
	const aw = at(a, j + 3, 1)
	const bx = at(b, k)
	const by = at(b, Number.increment(k))
	const bz = at(b, k + 2)
	const bw = at(b, k + 3, 1)
	writeQuat(
		out,
		i,
		aw * bx + ax * bw + ay * bz - az * by,
		aw * by - ax * bz + ay * bw + az * bx,
		aw * bz + ax * by - ay * bx + az * bw,
		aw * bw - ax * bx - ay * by - az * bz
	)
}

export function turnVec(out: [number, number, number], q: Float64Array, j: number, x: number, y: number, z: number) {
	const dst = out
	const a = at(q, j)
	const b = at(q, Number.increment(j))
	const c = at(q, j + 2)
	const w = at(q, j + 3, 1)
	const u = 2 * (b * z - c * y)
	const v = 2 * (c * x - a * z)
	const t = 2 * (a * y - b * x)
	dst[0] = x + w * u + b * t - c * v
	dst[1] = y + w * v + c * u - a * t
	dst[2] = z + w * t + a * v - b * u
	return dst
}

export function rotVec(q: Float64Array, j: number, x: number, y: number, z: number): Vec3 {
	return turnVec([0, 0, 0], q, j, x, y, z)
}

export function arcQuat(out: Float64Array, from: Vec3, to: Vec3) {
	const la = nonZero(Math.hypot(from[0], from[1], from[2]))
	const lb = nonZero(Math.hypot(to[0], to[1], to[2]))
	const ux = from[0] / la
	const uy = from[1] / la
	const uz = from[2] / la
	const vx = to[0] / lb
	const vy = to[1] / lb
	const vz = to[2] / lb
	const w = Number.increment(ux * vx + uy * vy + uz * vz)
	if (w < 1e-5) {
		writeQuat(out, 0, 1, 0, 0, 0)
		return out
	}
	const qx = uy * vz - uz * vy
	const qy = uz * vx - ux * vz
	const qz = ux * vy - uy * vx
	const l = nonZero(Math.hypot(qx, qy, qz, w))
	writeQuat(out, 0, qx / l, qy / l, qz / l, w / l)
	return out
}

export function eulerQuat(out: Float64Array, i: number, x: number, y: number, z: number) {
	const a = Math.sin(x / 2)
	const b = Math.cos(x / 2)
	const c = Math.sin(y / 2)
	const d = Math.cos(y / 2)
	const e = Math.sin(z / 2)
	const f = Math.cos(z / 2)
	writeQuat(out, i, a * d * f + b * c * e, b * c * f - a * d * e, b * d * e + a * c * f, b * d * f - a * c * e)
	return out
}

export function basisQuat(out: Float64Array, i: number, X: Vec3, Y: Vec3, Z: Vec3) {
	const t = X[0] + Y[1] + Z[2]
	if (t > 0) {
		const s = Math.sqrt(Number.increment(t)) * 2
		writeQuat(out, i, (Y[2] - Z[1]) / s, (Z[0] - X[2]) / s, (X[1] - Y[0]) / s, s / 4)
		return
	}
	if (X[0] > Y[1] && X[0] > Z[2]) {
		const s = Math.sqrt(Number.increment(X[0]) - Y[1] - Z[2]) * 2
		writeQuat(out, i, s / 4, (Y[0] + X[1]) / s, (Z[0] + X[2]) / s, (Y[2] - Z[1]) / s)
		return
	}
	if (Y[1] > Z[2]) {
		const s = Math.sqrt(Number.increment(Y[1]) - X[0] - Z[2]) * 2
		writeQuat(out, i, (Y[0] + X[1]) / s, s / 4, (Z[1] + Y[2]) / s, (Z[0] - X[2]) / s)
		return
	}
	const s = Math.sqrt(Number.increment(Z[2]) - X[0] - Y[1]) * 2
	writeQuat(out, i, (Z[0] + X[2]) / s, (Z[1] + Y[2]) / s, s / 4, (X[1] - Y[0]) / s)
}

export function sampleClip(
	motion: Int16Array,
	out: Float64Array,
	clipName: string,
	t: number,
	options: {readonly loop: boolean; readonly weight: number}
) {
	const c = CLIPS[clipName]
	if (Predicate.isUndefined(c)) return
	const dst = out
	const n = Number.decrement(c[1])
	const f = options.loop ? (Number.increment((t / c[2]) % 1) % 1) * n : clamp(t / c[2]) * n
	const i = Number.min(Math.floor(f), Number.decrement(n))
	const u = f - i
	const a = c[0] + i * SAMPLE_WIDTH
	const b = a + SAMPLE_WIDTH
	const k = options.weight / 8000
	forRange(0, 3, 1, j => {
		dst[j] = at(dst, j) + lerp(at(motion, a + j), at(motion, b + j), u) * k
	})
	forRange(4, SAMPLE_WIDTH, 4, j => {
		const x = lerp(at(motion, a + j), at(motion, b + j), u)
		const y = lerp(at(motion, Number.increment(a + j)), at(motion, Number.increment(b + j)), u)
		const z = lerp(at(motion, a + j + 2), at(motion, b + j + 2), u)
		const q = lerp(at(motion, a + j + 3), at(motion, b + j + 3), u)
		const s =
			(x * at(dst, j) + y * at(dst, Number.increment(j)) + z * at(dst, j + 2) + q * at(dst, j + 3) < 0
				? -options.weight
				: options.weight) / 32_000
		dst[j] = at(dst, j) + x * s
		dst[Number.increment(j)] = at(dst, Number.increment(j)) + y * s
		dst[j + 2] = at(dst, j + 2) + z * s
		dst[j + 3] = at(dst, j + 3) + q * s
	})
}

export type EaseMode = typeof EaseMode.Type
export const EaseMode = Schema.Literals(['i', 'o', 's'])

export type StepKey = readonly [number, number] | readonly [number, number, EaseMode]
export type Step3Key = readonly [number, number, number, number]
export type StepNKey = readonly (number | EaseMode)[]

function findStepIndex(length: number, x: number, keyAt: (index: number) => number) {
	const cursor = MutableRef.make(0)
	while (MutableRef.get(cursor) < length - 2 && x > keyAt(Number.increment(MutableRef.get(cursor)))) {
		MutableRef.set(cursor, Number.increment(MutableRef.get(cursor)))
	}
	return MutableRef.get(cursor)
}

function easeUnit(u: number, mode: Option.Option<EaseMode>, power: number) {
	if (Option.contains(mode, 'o')) return 1 - (1 - u) ** power
	if (Option.contains(mode, 'i')) return u ** power
	if (Option.contains(mode, 's')) return u * u * (3 - 2 * u)
	return u
}

export function evalSteps(keys: readonly StepKey[], x: number) {
	const i = findStepIndex(keys.length, x, idx => keys[idx]?.[0] ?? 1)
	const a = keys[i] ?? [0, 0]
	const b = keys[Number.increment(i)] ?? a
	return lerp(a[1], b[1], easeUnit(clamp((x - a[0]) / nonZero(b[0] - a[0])), Option.fromUndefinedOr(b[2]), 2.2))
}

export function evalSteps3(keys: readonly Step3Key[], x: number): Vec3 {
	const i = findStepIndex(keys.length, x, idx => keys[idx]?.[0] ?? 1)
	const a = keys[i] ?? [0, 0, 0, 0]
	const b = keys[Number.increment(i)] ?? a
	const u = clamp((x - a[0]) / nonZero(b[0] - a[0]))
	const e = u * u * (3 - 2 * u)
	return [lerp(a[1], b[1], e), lerp(a[2], b[2], e), lerp(a[3], b[3], e)]
}

function asNum(value: Option.Option<number | EaseMode>, fallback = 0) {
	return Option.match(value, {onNone: () => fallback, onSome: v => (Predicate.isNumber(v) ? v : fallback)})
}

function easeStepN(u: number, mode: Option.Option<number | EaseMode>) {
	if (Option.contains(mode, 'o')) return 1 - (1 - u) ** 2.4
	if (Option.contains(mode, 'i')) return u * u
	return u * u * (3 - 2 * u)
}

export function evalStepsN(keys: readonly StepNKey[], x: number, n: number) {
	const i = findStepIndex(keys.length, x, idx => asNum(Option.fromUndefinedOr(keys[idx]?.[0]), 1))
	const a = keys[i] ?? []
	const b = keys[Number.increment(i)] ?? a
	const a0 = asNum(Option.fromUndefinedOr(a[0]))
	const b0 = asNum(Option.fromUndefinedOr(b[0]), a0)
	const u = easeStepN(clamp((x - a0) / nonZero(b0 - a0)), Option.fromUndefinedOr(b[Number.increment(n)]))
	return Array.makeBy(n, j =>
		lerp(
			asNum(Option.fromUndefinedOr(a[Number.increment(j)])),
			asNum(Option.fromUndefinedOr(b[Number.increment(j)])),
			u
		)
	)
}
