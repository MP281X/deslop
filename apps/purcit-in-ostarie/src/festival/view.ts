import {Array, Option} from 'effect'

import type {WebHost} from '@deslop/components/web/page'

const SECTIONS = ['programma', 'festa', 'menu', 'storia', 'foto', 'illustrazione'] as const
const NAMED_SECTIONS = [
	{id: 'programma', label: 'Programma'},
	{id: 'menu', label: 'Menù'},
	{id: 'storia', label: 'Storia'},
	{id: 'foto', label: 'Foto'}
] as const

// Past editions, as told by the authors credited under them: nothing here announces this year's.
const STORY = [
	{
		text: 'Per riportare la gente in piazza, Martignacco unisce la tradizione contadina del purcitâ (la lavorazione del maiale) alla festa di San Biagio, il 3\u00A0febbraio.',
		title: 'L’idea',
		year: '1999'
	},
	{
		text: 'A febbraio, nella corte dell’Osteria di Lenot, i norcini mostrano il loro mestiere sotto un tendone di sette metri per dieci. Alle degustazioni si affiancano musica, teatro e giochi per bambini. Da questa prima festa nasce il Comitato del Purcit in Ostarie.',
		title: 'La prima festa',
		year: '2000'
	},
	{
		text: 'I macellai del paese scelgono un’etichetta comune per i loro prodotti. Inaugurazione e premiazioni si svolgono sotto la neve.',
		title: 'La decima edizione',
		year: '2009'
	},
	{
		text: 'A Martignacco arrivano ospiti e produttori da altre regioni italiane, dall’Austria, dalla Slovenia e dalla Croazia. Nel 2013 i volontari sono circa 130.',
		title: 'Oltre confine',
		year: '2012–2013'
	}
] as const

// Dishes with real photos come first in `Menù`, followed by the two illustrated ones.
const DISHES = [
	{
		alt: 'Piatto di salame con cipolla stufata e polenta abbrustolita',
		name: 'Salame con cipolla e polenta',
		src: '/src/festival/photos/salame-cipolla-polenta.avif'
	},
	{
		alt: 'Piatto di musetto a fette con polenta abbrustolita',
		name: 'Musetto e polenta',
		src: '/src/festival/photos/musetto-polenta.avif'
	},
	{alt: 'Piatto fondo di orzotto caldo', name: 'Orzotto', src: '/src/festival/photos/orzotto.avif'},
	{
		alt: 'Crostini di pane con prosciutto cotto e cren grattugiato',
		name: 'Crostini con prosciutto e cren',
		src: '/src/festival/photos/crostini-prosciutto-cren.avif'
	}
] as const

