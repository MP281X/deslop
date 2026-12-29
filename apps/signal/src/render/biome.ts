// Along the playable road: lantern streets, quay and orchard, strait,
// walled valley, dry pass. Sound and paint share the same transitions.
import {smooth} from '#rules/math.ts'

export class Biome {
	bloom = 0
	dust = 0
	fire = 0
	spray = 0
	water = 0
	step(metres: number, height: number) {
		const quay = smooth(metres, 55, 96)
		const strait = smooth(metres, 224, 294)
		const walls = smooth(metres, 375, 433)
		this.dust = smooth(metres, 498, 575)
		this.bloom = quay - strait
		this.spray = strait - walls
		this.fire = 1 - quay + walls - this.dust
		this.water = (1 - smooth(Math.abs(metres - 110), 9, 48)) * (1 - smooth(height, 3, 23))
	}
}
