// Where Dev mode and the benchmark can jump: Sanctuary Hub and key sites across all four radial biome wings.
import {HUB_Y} from '#rules/world-layout.ts'

export type DevPlace = {
	readonly metres: number
	readonly name: string
	readonly x: number
	readonly y: number
	readonly yaw: number
	readonly z: number
}

export const PLACES: readonly [DevPlace, ...DevPlace[]] = [
	{metres: 0, name: 'HUB', x: 0, y: HUB_Y, yaw: Math.PI * 0.5, z: 0},
	{metres: 92, name: 'LAGOON', x: 92, y: 6, yaw: Math.PI * 0.5, z: 5},
	{metres: 140, name: 'BRIDGE', x: 140, y: 7.1, yaw: Math.PI * 0.5, z: 5},
	{metres: 226, name: 'COVE', x: 226, y: 5.5, yaw: Math.PI * 0.5, z: 0},
	{metres: 96, name: 'CANYON', x: -6, y: 14, yaw: 0, z: 96},
	{metres: 158, name: 'VIADUCT', x: 0, y: 14, yaw: 0, z: 158},
	{metres: 250, name: 'MESA', x: 0, y: 16, yaw: 0, z: 250},
	{metres: 115, name: 'VALLEY', x: -115, y: 14.1, yaw: -Math.PI * 0.5, z: -5},
	{metres: 238, name: 'SHRINE', x: -238, y: 20, yaw: -Math.PI * 0.5, z: 0},
	{metres: 155, name: 'BASALT', x: 2, y: 10, yaw: Math.PI, z: -155},
	{metres: 268, name: 'SANCTUM', x: 0, y: 11.5, yaw: Math.PI, z: -268}
] as const
