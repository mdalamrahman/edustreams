import { useEffect, useRef, useState } from 'react';
import type { attachModel } from '../lib/infrastructureModels';

type Props = { type: string; color: string; yaw: number; tilt: number; fallback: string };

export function InfrastructureModel({ type, color, yaw, tilt, fallback }: Props) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [model, setModel] = useState<ReturnType<typeof attachModel>>();
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let cancelled = false;
    let instance: ReturnType<typeof attachModel> | undefined;
    import('../lib/infrastructureModels')
      .then(({ attachModel }) => {
        if (cancelled || !canvas.current) return;
        instance = attachModel(
          canvas.current,
          type,
          color.replace(/rgba\(([^,]+,[^,]+,[^,]+),.*\)/, 'rgb($1)'),
        );
        setModel(instance);
      })
      .catch(() => {
        if (!cancelled) setFailed(true);
      });
    return () => {
      cancelled = true;
      instance?.dispose();
    };
  }, [type, color]);

  useEffect(() => {
    if (!model) return;
    const frame = requestAnimationFrame(() => {
      model.draw(yaw, tilt);
      canvas.current?.setAttribute('data-view', yaw + ',' + tilt);
    });
    return () => cancelAnimationFrame(frame);
  }, [model, yaw, tilt]);

  return (
    <div className="absolute -top-2 left-1/2 -translate-x-1/2 h-[132px] w-[132px] pointer-events-none drop-shadow-[0_10px_6px_rgba(0,0,0,.75)]">
      {!model && <img src={fallback} alt="" draggable={false} className="absolute inset-0 h-full w-full" />}
      {!failed && <canvas ref={canvas} width={288} height={288} className="h-full w-full" />}
      {failed && (
        <span className="absolute top-0 left-0 rounded bg-slate-900 px-1 text-[9px] text-amber-200">
          Static preview
        </span>
      )}
    </div>
  );
}
