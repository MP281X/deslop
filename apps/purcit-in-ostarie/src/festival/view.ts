import {Array, Option} from 'effect'

import type {WebHost} from '@deslop/components/web/page'

// Past editions, as told by the authors credited under them: nothing here announces this year's.
const STORY = [
	{
		text: 'Come riportare la gente in piazza? A Martignacco la risposta arriva dalla tradizione contadina del purcitâ, la lavorazione del maiale, e dalla festa di San Biagio, il 3\u00A0febbraio.',
		title: 'L’idea',
		year: '1999'
	},
	{
		text: 'A febbraio, nella corte dell’Osteria di Lenot, sotto un tendone di sette metri per dieci, i norcini mostrano il loro mestiere. Tra una degustazione e l’altra c’è spazio per la musica, il teatro e i giochi dei bambini. Da quell’esperienza nasce il Comitato del Purcit in Ostarie.',
		title: 'La prima festa',
		year: '2000'
	},
	{
		text: 'Per la decima edizione i macellai del paese scelgono un’etichetta comune per i loro prodotti. La neve accompagna l’inaugurazione e le premiazioni.',
		title: 'Il decennale sotto la neve',
		year: '2009'
	},
	{
		text: 'A Martignacco si incontrano ospiti e produttori di altre regioni italiane, dell’Austria, della Slovenia e della Croazia. Nel 2013 la festa conta circa 130 volontari.',
		title: 'Oltre confine',
		year: '2012–2013'
	}
] as const

// Only what is confirmed: each event, what is known of it, and where its drawing sits in `icons.avif`.
const PROGRAMME = [
	{
		events: [
			{about: Option.some('Dimostrazioni di lavorazione del maiale'), art: '0 75%', name: 'Il mestiere del norcino'},
			{
				about: Option.some('Vecchia parrocchiale di Santa Maria Maggiore e ville del territorio'),
				art: '100% 0',
				name: 'Visite guidate'
			},
			{about: Option.some('Presentazione del libro'), art: '0 25%', name: 'Il Purcit dal cjot al camarin'}
		],
		title: 'Alla scoperta di Martignacco'
	},
	{
		events: [
			{about: Option.none(), art: '50% 25%', name: 'Marcia di San Blas'},
			{about: Option.none(), art: '50% 75%', name: 'Tornei sportivi'},
			{about: Option.none(), art: '100% 25%', name: 'Raduno di auto e moto storiche'}
		],
		title: 'Sport e motori'
	},
	{
		events: [
			{about: Option.none(), art: '0 50%', name: 'Musica dal vivo'},
			{about: Option.none(), art: '100% 75%', name: 'Attività per famiglie e bambini'}
		],
		title: 'Musica e famiglie'
	},
	{
		events: [
			{about: Option.none(), art: '0 100%', name: 'Cena benefica'},
			{about: Option.none(), art: '50% 50%', name: 'Iniziative per il dono del sangue'}
		],
		title: 'Solidarietà'
	}
] as const

const MENU = [
	{about: Option.none(), art: '0 0', name: 'Porchetta alla brace'},
	{about: Option.none(), art: '50% 0', name: 'Degustazioni e specialità norcine friulane'}
] as const

// Each event's name beside its drawing, over what is known of it.
function drawEvents(
	h: WebHost,
	events: readonly {readonly about: Option.Option<string>; readonly art: string; readonly name: string}[]
) {
	return h.ul.children(
		...Array.map(events, event =>
			h.li
				.attr('style', `--art: ${event.art}`)
				.children(
					h.h4.children(event.name),
					Option.getOrUndefined(Option.map(event.about, about => h.p.children(about)))
				)
		)
	)
}

// The festival's public page: its dates over the illustration, then the programme, the menu and the story in sight.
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
				h.a.attr('href', '#menu').children('Menù'),
				h.a.attr('href', '#storia').children('Storia'),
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
					...Array.map(PROGRAMME, group => h.section.children(h.h3.children(group.title), drawEvents(h, group.events)))
				),
			h.section
				.class('menu')
				.attrs({'aria-labelledby': 'menu'})
				.children(
					h.h2.attr('id', 'menu').children('Menù'),
					h.section.children(h.h3.children('A tavola'), drawEvents(h, MENU))
				),
			h.section
				.class('story')
				.attrs({'aria-labelledby': 'storia'})
				.children(
					h.h2.attr('id', 'storia').children('La storia'),
					...Array.map(STORY, chapter =>
						h.section.children(
							h.h3.children(h.span.class('when').children(chapter.year), ' ', chapter.title),
							h.p.children(chapter.text)
						)
					),
					h.p
						.class('source')
						.children(
							'Dal racconto di Edi Picco e Beppino Tosolini, «El Purcit in ostarie ovvero storia di una scommessa vinta per Martignacco», pp.\u00A0943–\u2060950.'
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
