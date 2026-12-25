// Minimal WebGL2 layer: programs, VAOs, dynamic buffers, shadow and half-float FBOs, and zero-allocation 4x4 matrices.
import {Array, Function, MutableHashMap, Number, Option, Predicate, Schema} from 'effect'

export type Mat4 = Float32Array<ArrayBuffer>

export type OrthoBounds = {
	readonly bottom: number
	readonly far: number
	readonly left: number
	readonly near: number
	readonly right: number
	readonly top: number
}

export type LookAtView = {
	readonly aimX: number
	readonly aimY: number
	readonly aimZ: number
	readonly x: number
	readonly y: number
	readonly z: number
}

export type TextureSamplingOptions = {
	readonly aniso?: number
	readonly clamp?: boolean
	readonly linear?: boolean
	readonly mipmap?: boolean
}

export type DataTextureOptions = TextureSamplingOptions & {
	readonly format: number
	readonly internalFormat: number
	readonly type: number
}

const zeroMat = new Float32Array(16)
const matScratch = new Float32Array(16)

function cell(m: Mat4, index: number) {
	return m[index] ?? 0
}

function mulColumn(a: Mat4, b: Mat4, offset: number) {
	const b0 = cell(b, offset)
	const b1 = cell(b, Number.increment(offset))
	const b2 = cell(b, offset + 2)
	const b3 = cell(b, offset + 3)
	matScratch[offset] = b0 * cell(a, 0) + b1 * cell(a, 4) + b2 * cell(a, 8) + b3 * cell(a, 12)
	matScratch[Number.increment(offset)] = b0 * cell(a, 1) + b1 * cell(a, 5) + b2 * cell(a, 9) + b3 * cell(a, 13)
	matScratch[offset + 2] = b0 * cell(a, 2) + b1 * cell(a, 6) + b2 * cell(a, 10) + b3 * cell(a, 14)
	matScratch[offset + 3] = b0 * cell(a, 3) + b1 * cell(a, 7) + b2 * cell(a, 11) + b3 * cell(a, 15)
}

export function mat4(): Mat4 {
	const m = new Float32Array(16)
	m[0] = 1
	m[5] = 1
	m[10] = 1
	m[15] = 1
	return m
}

export function mat4Perspective(out: Mat4, fovDeg: number, aspect: number, near: number, far: number): Mat4 {
	const f = 1 / Math.tan((fovDeg * Math.PI) / 360)
	const nf = 1 / (near - far)
	matScratch.set(zeroMat)
	matScratch[0] = f / aspect
	matScratch[5] = f
	matScratch[10] = (far + near) * nf
	matScratch[11] = -1
	matScratch[14] = 2 * far * near * nf
	out.set(matScratch)
	return out
}

export function mat4Ortho(out: Mat4, bounds: OrthoBounds): Mat4 {
	const lr = 1 / (bounds.left - bounds.right)
	const bt = 1 / (bounds.bottom - bounds.top)
	const nf = 1 / (bounds.near - bounds.far)
	matScratch.set(zeroMat)
	matScratch[0] = -2 * lr
	matScratch[5] = -2 * bt
	matScratch[10] = 2 * nf
	matScratch[12] = (bounds.left + bounds.right) * lr
	matScratch[13] = (bounds.top + bounds.bottom) * bt
	matScratch[14] = (bounds.far + bounds.near) * nf
	matScratch[15] = 1
	out.set(matScratch)
	return out
}

export function mat4LookAt(out: Mat4, view: LookAtView, up: readonly [number, number, number]): Mat4 {
	const zdx = view.x - view.aimX
	const zdy = view.y - view.aimY
	const zdz = view.z - view.aimZ
	const zlRaw = Math.hypot(zdx, zdy, zdz)
	const zl = zlRaw === 0 ? 1 : zlRaw
	const zx = zdx / zl
	const zy = zdy / zl
	const zz = zdz / zl
	const xdx = up[1] * zz - up[2] * zy
	const xdy = up[2] * zx - up[0] * zz
	const xdz = up[0] * zy - up[1] * zx
	const xlRaw = Math.hypot(xdx, xdy, xdz)
	const xl = xlRaw === 0 ? 1 : xlRaw
	const xx = xdx / xl
	const xy = xdy / xl
	const xz = xdz / xl
	const yx = zy * xz - zz * xy
	const yy = zz * xx - zx * xz
	const yz = zx * xy - zy * xx
	matScratch[0] = xx
	matScratch[1] = yx
	matScratch[2] = zx
	matScratch[3] = 0
	matScratch[4] = xy
	matScratch[5] = yy
	matScratch[6] = zy
	matScratch[7] = 0
	matScratch[8] = xz
	matScratch[9] = yz
	matScratch[10] = zz
	matScratch[11] = 0
	matScratch[12] = -(xx * view.x + xy * view.y + xz * view.z)
	matScratch[13] = -(yx * view.x + yy * view.y + yz * view.z)
	matScratch[14] = -(zx * view.x + zy * view.y + zz * view.z)
	matScratch[15] = 1
	out.set(matScratch)
	return out
}

