/* ABS FLAGSHIP — студийная 3D-сцена автомобиля.
   Грузится лениво: после первого экрана и только если есть WebGL.
   Без WebGL/GLB остаётся постер и статичная карта зон — страница не ломается.
   Модель — собственная иллюстрация студии, не фотография сервиса. */

const stage = document.getElementById('car-stage');
const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

const ANCHORS = {
  engine: 'HOTSPOT_engine',
  suspension: 'HOTSPOT_suspension',
  brakes: 'HOTSPOT_brakes',
  wheels: 'HOTSPOT_wheels',
  body: 'HOTSPOT_body',
  climate: 'HOTSPOT_climate',
};

const VIEWS = {
  engine: { yaw: 0.72, pitch: 0.12, dist: 5.9 },
  suspension: { yaw: 0.98, pitch: 0.10, dist: 5.3 },
  brakes: { yaw: 1.12, pitch: 0.08, dist: 5.0 },
  wheels: { yaw: 1.35, pitch: 0.10, dist: 5.4 },
  body: { yaw: 2.15, pitch: 0.12, dist: 5.9 },
  climate: { yaw: 0.38, pitch: 0.16, dist: 5.6 },
};

function hasWebGL() {
  try {
    const c = document.createElement('canvas');
    return !!(window.WebGLRenderingContext && (c.getContext('webgl2') || c.getContext('webgl')));
  } catch {
    return false;
  }
}

