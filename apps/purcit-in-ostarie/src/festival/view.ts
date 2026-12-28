import {Array, Predicate} from 'effect'

import type {WebHost} from '@deslop/components/web/page'

// Only what is confirmed: each group's events, what is known of each, and where its drawing sits in `icons.avif`.
const PROGRAMME = [
	{
		events: [
			{about: 'Degustazioni e specialità norcine friulane', art: '0 0', name: 'Porchetta alla brace'},
			{about: 'Dimostrazioni di lavorazione del maiale', art: '50% 0', name: 'Il mestiere del norcino'}
		],
		title: 'A tavola'
	},
	{
		events: [
			{
				about: 'Vecchia parrocchiale di Santa Maria Maggiore e ville del territorio',
				art: '100% 0',
				name: 'Visite guidate'
			},
			{about: 'Presentazione del libro', art: '0 50%', name: 'Il Purcit dal cjot al camarin'}
		],
		title: 'Alla scoperta di Martignacco'
	},
	{
		events: [
			{about: 'In programma anche tornei sportivi', art: '50% 50%', name: 'Marcia di San Blas'},
			{about: undefined, art: '100% 50%', name: 'Raduno di auto e moto storiche'},
			{about: 'In programma anche attività per famiglie e bambini', art: '0 100%', name: 'Musica dal vivo'}
		],
		title: 'Sport e festa'
	},
	{events: [{about: 'Iniziative per il dono del sangue', art: '50% 100%', name: 'Cena benefica'}], title: 'Solidarietà'}
] as const

// The festival's public page: its dates over the illustration, then the whole programme in sight.
export function FestivalPage(h: WebHost) {
	return h.div.class('page').children(
		h.header.class('bar').children(
			h.h1.children(
				h.img.attrs({
					alt: 'El Purcît in Ostarie',
					height: '216',
					lang: 'fur',
					src: '/src/festival/wordmark.webp',
					width: '480'
				})
			),
			h.nav.attr('aria-label', 'Informazioni sulla festa').children(
				h.a.attr('href', '#programma').children('Programma'),
				h.a
					.class('map')
					.attr('href', 'https://www.google.com/maps/search/?api=1&query=Martignacco%2C+Udine%2C+Italia')
					.children(
						// A phone names the drawn map; a wide page has room to say what it is for.
						h.span.class('narrow').children('Mappa'),
						h.span.class('wide').children('Come arrivare')
					)
			)
		),
		h.main.children(
			h.div.class('hero').children(
				// The size keeps the illustration's room while it loads.
				h.img.attrs({
					alt: 'Illustrazione della chiesa di Santa Maria Assunta a Martignacco: sul sagrato la gente si ritrova attorno a una tavola imbandita.',
					fetchpriority: 'high',
					height: '887',
					src: '/src/festival/festa.avif',
					width: '1774'
				}),
				h.p
					.class('dates')
					.children(
						h.time.attr('datetime', '2027-01-29').children('29 gennaio'),
						h.span.class('spoken').children(' – '),
						h.time.attr('datetime', '2027-02-07').children('7 febbraio'),
						h.span.class('year').children(' 2027')
					)
			),
			h.div
				.class('intro')
				.children(
					h.p.children('La festa di San Biagio ', h.br, 'a Martignacco'),
					h.p.class('edition').children(h.b.children('24ª'), ' edizione')
				),
			h.section
				.class('programme')
				.attrs({'aria-labelledby': 'programma'})
				.children(
					h.h2.attr('id', 'programma').children('Programma'),
					...Array.map(PROGRAMME, group =>
						h.section.children(
							h.h3.children(group.title),
							h.dl.children(
								...Array.map(group.events, event =>
									h.div
										.attr('style', `--art: ${event.art}`)
										.children(
											h.dt.children(event.name),
											Predicate.isNotUndefined(event.about) && h.dd.children(event.about)
										)
								)
							)
						)
					)
				)
		),
		h.footer.children(
			h.a.attr('href', 'https://www.facebook.com/elpurcitinostarie/').children('La festa su Facebook'),
			h.p.children(
				'Illustrazione generata da una ',
				h.a
					.attr('href', 'https://commons.wikimedia.org/wiki/File:Chiesa_di_Santa_Maria_Assunta_(Martignacco)_01.jpg')
					.children('foto di Threecharlie'),
				' ·\u00A0',
				h.a
					.attrs({href: 'https://creativecommons.org/licenses/by-sa/4.0/deed.it', rel: 'license'})
					.children('CC BY-SA 4.0')
			)
		)
	)
}
