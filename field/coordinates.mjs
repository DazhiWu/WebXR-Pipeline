const RAD = Math.PI / 180;
const WGS84_A = 6378137;
const WGS84_E2 = 6.6943799901413165e-3;

function ecef(lat, lon, h) {
    const s = Math.sin(lat);
    const n = WGS84_A / Math.sqrt(1 - WGS84_E2 * s * s);
    return [(n + h) * Math.cos(lat) * Math.cos(lon),
        (n + h) * Math.cos(lat) * Math.sin(lon), (n * (1 - WGS84_E2) + h) * s];
}

export function toEnu(point, origin) {
    const read = p => [p.latitude * RAD, p.longitude * RAD, p.ellipsoid_height_m];
    const [lat, lon, h] = read(origin);
    const zero = ecef(lat, lon, h);
    const [x, y, z] = ecef(...read(point)).map((value, i) => value - zero[i]);
    const east = -Math.sin(lon) * x + Math.cos(lon) * y;
    const radial = Math.cos(lon) * x + Math.sin(lon) * y;
    return [east, -Math.sin(lat) * radial + Math.cos(lat) * z, Math.cos(lat) * radial + Math.sin(lat) * z];
}

export function enuBetween(from, to) {
    const basis = ({ latitude, longitude }) => {
        const lat = latitude * RAD, lon = longitude * RAD;
        return [[-Math.sin(lon), Math.cos(lon), 0],
            [-Math.sin(lat) * Math.cos(lon), -Math.sin(lat) * Math.sin(lon), Math.cos(lat)],
            [Math.cos(lat) * Math.cos(lon), Math.cos(lat) * Math.sin(lon), Math.sin(lat)]];
    };
    const source = basis(from);
    const translation = toEnu(from, to);
    return [...basis(to).map((row, i) => [...source.map(axis => row.reduce((sum, value, j) => sum + value * axis[j], 0)), translation[i]]), [0, 0, 0, 1]];
}

export function validateSystemPosition(position, now = Date.now(), heightCorrectionM = 0) {
    const coords = position?.coords;
    if (!Number.isSafeInteger(position?.timestamp) || Math.abs(now - position.timestamp) > 3000) {
        throw new Error('等待新的系统定位，请确认 GboxTools 的模拟位置仍在运行');
    }
    if (!Number.isFinite(coords?.latitude) || Math.abs(coords.latitude) > 90 ||
        !Number.isFinite(coords?.longitude) || Math.abs(coords.longitude) > 180 || !Number.isFinite(coords.altitude)) {
        throw new Error('系统定位缺少经纬度或高程，无法做三维地理叠合');
    }
    if (!Number.isFinite(coords.accuracy) || coords.accuracy <= 0 || coords.accuracy > 0.5) {
        throw new Error(`系统定位水平精度 ${coords.accuracy ?? '未知'} m，需不超过 0.5 m 才能校准`);
    }
    return { latitude: coords.latitude, longitude: coords.longitude, ellipsoid_height_m: coords.altitude + heightCorrectionM };
}

export function hasGeoreference(geo) {
    const origin = geo?.origin;
    const matrix = geo?.model_to_enu?.matrix_4x4;
    return Number.isFinite(origin?.latitude) && Math.abs(origin.latitude) <= 90 &&
        Number.isFinite(origin?.longitude) && Math.abs(origin.longitude) <= 180 &&
        Number.isFinite(origin?.ellipsoid_height_m) && Array.isArray(matrix) && matrix.length === 4 &&
        matrix.every(row => Array.isArray(row) && row.length === 4 && row.every(Number.isFinite)) &&
        matrix[3].every((value, i) => value === (i === 3 ? 1 : 0));
}

export function validateFix(fix, now = Date.now(), maxAgeMs = 3000) {
    if (!fix || !['fixed', 'fix', 'rtk_fixed', '4'].includes(String(fix.fixQuality).toLowerCase())) {
        throw new Error('等待 RTK 固定解');
    }
    if (!Number.isFinite(fix.latitude) || Math.abs(fix.latitude) > 90 ||
        !Number.isFinite(fix.longitude) || Math.abs(fix.longitude) > 180 || !Number.isFinite(fix.ellipsoidHeightM)) {
        throw new Error('RTK 数据须包含 WGS84 经纬度和椭球高');
    }
    if (!Number.isFinite(fix.horizontalAccuracy) || fix.horizontalAccuracy <= 0 || fix.horizontalAccuracy > 0.1) {
        throw new Error('RTK 水平精度须在 0.1 米以内');
    }
    if (!Number.isSafeInteger(fix.timestampMs) || Math.abs(now - fix.timestampMs) > maxAgeMs) {
        throw new Error('RTK 固定解已过期，或接收机时间与手机不同步');
    }
    return { latitude: fix.latitude, longitude: fix.longitude, ellipsoid_height_m: fix.ellipsoidHeightM };
}

// Fit yaw and translation only. XR is already meter-scale and +Y is up.
export function fitEnuToXr([a, b]) {
    const [e, n] = b.enu.map((value, i) => value - a.enu[i]);
    const [x, , z] = b.xr.map((value, i) => value - a.xr[i]);
    const gnss = Math.hypot(e, n);
    const xr = Math.hypot(x, z);
    if (Math.min(gnss, xr) < 2) throw new Error('两次取样位置须相隔至少 2 米');
    if (Math.abs(gnss - xr) > Math.max(0.25, gnss * 0.1)) throw new Error('RTK 与 AR 位移不一致，请重测');

    const cos = (e * x - n * z) / (gnss * xr);
    const sin = (-n * x - e * z) / (gnss * xr);
    const rows = [[cos, -sin, 0], [0, 0, 1], [-sin, -cos, 0]];
    return [...rows.map((row, i) => [...row, (a.xr[i] + b.xr[i] -
        row.reduce((sum, value, j) => sum + value * (a.enu[j] + b.enu[j]), 0)) / 2]), [0, 0, 0, 1]];
}

export function applyMatrix(matrix, point) {
    return matrix.slice(0, 3).map(row => row[3] + row.slice(0, 3).reduce((sum, v, i) => sum + v * point[i], 0));
}
