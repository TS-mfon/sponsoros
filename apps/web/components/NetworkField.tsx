"use client";

import { Pause, Play } from "lucide-react";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";

const preference = "(prefers-reduced-motion: reduce)";
const colors = ["#8cc8ff", "#c2e8ff", "#66a8ff", "#f8fcff"];

function subscribeMotion(onChange: () => void) {
  const query = window.matchMedia(preference);
  query.addEventListener("change", onChange);
  return () => query.removeEventListener("change", onChange);
}

function makeNodes(count: number) {
  let seed = 31415926;
  function random() {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
    return seed / 4294967296;
  }
  return Array.from({ length: count }, () => ({
    x: random() * 2 - 1,
    depth: random(),
    pulse: random() * Math.PI * 2,
    size: .4 + random() * 1.4,
    color: colors[Math.floor(random() * colors.length)],
  }));
}

export function NetworkField() {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const phase = useRef(0);
  const [override, setOverride] = useState<boolean>();
  const reduced = useSyncExternalStore(subscribeMotion, () => matchMedia(preference).matches, () => false);
  const running = override ?? !reduced;

  useEffect(() => {
    const canvas = canvasRef.current;
    const frame = canvas?.parentElement;
    const context = canvas?.getContext("2d");
    if (!canvas || !frame || !context) return;
    const nodes = makeNodes(window.matchMedia("(max-width: 680px)").matches ? 490 : 1337);
    const pointer = { x: 0, y: 0, active: false };
    let width = 0;
    let height = 0;
    let size = 1;
    let clock = phase.current;
    let last = 0;
    let request = 0;
    let inView = true;

    function paint() {
      if (!context || !width || !height) return;
      context.clearRect(0, 0, width, height);
      const breadth = width * .71;
      const influence = Math.min(width, height) * .175;
      context.globalCompositeOperation = "lighter";

      for (const node of nodes) {
        const z = (node.depth + clock * .053) % 1;
        const bend = Math.sin(node.x * 8.8 - clock * .65 + z * 6.9);
        const rise = Math.cos(node.x * 4.5 + clock * .42 - z * 4.7);
        let x = width * .5 + node.x * breadth * (.23 + z * .94);
        let y = height * (.345 + z * z * .77 + (bend * .04 + rise * .077) * (.55 + z));
        let lift = 0;

        if (pointer.active) {
          const dx = x - pointer.x;
          const dy = y - pointer.y;
          const distance = Math.hypot(dx, dy);
          lift = Math.max(0, 1 - distance / influence);
          const push = lift * lift * .25;
          x += dx * push * 4.1;
          y += dy * push * 4.1;
        }

        const edge = Math.min(1, z * 11, (1 - z) * 14);
        const flicker = .7 + Math.sin(node.pulse + clock * 1.7) * .3;
        const radius = node.size * (.46 + z * .87) + lift * .7;
        context.fillStyle = node.color;
        context.globalAlpha = edge * (z * .22 + .1) * flicker + lift * .43;
        context.beginPath();
        context.arc(x, y, radius, 0, Math.PI * 2);
        context.fill();
      }

      context.globalAlpha = 1;
      context.globalCompositeOperation = "source-over";
    }

    function animate(time: number) {
      if (last) clock += Math.min(.05, (time - last) / 1000);
      last = time;
      paint();
      request = requestAnimationFrame(animate);
    }

    function syncAnimation() {
      cancelAnimationFrame(request);
      last = 0;
      if (running && inView && document.visibilityState === "visible") request = requestAnimationFrame(animate);
      else paint();
    }

    function fit() {
      if (!canvas || !frame || !context) return;
      width = frame.clientWidth;
      height = frame.clientHeight;
      size = Math.min(window.devicePixelRatio, 1.5);
      canvas.width = width * size;
      canvas.height = height * size;
      context.setTransform(size, 0, 0, size, 0, 0);
      paint();
    }

    function move(event: PointerEvent) {
      if (!frame || event.pointerType === "touch") return;
      const rect = frame.getBoundingClientRect();
      pointer.x = event.clientX - rect.left;
      pointer.y = event.clientY - rect.top;
      pointer.active = true;
    }

    function leave() { pointer.active = false; }
    const sizeObserver = new ResizeObserver(fit);
    sizeObserver.observe(frame);
    const viewObserver = new IntersectionObserver(([entry]) => {
      inView = entry.isIntersecting;
      syncAnimation();
    });
    viewObserver.observe(frame);
    if (running) {
      frame.addEventListener("pointermove", move);
      frame.addEventListener("pointerleave", leave);
    }
    document.addEventListener("visibilitychange", syncAnimation);
    fit();
    syncAnimation();
    return () => {
      phase.current = clock;
      cancelAnimationFrame(request);
      sizeObserver.disconnect();
      viewObserver.disconnect();
      frame.removeEventListener("pointermove", move);
      frame.removeEventListener("pointerleave", leave);
      document.removeEventListener("visibilitychange", syncAnimation);
    };
  }, [running]);

  return <>
    <canvas ref={canvasRef} className="hero-field" aria-hidden="true" />
    <button
      type="button"
      className="hero-motion"
      aria-label={running ? "Pause background motion" : "Play background motion"}
      onClick={() => setOverride(!running)}
    >
      {running ? <Pause aria-hidden="true" size={17} /> : <Play aria-hidden="true" size={17} />}
    </button>
  </>;
}
