// client/src/presenter/NameGlobe.tsx
// The crystal globe inside the gilt frame: everyone's names engraved in gold, seen through the glass on both sides.
// At speed the lettering melts into streaks of light. Uses no files from the internet.
import React, { useEffect, useMemo, useRef, useState } from "react";
import { Canvas, useFrame } from "@react-three/fiber";
import * as THREE from "three";
import type { SpinCtl } from "./SpinController";

const RADIUS = 0.83;
// the frame is an upright oval, so the globe is stretched this much taller to fill it; the lettering is
// squeezed by the same amount, so on the globe it comes out in its own proportions
const TALL = 1.15;
const W = 4096;
const H = 2048;
const BANDS = 17;
// the patch of the globe that carries the lit-up name, in the same pixels as the rest
const LIT_W = 1500;
const LIT_H = 260;
const FONT = "'Trirong', 'Noto Serif Thai', serif";

/** If WebGL is missing the rest of the show carries on without the globe. */
class GlobeBoundary extends React.Component<{ children: React.ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  componentDidCatch(err: unknown) {
    console.warn("[NameGlobe] WebGL failed:", err);
  }
  render() {
    return this.state.failed ? null : this.props.children;
  }
}

function toTexture(canvas: HTMLCanvasElement) {
  const t = new THREE.CanvasTexture(canvas);
  t.wrapS = THREE.RepeatWrapping;
  t.anisotropy = 8;
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/** Average copies of the picture shifted sideways (and a touch up and down), wrapping round the globe. */
function smear(src: HTMLCanvasElement, steps: number, px: number, gain: number) {
  const out = document.createElement("canvas");
  out.width = W / 4;
  out.height = H / 4;
  const ctx = out.getContext("2d")!;
  ctx.globalCompositeOperation = "lighter";
  ctx.globalAlpha = gain / steps;
  for (let s = 0; s < steps; s++) {
    const dx = (s * px) % out.width;
    const dy = Math.sin(s * 2.4) * 1.5;
    ctx.drawImage(src, dx, dy, out.width, out.height);
    ctx.drawImage(src, dx - out.width, dy, out.width, out.height);
  }
  return out;
}

const BAND_H = (H * 0.74) / BANDS; // the poles stay clear
const MIDDLE = (BANDS - 1) / 2; // the row on the equator
const SIZE = 66;
const bandY = (b: number) => H * 0.13 + BAND_H * (b + 0.5);
const bandStart = (b: number) => (b * 613) % W;

function goldInk(ctx: CanvasRenderingContext2D, size: number) {
  const g = ctx.createLinearGradient(0, -size / 2, 0, size / 2);
  g.addColorStop(0, "#fff6d8");
  g.addColorStop(0.5, "#f2cf7c");
  g.addColorStop(1, "#cf9a3c");
  return g;
}

/** The names, the same names smeared sideways for when the globe is spinning fast, and the winner's name lit up. */
function drawNames(names: string[]) {
  const cv = document.createElement("canvas");
  cv.width = W;
  cv.height = H;
  const ctx = cv.getContext("2d")!;
  // a row near a pole is shorter, so widen the letters there: on the globe they come out in proportion
  const stretchOf = (b: number) => 1 / Math.cos((0.5 - bandY(b) / H) * Math.PI);
  const measure = (name: string) => {
    ctx.font = `600 ${SIZE}px ${FONT}`;
    return ctx.measureText(name).width;
  };

  const rows: string[][] = [];
  let i = 0;
  for (let b = 0; b < BANDS && names.length; b++) {
    const row: string[] = [];
    let used = 0;
    while (row.length < 40) {
      const w = measure(names[i % names.length]) + 90;
      if (row.length && used + w > W / stretchOf(b)) break;
      row.push(names[i++ % names.length]);
      used += w;
    }
    rows.push(row);
  }

  function drawRow(b: number) {
    const y = bandY(b);
    const stretch = stretchOf(b);
    const room = W / stretch;
    const row = rows[b].map((name) => ({ name, w: measure(name) }));
    // spread evenly, so there is no seam
    const gap = (room - row.reduce((n, r) => n + r.w, 0)) / row.length;
    ctx.clearRect(0, y - BAND_H / 2, W, BAND_H);
    ctx.save();
    ctx.textBaseline = "middle";
    ctx.translate(bandStart(b) - W, y);
    ctx.scale(stretch, 1 / TALL);
    const ink = goldInk(ctx, SIZE);
    for (let turn = 0; turn < 2; turn++) {
      let x = turn * room;
      for (const { name, w } of row) {
        ctx.fillStyle = ink;
        ctx.fillText(name, x, 0);
        // a small cut diamond between names
        ctx.fillStyle = "#e9bd62";
        const dx = x + w + gap / 2;
        ctx.beginPath();
        ctx.moveTo(dx, -11);
        ctx.lineTo(dx + 8, 0);
        ctx.lineTo(dx, 11);
        ctx.lineTo(dx - 8, 0);
        ctx.fill();
        x += w + gap;
      }
    }
    ctx.restore();
  }
  rows.forEach((_, b) => drawRow(b));

  // two passes, fine then wide: a smooth streak with no trace of separate letters
  const fine = smear(cv, 40, 1.5, 1);
  const blur = smear(fine, 32, 11, 1);

  const lit = document.createElement("canvas");
  lit.width = LIT_W;
  lit.height = LIT_H;
  const sharp = toTexture(cv);
  const litTex = toTexture(lit);

  /** Put this name first on the middle row and light it; returns its longitude on the globe, in radians. */
  function place(name: string) {
    if (!rows.length) return null;
    const mid = rows[MIDDLE];
    if (mid[0] !== name) {
      // swap with wherever it is now, so nobody appears on the globe twice
      const b = rows.findIndex((r) => r.includes(name));
      if (b >= 0) rows[b][rows[b].indexOf(name)] = mid[0];
      mid[0] = name;
      if (b >= 0 && b !== MIDDLE) drawRow(b);
      drawRow(MIDDLE);
      sharp.needsUpdate = true;
    }

    const lx = lit.getContext("2d")!;
    lx.clearRect(0, 0, LIT_W, LIT_H);
    lx.save();
    lx.translate(LIT_W / 2, LIT_H / 2);
    lx.scale(1, 1 / TALL);
    const size = Math.min(104, (104 * 980) / (measure(name) * (104 / SIZE)));
    lx.font = `700 ${size}px ${FONT}`;
    const half = lx.measureText(name).width / 2;
    // a pool of shadow, so the rows around it fall back
    lx.save();
    lx.scale((half + 190) / 125, 1);
    const shade = lx.createRadialGradient(0, 0, 0, 0, 0, 125);
    shade.addColorStop(0, "rgba(58,6,8,.97)");
    shade.addColorStop(0.7, "rgba(58,6,8,.9)");
    shade.addColorStop(1, "rgba(58,6,8,0)");
    lx.fillStyle = shade;
    lx.fillRect(-125, -125, 250, 250);
    lx.restore();
    lx.textAlign = "center";
    lx.textBaseline = "middle";
    lx.shadowColor = "rgba(255,196,92,.95)";
    lx.shadowBlur = 34;
    lx.fillStyle = "#ffe9b0";
    lx.fillText(name, 0, 0);
    lx.shadowBlur = 0;
    lx.fillStyle = "#fffaf0";
    lx.fillText(name, 0, 0);
    lx.restore();
    litTex.needsUpdate = true;

    return ((bandStart(MIDDLE) + measure(name) / 2) / W) * Math.PI * 2;
  }

  return { sharp, blur: toTexture(blur), lit: litTex, place };
}

const rimShader = {
  vertexShader: `
    varying vec3 vN; varying vec3 vV;
    void main(){
      vec4 p = modelViewMatrix * vec4(position, 1.0);
      vN = normalize(normalMatrix * normal); vV = normalize(-p.xyz);
      gl_Position = projectionMatrix * p;
    }`,
  fragmentShader: `
    varying vec3 vN; varying vec3 vV; uniform float power;
    void main(){
      float f = pow(1.0 - max(dot(normalize(vN), normalize(vV)), 0.0), 3.2);
      float key = pow(max(dot(normalize(vN), normalize(vec3(-0.45, 0.75, 0.5))), 0.0), 26.0);
      vec3 c = mix(vec3(0.95, 0.76, 0.42), vec3(1.0, 0.95, 0.82), f);
      gl_FragColor = vec4(c, f * (0.55 + 0.45 * power) + key * 0.22);
    }`,
};

function Globe({ spin, names }: { spin: SpinCtl; names: string[] }) {
  const group = useRef<THREE.Group>(null);
  const lit = useRef<THREE.Mesh>(null);
  const mats = useRef<Record<string, THREE.MeshBasicMaterial | null>>({});
  const last = useRef(0);
  const uniforms = useMemo(() => ({ power: { value: 0 } }), []);

  // draw once the serif has loaded, or the canvas would use a system font
  const [fontReady, setFontReady] = useState(false);
  useEffect(() => {
    let live = true;
    Promise.all([600, 700].map((weight) => document.fonts.load(`${weight} 66px Trirong`, "กขAB")))
      .catch(() => {})
      .finally(() => live && setFontReady(true));
    return () => {
      live = false;
    };
  }, []);
  const tex = useMemo(() => (fontReady ? drawNames(names) : null), [names, fontReady]);
  useEffect(
    () => () => {
      tex?.sharp.dispose();
      tex?.blur.dispose();
      tex?.lit.dispose();
    },
    [tex]
  );

  useEffect(() => {
    if (!tex) return;
    spin.place.current = (name) => {
      const longitude = tex.place(name);
      if (longitude === null) return null;
      if (lit.current) lit.current.rotation.y = longitude;
      return Math.PI / 2 - longitude; // turned this far, that longitude faces the camera
    };
    return () => {
      spin.place.current = null;
    };
  }, [tex, spin]);

  useFrame((_, dt) => {
    const step = Math.min(dt, 0.05);
    const a = spin.step(step); // eases inside the render loop: no React re-render per frame
    const speed = step > 0 ? (a - last.current) / step : 0;
    last.current = a;
    if (group.current) group.current.rotation.y = a;
    const fast = THREE.MathUtils.smoothstep(speed, 1.5, 8);
    uniforms.power.value = fast;
    const m = mats.current;
    const glow = spin.glow.current;
    if (m.sharp) m.sharp.opacity = (1 - 0.78 * fast) * (1 - 0.6 * glow);
    if (m.back) m.back.opacity = 0.2 * (1 - fast) * (1 - glow);
    if (m.lit) m.lit.opacity = glow;
    if (m.blur) m.blur.opacity = fast * 0.8;
    if (m.blurBack) m.blurBack.opacity = fast * 0.12;
  });

  const layer = (key: string, map: THREE.Texture, side: THREE.Side) => (
    <mesh>
      <sphereGeometry args={[RADIUS, 96, 64]} />
      <meshBasicMaterial
        ref={(r) => {
          mats.current[key] = r;
        }}
        map={map}
        side={side}
        transparent
        depthWrite={false}
        toneMapped={false}
        blending={key.startsWith("blur") ? THREE.AdditiveBlending : THREE.NormalBlending}
      />
    </mesh>
  );

  return (
    <group rotation={[0.1, 0, -0.06]}>
      {tex && (
        <group ref={group}>
          {layer("back", tex.sharp, THREE.BackSide)}
          {layer("blurBack", tex.blur, THREE.BackSide)}
          {layer("sharp", tex.sharp, THREE.FrontSide)}
          {layer("blur", tex.blur, THREE.FrontSide)}
          <mesh ref={lit} renderOrder={2}>
            <sphereGeometry
              args={[
                RADIUS * 1.004, 48, 12,
                -(LIT_W / W) * Math.PI, (LIT_W / W) * Math.PI * 2,
                (0.5 - LIT_H / H / 2) * Math.PI, (LIT_H / H) * Math.PI,
              ]}
            />
            <meshBasicMaterial
              ref={(r) => {
                mats.current.lit = r;
              }}
              map={tex.lit}
              transparent
              opacity={0}
              depthWrite={false}
              toneMapped={false}
            />
          </mesh>
        </group>
      )}
      <mesh>
        <sphereGeometry args={[RADIUS * 1.02, 96, 64]} />
        <shaderMaterial
          args={[{ ...rimShader, uniforms }]}
          transparent
          depthWrite={false}
          blending={THREE.AdditiveBlending}
        />
      </mesh>
    </group>
  );
}

export function NameGlobe({ spin, names }: { spin: SpinCtl; names: string[] }) {
  return (
    <GlobeBoundary>
      <Canvas camera={{ position: [0, 0, 3.75], fov: 39.2 }} dpr={[1, 1.6]} gl={{ alpha: true, antialias: true }}>
        <group scale={[1, TALL, 1]}>
          <Globe spin={spin} names={names} />
        </group>
      </Canvas>
    </GlobeBoundary>
  );
}
