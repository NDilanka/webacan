'use client';

import { useEffect, useRef, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent } from 'react';
import { drawScene, hitTest, nodeCenter, type Camera, type Finish, type View } from '@/lib/render';
import { clamp, type Scene } from '@/lib/scene';

interface Props {
  scene: Scene;
  view: View;
  onViewChange: (view: View) => void;
  selectedId: string | null;
  onSelect: (id: string | null) => void;
  accent: string | null;
  camera: Camera;
  finish: Finish;
  running: boolean;
  speed: number;
}

const MIN_ZOOM = 0.35;
const MAX_ZOOM = 3;
const DRAG_SLOP = 4;
/** Below this width the machine labels are hidden and the silhouettes carry the map alone. */
const LABEL_MIN_WIDTH = 480;

interface Drag {
  x: number;
  y: number;
  moved: boolean;
  start: View;
}

export default function FactoryCanvas(props: Props) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const sizeRef = useRef({ w: 0, h: 0 });
  const latest = useRef(props);
  const dirty = useRef(true);
  const kick = useRef<() => void>(() => undefined);
  const drag = useRef<Drag | null>(null);

  useEffect(() => {
    latest.current = props;
    dirty.current = true;
    kick.current();
  });

  useEffect(() => {
    const canvas = canvasRef.current;
    const wrap = wrapRef.current;
    if (!canvas || !wrap) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let simTime = 0;
    let last = performance.now();
    let raf = 0;

    // A frame is needed while the simulation runs or something changed. Otherwise the loop stops,
    // so a paused or hidden map uses no CPU until a prop, the size, or visibility changes.
    const wantsFrame = () => !document.hidden && (latest.current.running || dirty.current);

    const tick = (now: number) => {
      raf = 0;
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      const cur = latest.current;
      if (cur.running) simTime += dt;
      dirty.current = false;
      const dpr = window.devicePixelRatio || 1;
      const { w, h } = sizeRef.current;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      drawScene(ctx, cur.scene, {
        width: w,
        height: h,
        view: cur.view,
        camera: cur.camera,
        finish: cur.finish,
        accent: cur.accent,
        selectedId: cur.selectedId,
        labels: w >= LABEL_MIN_WIDTH,
        running: cur.running,
        time: simTime,
        speed: cur.speed,
      });
      if (wantsFrame()) raf = requestAnimationFrame(tick);
    };

    const kickFrame = () => {
      if (raf || !wantsFrame()) return;
      last = performance.now();
      raf = requestAnimationFrame(tick);
    };
    kick.current = kickFrame;

    const resize = () => {
      const dpr = window.devicePixelRatio || 1;
      const w = wrap.clientWidth;
      const h = wrap.clientHeight;
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
      canvas.style.width = `${w}px`;
      canvas.style.height = `${h}px`;
      sizeRef.current = { w, h };
      dirty.current = true;
      kickFrame();
    };
    const observer = new ResizeObserver(resize);
    observer.observe(wrap);
    resize();

    const onVisibility = () => kickFrame();
    document.addEventListener('visibilitychange', onVisibility);

    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      const cur = latest.current;
      const rect = canvas.getBoundingClientRect();
      const { w, h } = sizeRef.current;
      const px = event.clientX - rect.left - w / 2;
      const py = event.clientY - rect.top - h / 2;
      const zoom = clamp(cur.view.zoom * Math.exp(-event.deltaY * 0.0015), MIN_ZOOM, MAX_ZOOM);
      const ratio = zoom / cur.view.zoom;
      cur.onViewChange({
        zoom,
        panX: px - ratio * (px - cur.view.panX),
        panY: py - ratio * (py - cur.view.panY),
      });
    };
    canvas.addEventListener('wheel', onWheel, { passive: false });

    return () => {
      cancelAnimationFrame(raf);
      kick.current = () => undefined;
      document.removeEventListener('visibilitychange', onVisibility);
      observer.disconnect();
      canvas.removeEventListener('wheel', onWheel);
    };
  }, []);

  const sceneOptions = () => {
    const cur = latest.current;
    const { w, h } = sizeRef.current;
    return { width: w, height: h, view: cur.view, camera: cur.camera };
  };

  /** Pans so the machine sits in the middle of the canvas. */
  const centreOn = (id: string) => {
    const cur = latest.current;
    const { w, h } = sizeRef.current;
    const at = nodeCenter(cur.scene, sceneOptions(), id);
    if (!at) return;
    cur.onViewChange({ ...cur.view, panX: cur.view.panX + (w / 2 - at.x), panY: cur.view.panY + (h / 2 - at.y) });
  };

  const onPointerDown = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = { x: event.clientX, y: event.clientY, moved: false, start: latest.current.view };
  };

  const onPointerMove = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    const current = drag.current;
    if (!current) return;
    const dx = event.clientX - current.x;
    const dy = event.clientY - current.y;
    if (Math.abs(dx) + Math.abs(dy) > DRAG_SLOP) current.moved = true;
    if (current.moved) {
      latest.current.onViewChange({ ...current.start, panX: current.start.panX + dx, panY: current.start.panY + dy });
    }
  };

  const onPointerUp = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    const current = drag.current;
    drag.current = null;
    if (!current || current.moved) return;
    const rect = event.currentTarget.getBoundingClientRect();
    const cur = latest.current;
    const id = hitTest(cur.scene, sceneOptions(), event.clientX - rect.left, event.clientY - rect.top);
    cur.onSelect(id);
  };

  const onKeyDown = (event: ReactKeyboardEvent<HTMLCanvasElement>) => {
    const cur = latest.current;
    const nodes = cur.scene.nodes;
    if (nodes.length === 0) return;
    const index = nodes.findIndex((node) => node.id === cur.selectedId);
    let target: string;
    switch (event.key) {
      case 'ArrowRight':
      case 'ArrowDown':
        target = nodes[(index + 1) % nodes.length].id;
        break;
      case 'ArrowLeft':
      case 'ArrowUp':
        target = nodes[index <= 0 ? nodes.length - 1 : index - 1].id;
        break;
      case 'Enter':
        target = cur.selectedId ?? nodes[0].id;
        break;
      case 'Escape':
        event.preventDefault();
        cur.onSelect(null);
        return;
      default:
        return;
    }
    event.preventDefault();
    cur.onSelect(target);
    centreOn(target);
  };

  return (
    <div ref={wrapRef} className="canvas-wrap">
      <canvas
        ref={canvasRef}
        className="factory-canvas"
        tabIndex={0}
        aria-label="Factory map. Drag or scroll to move around, click a machine to inspect it. Arrow keys move between machines, Enter centres the selected one, Escape clears it."
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={() => {
          drag.current = null;
        }}
        onKeyDown={onKeyDown}
      />
    </div>
  );
}
