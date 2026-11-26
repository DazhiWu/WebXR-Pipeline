import * as THREE from 'three';
import { DropInViewer } from 'splat';
import { applyMatrix, fitEnuToXr, hasGeoreference, toEnu, validateFix } from './coordinates.mjs';
import { createFieldTestRecord } from './test-record.mjs';

const names = ['video_test_rtk.ply', 'VID20261119111015_rtk_4000.ply'];
const el = id => document.getElementById(id);
const models = new Map();
const rtkConfig = window.RTK_CONFIG;
const rtkAvailable = Boolean(rtkConfig?.endpoint || typeof window.getRtkPosition === 'function');
const matrixOf = rows => new THREE.Matrix4().set(...rows.flat());
const enuAxes = matrixOf([[1, 0, 0, 0], [0, 0, 1, 0], [0, -1, 0, 0], [0, 0, 0, 1]]);
let supported = false;
let active;
let storage;
try { storage = window.localStorage; } catch { /* local storage unavailable */ }
const record = createFieldTestRecord(storage, globalThis.crypto?.randomUUID?.() ?? String(Date.now()));
const nowMs = () => Math.round(performance.now());
const failure = error => ({ name: error?.name, message: String(error?.message ?? error).slice(0, 300) });

record.add('page_open', { secureContext: isSecureContext, userAgent: navigator.userAgent, width: innerWidth,
    height: innerHeight, pixelRatio: devicePixelRatio, rtkConfigured: rtkAvailable });
window.addEventListener('error', event => record.add('page_error', failure(event.error ?? event.message)));
window.addEventListener('unhandledrejection', event => record.add('unhandled_rejection', failure(event.reason)));

async function catalog() {
    const response = await fetch('./models.json', { cache: 'no-store' });
    if (!response.ok) throw new Error(`读取模型失败（HTTP ${response.status}）`);
    const { files } = await response.json();
    for (const name of names) {
        const file = files.find(entry => entry.name === name);
        const georeference = file?.georeference;
        if (!hasGeoreference(georeference)) continue;
        models.set(name, { georeference, url: new URL(`models/${encodeURIComponent(name)}`, location.href).href });
        const option = new Option(`${name} · ${(file.size / 1048576).toFixed(1)} MiB`, name);
        el('model').add(option);
    }
    if (!models.size) throw new Error('找不到首测模型或原始配准。');
    record.add('catalog_loaded', { models: [...models.keys()] });
    el('model').disabled = false;
    supported = await navigator.xr?.isSessionSupported('immersive-ar') ?? false;
    record.add('ar_support', { webxr: Boolean(navigator.xr), immersiveAr: supported });
    el('start').disabled = !supported;
    el('status').textContent = supported ? '选择模型后进入 AR。' :
        `已读取 ${models.size} 份配准模型。请用支持 ARCore 的安卓 Chrome 通过 HTTPS 打开此页。`;
}

async function readFix() {
    if (typeof window.getRtkPosition === 'function') return window.getRtkPosition();
    const res = await fetch(rtkConfig.endpoint, { cache: 'no-store', headers: rtkConfig.headers, signal: AbortSignal.timeout(3000) });
    if (res.status === 503) throw new Error('尚未收到 H11 上报的定位数据');
    if (!res.ok) throw new Error(`RTK 网关返回 HTTP ${res.status}`);
    return res.json();
}

function controls(state) {
    el('preview').disabled = !state.ready || !state.hit || state.busy;
    el('sample').disabled = !rtkAvailable || !state.ready || !state.hit || state.busy;
    el('sample').textContent = state.solution ? '采集检查点' : `采集第 ${state.samples.length + 1} 点`;
    el('reset').disabled = !state.samples.length || state.busy;
}

function resetAlignment(state) {
    state.samples = [];
    state.solution = null;
    state.placed = false;
    state.poses = [];
    state.alignmentRevision++;
    controls(state);
}

