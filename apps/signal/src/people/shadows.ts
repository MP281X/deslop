// The soft dark under everybody's feet, on whatever slab they stand.
import {Array, Option, Result, pipe} from 'effect'

import {DoubleSide, DynamicDrawUsage, InstancedMesh, Object3D, PlaneGeometry, ShaderMaterial} from 'three'

import type {Slab} from '#rules/ground.ts'
import type {Vec3} from '#rules/math.ts'
import type {Place} from '#rules/place.ts'
import {raw} from '#stage/raw.ts'

// One patch: where it lies, how wide and how long.
export type Patch = {readonly at: Vec3; readonly long: number; readonly wide: number}

export class Shadows {
	readonly mesh: InstancedMesh<PlaneGeometry, ShaderMaterial>
	private readonly node = new Object3D()
	private readonly place: Place

	constructor(place: Place, most: number) {
		this.mesh = new InstancedMesh(
			new PlaneGeometry(1, 1).rotateX(-Math.PI / 2),
			raw(
				new ShaderMaterial({
					depthWrite: false,
					forceSinglePass: true,
					// A look of the foundry finds this text and draws it harder.
					fragmentShader: `varying vec2 v;void main(){float r=dot(v,v),a=1.-smoothstep(.021,.989,r);gl_FragColor=vec4(.051,.031,.087,.587*a*a);}`,
					side: DoubleSide,
					transparent: true,
					vertexShader: `varying vec2 v;void main(){v=uv*2.-1.;gl_Position=projectionMatrix*viewMatrix*instanceMatrix*vec4(position,1.);}`
				})
			),
			most
		)
		this.mesh.frustumCulled = false
		this.mesh.instanceMatrix.setUsage(DynamicDrawUsage)
		this.mesh.renderOrder = -14
		this.node.rotation.order = 'YXZ'
		this.place = place
	}

	// The slab itself, not its treads: the patch lies flat on its slope.
	private slabUnder(at: Vec3) {
		const high = at[1] + 0.24
		const floor = this.place.ground.under(at[0], high, at[2])
		return pipe(
			this.place.ground.near(at[0], at[2]),
			Array.filter(slab => Option.contains(floor.kind, slab.kind)),
			Array.filterMap(slab => {
				const x = at[0] - slab.x
				const z = at[2] - slab.z
				const v = x * slab.sin + z * slab.cos
				const level = slab.y + slab.grade * v
				return Math.abs(x * slab.cos - z * slab.sin) <= slab.u && Math.abs(v) <= slab.v && level <= high + 0.0001
					? Result.succeed({level, slab})
					: Result.failVoid
			}),
			Array.reduce(Option.none<{readonly level: number; readonly slab: Slab}>(), (best, one) =>
				Option.exists(best, other => other.level >= one.level) ? best : Option.some(one)
			)
		)
	}

	private put(patch: Patch) {
		const [x, , z] = patch.at
		Option.match(this.slabUnder(patch.at), {
			onNone: () => {
				this.node.scale.setScalar(0)
			},
			onSome: found => {
				this.node.position.set(x + 0.047, found.level + (found.slab.kind === 'steps' ? 0.193 : 0.071), z - 0.043)
				this.node.rotation.set(-Math.atan(found.slab.grade), found.slab.angle, 0)
				this.node.scale.set(patch.wide * 1.41, 1, patch.long * 1.27)
			}
		})
	}

	lay(patches: readonly Patch[]) {
		Array.forEach(patches, (patch, index) => {
			this.put(patch)
			this.node.updateMatrix()
			this.mesh.setMatrixAt(index, this.node.matrix)
		})
		this.mesh.count = patches.length
		this.mesh.instanceMatrix.needsUpdate = true
	}

	dispose() {
		this.mesh.geometry.dispose()
		this.mesh.material.dispose()
		this.mesh.dispose()
	}
}
