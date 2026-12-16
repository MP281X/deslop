import {Schema} from 'effect'

class Destination extends Schema.Class<Destination, {readonly brand: unique symbol}>('festival/Destination')({
	label: Schema.NonEmptyString,
	url: Schema.String
}) {}

export class Festival extends Schema.Class<Festival, {readonly brand: unique symbol}>('festival/Festival')({
	links: Schema.NonEmptyArray(Destination),
	name: Schema.NonEmptyString,
	occasion: Schema.NonEmptyString,
	town: Schema.NonEmptyString
}) {
	static readonly current = Festival.make({
		links: [
			Destination.make({
				label: 'Mappa del paese',
				url: 'https://www.google.com/maps/search/?api=1&query=Martignacco%2C+Udine%2C+Italia'
			}),
			Destination.make({label: 'La festa su Facebook', url: 'https://www.facebook.com/elpurcitinostarie/'})
		],
		name: 'El Purcît in Ostarie',
		occasion: 'Festa di San Biagio',
		town: 'Martignacco'
	})
}

export const PAINTING = '/festa.webp'
