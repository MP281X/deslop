import {packageView} from './swift-view.ts'

export type FlightArcOptions = {
	// What sits under the top of the arc, such as the flight's duration and number.
	readonly label: string
	// How far along the arc the plane is, 0...1.
	readonly progress: number
}

const arc = packageView('FlightArcView')

// A flight as a dashed arc between its airports with the plane on it; the height comes from the parent's frame.
export function FlightArc<M>(options: FlightArcOptions) {
	return arc<M>().prop('progress', options.progress).prop('label', options.label)
}
