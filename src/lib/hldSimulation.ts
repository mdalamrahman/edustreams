// All time values are simulated milliseconds. Event order is stable for seeded replay.
export type Profile = 'Burst' | 'Steady' | 'Continuous' | 'Spike' | 'Ramp' | 'Soak' | 'Failure';
export const defaults = {
  count: 1000,
  profile: 'Burst' as Profile,
  rate: 100,
  duration: 30,
  concurrency: 1000,
  timeout: 5000,
  retries: 1,
  size: 1,
  reads: 80,
  seed: 42,
  method: 'Mixed',
  payload: 'Hello, SDETube!',
  source: '',
  failure: '',
};
export type Load = typeof defaults;
export const baseline = {
  latency: 10,
  slots: 10,
  backlog: 1000,
  replicas: 1,
  maxReplicas: 1,
  scaleAt: 85,
  startup: 1000,
  limit: 0,
  error: 0,
  weight: 1,
  region: 'Primary',
  routing: 'Round robin',
  health: true,
  hit: 80,
  ttl: 60,
  capacity: 100,
  eviction: 'LRU',
  partitions: 4,
  consumers: 2,
  groups: 1,
  replication: 1,
  ack: true,
  lag: 0,
  breaker: 5,
  online: 100,
  auth: 100,
  memory: 512,
};
export type Settings = typeof baseline;
export type Unit = { id: string; type: string; label: string; simulation?: Partial<Settings> };
export type Link = {
  id: string;
  fromNodeId: string;
  toNodeId: string;
  label: string;
  simulation?: { latency: number; loss: number };
};
export type Graph = { nodes: Unit[]; connections: Link[] };
export type Fault = {
  id: string;
  kind: 'Consumers' | 'Down' | 'Slow' | 'Loss' | 'Exhaust' | 'Region' | 'Restore';
  at: number;
};
export const cacheTypes = ['cache', 'cdn', 'memcached'];
export const queueTypes = ['queue', 'kafka'];
export const dbTypes = [
  'database',
  'replica_db',
  'nosql',
  'key_value',
  'graph_db',
  'timeseries',
  'vector_db',
  'data_warehouse',
];
export function settings(n: Unit): Settings {
  const fast = [
    'client',
    'user',
    'mobile',
    'dns',
    'load_balancer',
    'reverse_proxy',
    'api_gateway',
    'security',
    'rate_limiter',
    'websocket',
    ...cacheTypes,
  ].includes(n.type);
  return {
    ...baseline,
    ...(fast ? { latency: 2, slots: 100 } : {}),
    ...(dbTypes.includes(n.type) ? { latency: 24, slots: 8 } : {}),
    ...(n.type === 'worker' ? { latency: 40, slots: 4 } : {}),
    ...(n.type === 'rate_limiter' ? { limit: 100 } : {}),
    ...(n.type === 'replica_db' ? { lag: 25 } : {}),
    ...(n.type === 'payment' ? { latency: 100 } : {}),
    ...n.simulation,
  };
}
export const scenarios = [
  ['Chat delivery', 'mobile websocket app_server kafka worker notification mobile'],
  ['URL shortener', 'client load_balancer app_server cache database'],
  ['Streaming video', 'client dns cdn storage'],
  ['Checkout', 'client reverse_proxy api_gateway auth app_server payment database'],
  ['Kafka pipeline', 'client app_server kafka worker data_warehouse'],
  ['Social feed', 'mobile api_gateway app_server cache replica_db'],
  ['Notifications', 'app_server queue worker notification mobile'],
  ['High-traffic web', 'client load_balancer app_server app_server cache database'],
];

export function validateRun(graph: Graph, source: string) {
  const seen = new Set<string>(),
    stack = new Set<string>();
  const visit = (id: string): boolean => {
    if (stack.has(id)) return false;
    if (seen.has(id)) return true;
    seen.add(id);
    stack.add(id);
    for (const edge of graph.connections.filter((e) => e.fromNodeId === id)) {
      if (!visit(edge.toNodeId)) return false;
    }
    stack.delete(id);
    return true;
  };
  if (!graph.nodes.some((n) => n.id === source) || !graph.connections.some((e) => e.fromNodeId === source))
    return 'Connect a source to a destination or load a scenario.';
  if (
    graph.connections.some((e) =>
      [e.fromNodeId, e.toNodeId].some((id) => !graph.nodes.some((n) => n.id === id)),
    )
  )
    return 'Repair a missing endpoint.';
  if (!visit(source)) return 'Remove the routing loop. Responses return automatically.';
  return '';
}

