import { useEffect, useRef, useState } from 'react';
import { defaults, validateRun, type Graph, type Load, type Fault, type Snapshot } from './hldSimulation';

export function useHldRun(graph: Graph) {
  const [load, setLoad] = useState(defaults);
  const [frame, setFrame] = useState<Snapshot>();
  const [previous, setPrevious] = useState<Snapshot>();
  const [history, setHistory] = useState<number[]>([]);
  const [error, setError] = useState('');
  const [paused, setPaused] = useState(false);
  const [running, setRunning] = useState(false);
  const [speed, setSpeed] = useState(1);
  const worker = useRef<Worker>();
  const replay = useRef<{ load: Load; faults: Fault[] }>();
  const source = graph.nodes.some((n) => n.id === load.source)
    ? load.source
    : graph.nodes.find((n) => !graph.connections.some((e) => e.toNodeId === n.id))?.id ||
      graph.nodes[0]?.id ||
      '';
  const fingerprint = JSON.stringify([
    graph.nodes.map((n) => [n.id, n.type, n.simulation]),
    graph.connections,
  ]);
  function reset() {
    worker.current?.terminate();
    worker.current = undefined;
    replay.current = undefined;
    setRunning(false);
    setFrame(undefined);
    setError('');
    setHistory([]);
    setPaused(false);
  }
  useEffect(() => {
    if (frame?.done) setPrevious(frame);
    reset();
    return () => worker.current?.terminate();
  }, [fingerprint]);
  function start(changes: Partial<Load> = {}, repeat = false) {
    const config =
      repeat && replay.current
        ? replay.current.load
        : {
            ...load,
            source,
            failure: load.failure || graph.nodes.find((n) => n.id !== source)?.id || '',
            ...changes,
          };
    const issue = validateRun(graph, config.source);
    if (issue) return setError(issue);
    const faults = repeat ? replay.current?.faults || [] : [];
    if (frame?.done) setPrevious(frame);
    reset();
    replay.current = { load: config, faults };
    const next = new Worker(new URL('../workers/hldWorker.ts', import.meta.url), { type: 'module' });
    worker.current = next;
    const fail = (message: string) => {
      reset();
      setError(message);
    };
    next.onerror = () => fail('Simulation worker unavailable. Reload and retry.');
    next.onmessage = ({ data }) => {
      if (worker.current !== next) return;
      if (data.error) return fail(data.error);
      setFrame(data.frame);
      setHistory((h) => [...h.slice(-89), data.frame.rps]);
      replay.current = { load: config, faults: data.faults };
      if (data.frame.done) {
        setRunning(false);
        next.terminate();
      }
    };
    setRunning(true);
    const playback = config.count === 1 && config.profile === 'Burst' ? 0.02 : speed === 0.02 ? 1 : speed;
    setSpeed(playback);
    next.postMessage({ graph, load: config, speed: playback, replay: faults, replayCount: repeat ? frame?.sent : undefined });
  }
  return {
    load,
    setLoad,
    frame,
    previous,
    history,
    paused,
    running,
    speed,
    error,
    reset,
    start,
    source,
    last: replay.current?.load,
    pause: () => {
      worker.current?.postMessage({ pause: !paused });
      setPaused(!paused);
    },
    stop: () => {
      worker.current?.postMessage({ stop: true });
      setPaused(false);
    },
    changeSpeed: (value: number) => {
      setSpeed(value);
      worker.current?.postMessage({ speed: value });
    },
    inject: (id: string, kind: Fault['kind']) => worker.current?.postMessage({ inject: { id, kind } }),
  };
}
