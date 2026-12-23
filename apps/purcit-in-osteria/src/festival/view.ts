import type {WebHost} from '@deslop/components/web/page'
import {Poster, PosterHead, PosterLinks, PosterPicture} from '@deslop/components/web/purcit'

// The public page: the festival's poster, with only its confirmed details.
export function FestivalPage(h: WebHost) {
	return Poster(h).children(
		PosterHead(h, {
			name: ['El Purcît', 'in', 'Ostarie'],
			occasion: 'Festa di San Biagio',
			region: 'Friuli Venezia Giulia',
			town: 'Sagra di Martignacco'
		}),
		PosterPicture(h, {
			alt: 'Il purcît davanti ai chioschi illuminati e alle tavolate in piazza.',
			height: 1024,
			// The build names the file after its contents, so a new painting has a new address and no kept copy outlives it.
			src: '/src/festival/painting.webp',
			width: 1536
		}),
		PosterLinks(h, {
			label: 'Informazioni sulla festa',
			links: [
				{
					label: 'Mappa del paese',
					url: 'https://www.google.com/maps/search/?api=1&query=Martignacco%2C+Udine%2C+Italia'
				},
				{label: 'La festa su Facebook', url: 'https://www.facebook.com/elpurcitinostarie/'}
			]
		})
	)
}
