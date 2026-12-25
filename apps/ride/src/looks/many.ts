// Many copies of one flat shape, for what only one look has: fish, bubbles, shafts of light.
import {Option} from 'effect'

import type {Cut, Drawn, Thing} from './look.ts'
import type {Skin} from './skin.ts'
import type {Stage} from './stage.ts'

export type ManyOptions = {
	// Places one corner in gl_Position and says its colour in c: a is where it is on the shape, two numbers a corner, n which copy this is.
	readonly corner: string
	readonly count: number
	readonly cut: Cut
	// The colour of a dot, o, from a and c. What is clear says it already times what it covers.
	readonly dot: string
	readonly isClear: boolean
}

export function makeMany(stage: Stage, options: ManyOptions) {
	const layout = stage.layout(
		[[stage.buffer(new Float32Array(options.cut.corners)), [{at: 0, size: 2}]]],
		Option.some(stage.triangles(new Uint16Array(options.cut.triangles)))
	)
	return {
		dress(skin: Skin) {
			const program = skin.program(
				`layout(location = 0) in vec2 at;
out vec2 a;
out vec3 c;
void main() {
	int n = gl_InstanceID;
	a = at;${options.corner}
}`,
				`in vec2 a;
in vec3 c;
out vec4 o;
void main() {
	${options.dot}
}`,
				{isClear: options.isClear, layout}
			)
			return {
				draw: () => {
					program.use()
					stage.gl.bindVertexArray(layout)
					stage.gl.drawElementsInstanced(
						stage.gl.TRIANGLES,
						options.cut.triangles.length,
						stage.gl.UNSIGNED_SHORT,
						0,
						options.count
					)
				},
				isClear: options.isClear
			} satisfies Drawn
		}
	} satisfies Thing
}