if (stage && hasWebGL()) {
  // Сцену запускаем после полной загрузки: постер уже отрисован и не конкурирует
  // с 3D за главный поток. 3D догоняет и накрывает его, не меняя LCP-элемент.
  const start = () => {
    const boot = () => init().catch((err) => {
      console.warn('[abs3d] fallback:', err?.message || err);
      fallback();
    });
    setTimeout(boot, 900);
  };
  if (document.readyState === 'complete') start();
  else window.addEventListener('load', start, { once: true });

  function fallback() {
    stage.classList.add('is-fallback');
    stage.removeAttribute('data-loading');
  }

  async function init() {
    const [THREE, { GLTFLoader }, { RoomEnvironment }] = await Promise.all([
      import('three'),
      import('three/addons/loaders/GLTFLoader.js'),
      import('three/addons/environments/RoomEnvironment.js'),
    ]);

    const canvas = document.createElement('canvas');
    canvas.className = 'car-stage__canvas';
    canvas.setAttribute('aria-hidden', 'true');
    const media = stage.querySelector('.car-stage__media') || stage;
    media.prepend(canvas);
    media.classList.add('is-live');
    stage.dataset.loading = '1';

    const renderer = new THREE.WebGLRenderer({
      canvas, antialias: true, alpha: false, powerPreference: 'high-performance',
    });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.75));
    renderer.setClearColor(0x0a1015, 1);
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.02;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;

    const scene = new THREE.Scene();
    scene.fog = new THREE.FogExp2(0x070b0f, 0.035);

    const camera = new THREE.PerspectiveCamera(31, 1, 0.1, 60);
    const target = new THREE.Vector3(0, 0.62, 0);

    const pmrem = new THREE.PMREMGenerator(renderer);
    const envMap = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    scene.environment = envMap;
    scene.environmentIntensity = 0.5;

    // Свет: большой верхний софтбокс, холодный контровой, тёплый боковой акцент.
    const key = new THREE.DirectionalLight(0xfff4e8, 2.5);
    key.position.set(4.5, 7.5, 5.2);
    key.castShadow = true;
    key.shadow.mapSize.set(2048, 2048);
    key.shadow.camera.near = 1;
    key.shadow.camera.far = 24;
    key.shadow.camera.left = -7;
    key.shadow.camera.right = 7;
    key.shadow.camera.top = 7;
    key.shadow.camera.bottom = -7;
    key.shadow.bias = -0.0006;
    scene.add(key);

    const rim = new THREE.DirectionalLight(0x9fc4ff, 3.2);
    rim.position.set(-5.5, 3.4, -5.5);
    scene.add(rim);

    const warm = new THREE.PointLight(0xff5a3c, 12, 9, 2);
    warm.position.set(-3.4, 1.5, 2.4);
    scene.add(warm);

    const ambient = new THREE.HemisphereLight(0xbfd4ff, 0x0a0c0f, 0.55);
    scene.add(ambient);

    // Пол: тёмный лак с отражением, тень от направленного света.
    const floorMat = new THREE.MeshStandardMaterial({
      color: 0x0b1116, metalness: 0.55, roughness: 0.28, envMapIntensity: 0.7,
    });
    const floor = new THREE.Mesh(new THREE.PlaneGeometry(60, 60), floorMat);
    floor.rotation.x = -Math.PI / 2;
    floor.receiveShadow = true;
    scene.add(floor);

    const loader = new GLTFLoader();
    const glb = stage.dataset.glb || 'assets/3d/abs-car.glb';
    const car = await new Promise((resolve, reject) => loader.load(glb, resolve, undefined, reject));

    const model = car.scene;
    model.traverse((o) => {
      if (!o.isMesh) return;
      o.castShadow = true;
      o.receiveShadow = true;
      if (o.material) {
        o.material.envMapIntensity = 0.9;
        if ('clearcoat' in o.material) o.material.clearcoat = Math.max(o.material.clearcoat || 0, 0.7);
      }
    });

    // Нормализуем размер: длина 4.7 м, колёса на y=0.
    const box = new THREE.Box3().setFromObject(model);
    const size = box.getSize(new THREE.Vector3());
    const box2 = new THREE.Box3().setFromObject(model);
    const len = Math.max(box2.getSize(new THREE.Vector3()).x, box2.getSize(new THREE.Vector3()).z);
    if (len > 0) model.scale.setScalar(4.7 / Math.max(size.x, size.z));
    const box3 = new THREE.Box3().setFromObject(model);
    model.position.y -= box3.min.y;
    model.position.x -= (box3.min.x + box3.max.x) / 2;
    model.position.z -= (box3.min.z + box3.max.z) / 2;
    scene.add(model);
    model.updateMatrixWorld(true);

    const anchors = {};
    for (const [zone, name] of Object.entries(ANCHORS)) {
      const node = model.getObjectByName(name);
      if (node) anchors[zone] = new THREE.Vector3().setFromMatrixPosition(node.matrixWorld);
    }
    // Если якоря не доехали в GLB — берём геометрические ориентиры.
    if (!Object.keys(anchors).length) {
      anchors.engine = new THREE.Vector3(1.15, 0.95, 0);
      anchors.suspension = new THREE.Vector3(1.45, 0.45, -0.78);
      anchors.brakes = new THREE.Vector3(1.45, 0.38, 0.78);
      anchors.wheels = new THREE.Vector3(1.5, 0.34, 0.8);
      anchors.body = new THREE.Vector3(-0.6, 1.0, 0.92);
      anchors.climate = new THREE.Vector3(0.35, 1.35, 0);
    }

    const hotspots = ensureHotspots();
    for (const [zone, btn] of Object.entries(hotspots)) {
      btn.addEventListener('click', () => window.dispatchEvent(new CustomEvent('abs:zone', { detail: { zone } })));
    }

    let yaw = 0.72, pitch = 0.13, dist = 5.95;
    let goalYaw = yaw, goalPitch = pitch, goalDist = dist;
    let dragging = false, lastX = 0, lastY = 0, idle = 0;
    let visible = true;

    function setView(zone) {
      const v = VIEWS[zone] || VIEWS.engine;
      goalYaw = v.yaw;
      goalPitch = v.pitch;
      goalDist = v.dist;
    }
    window.addEventListener('abs:zone-select', (e) => setView(e.detail?.zone));

    canvas.addEventListener('pointerdown', (e) => {
      dragging = true;
      idle = 0;
      lastX = e.clientX; lastY = e.clientY;
      canvas.setPointerCapture(e.pointerId);
      stage.classList.add('is-dragging');
    });
    canvas.addEventListener('pointermove', (e) => {
      if (!dragging) return;
      const dx = e.clientX - lastX, dy = e.clientY - lastY;
      lastX = e.clientX; lastY = e.clientY;
      goalYaw -= dx * 0.006;
      goalPitch = Math.max(-0.04, Math.min(0.38, goalPitch + dy * 0.003));
      idle = 0;
    });
    const endDrag = () => { dragging = false; stage.classList.remove('is-dragging'); };
    canvas.addEventListener('pointerup', endDrag);
    canvas.addEventListener('pointercancel', endDrag);

    canvas.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowLeft') { goalYaw += 0.12; e.preventDefault(); }
      if (e.key === 'ArrowRight') { goalYaw -= 0.12; e.preventDefault(); }
      if (e.key === 'ArrowUp') { goalPitch = Math.max(-0.04, goalPitch - 0.05); e.preventDefault(); }
      if (e.key === 'ArrowDown') { goalPitch = Math.min(0.38, goalPitch + 0.05); e.preventDefault(); }
    });

    const resize = () => {
      const r = media.getBoundingClientRect();
      const w = Math.max(1, r.width), h = Math.max(1, r.height);
      renderer.setSize(w, h, false);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
    };
    new ResizeObserver(resize).observe(media);
    resize();

    let raf = 0, last = performance.now();
    const tmp = new THREE.Vector3();
    function frame(now) {
      raf = requestAnimationFrame(frame);
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      if (!visible) return;
      if (!dragging && !reduced) {
        idle += dt;
        if (idle > 3.5) goalYaw += dt * 0.045;
      }
      yaw += (goalYaw - yaw) * Math.min(1, dt * 4.5);
      pitch += (goalPitch - pitch) * Math.min(1, dt * 4.5);
      dist += (goalDist - dist) * Math.min(1, dt * 4.5);
      const cy = Math.cos(yaw), sy = Math.sin(yaw);
      camera.position.set(
        Math.sin(yaw) * dist,
        1.2 + Math.sin(pitch) * dist * 0.55,
        Math.cos(yaw) * dist,
      );
      camera.lookAt(target);
      renderer.render(scene, camera);

      const w = renderer.domElement.clientWidth, h = renderer.domElement.clientHeight;
      for (const [zone, btn] of Object.entries(hotspots)) {
        const a = anchors[zone];
        if (!a) { btn.hidden = true; continue; }
        tmp.copy(a).project(camera);
        const x = (tmp.x * 0.5 + 0.5) * w;
        const y = (-tmp.y * 0.5 + 0.5) * h;
        const inFront = tmp.z < 1;
        btn.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px)`;
        btn.style.visibility = inFront ? 'visible' : 'hidden';
        btn.style.opacity = inFront ? '1' : '0';
      }
    }

    new IntersectionObserver((entries) => { visible = entries[0].isIntersecting; }, { rootMargin: '120px' }).observe(stage);
    stage.removeAttribute('data-loading');
    stage.classList.add('is-ready');
    media.classList.add('is-3d');
    window.__ABS3D = { ready: true, zones: Object.keys(anchors) };
    raf = requestAnimationFrame(frame);

    function ensureHotspots() {
      let layer = media.querySelector('.car-hotspots');
      if (!layer) {
        layer = document.createElement('div');
        layer.className = 'car-hotspots';
        media.append(layer);
      }
      const labels = {
        engine: 'Двигатель и ТО', suspension: 'Подвеска', brakes: 'Тормоза',
        wheels: 'Колёса', body: 'Кузов', climate: 'Климат',
      };
      const map = {};
      for (const zone of Object.keys(ANCHORS)) {
        let btn = layer.querySelector(`[data-hotspot="${zone}"]`);
        if (!btn) {
          btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'car-hotspot';
          btn.dataset.hotspot = zone;
          btn.setAttribute('aria-label', `Показать зону: ${labels[zone]}`);
          btn.innerHTML = `<span class="car-hotspot__dot"></span><span class="car-hotspot__label">${labels[zone]}</span>`;
          layer.append(btn);
        }
        map[zone] = btn;
      }
      return map;
    }
  }
} else if (stage) {
  stage.classList.add('is-fallback');
}
