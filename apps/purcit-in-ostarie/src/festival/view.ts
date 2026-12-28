import {Array} from 'effect'

import type {WebHost} from '@deslop/components/web/page'

// Only what is confirmed: each group's events, and what is known of each.
const PROGRAMME = [
	{
		events: [
			{about: 'Degustazioni e specialità norcine friulane', name: 'Porchetta alla brace'},
			{about: 'Dimostrazioni di lavorazione del maiale', name: 'Il mestiere del norcino'}
		],
		title: 'A tavola'
	},
	{
		events: [
			{about: 'Vecchia parrocchiale di Santa Maria Maggiore e ville del territorio', name: 'Visite guidate'},
			{about: 'Presentazione del libro', name: 'Il Purcit dal cjot al camarin'}
		],
		title: 'Alla scoperta di Martignacco'
	},
	{
		events: [
			{about: 'Marcia e tornei sportivi', name: 'Marcia di San Blas'},
			{about: 'Auto e moto d’epoca', name: 'Raduno storico'},
			{about: 'Musica dal vivo e attività per famiglie e bambini', name: 'In compagnia'}
		],
		title: 'Sport e festa'
	},
	{
		events: [{about: 'In programma anche iniziative per il dono del sangue', name: 'Cena benefica'}],
		title: 'Solidarietà'
	}
] as const

// The festival's public page: its dates over the illustration, then the whole programme in sight.
export function FestivalPage(h: WebHost) {
	return h.div.class('page').children(
		h.header
			.class('bar')
			.children(
				h.h1.children(
					h.img.attrs({
						alt: 'El Purcît in Ostarie',
						height: '216',
						lang: 'fur',
						src: '/src/festival/wordmark.webp',
						width: '480'
					})
				),
				h.nav
					.attr('aria-label', 'Informazioni sulla festa')
					.children(
						h.a.attr('href', '#programma').children('Programma'),
						h.a
							.class('map')
							.attr('href', 'https://www.google.com/maps/search/?api=1&query=Martignacco%2C+Udine%2C+Italia')
							.children('Come arrivare')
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
					// The year stands in the margin, under the dates.
					h.h2.attr('id', 'programma').children(h.span.attr('aria-hidden', 'true').children('2027'), 'Programma'),
					...Array.map(PROGRAMME, group =>
						h.section.children(
							h.h3.children(group.title),
							h.dl.children(
								...Array.map(group.events, event =>
									h.div.children(h.dt.children(event.name), h.dd.children(event.about))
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
