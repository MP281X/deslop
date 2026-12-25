// A look put on everything there is.
import {Array, Filter, Option, pipe} from 'effect'

import type {Drawn, Look, Picture, Thing} from './look.ts'
import type {Program, ProgramOptions, Stage} from './stage.ts'
import {Tile} from './tile.ts'
import {speech} from './words.ts'

import type {Camera} from '#game/camera.ts'
import type {World} from '#game/world.ts'
import type {Vector} from '#rig/space.ts'

// Corners have no neighbours on the screen, so nothing there can ask how fast a number changes.
const CORNER = `#define fwidth(x) ((x) * 0.0 + 0.1)
#define dFdx(x) ((x) * 0.0)
#define dFdy(x) ((x) * 0.0)
`

// What a thing makes its programs with: they know every word of the look.
export class Skin {
	readonly look: Look
	readonly stage: Stage
	private readonly words: string

	constructor(stage: Stage, look: Look) {
		this.look = look
		this.stage = stage
		this.words = speech(look)
	}

	// `layout` is what it will read. `isClear` as the thing itself.
	program(corner: string, dot: string, options: ProgramOptions) {
		return this.stage.program(`${CORNER}${this.words}${corner}`, `${this.words}${dot}`, options)
	}
}

// The look's own sky, behind everything.
class Behind implements Drawn {
	readonly isClear = false
	private readonly gl: WebGL2RenderingContext
	private readonly layout: WebGLVertexArrayObject
	private readonly program: Program

	constructor(skin: Skin) {
		this.gl = skin.stage.gl
		this.layout = skin.stage.sheet()
		this.program = skin.program(
			`layout(location = 0) in vec2 a;
out vec3 r;
void main() {
	r = inverse(mat3(VP[0].xyw, VP[1].xyw, VP[2].xyw)) * vec3(a, 1.0);
	gl_Position = vec4(a, 1.0, 1.0);
}`,
			`in vec3 r;
out vec4 o;
void main() {
	o = vec4(sky(normalize(r)), 1.0);
}`,
			{layout: this.layout}
		)
	}

	draw() {
		this.program.use()
		this.gl.bindVertexArray(this.layout)
		this.gl.drawArrays(this.gl.TRIANGLES, 0, 3)
	}
}

class Worn implements Picture {
	private readonly gl: WebGL2RenderingContext
	private readonly look: Look
	private readonly stage: Stage
	private readonly tiles: readonly Tile[]
	private readonly solid: readonly Drawn[]
	private readonly clear: readonly Drawn[]

	constructor(skin: Skin, tiles: readonly Tile[], all: readonly Drawn[]) {
		this.gl = skin.stage.gl
		this.look = skin.look
		this.stage = skin.stage
		this.tiles = tiles
		const [clear, solid] = Array.partition(
			all,
			Filter.fromPredicate(drawn => drawn.isClear)
		)
		this.clear = clear
		this.solid = solid
	}

	draw(world: World, camera: Camera) {
		const sky = world.land.view(world.mine.rider.s).behind.sky
		const [r, g, b] = Option.getOrElse(this.look.back, () => [sky[3] ?? 0, sky[4] ?? 0, sky[5] ?? 0] satisfies Vector)
		for (const tile of this.tiles) tile.use()
		this.stage.share(world, camera)
		// Also after a look that broke off halfway.
		this.stage.clear({isClear: false})
		this.gl.clearColor(r, g, b, 1)
		// oxlint-disable-next-line no-bitwise -- WebGL takes what to clear as bits
		this.gl.clear(this.gl.COLOR_BUFFER_BIT | this.gl.DEPTH_BUFFER_BIT)
		for (const drawn of this.solid) drawn.draw(world, camera)
		if (!Array.isReadonlyArrayNonEmpty(this.clear)) return
		this.stage.clear({isClear: true})
		for (const drawn of this.clear) drawn.draw(world, camera)
		this.stage.clear({isClear: false})
	}
}

// Everything a look needs, a little at a time. A step that hands back `true` hands over to the next frame when somebody rides.
export function* wear(
	stage: Stage,
	look: Look,
	options: {readonly isRiding: boolean; readonly things: readonly Thing[]}
) {
	const skin = new Skin(stage, look)
	const tiles = [
		new Tile(stage, 0, look.paint),
		...pipe(
			look.tile,
			Option.map(tile => new Tile(stage, 2, tile)),
			Option.toArray
		)
	]
	const shared: readonly Drawn[] = Array.map(options.things, thing => thing.dress(skin))
	// With nobody riding yet, the browser builds these while the look paints its own.
	const programs = stage.take()
	if (!options.isRiding) for (const program of programs) program.build()
	const own = yield* look.things(stage)
	const drawn = [...shared, ...Array.map(own, thing => thing.dress(skin))]
	const picture = new Worn(skin, tiles, look.hasSky ? [...drawn, new Behind(skin)] : drawn)
	yield* stage.ready([...programs, ...stage.take()], options)
	for (const tile of tiles) {
		tile.lay()
		yield true
	}
	return picture
}
