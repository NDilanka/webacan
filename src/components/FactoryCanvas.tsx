'use client';

import { useEffect, useRef } from 'react';
import { drawScene, hitTest, type View } from '@/lib/render';
import type { Scene } from '@/lib/scene';

interface Props {
  scene: Scene;
  view: View;
  onViewChange: (view: View) => void;
  selectedId: string | null;
  onSelect: (id: string | null) => void;
  accent: string | null;
  running: boolean;
  speed: number;
}

const MIN_ZOOM = 0.35;
const MAX_ZOOM = 3;

export default function FactoryCanvas(props: Props) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const sizeRef = useRef({ w: 0, h: 0 });
  const latest = useRef(props);
  const drag = useRef<{ x: number; y: number; moved: boolean; start: View } | null>(null);

  useEffect(() => {
    latest.current = props;
  });

  useEffect(() => {
    const canvas = canvasRef.current;
    const wrap = wrapRef.current;
    if (!canvas || !wrap) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let simTime = 0;
    let last = performance.now();
    let frame = 0;

    const resize = () => {
      const dpr = window.devicePixelRatio || 1;
      const w = wrap.clientWidth;
      const h = wrap.clientHeight;
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
      canvas.style.width = `${w}px`;
      canvas.style.height = `${h}px`;
      sizeRef.current = { w, h };
    };
    resize();
    const observer = new ResizeObserver(resize);
    observer.observe(wrap);

    const tick = (now: number) => {
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      const cur = latest.current;
      if (cur.running) simTime += dt;
      const dpr = window.devicePixelRatio || 1;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      const { w, h } = sizeRef.current;
      drawScene(ctx, w, h, cur.scene, cur.view, {
        time: simTime,
        speed: cur.speed,
        running: cur.running,
        accent: cur.accent,
        selectedId: cur.selectedId,
      });
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);

    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      const cur = latest.current;
      const rect = canvas.getBoundingClientRect();
      const { w, h } = sizeRef.current;
      const px = event.clientX - rect.left - w / 2;
      const py = event.clientY - rect.top - h / 2;
      const zoom = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, cur.view.zoom * Math.exp(-event.deltaY * 0.0015)));
      const ratio = zoom / cur.view.zoom;
      cur.onViewChange({
        zoom,
        panX: px - ratio * (px - cur.view.panX),
        panY: py - ratio * (py - cur.view.panY),
      });
    };
    canvas.addEventListener('wheel', onWheel, { passive: false });

    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      canvas.removeEventListener('wheel', onWheel);
    };
  }, []);

  const onPointerDown = (event: React.PointerEvent<HTMLCanvasElement>) => {
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = { x: event.clientX, y: event.clientY, moved: false, start: latest.current.view };
  };

  const onPointerMove = (event: React.PointerEvent<HTMLCanvasElement>) => {
    const current = drag.current;
    if (!current) return;
    const dx = event.clientX - current.x;
    const dy = event.clientY - current.y;
    if (Math.abs(dx) + Math.abs(dy) > 4) current.moved = true;
    if (current.moved) {
      latest.current.onViewChange({ ...current.start, panX: current.start.panX + dx, panY: current.start.panY + dy });
    }
  };

  const onPointerUp = (event: React.PointerEvent<HTMLCanvasElement>) => {
    const current = drag.current;
    drag.current = null;
    if (!current || current.moved) return;
    const rect = event.currentTarget.getBoundingClientRect();
    const { w, h } = sizeRef.current;
    const cur = latest.current;
    const id = hitTest(cur.scene, cur.view, w, h, event.clientX - rect.left, event.clientY - rect.top);
    cur.onSelect(id);
  };

  return (
    <div ref={wrapRef} className="canvas-wrap">
      <canvas
        ref={canvasRef}
        className="factory-canvas"
        aria-label="Factory map. Drag to pan, scroll or use the zoom buttons, and click a block to inspect it."
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={() => (drag.current = null)}
      />
    </div>
  );
}
