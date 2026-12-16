import {layerMcpView} from '@deslop/runtime/server/mcp-app'
import type {AppUri} from '@deslop/runtime/server/mcp-app'

import {MCP_CLIENT_HELPERS, MCP_ICON_STYLE} from '#inventory/mcp.ts'

export const RESOURCES: AppUri = 'ui://deploy/resources'

const STYLE = `
${MCP_ICON_STYLE}
#out .deploy-res{display:grid;gap:0;font:400 13px/20px var(--font-sans,system-ui,sans-serif)}
#out .deploy-res-head{display:flex;align-items:center;gap:8px;min-height:32px;padding:0 0 4px}
#out .deploy-res-host{font-weight:500;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
#out .deploy-res-meta{margin-left:auto;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font:400 12px/16px var(--font-mono,ui-monospace,monospace);color:var(--ink3)}
#out .deploy-res-err{padding:4px 0;font:400 12px/16px var(--font-sans,system-ui,sans-serif);color:var(--error);overflow-wrap:anywhere}
#out .deploy-res-row{display:grid;grid-template-columns:minmax(0,1fr) 68px 80px;align-items:center;column-gap:12px;min-height:32px}
#out .deploy-res-thead{min-height:24px;font:400 12px/16px var(--font-sans,system-ui,sans-serif);color:var(--ink3)}
#out .deploy-res-thead>span:not(:first-child){text-align:right}
#out .deploy-res-app{display:flex;align-items:center;gap:8px;min-width:0}
#out .deploy-res-name{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
#out .deploy-res-val{text-align:right;white-space:nowrap;font:400 12px/16px var(--font-mono,ui-monospace,monospace);color:var(--ink2)}
#out .deploy-res-plots.machine{grid-template-columns:repeat(3,minmax(0,1fr))}
#out .deploy-res-plots{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px;padding:8px 0}
#out .deploy-res-plot{display:grid;gap:4px;min-width:0}
#out .deploy-res-plot-head{width:16px;height:16px;color:var(--ink2)}
#out .deploy-res-plot-head svg{width:100%;height:100%}
#out .deploy-res-graph{position:relative}
#out .deploy-res-peak{width:5px;height:5px;position:absolute;transform:translate(-50%,-50%);border-radius:50%;background:currentColor}
#out .deploy-res-svg{display:block;width:100%;height:36px;overflow:visible}
#out .deploy-res-empty{overflow-wrap:anywhere;padding:8px 0;font:400 12px/16px var(--font-sans,system-ui,sans-serif);color:var(--ink3)}
@container view (width < 440px){
#out .deploy-res-row{grid-template-columns:minmax(84px,1fr) 1fr 1.08fr;column-gap:8px}
#out .deploy-res-plots{gap:8px}
}
`

