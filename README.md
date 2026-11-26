# WebAR 地下管网 Demo

一个基于 Three.js + 原生 WebXR + GPS 定位的多端兼容 WebAR 地下管网可视化系统。

## H11 已配准模型首测

在 GitHub Pages 首页进入「PLY文件加载 → 配准PLY模型加载」。用支持 ARCore 的安卓 Chrome 选择 `video_test_rtk.ply` 或 `VID20261119111015_rtk_4000.ply`。GboxTools 显示固定解并开启「模拟位置」后，点「检查系统定位」，允许 Chrome 使用精确位置，并核对网页的经纬度和高程与 GboxTools 是否一致。点击「加载模型」，识别地面后按页面提示完成坐标校准。

模型加载后默认等待地理校准。点击「地面预览」可先检查渲染和两点测距，此模式使用配准矩阵的方向与比例，位置取自手机识别的地面。完成校准后，切换模型会复用本次 AR 会话的坐标对齐。

两份原始 PLY 位于 `field/models/`。`field/models.json` 保存模型名称、大小、ENU 原点和 `model_to_enu` 等配准字段。`npm run build` 会复制所有配套文件到 `dist/field/`。旧 `/field/` 链接会跳到整合后的模型选择界面。页面和模型独立于 Workflow、SuperSplat、PLY 服务及工作区 `data` 目录。GitHub Pages 下载者可取得 PLY 和配准数据。

