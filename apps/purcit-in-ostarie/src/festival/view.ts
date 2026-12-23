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
			alt: 'Sera d’inverno nella piazza di Martignacco: un maiale a tavola con polenta, salame, pane e vino, accanto a una donna che ride, un anziano e un bambino che spezza il pane, con i tendoni illuminati, il Duomo e la fontana alle spalle.',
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
