import {Effect} from 'effect'

import {renderDocument} from '@deslop/components/web/document'

import {Festival, PAINTING} from '#festival/shared.ts'
import {directions} from '#festival/view.ts'

const festival = Festival.current
export const page = Effect.map(
	renderDocument('Festival', h =>
		h.main.children(
			h.header.children(
				h.p.class('occasion').children(festival.occasion),
				h.h1
					.attrs({'aria-label': festival.name, lang: 'fur'})
					.children(h.span.children('El Purcît '), h.i.children('in '), h.span.children('Ostarie')),
				h.p.class('town').children(`Sagra di ${festival.town}`),
				h.p.class('province').children('Friuli Venezia Giulia')
			),
			h.figure.children(
				h.img.attrs({
					alt: 'Il purcît davanti ai chioschi illuminati e alle tavolate in piazza.',
					fetchpriority: 'high',
					height: '1024',
					src: PAINTING,
					width: '1536'
				})
			),
			directions(h, festival)
		)
	),
	body => ({
		body,
		description: `${festival.name}, la sagra di San Biagio a ${festival.town}, in provincia di Udine. Mappa del paese e aggiornamenti sulla festa.`,
		lang: 'it',
		stylesheet: '@deslop/components/web/purcit.css',
		theme: '#fff0d6'
	})
)