// Past festival photos: each ships a phone and a large-screen AVIF, with focal points that keep faces whole.
const PHOTOS = [
	{
		alt: 'Taglio del nastro tricolore sotto il tendone della festa',
		focus: '50% 24%',
		height: '426',
		lg: '/src/festival/photos/taglio-nastro-lg.avif 1200w',
		shape: 'lead',
		sizes: '(min-width: 72rem) 29vw, (min-width: 40rem) 50vw, 100vw',
		sm: '/src/festival/photos/taglio-nastro-sm.avif',
		smW: '640w',
		width: '640'
	},
	{
		alt: 'Motocicletta d’epoca rossa e nera al raduno storico',
		focus: '50% 56%',
		height: '852',
		lg: '/src/festival/photos/moto-storica-lg.avif 860w',
		shape: 'narrow',
		sizes: '(min-width: 72rem) 15vw, (min-width: 40rem) 17vw, 33vw',
		sm: '/src/festival/photos/moto-storica-sm.avif',
		smW: '480w',
		width: '480'
	},
	{
		alt: 'Due volontari sorridenti dietro il bancone della cucina',
		focus: '50% 26%',
		height: '852',
		lg: '/src/festival/photos/volontari-cucina-lg.avif 860w',
		shape: 'narrow',
		sizes: '(min-width: 72rem) 15vw, (min-width: 40rem) 17vw, 33vw',
		sm: '/src/festival/photos/volontari-cucina-sm.avif',
		smW: '480w',
		width: '480'
	},
	{
		alt: 'Auto d’epoca rosse e verdi parcheggiate in fila al sole',
		focus: '50% 52%',
		height: '852',
		lg: '/src/festival/photos/auto-rossa-verde-lg.avif 860w',
		shape: 'narrow',
		sizes: '(min-width: 72rem) 15vw, (min-width: 40rem) 17vw, 33vw',
		sm: '/src/festival/photos/auto-rossa-verde-sm.avif',
		smW: '480w',
		width: '480'
	},
	{
		alt: 'Piazza davanti alla chiesa di Martignacco con visitatori e auto storiche',
		focus: '50% 60%',
		height: '360',
		lg: '/src/festival/photos/piazza-chiesa-lg.avif 1200w',
		shape: 'wide',
		sizes: '(min-width: 72rem) 29vw, (min-width: 40rem) 50vw, 100vw',
		sm: '/src/festival/photos/piazza-chiesa-sm.avif',
		smW: '640w',
		width: '640'
	},
	{
		alt: 'Famiglie e visitatori seduti ai tavoli arancioni sotto il tendone',
		focus: '55% 42%',
		height: '720',
		lg: '/src/festival/photos/tavoli-tendone-lg.avif 960w',
		shape: 'half',
		sizes: '(min-width: 72rem) 15vw, (min-width: 40rem) 25vw, 50vw',
		sm: '/src/festival/photos/tavoli-tendone-sm.avif',
		smW: '540w',
		width: '540'
	},
	{
		alt: 'Volontario sorridente nella cucina allestita per la festa',
		focus: '48% 26%',
		height: '720',
		lg: '/src/festival/photos/cucina-lg.avif 960w',
		shape: 'half',
		sizes: '(min-width: 72rem) 15vw, (min-width: 40rem) 25vw, 50vw',
		sm: '/src/festival/photos/cucina-sm.avif',
		smW: '540w',
		width: '540'
	},
	{
		alt: 'Gruppo di amici sorridenti sotto il tendone della festa',
		focus: '50% 34%',
		height: '480',
		lg: '/src/festival/photos/amici-festa-lg.avif 1200w',
		shape: 'lead',
		sizes: '(min-width: 72rem) 29vw, (min-width: 40rem) 50vw, 100vw',
		sm: '/src/festival/photos/amici-festa-sm.avif',
		smW: '640w',
		width: '640'
	},
	{
		alt: 'Tre berline nere d’epoca affiancate in piazza',
		focus: '50% 52%',
		height: '360',
		lg: '/src/festival/photos/tre-auto-nere-lg.avif 1200w',
		shape: 'feature',
		sizes: '(min-width: 72rem) 29vw, (min-width: 40rem) 34vw, 67vw',
		sm: '/src/festival/photos/tre-auto-nere-sm.avif',
		smW: '640w',
		width: '640'
	},
	{
		alt: 'Auto d’epoca blu e bianca parcheggiate sotto i cipressi',
		focus: '55% 56%',
		height: '852',
		lg: '/src/festival/photos/auto-blu-bianca-lg.avif 860w',
		shape: 'narrow',
		sizes: '(min-width: 72rem) 15vw, (min-width: 40rem) 17vw, 33vw',
		sm: '/src/festival/photos/auto-blu-bianca-sm.avif',
		smW: '480w',
		width: '480'
	}
] as const

