import assert from 'node:assert/strict';
import test from 'node:test';
import { applyMatrix, enuBetween, fitEnuToXr, hasGeoreference, toEnu, validateFix, validateSystemPosition } from '../field/coordinates.mjs';

test('projects WGS84 to local east, north and up', () => {
    const origin = { latitude: 0, longitude: 0, ellipsoid_height_m: 15 };
    assert.deepEqual(toEnu(origin, origin), [0, 0, 0]);
    const [e, n, u] = toEnu({ latitude: 0, longitude: 0.0001, ellipsoid_height_m: 17 }, origin);
    assert.ok(Math.abs(e - 11.132) < 0.001);
    assert.equal(n, 0);
    assert.ok(Math.abs(u - 2) < 0.001);
});

test('fits yaw and translation and keeps original model scale', () => {
    const fit = fitEnuToXr([{ enu: [2, 3, 4], xr: [7, 14, 28] }, { enu: [5, 7, 9], xr: [3, 19, 25] }]);
    assert.deepEqual(applyMatrix(fit, [8, 13, 1]), [-3, 11, 22]);
    const georeference = { origin: { latitude: 28, longitude: 120, ellipsoid_height_m: 15 },
        model_to_enu: { matrix_4x4: [[2, 0, 0, 8], [0, 2, 0, 13], [0, 0, 2, 1], [0, 0, 0, 1]] } };
    assert.equal(hasGeoreference(georeference), true);
    assert.deepEqual(applyMatrix(fit, applyMatrix(georeference.model_to_enu.matrix_4x4, [1, 1, 1])), [-5, 13, 20]);
    assert.throws(() => fitEnuToXr([{ enu: [0, 0, 0], xr: [0, 0, 0] }, { enu: [1, 0, 0], xr: [1, 0, 0] }]), /至少 2 米/);
    assert.throws(() => fitEnuToXr([{ enu: [0, 0, 0], xr: [0, 0, 0] }, { enu: [10, 0, 0], xr: [2, 0, 0] }]), /位移不一致/);
});

test('accepts fresh fixed RTK with explicit ellipsoid height only', () => {
    const fix = { latitude: 28, longitude: 120, ellipsoidHeightM: 20, horizontalAccuracy: 0.03, fixQuality: 4, timestampMs: 10000 };
    assert.deepEqual(validateFix(fix, 10100), { latitude: 28, longitude: 120, ellipsoid_height_m: 20 });
    assert.throws(() => validateFix(fix, 14000), /过期/);
    assert.throws(() => validateFix({ ...fix, fixQuality: 5 }, 10100), /固定解/);
    assert.throws(() => validateFix({ ...fix, ellipsoidHeightM: undefined, altitude: 20 }, 10100), /椭球高/);
    assert.throws(() => validateFix({ ...fix, horizontalAccuracy: 0.3 }, 10100), /精度/);
});

test('converts two model origins to the same calibrated ENU frame', () => {
    const calibration = { latitude: 28, longitude: 120, ellipsoid_height_m: 20 };
    const model = { latitude: 28.004, longitude: 120.002, ellipsoid_height_m: 32 };
    const target = { latitude: 28.0041, longitude: 120.0019, ellipsoid_height_m: 30 };
    const converted = applyMatrix(enuBetween(model, calibration), toEnu(target, model));
    toEnu(target, calibration).forEach((v, i) => assert.ok(Math.abs(v - converted[i]) < 1e-6));
});

test('accepts fresh accurate browser locations without treating them as confirmed RTK', () => {
    const sample = { timestamp: 1000, coords: { latitude: 28, longitude: 120, altitude: 6, accuracy: 0.086 } };
    const decoded = validateSystemPosition(sample, 1300, 12);
    assert.deepEqual(decoded, { latitude: 28, longitude: 120, ellipsoid_height_m: 18 });
    assert.throws(() => validateSystemPosition(sample, 5000), /新的系统定位/);
    assert.throws(() => validateSystemPosition({ ...sample, coords: { ...sample.coords, altitude: null } }, 1300), /高程/);
    assert.throws(() => validateSystemPosition({ ...sample, coords: { ...sample.coords, accuracy: 2 } }, 1300), /0.5 m/);
});
