import { applyMatrix, enuBetween, fitEnuToXr, hasGeoreference, toEnu, validateFix, validateSystemPosition } from './coordinates.mjs?v=4';
import { createFieldTestRecord } from './test-record.mjs';

const catalogUrl = new URL('./models.json?v=4', import.meta.url);
const enuAxes = [[1, 0, 0, 0], [0, 0, 1, 0], [0, -1, 0, 0], [0, 0, 0, 1]];
const filePath = name => new URL(`models/${encodeURIComponent(name)}`, catalogUrl).href;
const get = id => document.getElementById(id);

export async function createRegisteredPly(THREE, { clearMeasurements, enableMeasurement }) {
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
    const locationSource = hasRtk ? 'rtk_gateway' : 'android_system_location';
    const heightCorrection = Number.isFinite(config.systemAltitudeCorrectionM) ? config.systemAltitudeCorrectionM : 0;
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
    let sessionOrigin;
    let preview = false;
    let positionWatch;
    let latestPosition;
    let positionMessage = '';
    let positionRecorded = false;
    let revision = 0;

    record('page_open', { release: 4, userAgent: navigator.userAgent, secureContext: isSecureContext, locationSource });
    record('catalog_loaded', { models: files.map(({ name, size, sourceGaussianCount }) => ({ name, size, sourceGaussianCount })) });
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
    get('registered-check-position').hidden = hasRtk;

    function updateControls() {
        align.disabled = !placement || !tracking || busy;
        floor.disabled = !placement;
        floor.textContent = preview ? '返回地理配准' : '地面预览';
        align.textContent = solution ? '采集检查点' : `采集第 ${samples.length + 1} 点`;
    }

    function transformViewer(matrix) {
        placement.viewer.matrixAutoUpdate = false;
        placement.viewer.matrix.copy(matrix);
        placement.viewer.matrixWorldNeedsUpdate = true;
        placement.viewer.visible = true;
        clearMeasurements();
        enableMeasurement(true);
    }

    function displayPlacement() {
        if (!placement) return;
        if (preview) {
            transformViewer(placement.ground);
            status.textContent = '地面预览 · 模型位于识别平面';
            record('model_placed', { model: placement.file.name, mode: 'ground_preview' });
        } else if (solution) {
            placement.anchor.updateWorldMatrix(true, false);
            const source = matrixOf(enuBetween(placement.file.georeference.origin, sessionOrigin));
            transformViewer(placement.anchor.matrixWorld.clone().invert().multiply(matrixOf(solution)).multiply(source).multiply(placement.modelToEnu));
            status.textContent = hasRtk ? '已按 RTK 地理位置放置 · 可采集检查点' : '已按系统定位放置 · 可采集检查点';
            record('model_placed', { model: placement.file.name, mode: 'geographic', locationSource });
        } else {
            placement.viewer.visible = false;
            clearMeasurements();
            enableMeasurement(false);
            status.textContent = samples.length ? '走约 5 米停稳后采集第 2 点' : '模型已加载，停稳后采集第 1 点校准朝向';
        }
        updateControls();
    }

    function reset() {
        revision++;
        samples = [];
        solution = undefined;
        sessionOrigin = undefined;
        preview = false;
        displayPlacement();
        updateControls();
    }

    function updatePositionReadout() {
        const coords = latestPosition?.coords;
        const picker = get('registered-picker-position');
        const ar = get('registered-live-position');
        if (!coords) {
            picker.textContent = ar.textContent = positionMessage;
            return;
        }
        picker.textContent = `系统位置 ${coords.latitude.toFixed(7)}°，${coords.longitude.toFixed(7)}° · ±${coords.accuracy.toFixed(2)} m · 高程 ${coords.altitude?.toFixed(2) ?? '无'} m`;
        const file = placement?.file ?? catalog.get(select.value);
        const fix = { latitude: coords.latitude, longitude: coords.longitude, ellipsoid_height_m: coords.altitude ?? 0 };
        const here = toEnu(fix, file.georeference.origin);
        const model = file.georeference.model_to_enu.matrix_4x4;
        const east = model[0][3] - here[0], north = model[1][3] - here[1];
        const bearing = (Math.atan2(east, north) * 180 / Math.PI + 360) % 360;
        ar.textContent = `系统位置 ±${coords.accuracy.toFixed(2)} m · 距模型原点约 ${Math.hypot(east, north).toFixed(0)} m · 方位 ${bearing.toFixed(0)}°`;
    }

    function startLocation() {
        if (hasRtk || positionWatch !== undefined) return;
        const geolocation = navigator.geolocation;
        if (!geolocation) {
            positionMessage = '浏览器未提供系统定位，请检查 HTTPS 和定位权限';
            updatePositionReadout();
            return;
        }
        positionMessage = '正在读取系统定位，请允许 Chrome 使用精确位置';
        updatePositionReadout();
        positionWatch = geolocation.watchPosition(position => {
            latestPosition = position;
            if (!positionRecorded) {
                positionRecorded = true;
                record('system_position_received', { horizontalAccuracyM: position.coords.accuracy, hasAltitude: Number.isFinite(position.coords.altitude) });
            }
            updatePositionReadout();
        }, error => {
            latestPosition = undefined;
            positionMessage = `系统定位不可用（${error.code}），请检查 Chrome 权限和 GboxTools 模拟位置`;
            record('system_position_unavailable', { code: error.code });
            updatePositionReadout();
        }, { enableHighAccuracy: true, maximumAge: 0, timeout: 10000 });
    }

    function stopLocation() {
        if (positionWatch !== undefined) navigator.geolocation.clearWatch(positionWatch);
        positionWatch = undefined;
        latestPosition = undefined;
        positionRecorded = false;
        positionMessage = '';
        updatePositionReadout();
    }

    get('registered-check-position').addEventListener('click', startLocation);

    async function sampleFix() {
        if (typeof window.getRtkPosition === 'function') return window.getRtkPosition();
        const res = await fetch(config.endpoint, {
            cache: 'no-store', headers: config.headers, signal: AbortSignal.timeout(config.timeoutMs || 5000),
        });
        if (!res.ok) throw new Error(`RTK 网关返回 HTTP ${res.status}`);
        return res.json();
    }

    async function systemFix() {
        if (latestPosition && Date.now() - latestPosition.timestamp <= 1000) return latestPosition;
        if (!navigator.geolocation) return undefined;
        return new Promise((resolve, reject) => navigator.geolocation.getCurrentPosition(resolve, error =>
            reject(new Error(`没有新的系统位置（${error.code}），请确认 Chrome 的精确位置权限和 GboxTools 模拟位置`)),
        { enableHighAccuracy: true, maximumAge: 0, timeout: 3000 }));
    }

    align.addEventListener('click', async () => {
        if (!placement || !tracking || busy) return;
        const sampleRevision = revision;
        busy = true;
        updateControls();
        try {
            const fix = hasRtk ? await sampleFix() : null;
            const systemPosition = hasRtk ? null : await systemFix();
            if (revision !== sampleRevision) return;
            const time = hasRtk ? fix?.timestampMs : systemPosition?.timestamp;
            const accuracy = hasRtk ? fix?.horizontalAccuracy : systemPosition?.coords.accuracy;
            record('position_sample', { locationSource, quality: fix?.fixQuality, horizontalAccuracyM: accuracy,
                ageMs: Number.isSafeInteger(time) ? Date.now() - time : null });
            const position = hasRtk ? validateFix(fix) : validateSystemPosition(systemPosition, Date.now(), heightCorrection);
            const pose = poses.reduce((best, current) => !best || Math.abs(current.time - time) <
                Math.abs(best.time - time) ? current : best, null);
            if (!pose || Math.abs(pose.time - time) > 500) throw new Error('缺少同时刻的 AR 姿态，请停稳后重试');
            sessionOrigin ??= position;
            const enu = toEnu(position, sessionOrigin);
            if (solution) {
                const [x, y, z] = applyMatrix(solution, enu).map((value, i) => value - pose.xr[i]);
                const horizontal = Math.hypot(x, z);
                record('rtk_checkpoint', { horizontalErrorM: horizontal, verticalErrorM: Math.abs(y) });
                status.textContent = `检查点偏差 ${horizontal.toFixed(2)} m 水平 · ${Math.abs(y).toFixed(2)} m 高程`;
            } else if (samples.length) {
                solution = fitEnuToXr([samples[0], { enu, xr: pose.xr }]);
                preview = false;
                displayPlacement();
                record('calibration_completed', { locationSource, baselineM: Math.hypot(enu[0], enu[1]) });
            } else {
                samples.push({ enu, xr: pose.xr });
                status.textContent = '已保存第 1 点，走约 5 米停稳后采集第 2 点';
            }
            record('position_pose_matched', { locationSource, timeDifferenceMs: Math.abs(pose.time - time) });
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
    floor.addEventListener('click', () => {
        preview = !preview;
        displayPlacement();
    });

    function exportRecord() {
        const note = get('registered-note').value.trim();
        if (note) record('onsite_note', { note });
        record('export_snapshot', { model: placement?.file.name ?? catalog.get(select.value)?.name,
            arActive: !panel.hidden, modelReady: Boolean(placement), mode: preview ? 'ground_preview' : solution ? 'geographic' : 'awaiting_calibration' });
        const url = URL.createObjectURL(new Blob([recorder.export()], { type: 'application/json' }));
        const link = document.createElement('a');
        link.href = url;
        link.download = `webxr-field-${Date.now()}.json`;
        link.click();
        setTimeout(() => URL.revokeObjectURL(url), 30000);
        get('registered-picker-status').textContent = '测试记录已导出';
        if (!panel.hidden) {
            const button = get('registered-export-ar');
            button.textContent = '已发起下载';
            setTimeout(() => { button.textContent = '下载记录'; }, 2000);
        }
    }
    get('registered-export').addEventListener('click', exportRecord);
    get('registered-export-ar').addEventListener('click', exportRecord);

    return {
        selected: () => select.value,
        record,
        stopLocation,
        loading(path) {
            placement = undefined;
            revision++;
            clearMeasurements();
            enableMeasurement(false);
            updateControls();
            const file = catalog.get(path);
            record('model_file_expected', { model: file.name, bytes: file.size, sourceGaussianCount: file.sourceGaussianCount });
        },
        start(session, ref) {
            poses = [];
            firstFrame = true;
            panel.hidden = false;
            status.textContent = '';
            showPosition(label, select.value);
            updateControls();
            startLocation();
            if (hasRtk) get('registered-live-position').textContent = '定位来源：RTK 网关';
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
            displayPlacement();
            showPosition(label, path);
            if (!hasRtk) updatePositionReadout();
            panel.hidden = false;
            record('model_ready', { model: file.name, bytes: file.size, sourceGaussianCount: file.sourceGaussianCount,
                renderedGaussianCount: count, alphaThreshold: 5, placement: preview ? 'ground_preview' : solution ? 'geographic' : 'awaiting_calibration' });
        },
        end() {
            record('ar_ended');
            placement = undefined;
            stopLocation();
            tracking = false;
            poses = [];
            reset();
            panel.hidden = true;
        },
    };
}
