import type {Html} from 'effect/ui/html'

import {row} from '#src/web/styles/primitives.ts'

export const portfolioCv = {userSelect: 'text'} satisfies Html.Style

export const cvRole = {...row, gap: '0.5rem', whiteSpace: 'nowrap'} satisfies Html.Style

export const cvEntry = {breakInside: 'avoid'} satisfies Html.Style

export const portfolioCvBar = {zIndex: '30'} satisfies Html.Style