type Job = {
  id: number;
  start: number;
  retries: number;
  read: boolean;
  key: number;
  done: boolean;
  trace?: string[];
  server?: Server;
  fills?: Server[];
};
type Event = { time: number; order: number; run: () => void };
class Timeline {
  items: Event[] = [];
  order = 0;
  earlier(a: Event, b: Event) {
    return a.time === b.time ? a.order < b.order : a.time < b.time;
  }
  add(time: number, run: () => void) {
    const event = { time, run, order: this.order++ };
    let i = this.items.length;
    while (i && this.earlier(event, this.items[(i - 1) >> 1])) {
      this.items[i] = this.items[(i - 1) >> 1];
      i = (i - 1) >> 1;
    }
    this.items[i] = event;
  }
  take() {
    const list = this.items,
      first = list[0],
      last = list.pop()!;
    if (list.length) {
      let i = 0;
      while (2 * i + 1 < list.length) {
        let child = 2 * i + 1;
        if (list[child + 1] && this.earlier(list[child + 1], list[child])) child++;
        if (!this.earlier(list[child], last)) break;
        list[i] = list[child];
        i = child;
      }
      list[i] = last;
    }
    return first;
  }
}

function state(node: Unit) {
  const cfg = settings(node);
  return {
    node,
    cfg,
    active: 0,
    waiting: new Map<number, Job>(),
    replicas: cfg.replicas,
    scaling: false,
    processed: 0,
    errors: 0,
    hits: 0,
    misses: 0,
    peak: 0,
    dead: 0,
    cursor: 0,
    streak: 0,
    openUntil: 0,
    bucket: -1,
    used: 0,
    cache: new Map<number, number>(),
    logs: [] as string[],
    busy: 0,
  };
}
type Server = ReturnType<typeof state>;

