import {layerMcpView} from '@deslop/runtime/server/mcp-app'
import type {AppUri} from '@deslop/runtime/server/mcp-app'

import {MCP_CLIENT_HELPERS, MCP_ICON_STYLE} from './mcp.ts'

export const APPS: AppUri = 'ui://deploy/apps'

const STYLE = `
${MCP_ICON_STYLE}
#out .deploy-list{display:grid;gap:0;font:400 13px/20px var(--font-sans,system-ui,sans-serif)}
#out .deploy-group+.deploy-group{margin-top:8px;padding-top:8px;border-top:1px solid var(--hairline)}
#out .deploy-group-title{font:400 12px/16px var(--font-sans,system-ui,sans-serif);color:var(--ink3);margin:0 0 4px}
#out .deploy-item{display:grid;grid-template-columns:minmax(0,1fr) auto;align-items:center;column-gap:12px;min-height:32px;padding:4px 0;border-top:1px solid var(--hairline)}
#out .deploy-group>.deploy-item:first-child,#out .deploy-group-title+.deploy-item{border-top:0}
#out .deploy-item-main{display:flex;align-items:center;gap:8px;min-width:0}
#out .deploy-item-text{display:grid;min-width:0}
#out .deploy-item-name{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-weight:500}
#out .deploy-item-sub{min-width:0;overflow-wrap:anywhere;font:400 12px/16px var(--font-sans,system-ui,sans-serif);color:var(--ink3)}
#out .deploy-item-sub[data-tone='error']{color:var(--error)}
#out .deploy-item-meta{display:flex;align-items:center;gap:8px;justify-content:flex-end;white-space:nowrap;font:400 12px/16px var(--font-mono,ui-monospace,monospace);color:var(--ink3)}
#out .deploy-state-badge{display:inline-flex;align-items:center;gap:4px;font:400 12px/16px var(--font-sans,system-ui,sans-serif);color:var(--ink2)}
#out .deploy-state-dot{width:6px;height:6px;border-radius:50%;background:var(--inactive);flex:none}
#out .deploy-state-badge[data-tone='healthy']{color:var(--healthy)}
#out .deploy-state-badge[data-tone='healthy'] .deploy-state-dot{background:var(--healthy)}
#out .deploy-state-badge[data-tone='error']{color:var(--error)}
#out .deploy-state-badge[data-tone='error'] .deploy-state-dot{background:var(--error)}
#out .deploy-state-badge[data-tone='progress']{color:var(--progress)}
#out .deploy-state-badge[data-tone='progress'] .deploy-state-dot{background:var(--progress)}
#out .deploy-state-badge[data-tone='scheduled']{color:var(--scheduled)}
#out .deploy-state-badge[data-tone='scheduled'] .deploy-state-dot{background:var(--scheduled)}
#out .deploy-procs{grid-column:1 / -1;display:grid;margin:4px 0 0 24px;padding-left:8px;border-left:1px solid var(--hairline)}
#out .deploy-proc{display:grid;grid-template-columns:minmax(0,1fr) 52px 60px;align-items:center;column-gap:8px;min-height:24px;font:400 12px/16px var(--font-mono,ui-monospace,monospace)}
#out .deploy-proc-name{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--ink2)}
#out .deploy-proc-val{text-align:right;color:var(--ink3)}
#out .deploy-note{padding:4px 0;font:400 12px/16px var(--font-sans,system-ui,sans-serif);color:var(--ink3)}
#out .deploy-err{padding:4px 0;font:400 12px/16px var(--font-sans,system-ui,sans-serif);color:var(--error);overflow-wrap:anywhere}
@container view (width < 440px){
#out .deploy-item{grid-template-columns:minmax(0,1fr);row-gap:4px}
#out .deploy-item-meta{justify-content:flex-start;padding-left:24px}
#out .deploy-procs{margin-left:12px}
#out .deploy-proc{grid-template-columns:minmax(0,1fr) 44px 52px}
}
`