export function mat4Mul(out: Mat4, a: Mat4, b: Mat4): Mat4 {
	mulColumn(a, b, 0)
	mulColumn(a, b, 4)
	mulColumn(a, b, 8)
	mulColumn(a, b, 12)
	out.set(matScratch)
	return out
}

export function mat4Invert(out: Mat4, a: Mat4): Mat4 {
	const a00 = cell(a, 0)
	const a01 = cell(a, 1)
	const a02 = cell(a, 2)
	const a03 = cell(a, 3)
	const a10 = cell(a, 4)
	const a11 = cell(a, 5)
	const a12 = cell(a, 6)
	const a13 = cell(a, 7)
	const a20 = cell(a, 8)
	const a21 = cell(a, 9)
	const a22 = cell(a, 10)
	const a23 = cell(a, 11)
	const a30 = cell(a, 12)
	const a31 = cell(a, 13)
	const a32 = cell(a, 14)
	const a33 = cell(a, 15)
	const b00 = a00 * a11 - a01 * a10
	const b01 = a00 * a12 - a02 * a10
	const b02 = a00 * a13 - a03 * a10
	const b03 = a01 * a12 - a02 * a11
	const b04 = a01 * a13 - a03 * a11
	const b05 = a02 * a13 - a03 * a12
	const b06 = a20 * a31 - a21 * a30
	const b07 = a20 * a32 - a22 * a30
	const b08 = a20 * a33 - a23 * a30
	const b09 = a21 * a32 - a22 * a31
	const b10 = a21 * a33 - a23 * a31
	const b11 = a22 * a33 - a23 * a32
	const det = b00 * b11 - b01 * b10 + b02 * b09 + b03 * b08 - b04 * b07 + b05 * b06
	if (Math.abs(det) < 1e-12) return out
	const inv = 1 / det
	matScratch[0] = (a11 * b11 - a12 * b10 + a13 * b09) * inv
	matScratch[1] = (a02 * b10 - a01 * b11 - a03 * b09) * inv
	matScratch[2] = (a31 * b05 - a32 * b04 + a33 * b03) * inv
	matScratch[3] = (a22 * b04 - a21 * b05 - a23 * b03) * inv
	matScratch[4] = (a12 * b08 - a10 * b11 - a13 * b07) * inv
	matScratch[5] = (a00 * b11 - a02 * b08 + a03 * b07) * inv
	matScratch[6] = (a32 * b02 - a30 * b05 - a33 * b01) * inv
	matScratch[7] = (a20 * b05 - a22 * b02 + a23 * b01) * inv
	matScratch[8] = (a10 * b10 - a11 * b08 + a13 * b06) * inv
	matScratch[9] = (a01 * b08 - a00 * b10 - a03 * b06) * inv
	matScratch[10] = (a30 * b04 - a31 * b02 + a33 * b00) * inv
	matScratch[11] = (a21 * b02 - a20 * b04 - a23 * b00) * inv
	matScratch[12] = (a11 * b07 - a10 * b09 - a12 * b06) * inv
	matScratch[13] = (a00 * b09 - a01 * b07 + a02 * b06) * inv
	matScratch[14] = (a31 * b01 - a30 * b03 - a32 * b00) * inv
	matScratch[15] = (a20 * b03 - a21 * b01 + a22 * b00) * inv
	out.set(matScratch)
	return out
}

function startShader(gl: WebGL2RenderingContext, program: WebGLProgram, type: number, source: string) {
	const shader = gl.createShader(type)
	if (Predicate.isNull(shader)) throw new RangeError('Shader creation failed')
	gl.shaderSource(shader, source)
	gl.compileShader(shader)
	gl.attachShader(program, shader)
	return shader
}