function render(state, frame) {
    if (!frame || !state.ref) return;
    const pose = frame.getViewerPose(state.ref);
    const reliable = Boolean(pose && !pose.emulatedPosition);
    if (state.tracking !== reliable) {
        state.tracking = reliable;
        record.add(reliable ? 'tracking_available' : 'tracking_unavailable', { model: state.name });
    }
    if (reliable && rtkAvailable) {
        const now = Date.now();
        const { position, orientation } = pose.transform;
        const antenna = state.lever.clone().applyQuaternion(new THREE.Quaternion(orientation.x, orientation.y, orientation.z, orientation.w));
        antenna.add(new THREE.Vector3(position.x, position.y, position.z));
        state.poses.push({ time: now, xr: antenna.toArray() });
        while (state.poses[0].time < now - 5000) state.poses.shift();
    } else {
        state.poses = [];
    }
    const hit = reliable && state.source && frame.getHitTestResults(state.source)[0]?.getPose(state.ref);
    const normalY = hit?.transform.matrix[5];
    state.hit = normalY >= 0.92 ? hit.transform.position : null;
    if (state.hit && !state.groundDetected) {
        state.groundDetected = true;
        record.add('ground_detected', { model: state.name, elapsedMs: nowMs() - state.started });
    }
    state.reticle.visible = Boolean(state.hit && !state.placed);
    if (state.hit) state.reticle.position.set(state.hit.x, state.hit.y, state.hit.z);
    state.viewer.visible = Boolean(reliable && state.placed);
    if (Boolean(state.hit) !== state.hadHit) {
        state.hadHit = Boolean(state.hit);
        controls(state);
    }
    state.renderer.render(state.scene, state.camera);
}

function applyPlacement(state, transform) {
    state.viewer.matrixAutoUpdate = false;
    state.viewer.matrix.copy(transform);
    state.viewer.matrixWorldNeedsUpdate = true;
    state.placed = true;
}

function preview() {
    const state = active;
    if (!state?.hit || !state.ready) return;
    const transform = enuAxes.clone().multiply(state.modelMatrix);
    const mesh = state.viewer.viewer.getSplatMesh();
    const count = mesh.getSplatCount();
    const step = Math.max(1, Math.floor(count / 1000));
    const points = [[], [], []];
    const point = new THREE.Vector3();
    for (let i = 0; i < count; i += step) {
        mesh.getSplatCenter(i, point);
        point.applyMatrix4(transform).toArray().forEach((value, axis) => points[axis].push(value));
    }
    const [x, y, z] = points.map((axis, i) => axis.sort((a, b) => a - b)[Math.floor(axis.length * (i === 1 ? 0.05 : 0.5))]);
    applyPlacement(state, new THREE.Matrix4().makeTranslation(state.hit.x - x, state.hit.y - y, state.hit.z - z).multiply(transform));
    resetAlignment(state);
    state.placed = true;
    record.add('model_placed', { model: state.name, mode: 'ground_preview' });
    el('instructions').textContent = rtkAvailable ? '地面预览。采集两个 RTK 固定解点后可在真实坐标下显示。' :
        '已放置在识别到的地面。可走动查看模型。';
}

