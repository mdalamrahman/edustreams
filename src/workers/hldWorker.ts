import { Simulation, type Graph, type Load, type Fault } from '../lib/hldSimulation';

let engine: Simulation;
let speed = 1;
let paused = false;
let timer: ReturnType<typeof setInterval>;
let faults: Fault[] = [];

function publish() {
  const frame = engine.snapshot();
  postMessage({ frame, faults });
  if (frame.done) clearInterval(timer);
}

self.onmessage = ({
  data,
}: MessageEvent<{
  graph?: Graph;
  load: Load;
  speed?: number;
  pause?: boolean;
  stop?: boolean;
  inject?: Fault;
  replay?: Fault[];
  replayCount?: number;
}>) => {
  try {
    if (data.speed) speed = data.speed;
    if (data.pause !== undefined) paused = data.pause;
    if (data.graph) {
      clearInterval(timer);
      engine = new Simulation(data.graph, data.load);
      if (data.replayCount !== undefined) engine.stopAfter(data.replayCount);
      faults = data.replay || [];
      faults.forEach((f) => engine.inject(f));
      paused = false;
      const step = () => {
        if (paused) return;
        engine.advance(80 * speed);
        publish();
      };
      timer = setInterval(step, 80);
      step();
    } else if (data.inject) {
      const fault = { ...data.inject, at: engine.now };
      faults.push(fault);
      engine.inject(fault);
      engine.advance(0);
      publish();
    } else if (data.stop) {
      engine.stop();
      paused = false;
      speed = 16;
      publish();
    }
  } catch (error) {
    clearInterval(timer);
    postMessage({ error: String(error) });
  }
};
