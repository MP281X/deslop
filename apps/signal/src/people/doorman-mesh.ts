// The gate in miniature: the same nested arrowheads and hot seam. Below the iron, a second face.
import {Array, Number, Tuple, pipe} from 'effect'

import {Garment} from './garment.ts'
import {BACK, HALVES, HEAD, HEM, KNOT, PELVIS, TOOL} from './skeleton.ts'
import {angles, Z} from './vectors.ts'

import {forRange} from '#rules/math.ts'
import type {Vec3} from '#rules/math.ts'

// A hole all the way through the escutcheon. One half, from the crown down to the square cut across the bottom.
const LOCK = [
	[0, 0.49, 0, 0.287],
	[0.202, 0.438, 0.096, 0.264],
	[0.348, 0.324, 0.158, 0.185],
	[0.41, 0.148, 0.157, 0.082],
	[0.382, -0.034, 0.092, 0.008],
	[0.274, -0.151, 0.064, -0.018],
	[0.338, -0.369, 0.139, -0.255],
	[0, -0.369, 0, -0.255]
] as const

const IRON = {tile: 34}
const BRASS = {tile: 35}
const LACQUER = {tile: 36}
const HOT = {tile: 37}
const VOID = {tile: 38}
const EDGE = {tile: 39}
const CINDER = {tile: 40}
const SIDES = [-1, 1] as const

// The light rolls along a diamond bevel rather than across the whole panel.
function panel(g: Garment, side: number, y: number) {
	const middle = side * 0.37
	g.box(TOOL, [middle, y, 0.135], [0.56, 0.94, 0.085], VOID)
	g.box(TOOL, [middle, y, 0.176], [0.48, 0.86, 0.06], LACQUER)
	for (const offset of [-0.21, 0.04, 0.29]) {
		for (const sign of SIDES) {
			const ends = [
				[middle, y + offset - 0.119, 0.217],
				[middle + sign * 0.189, y + offset + 0.046, 0.217]
			] as const
			g.bar(TOOL, ends, [0.074, 0.039], {...BRASS, axis: Z, top: 0.52})
		}
	}
}

function door(g: Garment) {
	g.box(TOOL, [0, 0, 0], [1.66, 2.52, 0.23], IRON)
	g.box(TOOL, [0, 0, 0.098], [1.51, 2.36, 0.097], LACQUER)
	for (const side of SIDES) {
		for (const y of [-0.56, 0.56]) panel(g, side, y)
		g.box(TOOL, [side * 0.786, 0, 0.092], [0.108, 2.48, 0.19], BRASS)
		g.box(TOOL, [side * 0.836, 0, 0.104], [0.026, 2.46, 0.125], EDGE)
		g.box(TOOL, [side * 0.055, 0, 0.179], [0.06, 2.27, 0.065], BRASS)
		g.box(TOOL, [side * 0.46, 0, -0.181], [0.1, 1.51, 0.12], BRASS)
		for (const y of [-1.17, 0, 1.17]) {
			g.box(TOOL, [side * 0.719, y, 0.167], [0.325, 0.18, 0.146], IRON)
			g.box(TOOL, [side * 0.747, y, 0.25], [0.102, 0.102, 0.049], {
				...BRASS,
				frame: angles([side * 0.747, y, 0.25], 0, 0, 0.785)
			})
		}
	}
	g.box(TOOL, [0, 0, 0.18], [0.038, 2.36, 0.048], EDGE)
	for (const y of [-1.217, 1.217]) g.box(TOOL, [0, y, 0.031], [1.74, 0.117, 0.354], BRASS)
	for (const plate of [
		[0.33, 0.217, IRON],
		[0.267, 0.246, BRASS],
		[0.199, 0.263, VOID],
		[0.118, 0.28, EDGE]
	] as const) {
		const center: Vec3 = [0, 0, plate[1]]
		g.box(TOOL, center, [plate[0], plate[0], 0.05], {...plate[2], frame: angles(center, 0, 0, 0.785)})
	}
}