async function sample() {
    const state = active;
    if (!state?.ready || !state.hit || state.busy) return;
    const revision = state.alignmentRevision;
    const stage = state.solution ? 'checkpoint' : `point_${state.samples.length + 1}`;
    state.busy = true;
    controls(state);
    try {
        const fix = await readFix();
        if (state !== active || state.alignmentRevision !== revision) return;
        record.add('rtk_received', { model: state.name, stage,
            quality: typeof fix?.fixQuality === 'number' ? fix.fixQuality : String(fix?.fixQuality ?? '').slice(0, 24),
            horizontalAccuracyM: Number.isFinite(fix?.horizontalAccuracy) ? fix.horizontalAccuracy : null,
            ageMs: Number.isSafeInteger(fix?.timestampMs) ? Date.now() - fix.timestampMs : null });
        const enu = toEnu(validateFix(fix), state.origin);
        const pose = state.poses.reduce((best, current) => !best ||
            Math.abs(current.time - fix.timestampMs) < Math.abs(best.time - fix.timestampMs) ? current : best, null);
        if (!pose || Math.abs(pose.time - fix.timestampMs) > 500) throw new Error('没有与 RTK 同时刻的 AR 姿态，请站稳后重试');
        record.add('rtk_pose_matched', { model: state.name, stage, timeDifferenceMs: Math.abs(pose.time - fix.timestampMs) });
        const current = { enu, xr: pose.xr };
        if (state.solution) {
            const expected = applyMatrix(state.solution, enu);
            const [x, y, z] = expected.map((value, i) => value - pose.xr[i]);
            record.add('rtk_checkpoint', { model: state.name, horizontalErrorM: Math.hypot(x, z), verticalErrorM: Math.abs(y) });
            el('instructions').textContent = `检查点误差：水平 ${Math.hypot(x, z).toFixed(2)} m，垂直 ${Math.abs(y).toFixed(2)} m。`;
        } else if (state.samples.length === 1) {
            state.solution = fitEnuToXr([state.samples[0], current]);
            state.samples.push(current);
            applyPlacement(state, matrixOf(state.solution).multiply(state.modelMatrix));
            record.add('model_placed', { model: state.name, mode: 'rtk',
                baselineM: Math.hypot(enu[0] - state.samples[0].enu[0], enu[1] - state.samples[0].enu[1]) });
            el('instructions').textContent = '已按地理坐标放置。移到未参与校准的第三点，采集检查点。';
        } else {
            state.samples.push(current);
            el('instructions').textContent = '第 1 点已记录。走出约 5 米，停稳后采集第 2 点。';
        }
    } catch (error) {
        if (state === active) {
            record.add('rtk_rejected', { model: state.name, stage, ...failure(error) });
            el('instructions').textContent = error.message;
        }
    } finally {
        state.busy = false;
        if (state === active) controls(state);
    }
}

async function end(state) {
    if (state !== active) return;
    record.add('ar_ended', { model: state.name, elapsedMs: nowMs() - state.started, modelLoaded: Boolean(state.ready) });
    active = null;
    state.source?.cancel();
    state.load?.abort?.('AR 会话已结束');
    state.renderer?.setAnimationLoop(null);
    try { await state.viewer?.dispose(); } finally {
        state.reticle?.geometry.dispose();
        state.reticle?.material.dispose();
        state.renderer?.dispose();
        el('start').disabled = !supported;
        el('model').disabled = false;
    }
}