// Only what is confirmed: each event, what is known of it, and where its drawing sits in `icons.avif`.
const PROGRAMME = [
	{
		events: [
			{about: Option.some('Dimostrazioni di lavorazione del maiale'), art: '0 75%', name: 'Il mestiere del norcino'},
			{
				about: Option.some('Vecchia parrocchiale di Santa\u00A0Maria Maggiore e ville del territorio'),
				art: '100% 0',
				name: 'Visite guidate'
			},
			{about: Option.some('Presentazione del libro'), art: '0 25%', name: 'Il Purcit dal cjot al camarin'}
		],
		title: 'Tradizione e cultura'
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
	{about: Option.none(), art: '50% 0', name: 'Specialità norcine friulane e degustazioni'}
] as const

// Each event's name beside its drawing, over what is known of it.
function drawEvents(
	h: WebHost,
	events: readonly {readonly about: Option.Option<string>; readonly art: string; readonly name: string}[]
) {
	return Array.map(events, event =>
		h.li
			.attr('style', `--art: ${event.art}`)
			.children(h.h4.children(event.name), Option.getOrUndefined(Option.map(event.about, about => h.p.children(about))))
	)
}

// The festival's public page: one section at a time under a header that stays on screen, with no script.
export function FestivalPage(h: WebHost) {
	return h.div.class('page').children(
		...Array.map(SECTIONS, section => h.span.class('state').attr('id', `nav-${section}`)),
		h.header.class('head').children(
			h.div
				.class('bar')
				.children(
					h.h1.children(
						h.a
							.attr('href', '#festa')
							.children(
								h.img.attrs({
									alt: 'El Purcît in Ostarie',
									height: '216',
									lang: 'fur',
									src: '/src/festival/wordmark.webp',
									width: '480'
								})
							)
					),
					...Array.map(NAMED_SECTIONS, section =>
						h.span.class(`current current-${section.id}`).attr('aria-hidden', 'true').children(section.label)
					),
					...Array.map(SECTIONS, section =>
						h.a
							.class(`toggle open open-${section}`)
							.attrs({'aria-expanded': 'false', 'aria-label': 'Apri il menu', href: `#nav-${section}`})
					),
					...Array.map(SECTIONS, section =>
						h.a
							.class(`toggle close close-${section}`)
							.attrs({'aria-expanded': 'true', 'aria-label': 'Chiudi il menu', href: `#${section}`})
					)
				),
			h.nav.attr('aria-label', 'Informazioni sulla festa').children(
				h.a.class('nav-programma').attr('href', '#programma').children('Programma'),
				h.a.class('nav-menu').attr('href', '#menu').children('Menù'),
				h.a.class('nav-storia').attr('href', '#storia').children('Storia'),
				h.a.class('nav-foto').attr('href', '#foto').children('Foto'),
				h.a
					.attr('href', 'https://www.google.com/maps/search/?api=1&query=Martignacco%2C+Udine%2C+Italia')
					.children('Mappa'),
				h.a.attr('href', 'https://www.facebook.com/elpurcitinostarie/').children('Facebook'),
				h.div
					.class('menu-foot')
					.attr('aria-hidden', 'true')
					.children(
						h.p
							.class('menu-dates')
							.children(
								h.span.children('29 gennaio'),
								h.span.children('7 febbraio'),
								h.span.class('menu-year').children('2027')
							),
						h.p.class('menu-edition').children(h.b.children('24ª'), ' edizione')
					)
			)
		),
		h.main.children(
			h.section
				.class('festa')
				.attrs({'aria-label': 'Festa', id: 'festa'})
				.children(
					h.div.class('hero').children(
						// The size keeps the illustration's room while it loads; tapping it opens its CC BY-SA credit.
						h.a
							.class('hero-link')
							.attr('href', '#illustrazione')
							.children(
								h.img.attrs({
									alt: 'Illustrazione della chiesa di Santa Maria Assunta a Martignacco: sul sagrato la gente si ritrova attorno a una tavola imbandita. Apri i crediti dell’illustrazione.',
									decoding: 'async',
									height: '887',
									loading: 'lazy',
									src: '/src/festival/festa.avif',
									width: '1774'
								})
							),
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
						)
				),
			h.section
				.class('programme')
				.attrs({'aria-labelledby': 'programma-title', id: 'programma'})
				.children(
					h.h2.attr('id', 'programma-title').children('Programma'),
					...Array.map(PROGRAMME, group =>
						h.section.children(h.h3.children(group.title), h.ul.children(...drawEvents(h, group.events)))
					)
				),
			h.section
				.class('menu')
				.attrs({'aria-labelledby': 'menu-title', id: 'menu'})
				.children(
					h.h2.attr('id', 'menu-title').children('Menù'),
					h.section.children(
						h.h3.children('A tavola'),
						h.ul.children(
							...Array.map(DISHES, dish =>
								h.li
									.class('dish')
									.children(
										h.img.attrs({
											alt: dish.alt,
											decoding: 'async',
											height: '360',
											loading: 'lazy',
											src: dish.src,
											width: '360'
										}),
										h.h4.children(dish.name)
									)
							),
							...drawEvents(h, MENU)
						)
					)
				),
			h.section
				.class('story')
				.attrs({'aria-labelledby': 'storia-title', id: 'storia'})
				.children(
					h.h2.attr('id', 'storia-title').children('Storia'),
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
				),
			h.section
				.class('photos')
				.attrs({'aria-labelledby': 'foto-title', id: 'foto'})
				.children(
					h.h2.attr('id', 'foto-title').children('Foto'),
					h.div
						.class('wall')
						.children(
							...Array.map(PHOTOS, photo =>
								h.figure
									.class(`frame ${photo.shape}`)
									.children(
										h.img.attrs({
											alt: photo.alt,
											decoding: 'async',
											height: photo.height,
											loading: 'lazy',
											sizes: photo.sizes,
											src: photo.sm,
											srcset: `${photo.sm} ${photo.smW}, ${photo.lg}`,
											style: `object-position: ${photo.focus}`,
											width: photo.width
										})
									)
							)
						)
				),
			h.section
				.class('credit')
				.attrs({'aria-labelledby': 'illustrazione-title', id: 'illustrazione'})
				.children(
					h.h2.attr('id', 'illustrazione-title').children('Illustrazione'),
					h.p.children(
						'Illustrazione generata e modificata a partire dalla fotografia ',
						h.a
							.attr(
								'href',
								'https://commons.wikimedia.org/wiki/File:Chiesa_di_Santa_Maria_Assunta_(Martignacco)_01.jpg'
							)
							.children('Chiesa di Santa Maria Assunta (Martignacco) 01'),
						' di Threecharlie, distribuita con licenza ',
						h.a
							.attrs({href: 'https://creativecommons.org/licenses/by-sa/4.0/deed.it', rel: 'license'})
							.children('CC BY-SA 4.0'),
						'.'
					),
					h.a.class('back').attr('href', '#festa').children('Torna alla festa')
				)
		)
	)
}