const SCRIPT = `
${MCP_CLIENT_HELPERS}
function windowLabel(stepSeconds) {
  if (stepSeconds === 10) return '10 min'
  if (stepSeconds === 60) return '1 h'
  if (stepSeconds === 1440) return '24 h'
  if (stepSeconds === 10080) return '7 d'
  if (stepSeconds === 14400) return '10 d'
  if (stepSeconds === 43200) return '30 d'
  if (typeof stepSeconds === 'number' && stepSeconds > 0) return Math.round(stepSeconds) + ' min'
  return ''
}
function sparkline(title, points, scaleMax, unit, colorVar) {
  const box = el('div', 'deploy-res-plot')
  const measured = scaleMax > 0 ? points.filter(Number.isFinite) : []
  const peak = measured.length > 0 ? Math.max(...measured) : undefined
  const head = el('div', 'deploy-res-plot-head')
  head.append(svgGlyph(title === 'CPU' ? 'cpu' : title === 'RAM' ? 'ram' : 'disk'))
  head.title = title
  head.setAttribute('aria-hidden', 'true')
  box.setAttribute('role','img')
  box.setAttribute('aria-label', title + (peak === undefined ? ', not read' : ', peak ' + (unit === 'ram' ? formatRam(peak) : formatCpu(peak))))
  box.append(head)
  const graph = el('div', 'deploy-res-graph')
  box.append(graph)
  const ns = 'http://www.w3.org/2000/svg'
  const svg = document.createElementNS(ns, 'svg')
  svg.setAttribute('class', 'deploy-res-svg')
  svg.setAttribute('viewBox', '0 0 240 36')
  svg.setAttribute('preserveAspectRatio', 'none')
  svg.setAttribute('aria-hidden', 'true')
  if (peak === undefined) {
    graph.append(el('span','deploy-res-empty','—'))
    return box
  }
  const ceiling = scaleMax
  const step = points.length > 1 ? 240 / (points.length - 1) : 240
  let segment = []
  const flush = () => {
    if (segment.length === 0) return
    if (segment.length === 1) {
      const dot = document.createElementNS(ns, 'circle')
      dot.setAttribute('cx', segment[0][0].toFixed(1))
      dot.setAttribute('cy', segment[0][1].toFixed(1))
      dot.setAttribute('r', '1.5')
      dot.setAttribute('fill', colorVar)
      svg.append(dot)
    } else {
      const line = document.createElementNS(ns, 'polyline')
      line.setAttribute('fill', 'none')
      line.setAttribute('stroke', colorVar)
      line.setAttribute('stroke-width', '1.5')
      line.setAttribute('vector-effect','non-scaling-stroke')
      line.setAttribute('stroke-linejoin', 'round')
      line.setAttribute('stroke-linecap', 'round')
      line.setAttribute('points', segment.map(([x, y]) => x.toFixed(1) + ',' + y.toFixed(1)).join(' '))
      svg.append(line)
    }
    segment = []
  }
  for (let i = 0; i < points.length; i++) {
    const value = points[i]
    if (typeof value !== 'number' || !Number.isFinite(value)) {
      flush()
      continue
    }
    const clamped = Math.min(1, Math.max(0, value / ceiling))
    segment.push([i * step, 34 - clamped * 30])
  }
  flush()
  graph.append(svg)
  if (peak > 0) {
    const marker = el('i','deploy-res-peak')
    marker.style.left = (points.indexOf(peak) * step / 240 * 100) + '%'
    marker.style.top = (34 - Math.min(1, peak / ceiling) * 30) + 'px'
    marker.style.color = colorVar
    graph.append(marker)
  }
  return box
}
function render(data, args) {
  const root = el('div', 'deploy-res')
  const head = el('div', 'deploy-res-head')
  const single = data.apps?.length === 1 && data.series?.apps?.length === 1
  const heading = single ? data.apps[0].name : data.host || 'Machine'
  head.append(single ? iconTile(heading) : iconTile('deploy','server'), el('span','deploy-res-host',heading))
  const metaParts = []
  const win = windowLabel(data.stepSeconds)
  if (win) metaParts.push(win)
  const filter = typeof args?.app === 'string' ? args.app.trim() : ''
  if (data.apps?.length > 1 && (!data.series || data.series.apps?.length)) metaParts.push(args?.sort === 'cpu' ? 'CPU ↓' : 'RAM ↓')
  if (data.stale === true) metaParts.push('Stale')
  head.append(el('span', 'deploy-res-meta', metaParts.join(' · ')))
  root.append(head)
  if (data.error) root.append(el('div', 'deploy-res-err', String(data.error)))
  const apps = Array.isArray(data.apps) ? data.apps : []
  if (data.series && typeof data.series === 'object') {
    const plots = el('div', 'deploy-res-plots')
    const series = data.series.apps ?? []
    if (series.length) {
      const ramCapacity = data.now?.memoryTotalGiB * 1024
      for (const row of series) {
        const name = el('div','deploy-res-app')
        name.append(iconTile(row.name),el('span','deploy-res-name',row.name))
        const lanes=el('div','deploy-res-plots')
        lanes.append(sparkline('CPU',row.cpuPct,100,'cpu','var(--progress)'),sparkline('RAM',row.mib,ramCapacity,'ram','var(--scheduled)'))
        if(!single) root.append(name)
        root.append(lanes)
      }
      return root
    }
    if (!filter) {
      plots.classList.add('machine')
      plots.append(
        sparkline('Disk used',data.series.diskPct,100,'cpu','var(--ink2)'),
        sparkline('CPU', data.series.cpuPct, 100, 'cpu', 'var(--progress)'),
        sparkline('RAM', data.series.memoryPct, 100, 'cpu', 'var(--scheduled)')
      )
      root.append(plots)
      return root
    }
  }
  const rows = apps
  if (rows.length > 0) {
    const thead = el('div', 'deploy-res-row deploy-res-thead')
    thead.append(el('span', '', 'App'), el('span', '', 'Avg CPU'), el('span', '', 'Avg RAM'))
    root.append(thead)
    for (const item of rows) {
      const row = el('div', 'deploy-res-row')
      const appCell = el('span', 'deploy-res-app')
      appCell.append(
        iconTile(item.name, 'terminal'),
        el('span', 'deploy-res-name', String(item.name || ''))
      )
      row.append(appCell,el('span','deploy-res-val',formatCpu(item.cpu)),el('span','deploy-res-val',formatRam(item.mib)))
      root.append(row)
    }
  } else {
    root.append(el('div', 'deploy-res-empty', filter ? 'No matching apps for ' + filter : 'No readings in this window'))
  }
  return root
}
`

// Renders filtered read_resource_history results directly from the host bridge as minimal inline CPU/RAM graphics.
export const resourcesResource = layerMcpView({
	name: 'Deploy resources',
	script: SCRIPT,
	style: STYLE,
	tool: 'read_resource_history',
	uri: RESOURCES
})
