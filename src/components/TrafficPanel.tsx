import { useEffect, useState } from 'react';
import { Activity, Pause, Play, Square, X } from 'lucide-react';
import {
  cacheTypes,
  dbTypes,
  queueTypes,
  scenarios,
  settings,
  type Graph,
  type Profile,
  type Settings,
  type Link,
} from '../lib/hldSimulation';
import type { useHldRun } from '../lib/useHldRun';

const action =
  'rounded-lg px-2 py-2 text-[11px] font-semibold border border-slate-700 bg-slate-900 text-slate-200 hover:border-cyan-400 disabled:opacity-40';
const field =
  'block mt-1 w-full min-w-0 bg-slate-950 text-slate-100 border border-slate-700 rounded-lg px-2 py-1.5 text-xs';
const group = 'grid grid-cols-2 gap-2';
const heading = 'text-[10px] uppercase tracking-widest text-slate-400 font-bold';
function Numeric({
  label,
  value,
  change,
  min = 1,
  max = 100000,
}: {
  label: string;
  value: number;
  change: (n: number) => void;
  min?: number;
  max?: number;
}) {
  const [draft, setDraft] = useState(String(value));
  useEffect(() => setDraft(String(value)), [value]);
  return (
    <label className="min-w-0">
      {label}
      <input
        type="number"
        min={min}
        max={max}
        className={field}
        value={draft}
        onChange={(e) => {
          setDraft(e.target.value);
          if (e.target.validity.valid && e.target.value) change(+e.target.value);
        }}
        onBlur={() => setDraft(String(value))}
      />
    </label>
  );
}
type Props = Graph & {
  run: ReturnType<typeof useHldRun>;
  inspectTick: number;
  selected: string;
  select: (id: string) => void;
  close: () => void;
  scenario: (index: number) => void;
  configure: (id: string, value: Settings) => void;
  configureLink: (id: string, value: Link['simulation']) => void;
  fullscreen: boolean;
};
export function TrafficPanel({
  nodes,
  connections,
  run: r,
  inspectTick,
  selected,
  select,
  close,
  scenario,
  configure,
  configureLink,
  fullscreen,
}: Props) {
  const [tab, setTab] = useState('Traffic');
  const [trace, setTrace] = useState(1);
  const { frame: f, load: l } = r;
  const n =
    nodes.find((item) => item.id === selected) || nodes.find((item) => item.id !== r.source) || nodes[0];
  const edge = connections.find((e) => e.id === selected);
  const c = n && settings(n);
  const m = f?.stats[n?.id];
  useEffect(() => {
    if (selected) setTab('Inspect');
  }, [selected, inspectTick]);
  const loadNumber = (key: keyof typeof l, label: string, min = 1, max = 10000) => (
    <Numeric
      key={key}
      label={label}
      min={min}
      max={max}
      value={Number(l[key])}
      change={(v) => r.setLoad({ ...l, [key]: v })}
    />
  );
  const num = (key: keyof Settings, label: string, min = 1, max = 10000) => (
    <Numeric
      key={key}
      label={label}
      min={min}
      max={max}
      value={Number(c[key])}
      change={(v) => configure(n.id, { ...c, [key]: v })}
    />
  );
  const peak = Math.max(1, ...r.history);
  const bottleneck = nodes
    .slice()
    .sort((a, b) => (f?.stats[b.id]?.peak || 0) - (f?.stats[a.id]?.peak || 0))[0];
  const unreachable = new Set(nodes.map((item) => item.id));
  function visit(id: string) {
    if (!unreachable.delete(id)) return;
    connections.filter((e) => e.fromNodeId === id).forEach((e) => visit(e.toNodeId));
  }
  visit(r.source);
  return (
    <aside
      aria-label="Traffic simulator"
      className={
        'bg-[#0b1222] border border-slate-700 rounded-2xl text-[11px] text-slate-300 overflow-y-auto custom-scrollbar shrink-0 w-full lg:w-[316px] ' +
        (fullscreen ? 'max-lg:max-h-[40vh] lg:h-full' : 'max-h-[720px]')
      }
    >
      <div className="sticky top-0 z-10 bg-[#0b1222] p-3 space-y-2 border-b border-slate-800">
        <div className="flex items-center gap-2">
          <Activity size={17} className="text-cyan-400" />
          <strong className="text-sm text-white">Traffic lab</strong>
          <span className="ml-auto text-[10px] text-cyan-300">SIMULATED</span>
          <button aria-label="Hide simulator" onClick={close}>
            <X size={16} />
          </button>
        </div>
        <div className="flex gap-1">
          {['Traffic', 'Inspect', 'Trace'].map((t) => (
            <button
              key={t}
              onClick={() => setTab(t)}
              className={
                'flex-1 py-1.5 rounded-lg ' + (tab === t ? 'bg-indigo-600 text-white' : 'bg-slate-800')
              }
            >
              {t}
            </button>
          ))}
        </div>
        {r.running && (
          <div className="flex gap-1 items-center">
            <button className={action} onClick={r.pause}>
              {r.paused ? (
                'Resume'
              ) : (
                <>
                  <Pause className="inline" size={11} /> Pause
                </>
              )}
            </button>
            <button className={action} onClick={r.stop}>
              <Square className="inline" size={10} /> Stop
            </button>
            <select
              aria-label="Playback speed"
              className="ml-auto p-1 rounded bg-slate-800"
              value={r.speed}
              onChange={(e) => r.changeSpeed(+e.target.value)}
            >
              {[0.02, 0.1, 0.5, 1, 2, 5, 10, 50].map((v) => (
                <option key={v} value={v}>
                  {v}x
                </option>
              ))}
            </select>
          </div>
        )}
        {f && (
          <div className="flex justify-between font-mono text-cyan-200">
            <span>
              {f.done ? 'Finished' : r.paused ? 'Paused' : 'Running'} · {(f.now / 1000).toFixed(2)}s
            </span>
            <span>
              {f.completed.toLocaleString()} / {f.sent.toLocaleString()} OK
            </span>
          </div>
        )}
      </div>
      <div className="space-y-3 p-3">
        {r.error && (
          <p role="alert" className="text-amber-300">
            {r.error}
          </p>
        )}
        {tab === 'Traffic' && (
          <>
            {!r.running && (
              <>
                <select
                  aria-label="Load a scenario"
                  value=""
                  onChange={(e) => {
                    scenario(+e.target.value);
                    setTrace(1);
                  }}
                  className={field}
                >
                  <option disabled value="">
                    Load a ready-to-run scenario
                  </option>
                  {scenarios.map(([title], i) => (
                    <option key={title} value={i}>
                      {title}
                    </option>
                  ))}
                </select>
                <label className="block">
                  Send from
                  <select
                    className={field}
                    value={r.source}
                    onChange={(e) => r.setLoad({ ...l, source: e.target.value })}
                  >
                    {nodes.map((item) => (
                      <option key={item.id} value={item.id}>
                        {item.label}
                      </option>
                    ))}
                  </select>
                </label>
                {!!unreachable.size && (
                  <p className="text-amber-300">
                    {unreachable.size} unreachable from this source. Check arrow direction.
                  </p>
                )}
                <input
                  aria-label="Message payload"
                  placeholder="Enter message text"
                  className={field}
                  maxLength={8192}
                  value={l.payload}
                  onChange={(e) => r.setLoad({ ...l, payload: e.target.value })}
                />
                <div className="grid grid-cols-3 gap-1.5">
                  {[1, 10, 100, 1000, 10000].map((count) => (
                    <button
                      key={count}
                      className={
                        action +
                        ' ' +
                        (count === 1 || count === 1000 ? '!text-cyan-200 !border-cyan-700' : '')
                      }
                      onClick={() => {
                        setTrace(1);
                        r.start({ profile: 'Burst', count });
                      }}
                    >
                      Send {count.toLocaleString('en-US')}
                    </button>
                  ))}
                  <button className={action} onClick={() => r.start({ profile: 'Continuous' })}>
                    Continuous
                  </button>
                </div>
              </>
            )}
            {f && (
              <>
                <div className="grid grid-cols-3 gap-1.5">
                  {Object.entries({
                    Pending: f.pending,
                    Failed: f.failed,
                    Dropped: f.dropped,
                    Retries: f.retried,
                    'Done / 1s': f.rps,
                    'Avg ms': f.average,
                    'P50 ms': f.p50,
                    'P95 ms': f.p95,
                    'P99 ms': f.p99,
                  }).map(([k, v]) => (
                    <div key={k} className="rounded-lg bg-slate-800/70 px-2 py-1.5">
                      <div className="text-slate-400">{k}</div>
                      <strong className="text-sm text-white font-mono">{v.toLocaleString()}</strong>
                    </div>
                  ))}
                </div>
                <p>Completions in the last second · {f.bandwidth.toFixed(2)} Mbps avg</p>
                <svg
                  className="w-full h-14 rounded-lg bg-slate-950"
                  viewBox="0 0 270 56"
                  preserveAspectRatio="none"
                >
                  <polyline
                    fill="none"
                    stroke="#22d3ee"
                    strokeWidth="2"
                    points={r.history
                      .map(
                        (v, i) =>
                          (i * 270) / Math.max(1, r.history.length - 1) + ',' + (53 - (50 * v) / peak),
                      )
                      .join(' ')}
                  />
                </svg>
                {!!f.stats[bottleneck?.id]?.peak && (
                  <button
                    onClick={() => {
                      select(bottleneck.id);
                      setTab('Inspect');
                    }}
                    className="text-left text-amber-300"
                  >
                    Largest queue · {bottleneck.label} · {f.stats[bottleneck.id].peak}
                  </button>
                )}
                {r.previous && (
                  <p>
                    Previous run · {r.previous.completed} delivered · P95 {r.previous.p95} ms
                  </p>
                )}
                <div className={group}>
                  <button className={action} onClick={r.reset}>
                    Reset
                  </button>
                  <button disabled={r.running} className={action} onClick={() => r.start({}, true)}>
                    Replay
                  </button>
                </div>
              </>
            )}
            {r.running ? (
              <button className={action + ' w-full'} onClick={() => setTab('Inspect')}>
                Inspect or inject a failure
              </button>
            ) : (
              <details open={!f}>
                <summary className="cursor-pointer font-semibold text-indigo-300">Custom load test</summary>
                <div className={group + ' mt-2'}>
                  <label>
                    Pattern
                    <select
                      className={field}
                      value={l.profile}
                      onChange={(e) => r.setLoad({ ...l, profile: e.target.value as Profile })}
                    >
                      {['Burst', 'Steady', 'Continuous', 'Spike', 'Ramp', 'Soak', 'Failure'].map((v) => (
                        <option key={v}>{v}</option>
                      ))}
                    </select>
                  </label>
                  <label>
                    Method
                    <select
                      className={field}
                      value={l.method}
                      onChange={(e) => r.setLoad({ ...l, method: e.target.value })}
                    >
                      {['Mixed', 'GET', 'POST', 'PUT', 'DELETE'].map((v) => (
                        <option key={v}>{v}</option>
                      ))}
                    </select>
                  </label>
                  {['Burst', 'Steady'].includes(l.profile) && loadNumber('count', 'Messages', 1, 100000)}
                  {l.profile !== 'Burst' && loadNumber('rate', 'Target / second')}
                  {!['Burst', 'Steady', 'Continuous'].includes(l.profile) &&
                    loadNumber('duration', 'Duration (s)', 1, 3600)}
                  {l.profile === 'Failure' && (
                    <label>
                      Outage target
                      <select
                        value={l.failure}
                        className={field}
                        onChange={(e) => r.setLoad({ ...l, failure: e.target.value })}
                      >
                        <option value="">First service</option>
                        {nodes.map((v) => (
                          <option value={v.id} key={v.id}>
                            {v.label}
                          </option>
                        ))}
                      </select>
                    </label>
                  )}
                  {loadNumber('concurrency', 'Concurrency')}
                  {loadNumber('size', 'Size (KB)')}
                  {loadNumber('timeout', 'Timeout (ms)', 1, 120000)}
                  {loadNumber('retries', 'Retries', 0, 5)}
                  {l.method === 'Mixed' && loadNumber('reads', 'Read %', 0, 100)}
                  {loadNumber('seed', 'Random seed', 0)}
                </div>
                {l.profile === 'Failure' && <p>Offline from 30% to 70% of the test.</p>}
                {['Ramp', 'Spike', 'Soak', 'Failure'].includes(l.profile) && (
                  <p className="mt-2">
                    {Math.min(100000, l.duration * l.rate).toLocaleString()} messages ? max 100,000 per timed
                    run
                  </p>
                )}
                <button
                  className="mt-3 w-full rounded-xl bg-cyan-400 py-2 font-bold text-slate-950"
                  onClick={() => r.start()}
                >
                  <Play className="inline" size={12} /> Start test
                </button>
              </details>
            )}
            <details>
              <summary className="cursor-pointer text-slate-300">How this simulation works</summary>
              <p className="mt-2">
                Traffic follows the arrows. Each service picks one outgoing route per message. Successful
                reads may stop at a warm cache. A terminal node completes delivery.
              </p>
              <p className="mt-2">
                CPU estimates occupied slots. Memory estimates buffered payloads. Latency covers successful
                deliveries. Kafka partitions bound consumer concurrency and groups add processing time. No
                external traffic is sent.
              </p>
            </details>
          </>
        )}
        {tab === 'Inspect' && (
          <>
            <select
              aria-label="Inspect component or connection"
              className={field}
              value={edge?.id || n?.id || ''}
              onChange={(e) => select(e.target.value)}
            >
              {nodes.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.label}
                </option>
              ))}
              {connections.map((item) => (
                <option key={item.id} value={item.id}>
                  {nodes.find((v) => v.id === item.fromNodeId)?.label} →{' '}
                  {nodes.find((v) => v.id === item.toNodeId)?.label}
                </option>
              ))}
            </select>
            {r.running && n && (
              <>
                <p className={heading}>Inject failure</p>
                <div className={group}>
                  {edge ? (
                    <>
                      <button className={action} onClick={() => r.inject(edge.id, 'Down')}>
                        Disconnect
                      </button>
                      <button className={action} onClick={() => r.inject(edge.id, 'Loss')}>
                        35% packet loss
                      </button>
                    </>
                  ) : (
                    <>
                      <button
                        className={action}
                        onClick={() => r.inject(n.id, queueTypes.includes(n.type) ? 'Consumers' : 'Down')}
                      >
                        {queueTypes.includes(n.type) ? 'Stop consumers' : 'Take offline'}
                      </button>
                      <button className={action} onClick={() => r.inject(n.id, 'Slow')}>
                        10x latency
                      </button>
                      <button className={action} onClick={() => r.inject(n.id, 'Exhaust')}>
                        Exhaust pool
                      </button>
                      <button className={action} onClick={() => r.inject(n.id, 'Region')}>
                        Outage · {c.region}
                      </button>
                    </>
                  )}
                </div>
                {f && Object.keys(f.faults).length > 0 && (
                  <p className="text-amber-300">Active failures ? {Object.keys(f.faults).length}</p>
                )}
                <button
                  className={action + ' w-full !text-emerald-300'}
                  onClick={() => r.inject('', 'Restore')}
                >
                  Restore all
                </button>
              </>
            )}
            {edge ? (
              <>
                <p>
                  {edge.label} · {f?.counts[edge.id] || 0} messages · {f?.faults[edge.id] || 'Connected'}
                </p>
                <fieldset disabled={r.running} className={group}>
                  <Numeric
                    label="Latency (ms)"
                    min={0}
                    value={edge.simulation?.latency ?? 4}
                    change={(latency) =>
                      configureLink(edge.id, { loss: edge.simulation?.loss ?? 0, latency })
                    }
                  />
                  <Numeric
                    label="Packet loss %"
                    min={0}
                    max={100}
                    value={edge.simulation?.loss ?? 0}
                    change={(loss) =>
                      configureLink(edge.id, { latency: edge.simulation?.latency ?? 4, loss })
                    }
                  />
                </fieldset>
              </>
            ) : (
              n && (
                <>
                  {m && (
                    <>
                      <p className="text-cyan-200">
                        {m.health} · {m.processed} processed · {m.errors} errors
                      </p>
                      <div className={group}>
                        <span>CPU {m.cpu}%</span>
                        <span>Memory {m.memory}%</span>
                        <span>Active {m.active}</span>
                        <span>Replicas {m.replicas}</span>
                        <span>
                          {n.type === 'kafka' ? 'Lag' : 'Queued'} {m.queue}
                        </span>
                        <span>Peak {m.peak}</span>
                        <span>Dead letters {m.dead}</span>
                        {cacheTypes.includes(n.type) && (
                          <span>Hits {Math.round((100 * m.hits) / Math.max(1, m.hits + m.misses))}%</span>
                        )}
                      </div>
                      <div className="max-h-32 overflow-y-auto bg-slate-950 p-2 rounded-lg font-mono text-[10px]">
                        {m.logs.map((v, i) => (
                          <p key={i}>{v}</p>
                        ))}
                      </div>
                    </>
                  )}
                  <p className={heading}>{r.running ? 'Stop to edit settings' : 'Component settings'}</p>
                  <fieldset key={n.id} disabled={r.running} className={group}>
                    {num('latency', 'Service time (ms)')}
                    {queueTypes.includes(n.type)
                      ? num('consumers', 'Consumers')
                      : num('slots', dbTypes.includes(n.type) ? 'Pool size' : 'Concurrency')}
                    {num('backlog', 'Queue depth', 0, 100000)}
                    {num('replicas', 'Replicas', 1, 100)}
                    {num('limit', 'RPS limit · 0 off', 0, 100000)}
                    {num('error', 'Failure %', 0, 100)}
                    {num('memory', 'Memory (MB)')}
                    {num('weight', 'Routing weight')}
                    {num('breaker', 'Breaker threshold', 0)}
                    <label>
                      Region
                      <select
                        className={field}
                        value={c.region}
                        onChange={(e) => configure(n.id, { ...c, region: e.target.value })}
                      >
                        <option>Primary</option>
                        <option>Secondary</option>
                      </select>
                    </label>
                    <label>
                      Routing
                      <select
                        className={field}
                        value={c.routing}
                        onChange={(e) => configure(n.id, { ...c, routing: e.target.value })}
                      >
                        <option>Round robin</option>
                        <option>Weighted</option>
                        <option>Least connections</option>
                      </select>
                    </label>
                    <label>
                      <input
                        type="checkbox"
                        checked={c.health}
                        onChange={(e) => configure(n.id, { ...c, health: e.target.checked })}
                      />{' '}
                      Health checks
                    </label>
                    {cacheTypes.includes(n.type) && (
                      <>
                        {num('hit', 'Warm hit %', 0, 100)}
                        {num('ttl', 'TTL (s)', 0)}
                        {num('capacity', 'Cache entries', 0)}
                        <label>
                          Eviction
                          <select
                            className={field}
                            value={c.eviction}
                            onChange={(e) => configure(n.id, { ...c, eviction: e.target.value })}
                          >
                            <option>LRU</option>
                            <option>FIFO</option>
                          </select>
                        </label>
                      </>
                    )}
                    {n.type === 'kafka' && (
                      <>
                        {num('partitions', 'Partitions')}
                        {num('groups', 'Consumer groups', 1, 100)}
                      </>
                    )}
                    {queueTypes.includes(n.type) && (
                      <label>
                        <input
                          type="checkbox"
                          checked={c.ack}
                          onChange={(e) => configure(n.id, { ...c, ack: e.target.checked })}
                        />{' '}
                        Acknowledge replicas
                      </label>
                    )}
                    {(queueTypes.includes(n.type) || dbTypes.includes(n.type)) &&
                      num('replication', 'Replication factor', 1, 20)}
                    {dbTypes.includes(n.type) && num('lag', 'Replica lag (ms)', 0)}
                    {n.type === 'websocket' && num('online', 'Online %', 0, 100)}
                    {n.type === 'auth' && num('auth', 'Authorized %', 0, 100)}
                    {num('maxReplicas', 'Scale up to', 1, 100)}
                    {num('startup', 'Startup (ms)')}
                    {num('scaleAt', 'Scale at CPU %', 1, 100)}
                  </fieldset>
                </>
              )
            )}
          </>
        )}
        {tab === 'Trace' &&
          (f ? (
            <>
              <p className="break-words">{r.last?.payload}</p>
              <label>
                Message
                <select className={field} value={trace} onChange={(e) => setTrace(+e.target.value)}>
                  {Object.keys(f.traces).map((id) => (
                    <option key={id} value={id}>
                      #{id}
                    </option>
                  ))}
                </select>
              </label>
              <p>First 100 messages and recent samples</p>
              {f.traces[trace]?.map((line, i) => (
                <div key={i} className="border-l-2 border-cyan-400 pl-2 text-xs break-words">
                  {line}
                </div>
              ))}
            </>
          ) : (
            <p>Send a message to follow it through your system.</p>
          ))}
      </div>
    </aside>
  );
}
