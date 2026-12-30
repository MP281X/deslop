// How often what ended is begun anew before the player is asked to load the page again.
import {Number, Option} from 'effect'

// A lost graphics device is back within seconds. What fails longer needs a fresh page.
const MOST = 3

export class Retries {
	private inARow = 0
	get failures() {
		return this.inARow
	}

	// A complete picture that the graphics device outlived ends the count.
	pictured() {
		this.inARow = 0
	}

	// Milliseconds until the next try, each four times the last. None once too many in a row ended without a picture.
	next() {
		this.inARow = Number.increment(this.inARow)
		return this.inARow > MOST ? Option.none<number>() : Option.some(200 * 4 ** Number.decrement(this.inARow))
	}
}
