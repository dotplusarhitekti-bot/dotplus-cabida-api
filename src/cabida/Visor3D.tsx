/* ============================================================================
   Cabida · visor 3D (three.js, cargado bajo demanda)
   Maqueta blanca sobre fondo negro, como las axonometrías de doT+: el lote con su
   forma real, el volumen permitido piso por piso (blanco; los de la edificabilidad
   máxima en gris translúcido) y la calle al frente.
   ============================================================================ */
import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react';
import type * as THREEType from 'three';
import type { OrbitControls as OrbitControlsType } from 'three/examples/jsm/controls/OrbitControls.js';
import { type Anillo, type LoteGeo, agruparConHuecos, antihorario, caja } from './geometria';
import { type Resultado, fmt } from './calculo';

export type Visor3DHandle = {
  /** Vuelve a la vista inicial. */
  reiniciar: () => void;
};

type Props = {
  lote: LoteGeo;
  res: Resultado;
  mostrarMax: boolean;
  girar: boolean;
  onInteraccion?: () => void;
};

type Escena = {
  THREE: typeof THREEType;
  renderer: THREEType.WebGLRenderer;
  scene: THREEType.Scene;
  camera: THREEType.PerspectiveCamera;
  controls: OrbitControlsType;
  grupo: THREEType.Group;
  radio: number;
  girar: boolean;
  frame: number;
  ro: ResizeObserver;
};

const COLOR = {
  fondo: '#0d0d0d',
  suelo: '#1c1c1c',
  calle: '#2e2e2e',
  lote: '#bdbab4',
  borde: 0x3a3a3a,
  libre: '#d9d6d0',
  pb: '#f4f2ee',
  piso: '#ffffff',
  max: '#8f8b84',
  aristaPiso: 0x9a9893,
  aristaMax: 0x5a5753,
  texto: '#f2f0ec',
};

function formas(THREE: typeof THREEType, anillos: Anillo[]): THREEType.Shape[] {
  let grupos = agruparConHuecos(anillos);
  // Un anillo suelto en sentido horario no es un hueco: se dibuja igual.
  if (!grupos.length) grupos = anillos.map((r) => ({ exterior: antihorario(r), huecos: [] }));
  return grupos.map(({ exterior, huecos }) => {
    const sh = new THREE.Shape(exterior.map(([x, y]) => new THREE.Vector2(x, y)));
    for (const h of huecos) sh.holes.push(new THREE.Path(h.map(([x, y]) => new THREE.Vector2(x, y))));
    return sh;
  });
}

/** Extruye en el plano (x, y) del lote y lo acuesta: la altura queda en +Y y el frente hacia +Z. */
function losa(
  THREE: typeof THREEType, anillos: Anillo[], alto: number, base: number,
  color: string, opts: { opacidad?: number; borde?: number | null } = {},
): THREEType.Mesh | null {
  const shapes = formas(THREE, anillos);
  if (!shapes.length) return null;
  const geo = new THREE.ExtrudeGeometry(shapes, { depth: alto, bevelEnabled: false });
  geo.rotateX(-Math.PI / 2);
  const op = opts.opacidad ?? 1;
  const mat = new THREE.MeshLambertMaterial({ color: new THREE.Color(color), transparent: op < 1, opacity: op, depthWrite: op >= 1 });
  const m = new THREE.Mesh(geo, mat);
  m.position.y = base;
  if (opts.borde != null) {
    const e = new THREE.LineSegments(new THREE.EdgesGeometry(geo), new THREE.LineBasicMaterial({ color: opts.borde, transparent: op < 1, opacity: Math.min(1, op + 0.3) }));
    m.add(e);
  }
  return m;
}

function rotulo(THREE: typeof THREEType, texto: string, ancho: number): THREEType.Sprite {
  const cv = document.createElement('canvas');
  cv.width = 512;
  cv.height = 128;
  const x = cv.getContext('2d')!;
  x.font = '500 52px "leagueSpartan", "League Spartan", sans-serif';
  x.fillStyle = COLOR.texto;
  x.textAlign = 'center';
  x.textBaseline = 'middle';
  x.fillText(texto, 256, 64);
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, depthTest: false, transparent: true }));
  sp.scale.set(ancho, ancho / 4, 1);
  sp.renderOrder = 10;
  return sp;
}