function mask(g: Garment) {
	for (const sign of SIDES) {
		const rows = Array.map(LOCK, point => {
			function rim(k: number, z: number) {
				return Tuple.make(sign * (point[0] + (point[2] - point[0]) * k), point[1] + (point[3] - point[1]) * k, z)
			}
			return Tuple.make(
				rim(0, -0.18),
				rim(0, 0.134),
				rim(0.15, 0.202),
				rim(0.79, 0.202),
				rim(0.86, 0.213),
				rim(1, 0.15),
				rim(1, -0.18)
			)
		})
		pipe(
			rows,
			Array.zip(Array.drop(rows, 1)),
			Array.forEach(pair => {
				Array.forEach([IRON, BRASS, IRON, HOT, BRASS, VOID, IRON], (paint, index) => {
					const next = Number.increment(index) % pair[0].length
					g.poly(
						HEAD,
						[
							pair[0][index] ?? pair[0][0],
							pair[1][index] ?? pair[1][0],
							pair[1][next] ?? pair[1][0],
							pair[0][next] ?? pair[0][0]
						],
						paint
					)
				})
			})
		)
		// The second mask: split anvil brows, a hollow chimney for a jaw.
		const x = sign * 0.171
		g.bar(
			KNOT,
			[
				[0, 0.03, 0.212],
				[sign * 0.359, 0.186, 0.133]
			],
			[0.15, 0.095],
			{...BRASS, axis: Z}
		)
		g.bar(
			KNOT,
			[
				[sign * 0.042, -0.015, 0.212],
				[sign * 0.31, 0.094, 0.188]
			],
			[0.036, 0.047],
			{...EDGE, axis: Z}
		)
		g.bar(
			KNOT,
			[
				[x, -0.232, 0.196],
				[sign * 0.287, -0.061, 0.144]
			],
			[0.093, 0.079],
			{...IRON, axis: Z}
		)
		for (const i of [1, 2, 3]) g.box(KNOT, [sign * (i - 0.5) * 0.045, -0.146, 0.21], [0.024, 0.112, 0.048], HOT)
	}
	g.limb(
		KNOT,
		[
			[-0.323, 0.126, 0.118],
			[-0.021, 0.336, 0.219],
			[0.212, 0.315, 0.205],
			[0.417, 0.106, 0.1]
		],
		CINDER
	)
}

function mantle(g: Garment) {
	g.limb(
		BACK,
		[
			[-0.089, 0.338, 0.261],
			[0.21, 0.41, 0.319],
			[0.722, 0.703, 0.404],
			[0.936, 0.669, 0.367],
			[1.039, 0.323, 0.275]
		],
		IRON
	)
	g.limb(
		PELVIS,
		[
			[-0.34, 0.535, 0.346],
			[-0.09, 0.414, 0.324],
			[0.14, 0.391, 0.295]
		],
		CINDER
	)
	g.limb(
		PELVIS,
		[
			[-0.082, 0.481, 0.347],
			[0.022, 0.45, 0.355]
		],
		BRASS
	)
	g.limb(
		BACK,
		[
			[0.857, 0.623, 0.464],
			[0.967, 0.65, 0.424],
			[1.115, 0.422, 0.351]
		],
		LACQUER
	)
	for (const side of SIDES) {
		for (const i of [0, 1, 2]) {
			const y = 0.18 + 0.173 * i
			g.bar(
				BACK,
				[
					[0, y, 0.372],
					[side * (0.409 + 0.061 * i), y + 0.219, 0.23]
				],
				[0.108, 0.104],
				{...BRASS, axis: Z, top: 0.49}
			)
			g.bar(
				BACK,
				[
					[0, y - 0.045, 0.37],
					[side * 0.38, y + 0.113, 0.282]
				],
				[0.052, 0.029],
				{...HOT, axis: Z}
			)
		}
		// A torn, pleated leather skirt with a narrow turned hem.
		for (const i of [0, 1, 2, 3]) {
			const x = side * (0.21 + i * 0.125)
			const bottom = -1.24 + 0.124 * i - (i % 2) * 0.173
			const z = -0.481 + 0.062 * i
			g.poly(
				HEM,
				[
					[x, -0.1, -0.205],
					[x * 1.52, bottom, z],
					[x * 1.52 + side * 0.263, bottom + 0.096, z - 0.133],
					[x + side * 0.15, -0.1, -0.128]
				],
				i % 2 === 0 ? LACQUER : CINDER
			)
			g.bar(
				HEM,
				[
					[x, -0.1, -0.217],
					[x * 1.52, bottom, z - 0.019]
				],
				[0.038, 0.052],
				{...BRASS, top: 0.43}
			)
		}
	}
}