// A sheet of colour, or one of height and shine.
const Layers = Schema.Literals(['colour', 'relief'])

// All programs are started at once and asked only when they are first used: so the card builds them side by side.
export class Program {
	readonly gl: WebGL2RenderingContext
	readonly handle: WebGLProgram
	private readonly label: string
	private readonly shaders: readonly WebGLShader[]
	private readonly uniforms = MutableHashMap.empty<string, Option.Option<WebGLUniformLocation>>()
	private readonly onReady: (program: WebGLProgram) => void
	private isReady = false

	constructor(
		gl: WebGL2RenderingContext,
		vertexSource: string,
		fragmentSource: string,
		label: string,
		onReady: (program: WebGLProgram) => void = Function.constVoid
	) {
		this.gl = gl
		this.label = label
		this.onReady = onReady
		this.handle = gl.createProgram()
		this.shaders = [
			startShader(gl, this.handle, gl.VERTEX_SHADER, vertexSource),
			startShader(gl, this.handle, gl.FRAGMENT_SHADER, fragmentSource)
		]
		gl.linkProgram(this.handle)
	}

	private settle() {
		this.isReady = true
		if (this.gl.getProgramParameter(this.handle, this.gl.LINK_STATUS) !== true) {
			const logs = Array.map(this.shaders, shader => this.gl.getShaderInfoLog(shader) ?? '')
			throw new RangeError(
				`Shader ${this.label}: ${this.gl.getProgramInfoLog(this.handle) ?? ''} ${Array.join(logs, ' ')}`
			)
		}
		for (const shader of this.shaders) this.gl.deleteShader(shader)
		this.onReady(this.handle)
	}

	use() {
		if (!this.isReady) this.settle()
		this.gl.useProgram(this.handle)
	}

	loc(name: string) {
		const cached = Option.getOrUndefined(MutableHashMap.get(this.uniforms, name))
		if (Predicate.isNotUndefined(cached)) return cached
		const found = Option.fromNullishOr(this.gl.getUniformLocation(this.handle, name))
		MutableHashMap.set(this.uniforms, name, found)
		return found
	}

	u1f(name: string, x: number) {
		const loc = Option.getOrUndefined(this.loc(name))
		if (Predicate.isNotUndefined(loc)) this.gl.uniform1f(loc, x)
	}

	u1i(name: string, x: number) {
		const loc = Option.getOrUndefined(this.loc(name))
		if (Predicate.isNotUndefined(loc)) this.gl.uniform1i(loc, x)
	}

	u2f(name: string, x: number, y: number) {
		const loc = Option.getOrUndefined(this.loc(name))
		if (Predicate.isNotUndefined(loc)) this.gl.uniform2f(loc, x, y)
	}

	u3f(name: string, x: number, y: number, z: number) {
		const loc = Option.getOrUndefined(this.loc(name))
		if (Predicate.isNotUndefined(loc)) this.gl.uniform3f(loc, x, y, z)
	}

	u4f(name: string, x: number, y: number, z: number, w: number) {
		const loc = Option.getOrUndefined(this.loc(name))
		if (Predicate.isNotUndefined(loc)) this.gl.uniform4f(loc, x, y, z, w)
	}

	u1fv(name: string, values: Float32Array) {
		const loc = Option.getOrUndefined(this.loc(name))
		if (Predicate.isNotUndefined(loc)) this.gl.uniform1fv(loc, values)
	}

	u3fv(name: string, values: Float32Array) {
		const loc = Option.getOrUndefined(this.loc(name))
		if (Predicate.isNotUndefined(loc)) this.gl.uniform3fv(loc, values)
	}

	uMat4(name: string, matrix: Float32Array) {
		const loc = Option.getOrUndefined(this.loc(name))
		if (Predicate.isNotUndefined(loc)) this.gl.uniformMatrix4fv(loc, false, matrix)
	}

	uTex(name: string, unit: number, texture: WebGLTexture) {
		this.gl.activeTexture(this.gl.TEXTURE0 + unit)
		this.gl.bindTexture(this.gl.TEXTURE_2D, texture)
		const loc = Option.getOrUndefined(this.loc(name))
		if (Predicate.isNotUndefined(loc)) this.gl.uniform1i(loc, unit)
	}

	dispose() {
		this.gl.deleteProgram(this.handle)
	}
}

export type RenderTarget = {
	readonly fbo: WebGLFramebuffer
	readonly height: number
	readonly texture: WebGLTexture
	readonly width: number
}