export class Simulation {
  now = 0;
  private time = new Timeline();
  private servers = new Map<string, Server>();
  private routes = new Map<string, Link[]>();
  private faults = new Map<string, Fault['kind']>();
  private seed: number;
  private traces: Record<number, string[]> = {};
  private counts: Record<string, number> = {};
  private lastHop: Record<string, number> = {};
  private sent = 0;
  private completed = 0;
  private failed = 0;
  private dropped = 0;
  private retried = 0;
  private bytes = 0;
  private duration = 0;
  private latency = new Map<number, number>();
  private stopped = false;
  private replayCount = Infinity;
  private arrivalScheduled = false;
  private limit: number;
  private recent: number[] = [];
  constructor(
    graph: Graph,
    public load: Load,
  ) {
    const error = validateRun(graph, load.source);
    if (error) throw Error(error);
    this.seed = load.seed;
    this.load = { ...load, size: Math.max(load.size, new TextEncoder().encode(load.payload).length / 1024) };
    for (const n of graph.nodes) {
      this.servers.set(n.id, state(n));
      this.routes.set(
        n.id,
        graph.connections.filter((e) => e.fromNodeId === n.id),
      );
    }
    this.limit =
      load.profile === 'Continuous'
        ? Infinity
        : ['Soak', 'Ramp', 'Spike', 'Failure'].includes(load.profile)
          ? Math.min(100000, load.rate * load.duration)
          : load.count;
    if (load.profile === 'Failure' && load.failure) {
      this.inject({ id: load.failure, kind: 'Down', at: load.duration * 300 });
      this.inject({ id: load.failure, kind: 'Restore', at: load.duration * 700 });
    }
    this.schedule();
  }
  private random() {
    this.seed = (Math.imul(1664525, this.seed) + 1013904223) >>> 0;
    return this.seed / 4294967296;
  }
  private after(delay: number, run: () => void) {
    this.time.add(this.now + delay, run);
  }
  private get pending() {
    return this.sent - this.completed - this.failed - this.dropped;
  }
  get done() {
    return (this.stopped || this.sent >= this.limit) && this.pending === 0;
  }
  // Preserve the original arrival curve when replaying a manually stopped run.
  stopAfter(messages: number) {
    this.replayCount = messages;
    if (messages <= this.sent) this.stop();
  }
  stop() {
    this.stopped = true;
  }
  private schedule() {
    if (this.stopped || this.sent >= this.limit || this.pending >= this.load.concurrency) return;
    const { profile, rate, duration } = this.load;
    const fraction = this.sent / this.limit;
    let arrival = (this.sent * 1000) / rate;
    if (profile === 'Burst') arrival = 0;
    if (profile === 'Ramp') arrival = Math.sqrt(fraction) * duration * 1000;
    if (profile === 'Spike')
      arrival =
        (fraction < 0.2
          ? fraction * 2
          : fraction < 0.8
            ? 0.4 + (fraction - 0.2) / 3
            : 0.6 + (fraction - 0.8) * 2) *
        duration *
        1000;
    if (this.arrivalScheduled) return;
    this.arrivalScheduled = true;
    this.time.add(Math.max(this.now, arrival), () => {
      this.arrivalScheduled = false;
      if (this.stopped || this.pending >= this.load.concurrency) return;
      const id = ++this.sent;
      if (id === this.replayCount) this.stop();
      const read =
        this.load.method === 'Mixed' ? this.random() * 100 < this.load.reads : this.load.method === 'GET';
      const job: Job = {
        id,
        start: this.now,
        retries: 0,
        read,
        key: Math.floor(this.random() * 100),
        done: false,
      };
      if (id <= 100 || id % 100 === 0) {
        if (id > 10100) delete this.traces[id - 10000];
        job.trace = this.traces[id] = [
          read ? 'GET' : this.load.method === 'Mixed' ? 'POST' : this.load.method,
        ];
      }
      this.after(this.load.timeout, () => {
        if (!job.done) this.finish(job, 'Timeout');
      });
      this.enter(this.servers.get(this.load.source)!, job);
      this.schedule();
    });
  }
  private log(server: Server, job: Job, text: string) {
    const line = Math.round(this.now) + ' ms · ' + text;
    job.trace?.push(server.node.label + ' · ' + line);
    server.logs.unshift('#' + job.id + ' ' + line);
    server.logs.length = Math.min(12, server.logs.length);
  }
  private finish(job: Job, reason = '', drop = false) {
    if (job.done) return;
    job.done = true;
    if (job.server) {
      const s = job.server;
      if (!s.waiting.delete(job.id)) s.active--;
      this.log(s, job, reason || 'Complete');
      if (reason) s.errors++;
      this.drain(s);
    }
    if (!reason)
      for (const cache of job.fills || []) {
        cache.cache.set(job.key, this.now + cache.cfg.ttl * 1000);
        this.trim(cache);
      }
    job.trace?.push((this.now - job.start).toFixed(1) + ' ms elapsed · ' + (reason || 'Delivered'));
    if (reason) {
      if (drop) this.dropped++;
      else this.failed++;
    } else {
      this.completed++;
      const ms = Math.round(this.now - job.start);
      this.duration += ms;
      this.latency.set(ms, (this.latency.get(ms) || 0) + 1);
      this.recent.push(this.now);
    }
    this.schedule();
  }
  private down(s: Server) {
    const fault = this.faults.get(s.node.id);
    return fault === 'Down' || fault === 'Exhaust' || s.openUntil > this.now;
  }
  private reject(s: Server, j: Job, reason: string, drop = false, retry = () => this.enter(s, j)) {
    this.log(s, j, reason);
    s.errors++;
    if (!drop && s.openUntil <= this.now && s.cfg.breaker && ++s.streak >= s.cfg.breaker) {
      s.openUntil = this.now + 1000;
      this.after(1000, () => this.drain(s));
      s.streak = 0;
    }
    if (j.retries < this.load.retries) {
      this.retried++;
      this.after(100 * 2 ** j.retries++, () => {
        if (!j.done) retry();
      });
    } else {
      if (queueTypes.includes(s.node.type)) s.dead++;
      this.finish(j, reason, drop);
    }
  }
  private slots(s: Server) {
    const c = s.cfg;
    return (
      (s.node.type === 'kafka'
        ? Math.min(c.partitions, c.consumers)
        : s.node.type === 'queue'
          ? c.consumers
          : c.slots) * s.replicas
    );
  }
  private enter(s: Server, j: Job) {
    if (j.done) return;
    if (this.down(s)) return this.reject(s, j, 'Unavailable');
    const c = s.cfg;
    const second = Math.floor(this.now / 1000);
    if (s.bucket !== second) {
      s.bucket = second;
      s.used = 0;
    }
    if (c.limit && ++s.used > c.limit * s.replicas) return this.reject(s, j, '429 rate limited', true);
    if (s.node.type === 'auth' && this.random() * 100 >= c.auth) {
      s.errors++;
      this.log(s, j, 'Unauthorized');
      return this.finish(j, 'Unauthorized');
    }
    if (s.node.type === 'websocket' && this.random() * 100 >= c.online)
      return this.reject(s, j, 'Recipient offline');
    if (
      (s.active >= this.slots(s) || this.faults.get(s.node.id) === 'Consumers') &&
      s.waiting.size >= c.backlog
    )
      return this.reject(s, j, 'Queue full', true);
    if ((s.active + s.waiting.size + 1) * this.load.size > c.memory * 1024 * s.replicas)
      return this.reject(s, j, 'Memory exhausted', true);
    this.log(s, j, s.active >= this.slots(s) ? 'Queued' : 'Received');
    s.waiting.set(j.id, j);
    j.server = s;
    this.drain(s);
    s.peak = Math.max(s.peak, s.waiting.size);
    if (!s.scaling && s.replicas < c.maxReplicas && s.active * 100 >= this.slots(s) * c.scaleAt) {
      s.scaling = true;
      this.after(c.startup, () => {
        s.replicas++;
        s.scaling = false;
        this.drain(s);
      });
    }
  }
  private drain(s: Server) {
    const c = s.cfg;
    if (this.faults.get(s.node.id) === 'Consumers') return;
    while (s.waiting.size && s.active < this.slots(s) && !this.down(s)) {
      const j = s.waiting.values().next().value!;
      s.waiting.delete(j.id);
      if (j.done) continue;
      s.active++;
      const latency =
        (c.latency * (0.85 + this.random() * 0.3) * (this.faults.get(s.node.id) === 'Slow' ? 10 : 1) +
          c.lag +
          (c.ack ? c.replication - 1 : 0)) *
        (s.node.type === 'kafka' ? c.groups : 1);
      s.busy += latency;
      this.after(latency, () => {
        if (!j.done) {
          s.active--;
          j.server = undefined;
          if (this.down(s) || this.random() * 100 < c.error) this.reject(s, j, 'Processing failed');
          else {
            s.processed++;
            s.streak = 0;
            this.log(s, j, 'Processed');
            this.forward(s, j);
          }
        }
        this.drain(s);
      });
    }
  }
  private forward(s: Server, j: Job) {
    const c = s.cfg;
    if (cacheTypes.includes(s.node.type) && !j.read) s.cache.delete(j.key);
    if (cacheTypes.includes(s.node.type) && j.read) {
      const expiry = s.cache.get(j.key);
      if (
        (expiry !== undefined && expiry > this.now) ||
        (expiry === undefined && c.capacity > 0 && c.ttl > 0 && this.random() * 100 < c.hit)
      ) {
        s.hits++;
        if (c.eviction === 'LRU') s.cache.delete(j.key);
        s.cache.set(j.key, expiry ?? this.now + c.ttl * 1000);
        this.log(s, j, 'Cache hit');
        this.trim(s);
        return this.finish(j);
      }
      s.misses++;
      this.log(s, j, 'Cache miss');
      if (c.capacity && c.ttl) (j.fills ??= []).push(s);
    }
    let routes = this.routes.get(s.node.id)!;
    if (!routes.length) return this.finish(j);
    if (c.health) {
      const available = routes.filter(
        (e) => !this.down(this.servers.get(e.toNodeId)!) && this.faults.get(e.id) !== 'Down',
      );
      if (available.length) routes = available;
    }
    const target = (e: Link) => this.servers.get(e.toNodeId)!;
    let link = routes[s.cursor++ % routes.length];
    if (c.routing === 'Least connections')
      link = routes.reduce((a, b) =>
        target(a).active + target(a).waiting.size <= target(b).active + target(b).waiting.size ? a : b,
      );
    if (c.routing === 'Weighted') {
      let ticket = this.random() * routes.reduce((sum, e) => sum + target(e).cfg.weight, 0);
      link = routes.find((e) => (ticket -= target(e).cfg.weight) < 0) || link;
    }
    const fault = this.faults.get(link.id);
    if (fault === 'Down' || this.random() * 100 < (fault === 'Loss' ? 35 : (link.simulation?.loss ?? 0)))
      return this.reject(s, j, 'Network loss', true, () => this.forward(s, j));
    this.counts[link.id] = (this.counts[link.id] || 0) + 1;
    this.lastHop[link.id] = this.now;
    this.bytes += this.load.size * 1024;
    this.log(s, j, link.label + ' → ' + target(link).node.label);
    this.after((link.simulation?.latency ?? 4) + this.load.size * 0.08, () => {
      if (j.done) return;
      if (this.faults.get(link.id) === 'Down')
        return this.reject(s, j, 'Disconnected', true, () => this.forward(s, j));
      this.enter(target(link), j);
    });
  }
  private trim(s: Server) {
    if (s.cache.size > s.cfg.capacity) s.cache.delete(s.cache.keys().next().value!);
  }
  inject(f: Fault) {
    this.time.add(Math.max(this.now, f.at), () => {
      const server = this.servers.get(f.id);
      const targets =
        f.kind === 'Region'
          ? [...this.servers.values()]
              .filter((s) => s.cfg.region === server?.cfg.region)
              .map((s) => s.node.id)
          : [f.id];
      if (f.kind === 'Restore') this.faults.clear();
      else for (const id of targets) this.faults.set(id, f.kind === 'Region' ? 'Down' : f.kind);
      for (const s of this.servers.values()) {
        if (f.kind === 'Restore') {
          s.openUntil = 0;
          s.streak = 0;
        }
        this.drain(s);
      }
    });
  }
  advance(ms: number) {
    const end = this.now + ms;
    let budget = 25000;
    while (!this.done && this.time.items[0]?.time <= end && budget-- > 0) {
      const event = this.time.take();
      this.now = event.time;
      event.run();
    }
    if (!this.done && budget >= 0) this.now = end;
  }
  snapshot() {
    const ordered = [...this.latency].sort(([a], [b]) => a - b);
    const percentile = (fraction: number) => {
      let n = Math.ceil(this.completed * fraction);
      for (const [ms, count] of ordered) if ((n -= count) <= 0) return ms;
      return 0;
    };
    this.recent = this.recent.filter((t) => t > this.now - 1000);
    const stats = Object.fromEntries(
      [...this.servers].map(([id, s]) => {
        const cpu = Math.round((s.active * 100) / this.slots(s));
        const memory = Math.round(
          (100 * (s.active + s.waiting.size) * this.load.size) / (1024 * s.cfg.memory * s.replicas),
        );
        const health =
          this.down(s) || this.faults.get(id) === 'Consumers'
            ? 'Failed'
            : s.scaling && !this.done
              ? 'Scaling'
              : s.waiting.size
                ? 'Overloaded'
                : cpu >= 80 || memory >= 80
                  ? 'Busy'
                  : 'Healthy';
        return [
          id,
          {
            cpu,
            memory,
            health,
            queue: s.waiting.size,
            peak: s.peak,
            active: s.active,
            replicas: s.replicas,
            processed: s.processed,
            errors: s.errors,
            hits: s.hits,
            misses: s.misses,
            dead: s.dead,
            logs: s.logs,
            utilization: Math.round((100 * s.busy) / Math.max(1, this.now * this.slots(s))),
          },
        ];
      }),
    );
    return {
      now: this.now,
      done: this.done,
      sent: this.sent,
      completed: this.completed,
      failed: this.failed,
      dropped: this.dropped,
      pending: this.pending,
      retried: this.retried,
      rps: this.recent.length,
      bandwidth: (this.bytes * 8) / Math.max(1, this.now) / 1000,
      average: Math.round(this.duration / Math.max(1, this.completed)),
      p50: percentile(0.5),
      p95: percentile(0.95),
      p99: percentile(0.99),
      stats,
      counts: this.counts,
      lastHop: this.lastHop,
      traces: this.traces,
      faults: Object.fromEntries(this.faults),
    };
  }
}
export type Snapshot = ReturnType<Simulation['snapshot']>;