function limbs(g: Garment) {
	for (const half of HALVES) {
		const root: number = half.limbs
		// Bones run from a joint at zero to the next at one.
		g.limb(
			root,
			[
				[0, 0.19],
				[0.24, 0.232],
				[0.88, 0.141],
				[1, 0.155]
			],
			CINDER
		)
		g.limb(
			Number.increment(root),
			[
				[0, 0.17],
				[0.178, 0.238, 0.246],
				[0.75, 0.143],
				[1, 0.149]
			],
			IRON
		)
		g.limb(
			Number.increment(root),
			[
				[0.129, 0.237, 0.252],
				[0.226, 0.244, 0.25]
			],
			BRASS
		)
		g.box(Number.increment(root), [0, 0.109, 0.218], [0.24, 0.28, 0.105], {...BRASS, top: 1.39})
		g.limb(
			root + 2,
			[
				[0, 0.194, 0.344, 0, 0.111],
				[0.099, 0.213, 0.359, 0, 0.117],
				[0.224, 0.168, 0.298, 0, 0.102],
				[0.303, 0.139, 0.161]
			],
			IRON
		)
		g.limb(
			root + 2,
			[
				[0.041, 0.209, 0.359, 0, 0.119],
				[0.089, 0.216, 0.367, 0, 0.119]
			],
			BRASS
		)
		g.limb(
			root + 3,
			[
				[-0.071, 0.175],
				[0.244, 0.205],
				[0.69, 0.176],
				[1, 0.132]
			],
			CINDER
		)
		g.limb(
			root + 3,
			[
				[-0.245, 0.23],
				[0.08, 0.361],
				[0.341, 0.34],
				[0.497, 0.273]
			],
			IRON
		)
		g.limb(
			root + 3,
			[
				[0.274, 0.367],
				[0.389, 0.332]
			],
			BRASS
		)
		g.limb(
			root + 4,
			[
				[0, 0.126],
				[0.24, 0.221],
				[0.91, 0.158],
				[1, 0.183]
			],
			IRON
		)
		for (const y of [0.22, 0.79]) {
			g.limb(
				root + 4,
				[
					[y, 0.233 - 0.054 * y],
					[y + 0.1, 0.232 - 0.054 * y]
				],
				BRASS
			)
		}
		g.box(root + 5, [0, 0, 0], [0.289, 0.302, 0.245], IRON)
		for (const i of [-1, 0, 1]) g.box(root + 5, [0.056 * half.side, i * 0.087, 0.089], [0.168, 0.069, 0.083], BRASS)
	}
}

export function sewDoorman() {
	const g = new Garment()
	door(g)
	mask(g)
	mantle(g)
	limbs(g)
	// Two runs of articulated, square chain between the winding drums and the hands.
	forRange(18, 26, bone => {
		g.box(bone, [0, 0.5, 0], [0.123, 0.93, 0.12], IRON)
		g.box(bone, [0, 0.375, 0], [0.149, 0.3, 0.144], BRASS)
	})
	return g.finish()
}