function liberar(obj: THREEType.Object3D) {
  obj.traverse((o) => {
    const m = o as THREEType.Mesh;
    m.geometry?.dispose?.();
    const mats = Array.isArray(m.material) ? m.material : m.material ? [m.material] : [];
    for (const mat of mats) {
      (mat as THREEType.SpriteMaterial).map?.dispose?.();
      mat.dispose();
    }
  });
}

export const Visor3D = forwardRef<Visor3DHandle, Props>(function Visor3D(props, ref) {
  const caja3d = useRef<HTMLDivElement>(null);
  const esc = useRef<Escena | null>(null);
  const [estado, setEstado] = useState<'cargando' | 'ok' | 'sin-webgl'>('cargando');
  const ultimas = useRef(props);
  ultimas.current = props;

  // Arranque: three se descarga solo cuando la página lo necesita.
  useEffect(() => {
    let vivo = true;
    (async () => {
      try {
        const THREE = await import('three');
        const { OrbitControls } = await import('three/examples/jsm/controls/OrbitControls.js');
        const el = caja3d.current;
        if (!vivo || !el) return;
        const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false, preserveDrawingBuffer: true });
        renderer.setClearColor(new THREE.Color(COLOR.fondo), 1);
        renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
        el.appendChild(renderer.domElement);
        const scene = new THREE.Scene();
        const camera = new THREE.PerspectiveCamera(40, 1, 0.1, 5000);
        scene.background = new THREE.Color(COLOR.fondo);
        scene.add(new THREE.HemisphereLight(0xffffff, 0x444444, 2.1));
        const sol = new THREE.DirectionalLight(0xffffff, 2.2);
        sol.position.set(-60, 120, 80);
        scene.add(sol);
        const grupo = new THREE.Group();
        scene.add(grupo);
        const controls = new OrbitControls(camera, renderer.domElement);
        controls.enableDamping = true;
        controls.maxPolarAngle = Math.PI / 2.05;
        // En el celular un dedo desplaza la página (si no, el visitante queda atrapado en el 3D
        // y no llega al formulario); con dos dedos se gira y se acerca.
        if (window.matchMedia('(pointer: coarse)').matches) {
          controls.touches = { ONE: -1 as unknown as THREEType.TOUCH, TWO: THREE.TOUCH.DOLLY_ROTATE };
          renderer.domElement.style.touchAction = 'pan-y';
        }
        controls.addEventListener('start', () => ultimas.current.onInteraccion?.());
        const tam = () => {
          const w = el.clientWidth;
          const h = el.clientHeight;
          if (!w || !h) return;
          renderer.setSize(w, h, false);
          camera.aspect = w / h;
          camera.updateProjectionMatrix();
        };
        const ro = new ResizeObserver(tam);
        ro.observe(el);
        tam();
        const s: Escena = { THREE, renderer, scene, camera, controls, grupo, radio: 30, girar: ultimas.current.girar, frame: 0, ro };
        const quieto = window.matchMedia('(prefers-reduced-motion: reduce)');
        const ciclo = () => {
          s.frame = requestAnimationFrame(ciclo);
          if (s.girar && !quieto.matches) grupo.rotation.y += 0.003;
          controls.update();
          renderer.render(scene, camera);
        };
        esc.current = s;
        construir(s, ultimas.current);
        ciclo();
        setEstado('ok');
      } catch {
        if (vivo) setEstado('sin-webgl');
      }
    })();
    return () => {
      vivo = false;
      const s = esc.current;
      if (!s) return;
      cancelAnimationFrame(s.frame);
      s.ro.disconnect();
      s.controls.dispose();
      liberar(s.grupo);
      s.renderer.dispose();
      s.renderer.domElement.remove();
      esc.current = null;
    };
  }, []);

  useEffect(() => {
    if (esc.current) construir(esc.current, props);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.lote, props.res, props.mostrarMax]);

  useEffect(() => {
    if (esc.current) esc.current.girar = props.girar;
  }, [props.girar]);

  useImperativeHandle(ref, () => ({
    reiniciar: () => {
      const s = esc.current;
      if (!s) return;
      s.grupo.rotation.y = 0;
      vistaInicial(s);
    },
  }));

  return (
    <div className="cab-visor" ref={caja3d}>
      {estado === 'cargando' && <div className="cab-visor__msg">Cargando la vista 3D…</div>}
      {estado === 'sin-webgl' && (
        <div className="cab-visor__msg">La vista 3D no está disponible en este navegador. La implantación y el cuadro de áreas siguen funcionando.</div>
      )}
    </div>
  );
});

