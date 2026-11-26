import { applyMatrix, fitEnuToXr, hasGeoreference, toEnu, validateFix } from './coordinates.mjs';
import { createFieldTestRecord } from './test-record.mjs';

const catalogUrl = new URL('./models.json', import.meta.url);
const enuAxes = [[1, 0, 0, 0], [0, 0, 1, 0], [0, -1, 0, 0], [0, 0, 0, 1]];
const filePath = name => new URL(`models/${encodeURIComponent(name)}`, catalogUrl).href;
const get = id => document.getElementById(id);

export async function createRegisteredPly(THREE, { clearMeasurements }) {
    const response = await fetch(catalogUrl);
    if (!response.ok) throw new Error(`模型清单读取失败（HTTP ${response.status}）`);
    const { files } = await response.json();
    const catalog = new Map(files.filter(file => hasGeoreference(file.georeference)).map(file => [filePath(file.name), file]));
    if (!catalog.size) throw new Error('模型清单缺少有效配准');

    let storage;
    try { storage = window.localStorage; } catch { /* in-memory test record */ }
    const recorder = createFieldTestRecord(storage, globalThis.crypto?.randomUUID?.() ?? String(Date.now()));
    const record = (event, details) => recorder.add(event, details);
    const config = window.RTK_CONFIG || {};
    const hasRtk = Boolean(config.endpoint || typeof window.getRtkPosition === 'function');
    const offsets = config.cameraToAntennaM ?? [0, 0, 0];
    if (!Array.isArray(offsets) || offsets.length !== 3 || !offsets.every(Number.isFinite)) {
        throw new Error('cameraToAntennaM 须填写三个以米为单位的数值');
    }
    const lever = new THREE.Vector3(...offsets);
    const matrixOf = rows => new THREE.Matrix4().set(...rows.flat());
    const select = get('registered-model-select');
    const panel = get('registered-geo');
    const label = get('registered-position');
    const align = get('registered-align');
    const floor = get('registered-floor');
    const status = get('registered-mode-status');
    let placement;
    let poses = [];
    let tracking = false;
    let firstFrame = true;
    let busy = false;
    let samples = [];
    let solution;
    let revision = 0;

    record('page_open', { release: 3, userAgent: navigator.userAgent, secureContext: isSecureContext, rtkConfigured: hasRtk });
    for (const [url, file] of catalog) select.append(new Option(file.name, url));
    const showPosition = (target, path) => {
        const { latitude, longitude } = catalog.get(path).georeference.origin;
        target.textContent = `配准原点 ${latitude.toFixed(7)}°，${longitude.toFixed(7)}°`;
    };
    select.addEventListener('change', () => {
        showPosition(get('registered-origin'), select.value);
        record('model_selected', { model: catalog.get(select.value).name });
    });
    showPosition(get('registered-origin'), select.value);
    align.hidden = !hasRtk;
    floor.hidden = !hasRtk;

    function updateControls() {
        align.disabled = !placement || !tracking || busy;
        floor.disabled = !placement || (!samples.length && !solution);
        align.textContent = solution ? '采集检查点' : `采集第 ${samples.length + 1} 点`;
    }

    function transformViewer(matrix) {
        placement.viewer.matrixAutoUpdate = false;
        placement.viewer.matrix.copy(matrix);
        placement.viewer.matrixWorldNeedsUpdate = true;
        placement.viewer.visible = true;
        clearMeasurements();
    }

    function reset() {
        revision++;
        samples = [];
        solution = undefined;
        if (placement) {
            transformViewer(placement.ground);
            status.textContent = hasRtk ? '地面放置 · 停稳后开始 RTK 校准' : '地面放置 · 未接入实时 RTK';
        }
        updateControls();
    }

    async function sampleFix() {
        if (typeof window.getRtkPosition === 'function') return window.getRtkPosition();
        const res = await fetch(config.endpoint, {
            cache: 'no-store', headers: config.headers, signal: AbortSignal.timeout(config.timeoutMs || 5000),
        });
        if (!res.ok) throw new Error(`RTK 网关返回 HTTP ${res.status}`);
        return res.json();
    }

    align.addEventListener('click', async () => {
        if (!placement || !tracking || busy) return;
        const sampleRevision = revision;
        busy = true;
        updateControls();
        try {
            const fix = await sampleFix();
            if (revision !== sampleRevision) return;
            record('rtk_received', { quality: fix?.fixQuality, horizontalAccuracyM: fix?.horizontalAccuracy,
                ageMs: Number.isSafeInteger(fix?.timestampMs) ? Date.now() - fix.timestampMs : null });
            const enu = toEnu(validateFix(fix), placement.file.georeference.origin);
            const pose = poses.reduce((best, current) => !best || Math.abs(current.time - fix.timestampMs) <
                Math.abs(best.time - fix.timestampMs) ? current : best, null);
            if (!pose || Math.abs(pose.time - fix.timestampMs) > 500) throw new Error('缺少同时刻的 AR 姿态，请停稳后重试');
            if (solution) {
                const [x, y, z] = applyMatrix(solution, enu).map((value, i) => value - pose.xr[i]);
                const horizontal = Math.hypot(x, z);
                record('rtk_checkpoint', { horizontalErrorM: horizontal, verticalErrorM: Math.abs(y) });
                status.textContent = `检查点偏差 ${horizontal.toFixed(2)} m 水平 · ${Math.abs(y).toFixed(2)} m 高程`;
            } else if (samples.length) {
                solution = fitEnuToXr([samples[0], { enu, xr: pose.xr }]);
                placement.anchor.updateWorldMatrix(true, false);
                transformViewer(placement.anchor.matrixWorld.clone().invert().multiply(matrixOf(solution)).multiply(placement.modelToEnu));
                record('model_placed', { model: placement.file.name, mode: 'rtk',
                    baselineM: Math.hypot(enu[0] - samples[0].enu[0], enu[1] - samples[0].enu[1]) });
                status.textContent = '已按地理位置放置 · 可采集独立检查点';
            } else {
                samples.push({ enu, xr: pose.xr });
                status.textContent = '已保存第 1 点，走约 5 米停稳后采集第 2 点';
            }
            record('rtk_pose_matched', { timeDifferenceMs: Math.abs(pose.time - fix.timestampMs) });
        } catch (error) {
            if (revision === sampleRevision) {
                record('rtk_rejected', { message: error.message });
                status.textContent = error.message;
            }
        } finally {
            busy = false;
            updateControls();
        }
    });
    floor.addEventListener('click', reset);

    get('registered-export').addEventListener('click', () => {
        const note = get('registered-note').value.trim();
        if (note) record('onsite_note', { note });
        const url = URL.createObjectURL(new Blob([recorder.export()], { type: 'application/json' }));
        const link = document.createElement('a');
        link.href = url;
        link.download = `webxr-field-${Date.now()}.json`;
        link.click();
        setTimeout(() => URL.revokeObjectURL(url), 30000);
        get('registered-picker-status').textContent = '测试记录已导出';
    });

    return {
        selected: () => select.value,
        record,
        start(session, ref) {
            poses = [];
            firstFrame = true;
            panel.hidden = false;
            status.textContent = '';
            showPosition(label, select.value);
            updateControls();
            record('ar_started', { blendMode: session.environmentBlendMode, overlayType: session.domOverlayState?.type });
            ref?.addEventListener('reset', () => {
                poses = [];
                tracking = false;
                reset();
                record('xr_reference_reset');
            });
        },
        track(pose, reliable) {
            if (firstFrame) {
                firstFrame = false;
                record('xr_first_frame', { viewerPose: Boolean(pose) });
            }
            if (tracking !== reliable) {
                tracking = reliable;
                record(reliable ? 'tracking_available' : 'tracking_unavailable');
                updateControls();
            }
            if (!reliable) { poses = []; return; }
            if (!hasRtk) return;
            const time = Date.now();
            const { position, orientation } = pose.transform;
            const point = lever.clone().applyQuaternion(new THREE.Quaternion(orientation.x, orientation.y, orientation.z, orientation.w));
            point.add(new THREE.Vector3(position.x, position.y, position.z));
            poses.push({ time, xr: point.toArray() });
            while (poses[0].time < time - 5000) poses.shift();
        },
        place(viewer, anchor, path) {
            const file = catalog.get(path);
            const modelToEnu = matrixOf(file.georeference.model_to_enu.matrix_4x4);
            const ground = matrixOf(enuAxes).multiply(modelToEnu);
            const mesh = viewer.viewer.getSplatMesh();
            const count = mesh.getSplatCount();
            if (!count) throw new Error('PLY 不包含可显示的高斯点');
            const axes = [[], [], []];
            const point = new THREE.Vector3();
            const step = Math.max(1, Math.floor(count / 1000));
            for (let i = 0; i < count; i += step) {
                mesh.getSplatCenter(i, point);
                point.applyMatrix4(ground).toArray().forEach((coordinate, axis) => axes[axis].push(coordinate));
            }
            const [x, y, z] = axes.map((axis, i) => axis.sort((a, b) => a - b)[Math.floor(axis.length * (i === 1 ? 0.05 : 0.5))]);
            ground.premultiply(new THREE.Matrix4().makeTranslation(-x, -y, -z));
            placement = { file, viewer, anchor, ground, modelToEnu };
            reset();
            showPosition(label, path);
            panel.hidden = false;
            record('model_placed', { model: file.name, gaussianCount: count, mode: 'ground_preview' });
        },
        end() {
            record('ar_ended');
            placement = undefined;
            tracking = false;
            poses = [];
            reset();
            panel.hidden = true;
        },
    };
}