在电脑上检查发布产物时执行以下命令，打开 [本机首测页](http://127.0.0.1:18443/field/)。实际 AR 使用部署后的 HTTPS 地址在安卓真机验证。

```sh
npm ci
npm run build
npm run field
```

在 AR 界面点「下载记录」可导出当前进度。测完退出后，也可以在「现场备注」填写复现动作再下载一份，它会包含退出事件。日志区分文件头中的原始高斯点数和低透明度筛选后用于渲染的点数，并记录文件大小、加载完成、放置方式和校准事件。浏览器保留最近 300 条记录，定位经纬度不写入日志，记录不自动上传。

### 实时固定解与校准

未配置网关时，网页读取 Android 系统位置。GboxTools 的「模拟位置」可以把 H11 的坐标提供给系统，Chrome 的接口只能报告位置、精度和高程，无法核验来源或 RTK 固定解状态。系统位置校准要求新鲜且水平精度不超过 0.5 米。网页显示的距离和方位指向模型原点，较远的模型可能在摄像头视野之外。

网页支持现有 `rtk-config.js` 的 `endpoint` 或 `getRtkPosition()`。HTTPS 网关应允许 GitHub Pages 页面来源读取，并返回以下结构。示例为合成数据，实际 `timestampMs` 填 GNSS 采样的 UTC Unix 毫秒。设备和网关的密钥保留在服务端。

```json
{
  "deviceId": "H11-256297",
  "latitude": 28.0,
  "longitude": 120.0,
  "ellipsoidHeightM": 30.0,
  "horizontalAccuracy": 0.03,
  "fixQuality": 4,
  "timestampMs": 0
}
```

`fixQuality` 使用 NMEA GGA 质量码，`4` 为固定解，`5` 为浮点解。水平精度以米计。网关校准只接受 3 秒内、精度不超过 0.1 米的固定解。系统位置和网关定位都与 0.5 秒内的 AR 相机姿态配对。若源数据是 GGA 海拔高，网关需加上大地水准面分离值后再填 `ellipsoidHeightM`。系统高程默认按椭球高使用，如果现场确认 Chrome 收到的是海拔，可在 `systemAltitudeCorrectionM` 填写现场改正值。

将天线与手机固定，在 `rtk-config.js` 的 `cameraToAntennaM` 填写相机到天线偏移。扫到地面后站稳采集第 1 点，移动约 5 米再站稳采集第 2 点。网页将 `model_to_enu` 应用一次，再根据两个采样点求 ENU 到 WebXR 的朝向和平移。最后在第三个独立位置采集检查点，页面显示水平和垂直偏差。检查点结果反映 RTK 与 AR 坐标对齐误差，模型与真实目标的叠合精度还要在现场核验。

## 功能特性

- ✅ **多端兼容**：支持 Android/iOS 现代浏览器、微信浏览器、Chrome、Edge、Safari
- ✅ **RTK 优先定位**：优先采用 RTK 固定解；不可用、精度不足或超时时自动回退手机定位
- ✅ **3D 管线可视化**：预设多组地下管网数据，自动经纬度转 3D 坐标
- ✅ **WebXR AR 模式**：水平地面检测与局部空间放置，稳定性取决于设备空间追踪
- ✅ **半透明透视效果**：管线默认地下半透明显示
- ✅ **射线拾取交互**：点击管线弹窗展示详细信息
- ✅ **多类型管线**：给水（蓝）、排水（灰）、燃气（橙）
- ✅ **PLY 模型加载**：支持高斯泼溅 PLY 格式 3D 模型加载，AR/桌面双模式
- ✅ **GLB 模型加载**：支持标准 GLB 格式 3D 模型加载，含纹理、材质和动画支持
- ✅ **移动端适配**：自适应屏幕，禁止双击缩放，竖屏优化

### PLY AR 卷帘对比

AR 对比共用当前 WebXR 渲染器及帧缓冲，通过 scissor 分别绘制左右模型；不要为模型创建额外 WebGL 渲染器或 DOM canvas，以免重复上传高斯纹理并增加移动端显存压力。裁剪坐标取自 XR viewport，并转换为渲染器的逻辑像素。桌面对比仍使用离屏纹理合成。

单模型与双模型加载互斥；双模型按 A、B 顺序加载并显示进度，替换前等待旧 Viewer 释放。运行 `node tests/ply-ar-split.test.js` 检查裁剪、像素比和异常后的状态恢复。实际 AR 帧率、地面放置和拖动效果仍需支持 WebXR 的手机通过 HTTPS 验收。

## 技术栈

- **Three.js** (v0.160.0) - 3D 渲染引擎
- **原生 WebXR API** - AR 会话管理
- **原生 Geolocation API** - GPS 定位
- **纯前端** - 无需后端服务

## 快速开始

### 环境要求

- HTTPS 环境（WebXR 和定位 API 要求）
- 支持 ARCore/ARKit 的移动设备
- 支持 WebXR 的现代浏览器

### 本地开发

由于 WebXR 和定位 API 需要 HTTPS 环境，建议使用以下方式之一：

#### 方式一：使用 Vite 或其他支持 HTTPS 的开发服务器

```bash
# 简单的 HTTP 服务器（仅用于预览，AR 功能可能受限）
npx serve .
```

#### 方式二：使用自签名证书（推荐用于本地测试）

```bash
# 1. 生成自签名证书（需要 OpenSSL）
openssl req -x509 -newkey rsa:4096 -keyout localhost-key.pem -out localhost.pem -days 365 -nodes

# 2. 修改 package.json 中的 dev 脚本，添加 SSL 配置

# 3. 启动 HTTPS 服务器
npm run dev
```

### 项目结构

```
WebXR2/
├── index.html              # 主应用文件（包含所有 HTML/CSS/JS）
├── rtk-config.js           # 现场 RTK 网关或接收机适配配置
├── package.json            # 项目配置
├── vite.config.js          # Vite 构建配置
├── README.md               # 项目文档
├── tests/
│   ├── glb-loader.test.js      # GLB 模型加载器单元测试
│   ├── glb-integration.test.js # GLB 模型加载集成测试
│   ├── rtk-location.test.js    # RTK 优先与回退回归检查
│   └── ar-stable-placement.test.js # 稳定地面与 XRAnchor 回归检查
├── models/
│   ├── oblique.glb             # GLB 倾斜摄影模型
│   ├── Merged_modified.glb              # GLB 合并模型
│   ├── splat.ply               # PLY 高斯泼溅模型
│   ├── splat2.ply              # PLY 高斯泼溅模型
│   ├── living-room.ply         # PLY 室内场景模型
│   └── flowerpat.ply           # PLY 花园场景模型
├── libs/
│   └── gaussian-splats-3d.umd.cjs  # 高斯泼溅库
└── dist/                      # 构建输出目录
```

## 代码逻辑说明

### 1. RTK 优先定位模块 (`initGPS`, `requestPreferredLocation`)

- 优先取得 RTK 固定解，验证解状态与水平精度
- RTK 未配置、超时、CORS 失败、非固定解或精度不足时自动使用 `navigator.geolocation`
- 定位成功后自动生成以初始定位为原点的管网数据；后续状态更新不改变当前会话的校准原点

### 2. 坐标转换模块 (`geoToWorld`)

- 简化的平面投影算法（适合小范围区域）
- 将经纬度坐标转换为 Three.js 世界坐标（米制）
- 公式基于地球半径和当前位置的纬度计算

### RTK 定位接入

部署包包含 `rtk-config.js`，默认不请求任何 RTK 服务，因此会自动使用手机定位。现场接入时仅需配置 `endpoint`，网关应在服务端完成接收机认证，并允许网页来源的 CORS 请求；不要把 NTRIP 密码或服务端密钥写入这个浏览器可见文件。

网关响应必须包含经纬度、水平精度和解状态。例如：

```json
{
  "latitude": 27.967431,
  "longitude": 120.667297,
  "horizontalAccuracy": 0.02,
  "fixQuality": "fixed",
  "altitude": 12.34
}
```

默认只接受固定解（`fixed`、`RTK_FIXED` 或 NMEA 质量码 `4`）且水平精度不大于 0.1 m；其余响应、网络/CORS 错误或 5 秒超时都会回退手机定位。页面状态栏会显示当前来源和精度。已接入 Web Bluetooth 或原生壳的接收机时，也可在该文件提供异步 `window.getRtkPosition()`，替代 HTTP 网关。

### 3. Three.js 初始化模块 (`initThreeJS`)

- 创建场景、相机、渲染器
- 配置 WebXR 支持
- 添加光照系统（环境光 + 方向光）
- 初始化地面检测标记（reticle）

### 4. 管线模型生成 (`createPipelines`)

- 使用 `CatmullRomCurve3` 创建平滑曲线
- 使用 `TubeGeometry` 生成管状几何体
- 半透明 Phong 材质实现透视效果
- 添加球形连接节点增强可视化

### 5. WebXR AR 模块 (`initWebXR`, `startAR`)

- 检测 WebXR 和 AR 模式支持
- 请求 `immersive-ar` 会话
- 配置必要功能：`hit-test`（地面检测）、`local-floor`（地板参考系）
- 配置可选功能：`dom-overlay`（DOM 覆盖层）

### 6. 地面检测与锚点 (`render`, `createARAnchor`)

- 在渲染循环中持续执行 hit test
- 检测到地面时显示环形标记
- 自动创建 AR 锚点，将管网模型锚定到真实地面
- 支持时使用原生 XRAnchor；否则保留 local-floor 参考系中的固定放置变换。
- 每帧检查 viewer pose 和锚点姿态；追踪丢失或位置为 emulatedPosition 时隐藏模型与网格、暂停地面采样，恢复后继续使用原锚点。
- PLY 的局部空间放置不依赖 RTK/GPS。RTK 提供地理定位，不能替代相机与惯性传感器的 6DoF 空间追踪；快速摆动、弱光或缺少纹理仍可能造成漂移。上述保护不能消除设备返回有效姿态时的 SLAM 误差，需在真实手机上验收。

### 7. 射线拾取交互 (`onPointerDown`, `showPipelineDetail`)

- `Raycaster` 检测点击/触摸位置与管线的相交
- 点击后弹出详情模态框
- 显示管线类型、管径、材质、埋深、权属、起止坐标等

### 8. GLB 模型加载模块

#### 功能概述
GLB 模型加载模块支持标准 GLB（GLTF Binary）格式文件的完整加载，与 PLY 模块共享统一的模型选择、加载状态反馈和变换控制界面。

#### 核心函数

| 函数 | 说明 |
|------|------|
| `loadGlbModel(modelPath, parentGroup, options)` | 异步加载 GLB 模型，支持进度回调 |
| `cleanupGlbModel()` | 释放模型几何体、材质、纹理等 GPU 资源 |
| `setupGlbAnimations(animations, root)` | 初始化动画混合器并播放首个动画 |
| `toggleGlbAnimation()` | 切换动画播放/暂停状态 |
| `disposeMaterial(material)` | 递归释放材质关联的所有纹理贴图 |

#### 加载状态管理
- **加载中**：显示旋转动画 + 进度条（基于 GLTFLoader 的 onProgress 回调）
- **加载完成**：自动居中模型、显示变换面板、如有动画则显示动画面板
- **加载失败**：显示错误提示信息，保持页面可交互

#### 动画支持
- 使用 `THREE.AnimationMixer` 管理骨骼动画/顶点动画
- 底部浮动控制面板提供播放/暂停切换
- 实时显示当前动画时间和名称
- 在渲染循环中通过 `glbClock.getDelta()` 驱动动画更新

#### 资源清理
- `cleanupGlbModel()` 遍历模型树，释放所有 `BufferGeometry` 和 `Material`
- 支持释放所有常见纹理贴图类型（map, normalMap, roughnessMap, metalnessMap, aoMap, emissiveMap, alphaMap, bumpMap, displacementMap, envMap, lightMap）
- 停止并释放动画混合器 `AnimationMixer`
- 从场景或 AR 锚点中移除模型组

#### 性能优化
- 模型异步加载，不阻塞主线程渲染
- 纹理渲染优化：设置 `envMap=null`，使用场景光照而非环境贴图
- 模型自动居中，保证初始位置合理
- 加载完成后通过 `needsUpdate=true` 刷新材质

#### 使用方式
1. 在主界面选择「GLB模型加载」模块
2. 选择「桌面测试模式」或「AR模型加载」
3. 从模型列表中选择 GLB 文件
4. 点击「加载模型」按钮
5. 加载完成后可通过变换面板调整位置/旋转/缩放
6. 如模型包含动画，底部动画面板将自动出现

#### 注意事项
- 确保 GLB 文件路径正确，支持本地和远程 URL
- 大尺寸模型建议使用 Draco 压缩的 GLB 格式
- AR 模式下需先检测到地面才能放置模型
- 切换模型时会自动清理前一个模型的所有资源

## PLY 移动端优化示例

### 独立网页查看器

`demos/` 是完全独立的查看器项目，包含自身的页面、依赖锁文件和示例模型。可以把整个文件夹交给别人，无需提供父项目。

```bash
cd demos
npm ci
npm run dev
# 浏览器打开 http://127.0.0.1:8081/
```

自动读取 `demos/public/models/` 下的 PLY 并生成缩略图列表，点击卡片即可查看；支持旋转、缩放、平移及自动取景，并在模型下方显示可切换的网格地面。运行 `npm run build` 生成 `demos/dist/`，可独立部署。详情见[独立 Demo 说明](demos/README.md)。根目录的 `dev:viewer`、`build:viewer` 只是转发到此独立项目；首次也需要在 `demos` 安装依赖。

### 离线压缩

`models/test_model.ply` 原始文件包含 4,910,038 个 Gaussian、大小约 79.9 MB。项目保留原文件作为高清源，并生成了移动端版本：

| 文件 | Gaussian 数量 | 文件大小 | 用途 |
|------|---------------:|---------:|------|
| `models/test_model.ply` | 4,910,038 | 79.9 MB | 原始高清源，不直接提供给手机加载 |
| `models/test_model.mobile.compressed.ply` | 500,000 | 约 7.8 MB | 手机 AR 推荐加载 |

移动端版本使用自适应误差降点，并按 Morton 空间顺序重新排列后输出为 packed PLY。现已封装为[独立压缩工具](tools/ply-compressor/README.md)，支持命令行与 JavaScript 函数调用，可复制整个目录到其他项目复用（Node.js 22+）。

```bash
npm ci --prefix tools/ply-compressor
npm run compress:ply -- models/test_model.ply
# 自定义输出和 Gaussian 数量上限
npm run compress:ply -- models/test_model.ply -o /tmp/test_model.small.compressed.ply --max-gaussians 250000
```

默认输出为输入旁的 `*.mobile.compressed.ply`；已有文件不会覆盖。仓库已包含示例输出，因此重新生成时请指定其他输出路径。该工具面向 Gaussian Splat PLY，有损降点和量化不保证任意模型的视觉质量，需按目标手机调节数量并验收。

加载器对 PLY 启用了渐进显示、整数排序、半精度协方差纹理和中间数据释放。移动设备还会限制像素比和 XR framebuffer scale。新的大模型应先制作类似的移动端 LOD，不要只依赖运行时压缩。

## 部署步骤

### 1. 准备 HTTPS 服务器

WebXR 和定位 API 必须在 HTTPS 环境下运行（localhost 除外）。

### 2. 部署文件

部署仓库根目录下的网页和配套静态目录，或运行 `npm run build` 后部署整个 `dist/`。

### 3. 验证部署

使用支持 WebXR 的移动设备访问部署后的 HTTPS 地址。

## 支持的浏览器与设备

### Android
- Chrome 81+
- Edge 81+
- 微信浏览器（需设备支持 ARCore）

### iOS
- Safari 16.4+
- Chrome iOS 16.4+
- 需要 iOS 16.4+ 且设备支持 ARKit

## AR 使用注意事项

### 使用前准备
1. **确保设备支持**：确认手机支持 ARCore (Android) 或 ARKit (iOS)
2. **良好的光线**：在光线充足的环境下使用，避免过暗或强光直射
3. **纹理丰富的地面**：选择有明显纹理的地面（如地砖、地毯）便于检测
4. **授予权限**：允许相机和定位权限

### 使用流程
1. 打开页面，等待 GPS 定位成功
2. 点击「启动AR」按钮
3. 移动手机缓慢扫描周围地面
4. 检测到地面后自动放置管网模型
5. 点击任意管线查看详情信息

### 常见问题
- **定位失败**：确保在室外或窗边，GPS 信号良好
- **AR 无法启动**：检查浏览器是否支持 WebXR，是否在 HTTPS 环境
- **模型漂移**：确保地面纹理丰富，重新扫描地面
- **看不到管线**：管线在地下，从上方往下看可能更清晰

## 自定义配置

### 修改预设管线数据

编辑 `index.html` 中的 `PIPELINE_DATA` 数组：

```javascript
const PIPELINE_DATA = [
    {
        id: 1,
        type: '给水',        // 管线类型
        color: '#3b82f6',    // 颜色
        diameter: 300,       // 管径（mm）
        material: 'PE管',    // 材质
        depth: 1.5,          // 埋深（米）
        owner: '市水务集团', // 权属单位
        points: [            // 经纬度坐标点（相对偏移）
            { lat: 0, lng: 0 },
            { lat: 0.0001, lng: 0.00015 },
            // ... 更多点
        ]
    },
    // ... 更多管线
];
```

### 修改视觉效果

- 管线透明度：修改 `opacity` 属性（0-1）
- 管线粗细：调整 `diameter` 参数或缩放比例
- 管线颜色：修改 `color` 属性

## 许可证

MIT
