import {Array, Option, Struct} from 'effect'

import type {WebHost} from '@deslop/components/web/page'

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
		file: 'salame-cipolla-polenta',
		name: 'Salame con cipolla e polenta'
	},
	{alt: 'Piatto di musetto a fette con polenta abbrustolita', file: 'musetto-polenta', name: 'Musetto e polenta'},
	{alt: 'Piatto fondo di orzotto caldo', file: 'orzotto', name: 'Orzotto'},
	{
		alt: 'Crostini di pane con prosciutto cotto e cren grattugiato',
		file: 'crostini-prosciutto-cren',
		name: 'Crostini con prosciutto e cren'
	}
] as const

const MENU = [
	{art: '0 0', name: 'Porchetta alla brace'},
	{art: '50% 0', name: 'Specialità norcine friulane e degustazioni'}
] as const

// Past festival photos: each ships a phone and a large-screen AVIF, with focal points that keep faces and vehicles whole.
const PHOTOS = [
	{
		alt: 'Taglio del nastro tricolore sotto il tendone della festa',
		file: 'taglio-nastro',
		focus: '50% 24%',
		height: '426',
		large: '1200',
		shape: 'lead',
		width: '640'
	},
	{
		alt: 'Motocicletta d’epoca rossa e nera al raduno storico',
		file: 'moto-storica',
		focus: '50% 56%',
		height: '852',
		large: '860',
		shape: 'tall',
		width: '480'
	},
	{
		alt: 'Due volontari sorridenti dietro il bancone della cucina',
		file: 'volontari-cucina',
		focus: '50% 26%',
		height: '852',
		large: '860',
		shape: 'tall',
		width: '480'
	},
	{
		alt: 'Auto d’epoca rosse e verdi parcheggiate in fila al sole',
		file: 'auto-rossa-verde',
		focus: '50% 52%',
		height: '852',
		large: '860',
		shape: 'tall',
		width: '480'
	},
	{
		alt: 'Piazza davanti alla chiesa di Martignacco con visitatori e auto storiche',
		file: 'piazza-chiesa',
		focus: '50% 58%',
		height: '360',
		large: '1200',
		shape: 'wide',
		width: '640'
	},
	{
		alt: 'Tre berline nere d’epoca affiancate in piazza',
		file: 'tre-auto-nere',
		focus: '50% 62%',
		height: '360',
		large: '1200',
		shape: 'wide',
		width: '640'
	},
	{
		alt: 'Famiglie e visitatori seduti ai tavoli arancioni sotto il tendone',
		file: 'tavoli-tendone',
		focus: '55% 42%',
		height: '720',
		large: '960',
		shape: 'tall',
		width: '540'
	},
	{
		alt: 'Volontario sorridente nella cucina allestita per la festa',
		file: 'cucina',
		focus: '48% 26%',
		height: '720',
		large: '960',
		shape: 'tall',
		width: '540'
	},
	{
		alt: 'Auto d’epoca blu e bianca parcheggiate sotto i cipressi',
		file: 'auto-blu-bianca',
		focus: '55% 56%',
		height: '852',
		large: '860',
		shape: 'tall',
		width: '480'
	},
	{
		alt: 'Gruppo di amici sorridenti sotto il tendone della festa',
		file: 'amici-festa',
		focus: '50% 34%',
		height: '480',
		large: '1200',
		shape: 'lead',
		width: '640'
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

// A photo in the size its place needs: `sizes` is how wide it stands, `large` how many pixels its bigger file has.
function picture(
	h: WebHost,
	photo: {
		readonly alt: string
		readonly file: string
		readonly focus?: string
		readonly height: string
		readonly large: string
		readonly sizes: string
		readonly width: string
	}
) {
	const file = `/src/festival/photos/${photo.file}`
	return h.img.attrs({
		alt: photo.alt,
		decoding: 'async',
		height: photo.height,
		loading: 'lazy',
		sizes: photo.sizes,
		src: `${file}-sm.avif`,
		srcset: `${file}-sm.avif ${photo.width}w, ${file}-lg.avif ${photo.large}w`,
		style: `object-position: ${photo.focus ?? 'center'}`,
		width: photo.width
	})
}

// The festival's public page: hero and programme on home, or one section at a time under a sticky header, even without script.
export function FestivalPage(h: WebHost) {
	const sections = ['festa', ...Array.map(NAMED_SECTIONS, Struct.get('id'))]
	return h.div.class('page').children(
		// The address says which section shows and, on a phone, whether the menu covers it. These two marks never scroll, so the menu opens and closes over the same place.
		...Array.flatMap(sections, section => [
			h.span.class(`mark unfolded in-${section}`).id(`nav-${section}`),
			h.span.class(`mark in-${section}`).id(`read-${section}`)
		]),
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
						h.span.class(`current in-${section.id}`).attr('aria-hidden', 'true').children(section.label)
					),
					...Array.flatMap(sections, section => [
						h.a
							.class(`toggle open in-${section}`)
							.attrs({'aria-expanded': 'false', 'aria-label': 'Apri il menu', href: `#nav-${section}`}),
						h.a
							.class(`toggle close in-${section}`)
							.attrs({'aria-expanded': 'true', 'aria-label': 'Chiudi il menu', href: `#read-${section}`})
					])
				),
			h.nav.attr('aria-label', 'Informazioni sulla festa').children(
				...Array.map(NAMED_SECTIONS, section =>
					h.a.class(`nav-${section.id}`).attr('href', `#${section.id}`).children(section.label)
				),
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
				.class('festa in-festa')
				.attrs({'aria-label': 'Festa', id: 'festa'})
				.children(
					h.div
						.class('hero')
						.children(
							h.img.attrs({
								alt: 'Illustrazione della chiesa di Santa Maria Assunta a Martignacco: sul sagrato la gente si ritrova attorno a una tavola imbandita.',
								decoding: 'async',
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
						)
				),
			h.section
				.class('programme in-programma')
				.attrs({'aria-labelledby': 'programma-title', id: 'programma'})
				.children(
					h.h2.attr('id', 'programma-title').children('Programma'),
					...Array.map(PROGRAMME, group =>
						h.section.children(
							h.h3.children(group.title),
							h.ul.children(
								...Array.map(group.events, event =>
									h.li
										.attr('style', `--art: ${event.art}`)
										.children(
											h.h4.children(event.name),
											Option.getOrUndefined(Option.map(event.about, about => h.p.children(about)))
										)
								)
							)
						)
					)
				),
			h.section
				.class('menu in-menu')
				.attrs({'aria-labelledby': 'menu-title', id: 'menu'})
				.children(
					h.h2.attr('id', 'menu-title').children('Menù'),
					h.ul.children(
						...Array.map(DISHES, dish =>
							h.li
								.class('dish')
								.children(
									picture(h, {
										...dish,
										height: '360',
										large: '800',
										sizes: '(min-width: 80rem) 24rem, (min-width: 40rem) 31vw, 22vw',
										width: '360'
									}),
									h.h4.children(dish.name)
								)
						),
						...Array.map(MENU, dish =>
							h.li
								.class('dish')
								.children(
									h.span.class('dish-art').attrs({'aria-hidden': 'true', style: `--art: ${dish.art}`}),
									h.h4.children(dish.name)
								)
						)
					)
				),
			h.section
				.class('story in-storia')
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
				.class('photos in-foto')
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
										picture(h, {
											...photo,
											sizes:
												photo.shape === 'tall'
													? '(min-width: 80rem) 20rem, (min-width: 40rem) 25vw, 50vw'
													: '(min-width: 80rem) 40rem, (min-width: 40rem) 50vw, 100vw'
										})
									)
							)
						)
				)
		)
	)
}
