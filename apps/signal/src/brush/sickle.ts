// The enemy's blade, read from the pose the crowd was drawn with.
import {Number, Option, Predicate} from 'effect'

import {DataTexture, ShaderMaterial} from 'three'
import type {Mesh, Object3D} from 'three'

import type {Blade} from './ribbon.ts'
import {isMesh} from './struck.ts'

import type {Vec3} from '#rules/math.ts'

// The bone that carries it, and two points of its curve in that bone's own units: where it leaves the shaft, and its far bend.
const BONE = 3
const NEAR = [0.031, 0.64] as const
const BEND = [-0.633, 1.866] as const

type Rows = {readonly data: ArrayLike<number>; readonly from: number}

// One row of the bone's matrix.
function along(rows: Rows, row: number, point: readonly [number, number]) {
	const at = rows.from + row * 4
	return (rows.data[at] ?? 0) * point[0] + (rows.data[Number.increment(at)] ?? 0) * point[1] + (rows.data[at + 3] ?? 0)
}

function placed(rows: Rows, origin: ArrayLike<number>, scale: number, point: readonly [number, number]) {
	const x = along(rows, 0, point) * scale
	const y = along(rows, 1, point) * scale
	const z = along(rows, 2, point) * scale
	const cos = Math.cos(origin[3] ?? 0)
	const sin = Math.sin(origin[3] ?? 0)
	return [
		(origin[0] ?? 0) + x * cos + z * sin,
		(origin[1] ?? 0) + y,
		(origin[2] ?? 0) - x * sin + z * cos
	] satisfies Vec3
}

function numbersOf(mesh: Mesh, name: string) {
	return mesh.geometry.getAttribute(name).array
}

// `crowd` holds the enemy's mesh by the name of `hook`.
export function sickleOf(crowd: Object3D, options: {readonly isDoor: boolean}) {
	const mesh = crowd.getObjectByName(options.isDoor ? 'gate' : 'hook')
	if (!isMesh(mesh)) return Option.none<Blade>()
	const material: unknown = mesh.material
	if (!(material instanceof ShaderMaterial)) return Option.none<Blade>()
	const poses: unknown = material.uniforms['poses']?.value
	if (!(poses instanceof DataTexture) || Predicate.isNull(poses.image.data)) return Option.none<Blade>()
	const detail = numbersOf(mesh, 'detail')
	const origin = numbersOf(mesh, 'origin')
	const rows = {data: poses.image.data, from: (detail[0] ?? 0) * poses.image.width * 4 + BONE * 12}
	const scale = detail[2] ?? 1
	return Option.some({
		from: placed(rows, origin, scale, options.isDoor ? [-0.82, 1.23] : NEAR),
		to: placed(rows, origin, scale, options.isDoor ? [0.82, 1.23] : BEND)
	} satisfies Blade)
}
