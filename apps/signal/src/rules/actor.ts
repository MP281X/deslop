import type {Fighter} from './fighter.ts'

// What there is to see and send of one body. The record is reused, so it copies into itself.
export class ActorView {
	dead = false
	down = false
	full = 100
	halt = false
	hp = 100
	immune = 0
	move = 0
	on = false
	rate = 1
	returned = -1e9
	ride = 0
	t = 0
	vx = 0
	vz = 0
	x = 0
	y = 0
	yaw = 0
	z = 0

	copy(from: ReturnType<Fighter['view']>) {
		this.on = true
		this.x = from.x
		this.y = from.y
		this.z = from.z
		this.yaw = from.yaw
		this.vx = from.vx
		this.vz = from.vz
		this.move = from.move
		this.rate = from.rate
		this.returned = from.returned
		this.ride = from.ride
		this.t = from.t
		this.halt = from.halt
		this.hp = from.hp
		this.full = from.full
		this.dead = from.dead
		this.down = from.dead || from.hp <= 0
		this.immune = from.immune
	}

	hide() {
		this.on = false
	}
}
