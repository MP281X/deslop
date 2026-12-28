import {Vec} from '#rules/vector.ts'

export const RAD = Math.PI / 180

export function bearing(angle: number) {
	return Math.atan2(Math.sin(angle), Math.cos(angle))
}

// Keep the angles themselves, not angles recovered by subtracting world coordinates.
export class Framing {
	readonly eye = new Vec()
	readonly at = new Vec()
	private readonly direction = new Vec()
	private readonly delta = new Vec()
	aspect = 0
	yaw = 0
	pitch = 0

	get fov() {
		return (this.aspect > 1 ? 48 : 56) * RAD
	}

	seen(point: Vec) {
		const direction = this.direction.difference(this.at, this.eye).unit()
		const delta = this.delta.difference(point, this.eye)
		const flat = Math.hypot(direction.x, direction.z)
		const d = delta.dot(direction)
		const t = d * Math.tan(this.fov / 2)
		return (
			d > 0.3 &&
			Math.abs(delta.z * direction.x - delta.x * direction.z) / flat < t * this.aspect &&
			Math.abs(delta.y * flat - ((delta.x * direction.x + delta.z * direction.z) / flat) * direction.y) < t
		)
	}

	look(yaw: number, pitch: number) {
		this.yaw = yaw
		this.pitch = pitch
		this.at.put(
			this.eye.x + Math.sin(yaw) * Math.cos(pitch),
			this.eye.y + Math.sin(pitch),
			this.eye.z + Math.cos(yaw) * Math.cos(pitch)
		)
	}
}