function vistaInicial(s: Escena) {
  // En pantallas verticales (celular) el campo horizontal es angosto: la cámara se aleja.
  const R = s.radio * (s.camera.aspect < 1.2 ? 1.35 : 1);
  s.camera.position.set(R * 0.92, R * 0.8, R * 1.18);
  s.controls.target.set(0, Math.min(R * 0.12, 8), 0);
  s.camera.near = R / 100;
  s.camera.far = R * 30;
  s.camera.updateProjectionMatrix();
  s.controls.update();
}

function construir(s: Escena, p: Props) {
  const { THREE, grupo } = s;
  liberar(grupo);
  grupo.clear();
  const { lote, res } = p;
  const { minx, miny, maxx, maxy } = caja([lote.anillo]);
  const ancho = maxx - minx;
  const fondo = maxy - miny;

  // Suelo y calle frente a cada lado marcado como frente.
  const suelo = new THREE.Mesh(
    new THREE.CircleGeometry(Math.max(ancho, fondo) * 2.2 + 30, 64),
    new THREE.MeshLambertMaterial({ color: new THREE.Color(COLOR.suelo) }),
  );
  suelo.rotation.x = -Math.PI / 2;
  suelo.position.y = -0.32;
  grupo.add(suelo);
  for (const l of lote.lados.filter((x) => x.clase === 'frente')) {
    const ext = 4;
    const ux = (l.b[0] - l.a[0]) / l.largo;
    const uy = (l.b[1] - l.a[1]) / l.largo;
    const a: [number, number] = [l.a[0] - ux * ext, l.a[1] - uy * ext];
    const b: [number, number] = [l.b[0] + ux * ext, l.b[1] + uy * ext];
    // Antihorario (a → afuera → b): un anillo horario se tomaría como hueco.
    const banda: Anillo = [a, [a[0] + l.normal[0] * 8, a[1] + l.normal[1] * 8], [b[0] + l.normal[0] * 8, b[1] + l.normal[1] * 8], b];
    const m = losa(THREE, [banda], 0.12, -0.3, COLOR.calle);
    if (m) grupo.add(m);
  }

  const terreno = losa(THREE, [lote.anillo], 0.25, -0.25, COLOR.lote, { borde: COLOR.borde });
  if (terreno) grupo.add(terreno);
  const libre = losa(THREE, res.libre, 0.04, 0.01, COLOR.libre);
  if (libre) grupo.add(libre);

  const fh = res.hp;
  const pisos = res.pisosGeo.filter((x) => p.mostrarMax || !x.max);
  pisos.forEach((piso, i) => {
    if (piso.area <= 0 || !piso.anillos.length) return;
    const color = piso.max ? COLOR.max : i === 0 ? COLOR.pb : COLOR.piso;
    const m = losa(THREE, piso.anillos, fh * 0.96, 0.06 + fh * i, color, {
      opacidad: piso.max ? 0.55 : 1,
      borde: piso.max ? COLOR.aristaMax : COLOR.aristaPiso,
    });
    if (m) grupo.add(m);
  });

  // Rótulos: frente junto a la calle y altura sobre el volumen.
  const frentes = lote.lados.filter((x) => x.clase === 'frente');
  const principal = frentes.reduce<typeof frentes[number] | null>((m, l) => (!m || l.largo > m.largo ? l : m), null);
  const escala = Math.max(ancho, fondo, 12);
  if (principal) {
    const t = rotulo(THREE, `${fmt(frentes.reduce((sum, l) => sum + l.largo, 0), 1)} m`, escala * 0.32);
    const mx = (principal.a[0] + principal.b[0]) / 2 + principal.normal[0] * 11;
    const my = (principal.a[1] + principal.b[1]) / 2 + principal.normal[1] * 11;
    t.position.set(mx, 0.6, -my);
    grupo.add(t);
  }
  const nPisos = pisos.filter((x) => x.area > 0).length;
  const H = nPisos * fh;
  if (H > 0) {
    const t = rotulo(THREE, `${fmt(H, 1)} m · ${nPisos} ${nPisos === 1 ? 'piso' : 'pisos'}`, escala * 0.45);
    t.position.set(0, H + escala * 0.09, 0);
    grupo.add(t);
  }

  s.radio = Math.max(ancho, fondo, H * 1.3, 12);
  vistaInicial(s);
}
