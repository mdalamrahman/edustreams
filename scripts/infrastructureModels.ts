import { WebGLRenderer } from 'three';
import { createModel } from '../src/lib/infrastructureModels';

let renderer: WebGLRenderer | undefined;

export function infrastructureSprite(type: string, angle: number, accent: string) {
  renderer ??= new WebGLRenderer({ alpha: true, antialias: true });
  renderer.setSize(208, 208, false);
  const model = createModel(type, accent, false);
  model.draw(renderer, angle, Math.atan(0.6));
  model.dispose();
  return renderer.domElement.toDataURL('image/webp', 0.95);
}