async function start() {
    const name = el('model').value;
    const model = models.get(name);
    if (!model || active) return;
    const offsets = ['x', 'y', 'z'].map(axis => el(`offset-${axis}`).valueAsNumber);
    if (offsets.some(value => !Number.isFinite(value))) {
        el('status').textContent = '请填写有效的天线偏移量。';
        return;
    }
    el('start').disabled = true;
    el('model').disabled = true;
    const state = { name, started: nowMs(), samples: [], poses: [], alignmentRevision: 0, lever: new THREE.Vector3(...offsets),
        origin: model.georeference.origin, modelMatrix: matrixOf(model.georeference.model_to_enu.matrix_4x4) };
    active = state;
    record.add('ar_requested', { model: name, leverArmM: offsets });
    controls(state);
    let stage = 'xr_session';
    try {
        state.session = await navigator.xr.requestSession('immersive-ar', {
            requiredFeatures: ['hit-test', 'local-floor', 'dom-overlay'],
            domOverlay: { root: el('overlay') },
        });
        state.session.addEventListener('end', () => end(state).catch(console.error), { once: true });
        record.add('ar_started', { model: name, overlayType: state.session.domOverlayState?.type });
        stage = 'renderer';
        state.renderer = new THREE.WebGLRenderer({ alpha: true });
        state.renderer.domElement.addEventListener('webglcontextlost', () => record.add('webgl_context_lost', { model: name }));
        state.renderer.xr.enabled = true;
        state.renderer.xr.setReferenceSpaceType('local-floor');
        state.renderer.xr.setFramebufferScaleFactor(0.8);
        state.scene = new THREE.Scene();
        state.camera = new THREE.PerspectiveCamera();
        state.reticle = new THREE.Mesh(new THREE.RingGeometry(0.10, 0.14, 32).rotateX(-Math.PI / 2),
            new THREE.MeshBasicMaterial({ color: 0x8de9d2, side: THREE.DoubleSide }));
        state.scene.add(state.reticle);
        state.viewer = new DropInViewer({ gpuAcceleratedSort: false, integerBasedSort: true,
            sharedMemoryForWorkers: false, halfPrecisionCovariancesOnGPU: true, freeIntermediateSplatData: true,
            sphericalHarmonicsDegree: 0, sceneRevealMode: 1 });
        state.viewer.visible = false;
        state.scene.add(state.viewer);
        await state.renderer.xr.setSession(state.session);
        if (state !== active) return;
        state.ref = state.renderer.xr.getReferenceSpace();
        state.ref.addEventListener('reset', () => {
            resetAlignment(state);
            record.add('xr_reference_reset', { model: name });
            el('instructions').textContent = 'AR 坐标已重置，请重新校准。';
        });
        const viewerSpace = await state.session.requestReferenceSpace('viewer');
        const source = await state.session.requestHitTestSource({ space: viewerSpace });
        if (state !== active) { source.cancel(); return; }
        state.source = source;
        state.renderer.setAnimationLoop((_time, frame) => render(state, frame));
        stage = 'ply_load';
        const loadStarted = nowMs();
        record.add('ply_load_started', { model: name });
        el('instructions').textContent = '正在加载 PLY…';
        state.load = state.viewer.addSplatScene(model.url, { showLoadingUI: false, progressiveLoad: true,
            onProgress: progress => {
                if (state === active && !state.ready) el('instructions').textContent = `正在加载 PLY ${Math.round(progress)}%`;
            } });
        await state.load;
        if (state !== active) return;
        state.load = null;
        const count = state.viewer.viewer.getSplatMesh().getSplatCount();
        if (!count) throw new Error('PLY 不包含可显示的高斯点');
        record.add('ply_loaded', { model: name, gaussianCount: count, elapsedMs: nowMs() - loadStarted });
        state.ready = true;
        controls(state);
        el('instructions').textContent = rtkAvailable ? '对准地面。检测到圆环后，可预览或采集第 1 个 RTK 点。' :
            '对准地面，检测到圆环后点击「放到地面预览」。';
    } catch (error) {
        if (state !== active) return;
        record.add('ar_failed', { model: name, stage, ...failure(error) });
        el('status').textContent = `AR 启动失败：${error.message}`;
        if (state.session) await state.session.end();
        await end(state);
    }
}

el('start').addEventListener('click', start);
el('model').addEventListener('change', () => record.add('model_selected', { model: el('model').value }));
for (const id of ['lever', 'sample', 'reset']) el(id).hidden = !rtkAvailable;
el('preview').addEventListener('click', preview);
el('sample').addEventListener('click', sample);
el('exit').addEventListener('click', () => active?.session?.end());
el('reset').addEventListener('click', () => {
    resetAlignment(active);
    record.add('alignment_reset', { model: active.name });
    el('instructions').textContent = '请重新采集第 1 个 RTK 点。';
});
el('export-record').addEventListener('click', () => {
    const note = el('test-note').value.trim();
    if (note) record.add('onsite_note', { note });
    const href = URL.createObjectURL(new Blob([record.export()], { type: 'application/json' }));
    const link = document.createElement('a');
    link.href = href;
    link.download = `webxr-field-${Date.now()}.json`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(href), 30000);
    el('record-status').textContent = '测试记录已导出，可从浏览器下载列表分享。';
});
el('export-record').disabled = false;
catalog().catch(error => {
    record.add('catalog_failed', failure(error));
    el('status').textContent = error.message;
});
