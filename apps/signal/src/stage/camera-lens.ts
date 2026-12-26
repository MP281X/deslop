import {Number} from 'effect'

import type {PerspectiveCamera} from 'three'

// How much of the world a camera takes in.
export class Lens {
	private readonly camera: PerspectiveCamera

	constructor(camera: PerspectiveCamera) {
		this.camera = camera
	}

	// For a picture of this size: a narrow one sees up to a third more, so nobody is cut off.
	fit(width: number, height: number) {
		const aspect = width / height
		const wider = Number.clamp(1.075 / aspect, {maximum: 1.33, minimum: 1})
		this.camera.aspect = aspect
		this.camera.fov = (2 * Math.atan((512 / 906) * wider) * 180) / Math.PI
		this.camera.updateProjectionMatrix()
	}

	get aspect() {
		return this.camera.aspect
	}

	get zoom() {
		return this.camera.zoom
	}

	set zoom(zoom: number) {
		if (this.camera.zoom === zoom) return
		this.camera.zoom = zoom
		this.camera.updateProjectionMatrix()
	}

	// Half of what it sees without its zoom, as tangents: to the side, and up.
	get across() {
		return this.camera.zoom / this.camera.projectionMatrix.elements[0]
	}

	get up() {
		return this.camera.zoom / this.camera.projectionMatrix.elements[5]
	}
}
