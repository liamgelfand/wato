/** Minimal in-process Prometheus registry: enough for request and realtime dashboards without a dependency. */

const DURATION_BUCKETS_SEC = [0.01, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10]

type Labels = Record<string, string>

const labelKey = (labels: Labels) =>
  Object.entries(labels)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([k, v]) => `${k}="${v.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, '\\n')}"`)
    .join(',')

const line = (name: string, key: string, value: number) => `${name}${key ? `{${key}}` : ''} ${value}`

interface Histogram {
  buckets: number[]
  sum: number
  count: number
}

export class Metrics {
  private readonly counters = new Map<string, Map<string, number>>()
  private readonly histograms = new Map<string, Map<string, Histogram>>()
  private readonly gauges = new Map<string, { help: string; type: 'gauge' | 'counter'; read: () => number }>()
  private readonly help = new Map<string, string>()

  describe(name: string, help: string) {
    this.help.set(name, help)
  }

  inc(name: string, labels: Labels = {}, by = 1) {
    const series = this.counters.get(name) ?? new Map<string, number>()
    this.counters.set(name, series)
    const key = labelKey(labels)
    series.set(key, (series.get(key) ?? 0) + by)
  }

  observe(name: string, seconds: number, labels: Labels = {}) {
    const series = this.histograms.get(name) ?? new Map<string, Histogram>()
    this.histograms.set(name, series)
    const key = labelKey(labels)
    let h = series.get(key)
    if (!h) series.set(key, (h = { buckets: DURATION_BUCKETS_SEC.map(() => 0), sum: 0, count: 0 }))
    DURATION_BUCKETS_SEC.forEach((le, i) => {
      if (seconds <= le) (h as Histogram).buckets[i]! += 1
    })
    h.sum += seconds
    h.count += 1
  }

  /** A value read at scrape time (connections, uptime). Use `counter` for monotonic totals kept elsewhere. */
  gauge(name: string, help: string, read: () => number, type: 'gauge' | 'counter' = 'gauge') {
    this.gauges.set(name, { help, type, read })
  }

  render(): string {
    const out: string[] = []
    const head = (name: string, type: string) => {
      const help = this.help.get(name)
      if (help) out.push(`# HELP ${name} ${help}`)
      out.push(`# TYPE ${name} ${type}`)
    }
    for (const [name, series] of this.counters) {
      head(name, 'counter')
      for (const [key, value] of series) out.push(line(name, key, value))
    }
    for (const [name, series] of this.histograms) {
      head(name, 'histogram')
      for (const [key, h] of series) {
        const sep = key ? `${key},` : ''
        DURATION_BUCKETS_SEC.forEach((le, i) => out.push(line(`${name}_bucket`, `${sep}le="${le}"`, h.buckets[i] as number)))
        out.push(line(`${name}_bucket`, `${sep}le="+Inf"`, h.count))
        out.push(line(`${name}_sum`, key, h.sum))
        out.push(line(`${name}_count`, key, h.count))
      }
    }
    for (const [name, g] of this.gauges) {
      out.push(`# HELP ${name} ${g.help}`, `# TYPE ${name} ${g.type}`)
      out.push(line(name, '', g.read()))
    }
    return `${out.join('\n')}\n`
  }
}
