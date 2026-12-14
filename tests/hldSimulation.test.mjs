import test from 'node:test';
import assert from 'node:assert/strict';
import { defaults, Simulation, scenarios, validateRun } from '../src/lib/hldSimulation.ts';

function chain(list) {
  const nodes = list.split(' ').map((type, i) => ({ type, id: String(i), label: type }));
  return {
    nodes,
    connections: nodes
      .slice(1)
      .map(({ id }, i) => ({ id: 'l' + i, fromNodeId: String(i), toNodeId: id, label: 'HTTP' })),
  };
}
function create(g, load = {}) {
  return new Simulation(g, { ...defaults, source: '0', ...load });
}
function finish(sim) {
  for (let tick = 0; tick < 5000 && !sim.done; tick++) sim.advance(1000);
  const result = sim.snapshot();
  assert.equal(result.done, true);
  assert.equal(result.pending, 0);
  assert.equal(result.sent, result.completed + result.failed + result.dropped);
  return result;
}
test('every traffic example traces a single message', () => {
  for (const [, path] of scenarios) {
    const g = chain(path);
    const a = finish(create(g, { count: 1, method: 'POST' }));
    assert.equal(a.completed, 1);
    assert.equal(a.counts[g.connections.at(-1).id], 1);
    assert.match(a.traces[1].at(-1), /Delivered/);
  }
});
test('bursts account for all 10,000 messages, measure congestion and replay consistently', () => {
  const g = chain('client app_server kafka worker');
  const a = finish(create(g, { count: 10000 }));
  assert.equal(a.sent, 10000);
  assert.ok(a.failed > 0 && a.completed > 0 && a.stats[2].peak > 0);
  assert.ok(a.p50 <= a.p95 && a.p95 <= a.p99);
  const b = finish(create(g, { count: 10000 }));
  assert.equal(a.completed, b.completed);
  assert.equal(a.p99, b.p99);
});
test('invalid sources, disconnected sinks and routing cycles are rejected', () => {
  const g = chain('client app_server');
  assert.ok(validateRun(g, '1'));
  g.connections.push({ fromNodeId: '1', toNodeId: '0' });
  assert.match(validateRun(g, '0'), /loop/);
});
test('health checks route around an outage and reuse a recovered replica', () => {
  const g = chain('load_balancer app_server app_server');
  g.connections[1].fromNodeId = '0';
  const sim = create(g, { profile: 'Steady', rate: 20, count: 100 });
  sim.inject({ id: '1', kind: 'Down', at: 0 });
  sim.advance(1000);
  assert.equal(sim.snapshot().counts.l0, undefined);
  sim.inject({ id: '1', kind: 'Restore', at: 1200 });
  const a = finish(sim);
  assert.ok(a.counts.l1 > a.counts.l0 && a.counts.l0 > 0);
  assert.equal(a.completed, 100);
});
test('network loss, timeout, retry and throttling are counted separately', () => {
  const g = chain('client database');
  g.connections[0].simulation = { loss: 100, latency: 1 };
  const a = finish(create(g, { count: 10, retries: 2 }));
  assert.equal(a.dropped, 10);
  assert.equal(a.retried, 20);
  delete g.connections[0].simulation;
  assert.equal(finish(create(g, { count: 2, timeout: 1 })).failed, 2);
  g.nodes[1].simulation = { limit: 5 };
  assert.equal(finish(create(g, { count: 20, retries: 0 })).dropped, 15);
});
test('warm cache bypasses database reads and allows writes through', () => {
  const g = chain('client cache database');
  g.nodes[1].simulation = { hit: 100 };
  assert.equal(finish(create(g, { method: 'GET' })).stats[2].processed, 0);
  assert.equal(finish(create(g, { method: 'POST', count: 50 })).stats[2].processed, 50);
});
test('profiles stop at their target and continuous drains after stop', () => {
  for (const profile of ['Ramp', 'Spike', 'Failure', 'Soak', 'Continuous']) {
    const sim = create(chain('client worker'), { profile, duration: 4, rate: 20, failure: '1' });
    if (profile === 'Continuous') {
      sim.advance(3950);
      sim.stop();
    }
    const a = finish(sim);
    assert.equal(a.sent, 80);
    if (profile === 'Failure') assert.ok(a.failed > 0);
  }
});
test('autoscaling increases available slots and shortens completion time', () => {
  const g = chain('client worker');
  const base = finish(create(g, { count: 300 }));
  g.nodes[1].simulation = { startup: 50, maxReplicas: 3 };
  const scaled = finish(create(g, { count: 300 }));
  assert.ok(scaled.stats[1].replicas > 1 && scaled.p95 < base.p95);
});

test('consumer pause builds lag, restore drains it and deadlines clear live occupancy', () => {
  const g = chain('client kafka worker');
  const sim = create(g, { count: 100 });
  sim.inject({ id: '1', kind: 'Consumers', at: 0 });
  sim.advance(300);
  const paused = sim.snapshot();
  assert.equal(paused.stats[1].queue, 100);
  assert.equal(paused.completed, 0);
  sim.inject({ id: '1', kind: 'Restore', at: 300 });
  assert.equal(finish(sim).completed, 100);
  const failed = finish(create(g, { count: 1000, timeout: 100 }));
  assert.ok(failed.failed > 0);
  for (const metric of Object.values(failed.stats)) {
    assert.equal(metric.queue, 0);
    assert.equal(metric.active, 0);
  }
});
test('regional failover only sends to healthy regions and traced packet loss has a reason', () => {
  const g = chain('load_balancer app_server app_server');
  g.connections[1].fromNodeId = '0';
  g.nodes[0].simulation = { region: 'Secondary' };
  g.nodes[2].simulation = { region: 'Secondary' };
  const sim = create(g, { count: 20 });
  sim.inject({ id: '1', kind: 'Region', at: 0 });
  assert.equal(finish(sim).counts.l1, 20);
  const single = create(chain('client app_server'), { count: 1 });
  single.inject({ id: 'l0', kind: 'Down', at: 0 });
  assert.match(finish(single).traces[1].at(-1), /Network loss/);
});

test('a stopped continuous run can be replayed without sending extra messages', () => {
  const graph = chain('client app_server database');
  const config = { profile: 'Continuous', rate: 75 };
  const original = create(graph, config);
  original.advance(2234);
  original.stop();
  const result = finish(original);
  const replay = create(graph, config);
  replay.stopAfter(result.sent);
  const next = finish(replay);
  assert.equal(next.sent, result.sent);
  assert.equal(next.p95, result.p95);
  assert.deepEqual(next.counts, result.counts);
});