export type DeepTarget = RenderTarget & {
	readonly buffers: readonly WebGLRenderbuffer[]
	readonly depth: WebGLTexture
	readonly smooth: WebGLFramebuffer
}

export class Stage {
	readonly canvas: HTMLCanvasElement
	readonly gl: WebGL2RenderingContext
	readonly quadVao: WebGLVertexArrayObject
	readonly hasFloatRender: boolean
	readonly hasHalfFloatRender: boolean
	readonly hasAniso: Option.Option<{readonly ext: EXT_texture_filter_anisotropic; readonly max: number}>
	readonly hasTimer: Option.Option<unknown>
	width = 1
	height = 1
	dpr = 1

	private readonly quadBuf: WebGLBuffer

	constructor(canvas: HTMLCanvasElement, options: {readonly antialias?: boolean; readonly preserve?: boolean} = {}) {
		this.canvas = canvas
		const gl = canvas.getContext('webgl2', {
			alpha: false,
			antialias: options.antialias ?? false,
			depth: true,
			powerPreference: 'high-performance',
			preserveDrawingBuffer: options.preserve ?? false,
			stencil: false
		})
		if (Predicate.isNull(gl)) throw new RangeError('WebGL2 unavailable')
		this.gl = gl
		this.hasFloatRender = Predicate.isNotNull(gl.getExtension('EXT_color_buffer_float'))
		this.hasHalfFloatRender = this.hasFloatRender || Predicate.isNotNull(gl.getExtension('EXT_color_buffer_half_float'))
		gl.getExtension('OES_texture_float_linear')
		gl.getExtension('OES_texture_half_float_linear')
		const aniso = gl.getExtension('EXT_texture_filter_anisotropic')
		const rawAniso: unknown = Predicate.isNull(aniso) ? 1 : gl.getParameter(aniso.MAX_TEXTURE_MAX_ANISOTROPY_EXT)
		const maxAniso = Predicate.isNumber(rawAniso) ? rawAniso : 1
		this.hasAniso = Predicate.isNull(aniso) ? Option.none() : Option.some({ext: aniso, max: maxAniso})
		this.hasTimer = Option.fromNullishOr(gl.getExtension('EXT_disjoint_timer_query_webgl2'))

		const vao = gl.createVertexArray()
		const buf = gl.createBuffer()
		this.quadVao = vao
		this.quadBuf = buf
		gl.bindVertexArray(vao)
		gl.bindBuffer(gl.ARRAY_BUFFER, buf)
		gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW)
		gl.enableVertexAttribArray(0)
		gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0)
		// oxlint-disable-next-line unicorn/no-null -- WebGL unbind requires null
		gl.bindVertexArray(null)
	}

	resize(cssWidth: number, cssHeight: number, dpr: number) {
		this.dpr = dpr
		this.width = Number.max(1, Number.round(cssWidth * dpr, 0))
		this.height = Number.max(1, Number.round(cssHeight * dpr, 0))
		if (this.canvas.width !== this.width) this.canvas.width = this.width
		if (this.canvas.height !== this.height) this.canvas.height = this.height
	}

	bindScreen() {
		// oxlint-disable-next-line unicorn/no-null -- WebGL default framebuffer is null
		this.gl.bindFramebuffer(this.gl.FRAMEBUFFER, null)
		this.gl.viewport(0, 0, this.width, this.height)
	}

	bindTarget(target: RenderTarget) {
		this.gl.bindFramebuffer(this.gl.FRAMEBUFFER, target.fbo)
		this.gl.viewport(0, 0, target.width, target.height)
	}

	drawQuad() {
		this.gl.bindVertexArray(this.quadVao)
		this.gl.drawArrays(this.gl.TRIANGLES, 0, 3)
	}

	private configureTexture(options: TextureSamplingOptions) {
		const wrapMode = options.clamp === true ? this.gl.CLAMP_TO_EDGE : this.gl.REPEAT
		this.gl.texParameteri(this.gl.TEXTURE_2D, this.gl.TEXTURE_WRAP_S, wrapMode)
		this.gl.texParameteri(this.gl.TEXTURE_2D, this.gl.TEXTURE_WRAP_T, wrapMode)
		const mag = options.linear === false ? this.gl.NEAREST : this.gl.LINEAR
		const min = options.mipmap === true ? this.gl.LINEAR_MIPMAP_LINEAR : mag
		this.gl.texParameteri(this.gl.TEXTURE_2D, this.gl.TEXTURE_MAG_FILTER, mag)
		this.gl.texParameteri(this.gl.TEXTURE_2D, this.gl.TEXTURE_MIN_FILTER, min)
		if (options.mipmap === true) this.gl.generateMipmap(this.gl.TEXTURE_2D)
		if (Predicate.isNotUndefined(options.aniso)) {
			const aniso = options.aniso
			Option.map(this.hasAniso, anisoExt => {
				this.gl.texParameterf(
					this.gl.TEXTURE_2D,
					anisoExt.ext.TEXTURE_MAX_ANISOTROPY_EXT,
					Number.min(aniso, anisoExt.max)
				)
			})
		}
	}

	private uploadTexture2D(
		width: number,
		height: number,
		pixels: Option.Option<ArrayBufferView>,
		options: DataTextureOptions
	) {
		const tex = this.gl.createTexture()
		this.gl.bindTexture(this.gl.TEXTURE_2D, tex)
		this.gl.pixelStorei(this.gl.UNPACK_ALIGNMENT, 1)
		const raw = Option.getOrUndefined(pixels)
		this.gl.texImage2D(
			this.gl.TEXTURE_2D,
			0,
			options.internalFormat,
			width,
			height,
			0,
			options.format,
			options.type,
			// oxlint-disable-next-line unicorn/no-null -- WebGL texImage2D accepts null for uninitialized storage
			Predicate.isUndefined(raw) ? null : raw
		)
		this.configureTexture(options)
		return tex
	}

	createDataTexture(width: number, height: number, pixels: ArrayBufferView, options: DataTextureOptions) {
		return this.uploadTexture2D(width, height, Option.some(pixels), options)
	}

	// A sheet painted in two dimensions, lying on its foot. `relief` keeps red and green alone.
	createCanvasTexture(canvas: HTMLCanvasElement, use: typeof Layers.Type) {
		const tex = this.gl.createTexture()
		this.gl.bindTexture(this.gl.TEXTURE_2D, tex)
		this.gl.pixelStorei(this.gl.UNPACK_FLIP_Y_WEBGL, 1)
		if (use === 'colour') {
			this.gl.texImage2D(this.gl.TEXTURE_2D, 0, this.gl.RGBA8, this.gl.RGBA, this.gl.UNSIGNED_BYTE, canvas)
		} else {
			this.gl.texImage2D(this.gl.TEXTURE_2D, 0, this.gl.RG8, this.gl.RG, this.gl.UNSIGNED_BYTE, canvas)
		}
		this.gl.pixelStorei(this.gl.UNPACK_FLIP_Y_WEBGL, 0)
		this.configureTexture({aniso: 8, linear: true, mipmap: true})
		return tex
	}

	createColorTarget(
		width: number,
		height: number,
		options: {readonly halfFloatRG?: boolean; readonly linear?: boolean} = {}
	) {
		const useRG16F = options.halfFloatRG === true && this.hasFloatRender
		const useRGBA16F = options.halfFloatRG === true && !useRG16F && this.hasHalfFloatRender
		const fallbackFormat = useRGBA16F ? this.gl.RGBA16F : this.gl.RGBA8
		const internalFormat = useRG16F ? this.gl.RG16F : fallbackFormat
		const format = useRG16F ? this.gl.RG : this.gl.RGBA
		const type = useRG16F || useRGBA16F ? this.gl.HALF_FLOAT : this.gl.UNSIGNED_BYTE
		const texture = this.uploadTexture2D(width, height, Option.none(), {
			clamp: true,
			format,
			internalFormat,
			linear: options.linear ?? true,
			type
		})
		const fbo = this.gl.createFramebuffer()
		this.gl.bindFramebuffer(this.gl.FRAMEBUFFER, fbo)
		this.gl.framebufferTexture2D(this.gl.FRAMEBUFFER, this.gl.COLOR_ATTACHMENT0, this.gl.TEXTURE_2D, texture, 0)
		// oxlint-disable-next-line unicorn/no-null -- WebGL unbind requires null
		this.gl.bindFramebuffer(this.gl.FRAMEBUFFER, null)
		return {fbo, height, texture, width} satisfies RenderTarget
	}

	createShadowTarget(size: number) {
		const texture = this.uploadTexture2D(size, size, Option.none(), {
			clamp: true,
			format: this.gl.DEPTH_COMPONENT,
			internalFormat: this.gl.DEPTH_COMPONENT24,
			linear: true,
			type: this.gl.UNSIGNED_INT
		})
		this.gl.bindTexture(this.gl.TEXTURE_2D, texture)
		this.gl.texParameteri(this.gl.TEXTURE_2D, this.gl.TEXTURE_COMPARE_MODE, this.gl.COMPARE_REF_TO_TEXTURE)
		this.gl.texParameteri(this.gl.TEXTURE_2D, this.gl.TEXTURE_COMPARE_FUNC, this.gl.LEQUAL)
		const fbo = this.gl.createFramebuffer()
		this.gl.bindFramebuffer(this.gl.FRAMEBUFFER, fbo)
		this.gl.framebufferTexture2D(this.gl.FRAMEBUFFER, this.gl.DEPTH_ATTACHMENT, this.gl.TEXTURE_2D, texture, 0)
		this.gl.drawBuffers([this.gl.NONE])
		this.gl.readBuffer(this.gl.NONE)
		// oxlint-disable-next-line unicorn/no-null -- WebGL unbind requires null
		this.gl.bindFramebuffer(this.gl.FRAMEBUFFER, null)
		return {fbo, height: size, texture, width: size} satisfies RenderTarget
	}

	// A picture with its depth, both to be read afterwards. With samples it is drawn smooth first, and settled by `settle`.
	createDeepTarget(width: number, height: number, options: {readonly samples?: number; readonly sharp?: boolean} = {}) {
		const gl = this.gl
		const flat = this.createColorTarget(width, height, {linear: options.sharp !== true})
		const depth = this.uploadTexture2D(width, height, Option.none(), {
			clamp: true,
			format: gl.DEPTH_COMPONENT,
			internalFormat: gl.DEPTH_COMPONENT24,
			linear: false,
			type: gl.UNSIGNED_INT
		})
		gl.bindFramebuffer(gl.FRAMEBUFFER, flat.fbo)
		gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, depth, 0)
		const samples = options.samples ?? 0
		if (samples === 0) return {...flat, buffers: [], depth, smooth: flat.fbo} satisfies DeepTarget
		const smooth = gl.createFramebuffer()
		gl.bindFramebuffer(gl.FRAMEBUFFER, smooth)
		function buffer(format: number, spot: number) {
			const made = gl.createRenderbuffer()
			gl.bindRenderbuffer(gl.RENDERBUFFER, made)
			gl.renderbufferStorageMultisample(gl.RENDERBUFFER, samples, format, width, height)
			gl.framebufferRenderbuffer(gl.FRAMEBUFFER, spot, gl.RENDERBUFFER, made)
			return made
		}
		const buffers = [buffer(gl.RGBA8, gl.COLOR_ATTACHMENT0), buffer(gl.DEPTH_COMPONENT24, gl.DEPTH_ATTACHMENT)]
		return {...flat, buffers, depth, smooth} satisfies DeepTarget
	}

	bindSmooth(target: DeepTarget) {
		this.gl.bindFramebuffer(this.gl.FRAMEBUFFER, target.smooth)
		this.gl.viewport(0, 0, target.width, target.height)
	}

	settle(target: DeepTarget) {
		if (target.smooth === target.fbo) return
		this.gl.bindFramebuffer(this.gl.READ_FRAMEBUFFER, target.smooth)
		this.gl.bindFramebuffer(this.gl.DRAW_FRAMEBUFFER, target.fbo)
		this.gl.blitFramebuffer(
			0,
			0,
			target.width,
			target.height,
			0,
			0,
			target.width,
			target.height,
			this.gl.COLOR_BUFFER_BIT + this.gl.DEPTH_BUFFER_BIT,
			this.gl.NEAREST
		)
	}

	free(target: DeepTarget | RenderTarget) {
		this.gl.deleteTexture(target.texture)
		this.gl.deleteFramebuffer(target.fbo)
		if (!Predicate.hasProperty(target, 'depth')) return
		this.gl.deleteTexture(target.depth)
		if (target.smooth !== target.fbo) this.gl.deleteFramebuffer(target.smooth)
		for (const made of target.buffers) this.gl.deleteRenderbuffer(made)
	}

	dispose() {
		this.gl.deleteVertexArray(this.quadVao)
		this.gl.deleteBuffer(this.quadBuf)
	}
}