const SCRIPT = `
${MCP_CLIENT_HELPERS}
function heaviestProcess(nodes) {
  let best = {mib: -1, name: ''}
  const stack = Array.isArray(nodes) ? [...nodes] : []
  while (stack.length > 0) {
    const node = stack.pop()
    if (!node) continue
    if (typeof node.mib === 'number' && node.mib > best.mib) best = {mib: node.mib, name: String(node.name || '')}
    if (Array.isArray(node.children)) stack.push(...node.children)
  }
  return best.name
}
function statusBadge(tone, label) {
  const badge = el('span', 'deploy-state-badge')
  badge.setAttribute('data-tone', tone)
  const dot = el('span', 'deploy-state-dot')
  dot.setAttribute('aria-hidden', 'true')
  badge.append(dot, document.createTextNode(label))
  return badge
}
function appStatus(app) {
  if (app.failure) return {label: 'Failed', tone: 'error'}
  const state = String(app.state || '').toLowerCase()
  if (state === 'running' || state === 'active') return {label: 'Running', tone: 'healthy'}
  if (state.startsWith('activating')) return {label: 'Starting', tone: 'progress'}
  if (state.startsWith('deactivating')) return {label: 'Stopping', tone: 'progress'}
  if (state === 'inactive' || state === 'dead' || state === 'exited' || state === 'stopped') return {label: 'Stopped', tone: 'inactive'}
  return {label: app.state || 'Unknown', tone: 'inactive'}
}
function formatNext(iso) {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return String(iso)
  return 'Next ' + date.toLocaleTimeString([], {hour: '2-digit', minute: '2-digit'})
}
function renderProcesses(nodes, omitted) {
  const box = el('div', 'deploy-procs')
  const walk = (list, depth) => {
    for (const node of list) {
      const row = el('div', 'deploy-proc')
      const name = el('span', 'deploy-proc-name', node.detail ? node.name + ' · ' + node.detail : node.name)
      if (depth > 0) name.style.paddingLeft = Math.min(depth, 5) * 8 + 'px'
      row.append(name, el('span', 'deploy-proc-val', formatCpu(node.cpu)), el('span', 'deploy-proc-val', formatRam(node.mib)))
      box.append(row)
      if (Array.isArray(node.children) && node.children.length > 0) walk(node.children, depth + 1)
    }
  }
  walk(nodes, 0)
  if (typeof omitted === 'number' && omitted > 0) {
    box.append(el('div', 'deploy-note', '+' + omitted + ' more ' + (omitted === 1 ? 'process' : 'processes')))
  }
  return box
}
function render(data) {
  const root = el('div', 'deploy-list')
  const errors = Array.isArray(data.errors) ? data.errors : []
  const apps = Array.isArray(data.apps) ? data.apps : []
  const jobs = Array.isArray(data.jobs) ? data.jobs : []
  const exposures = Array.isArray(data.exposures) ? data.exposures : []
  for (const message of errors) root.append(el('div', 'deploy-err', String(message)))
  const groupCount = (apps.length > 0 ? 1 : 0) + (jobs.length > 0 ? 1 : 0) + (exposures.length > 0 ? 1 : 0)
  if (apps.length > 0) {
    const group = el('section', 'deploy-group')
    if (groupCount > 1) group.append(el('div', 'deploy-group-title', 'Apps'))
    for (const item of apps) {
      const row = el('div', 'deploy-item')
      const main = el('div', 'deploy-item-main')
      const text = el('div', 'deploy-item-text')
      text.append(el('span', 'deploy-item-name', String(item.name || item.id || '')))
      if (item.failure) {
        const sub = el('span', 'deploy-item-sub', String(item.failure))
        sub.setAttribute('data-tone', 'error')
        text.append(sub)
      }
      const fallback = String(item.id || '').startsWith('docker:') ? 'cube' : 'terminal'
      main.append(iconTile(item.name, fallback, heaviestProcess(item.processes)), text)
      const meta = el('div', 'deploy-item-meta')
      if (item.url) meta.append(el('span', '', hostOf(item.url)))
      else if (Array.isArray(item.ports) && item.ports.length > 0) meta.append(el('span', '', item.ports.map(p => ':' + p).join(' ')))
      const state = appStatus(item)
      meta.append(statusBadge(state.tone, state.label))
      row.append(main, meta)
      if (Array.isArray(item.processes) && item.processes.length > 0) {
        row.append(renderProcesses(item.processes, item.processesOmitted))
      }
      group.append(row)
    }
    root.append(group)
  }
  if (jobs.length > 0) {
    const group = el('section', 'deploy-group')
    if (groupCount > 1) group.append(el('div', 'deploy-group-title', 'Jobs'))
    for (const job of jobs) {
      const row = el('div', 'deploy-item')
      const main = el('div', 'deploy-item-main')
      const text = el('div', 'deploy-item-text')
      text.append(el('span', 'deploy-item-name', String(job.name || job.id || '')))
      if (job.failure) {
        const sub = el('span', 'deploy-item-sub', String(job.failure))
        sub.setAttribute('data-tone', 'error')
        text.append(sub)
      }
      main.append(iconTile(job.name, 'clock'), text)
      const meta = el('div', 'deploy-item-meta')
      if (job.failure) meta.append(statusBadge('error', 'Failed'))
      else if (job.running) meta.append(statusBadge('healthy', 'Running'))
      else if (job.next) meta.append(statusBadge('scheduled', formatNext(job.next)))
      else meta.append(statusBadge('inactive', 'Idle'))
      row.append(main, meta)
      group.append(row)
    }
    root.append(group)
  }
  if (exposures.length > 0) {
    const group = el('section', 'deploy-group')
    if (groupCount > 1) group.append(el('div', 'deploy-group-title', 'HTTPS'))
    for (const site of exposures) {
      const row = el('div', 'deploy-item')
      const main = el('div', 'deploy-item-main')
      const text = el('div', 'deploy-item-text')
      text.append(el('span', 'deploy-item-name', hostOf(site.url) || String(site.name || '')))
      if (site.failure) {
        const sub = el('span', 'deploy-item-sub', String(site.failure))
        sub.setAttribute('data-tone', 'error')
        text.append(sub)
      }
      main.append(iconTile('', 'globe'), text)
      const meta = el('div', 'deploy-item-meta')
      if (typeof site.port === 'number') meta.append(el('span', '', ':' + site.port))
      meta.append(statusBadge(site.failure ? 'error' : 'healthy', site.access === 'public' ? 'Public' : 'Tailnet'))
      row.append(main, meta)
      group.append(row)
    }
    root.append(group)
  }
  if (apps.length === 0 && jobs.length === 0 && exposures.length === 0 && errors.length === 0) {
    root.append(el('div', 'deploy-note', 'No matching items'))
  }
  return root
}
`

// Renders the exact items returned by list_apps directly from the host bridge without a second read.
export const appsResource = layerMcpView({
	name: 'Deploy apps',
	script: SCRIPT,
	style: STYLE,
	tool: 'list_apps',
	uri: APPS
})
