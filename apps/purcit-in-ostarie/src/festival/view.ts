import type {WebHost} from '@deslop/components/web/page'

// The public page: the festival's poster, with only its confirmed details. The lettering, the painting and the links stand side by side or stacked as the window allows.
export function FestivalPage(h: WebHost) {
	return h.main.class('poster').children(
		// The festival's name in Friulian, a line each, between its occasion and its town.
		h.header
			.class('poster-head')
			.children(
				h.p.class('poster-occasion').children('Festa di San Biagio'),
				h.h1
					.attr('lang', 'fur')
					.children(h.span.children('El Purcît '), h.i.children('in '), h.span.children('Ostarie')),
				h.p.class('poster-town').children('Sagra di Martignacco'),
				h.p.class('poster-region').children('Friuli Venezia Giulia')
			),
		// The painting's size keeps its room while it loads.
		h.figure.class('poster-picture').children(
			h.img.attrs({
				alt: 'Sera d’inverno nella piazza di Martignacco: un maiale a tavola con polenta, salame, pane e vino, accanto a una donna che ride, un anziano e un bambino che spezza il pane, con i tendoni illuminati, il Duomo e la fontana alle spalle.',
				fetchpriority: 'high',
				height: '1024',
				// The build names the file after its contents, so a new painting has a new address and no kept copy outlives it.
				src: '/src/festival/painting.webp',
				width: '1536'
			})
		),
		h.nav
			.class('poster-links')
			.attr('aria-label', 'Informazioni sulla festa')
			.children(
				h.a
					.attr('href', 'https://www.google.com/maps/search/?api=1&query=Martignacco%2C+Udine%2C+Italia')
					.children('Mappa del paese'),
				h.a.attr('href', 'https://www.facebook.com/elpurcitinostarie/').children('La festa su Facebook')
			)
	)
}
