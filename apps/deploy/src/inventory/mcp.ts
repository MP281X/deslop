import {Array, Formatter} from 'effect'

import {appMarks} from '@deslop/components/marks'
import {webPalettes} from '@deslop/components/tokens'

import {brands} from './screen.ts'

export const MCP_ICON_STYLE = `
#out .deploy-tile{align-items:center;justify-content:center;color:var(--ink3)}
#out .design-tile[data-pale]{background:${webPalettes.dark.tile}}
#out .deploy-tile>svg{width:14px;height:14px;display:block;flex:none}
`

// Shared client helpers for direct MCP result views: JSON payload decoding, real app/brand icons, and compact CPU/RAM formatters.
export const MCP_CLIENT_HELPERS = `
const APP_MARKS = ${Formatter.formatJson(appMarks)}
const BRAND_MARKS = ${Formatter.formatJson(Array.map(brands, entry => ({flags: entry.pattern.flags, pale: entry.pale, pattern: entry.pattern.source, source: entry.source})))}.map(entry=>({...entry,regex:new RegExp(entry.pattern,entry.flags)}))
const GLYPHS = {
  cpu: ['M5 5h14v14H5z M9 9h6v6H9z M9 2v3m6-3v3M9 19v3m6-3v3M2 9h3m-3 6h3m14-6h3m-3 6h3'],
  ram: ['M2 6h20v11H2z M5 10v3m4-3v3m4-3v3m4-3v3 M6 17v2m6-2v2m6-2v2'],
  disk: ['M3 13l3-9h12l3 9v7H3z M3 13h18 M6 16.5h1m3 0h1'],
  clock: ['M12 6v6l4 2', 'M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20'],
  cube: ['M12 3l8 4.5v9L12 21l-8-4.5v-9L12 3', 'M12 12l8-4.5', 'M12 12v9', 'M12 12L4 7.5'],
  globe: ['M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20', 'M2 12h20', 'M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10'],
  grid: ['M4 4h6v6H4z', 'M14 4h6v6h-6z', 'M4 14h6v6H4z', 'M14 14h6v6h-6z'],
  server: ['M4 5h16v5H4z', 'M4 14h16v5H4z', 'M8 7.5h.01', 'M8 16.5h.01'],
  terminal: ['M4 17l6-5-6-5', 'M12 19h8']
}
function el(tag, className, text) {
  const node = document.createElement(tag)
  if (className) node.className = className
  if (text !== undefined) node.textContent = text
  return node
}
function svgGlyph(kind) {
  const ns = 'http://www.w3.org/2000/svg'
  const svg = document.createElementNS(ns, 'svg')
  svg.setAttribute('viewBox', '0 0 24 24')
  svg.setAttribute('fill', 'none')
  svg.setAttribute('stroke', 'currentColor')
  svg.setAttribute('stroke-width', '1.8')
  svg.setAttribute('stroke-linecap', 'round')
  svg.setAttribute('stroke-linejoin', 'round')
  for (const d of GLYPHS[kind] ?? GLYPHS.terminal) {
    const path = document.createElementNS(ns, 'path')
    path.setAttribute('d', d)
    svg.append(path)
  }
  return svg
}
function iconTile(name, fallback = 'terminal', processHint = '') {
  const tile = el('span', 'design-tile deploy-tile')
  tile.setAttribute('aria-hidden', 'true')
  const token = String(name || '').toLowerCase().split(/[ -]/)[0]
  if (token && Object.hasOwn(APP_MARKS, token)) {
    const img = document.createElement('img')
    img.alt = ''
    img.setAttribute('data-pixel', '')
    img.src = APP_MARKS[token]
    tile.append(img)
    return tile
  }
  const haystack = processHint ? name + ' ' + processHint : String(name || '')
  const brand = BRAND_MARKS.find(entry => entry.regex.test(haystack))
  if (brand) {
    if (brand.pale) tile.setAttribute('data-pale', '')
    const img = document.createElement('img')
    img.alt = ''
    img.src = brand.source
    tile.append(img)
    return tile
  }
  const lower = String(name || '').toLowerCase()
  const glyph = lower === 'system'
    ? 'server'
    : lower === 'low impact' || lower === 'other'
      ? 'grid'
      : /minecraft|^container /i.test(String(name || ''))
        ? 'cube'
        : fallback
  tile.append(svgGlyph(glyph))
  return tile
}
function formatCpu(value) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '—'
  if (value === 0) return '0%'
  if (value > 0 && value < 0.1) return '<0.1%'
  return value.toFixed(1) + '%'
}
function formatRam(mib) {
  if (typeof mib !== 'number' || !Number.isFinite(mib)) return '—'
  if (mib >= 1024) return (mib / 1024).toFixed(1) + ' GB'
  return Math.round(mib) + ' MB'
}
function hostOf(url) {
  return String(url || '').replace(/^https?:\\/\\//, '').split('/')[0]
}
`
