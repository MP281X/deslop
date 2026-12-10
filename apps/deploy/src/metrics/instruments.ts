import {Metric} from 'effect'

// Metric flushes by how they ended.
export const flushes = Metric.counter('deploy.metric.flushes', {description: 'Metric flushes by outcome'})
// Units reported failed, by systemd scope.
export const failedUnits = Metric.gauge('deploy.units.failed', {description: 'Failed systemd units now'})
