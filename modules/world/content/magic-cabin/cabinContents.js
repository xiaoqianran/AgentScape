import * as THREE from 'three';
import { createCabinMaterial } from './materials.js';
import { createCabinAffordances } from './affordances.js';

// Adapted from web-012-line-art-style-magic-cabin. Maintain scene content here.
// Host integration lives in magicCabin.js.
export function createMagicCabinContents({ editorHost, document = globalThis.document } = {}) {
  if (!editorHost || !document) throw new Error('Magic cabin requires a scoped editor host and canvas document');
  const scene = new THREE.Group();
  let camera = new THREE.PerspectiveCamera();
  const SND = { play() {} };
  const named = (object, name, label) => { if (!object.name) object.name = name; if (!object.userData.aimLabel) object.userData.aimLabel = label; return object; };
  const makeLineLoop = (geometry, material) => {
    const positions = geometry?.getAttribute?.('position');
    if (positions?.count > 1 && !geometry.index) geometry.setIndex([...Array(positions.count).keys(), 0]);
    return new THREE.Line(geometry, material);
  };
  const timers = new Set();
  let disposed = false;
  let elapsed = 0;
  const performance = { now:() => elapsed * 1000 };
  const setTimeout = (callback, delay) => {
    const timer = { callback, at:elapsed + delay / 1000 };
    timers.add(timer); return timer;
  };
            const MAT = new THREE.LineBasicMaterial({ color: 0x111111 });
            const DASHMAT = new THREE.LineDashedMaterial({ color: 0xa9a9a9, dashSize: 0.22, gapSize: 0.16, transparent: true, opacity: 0.85 });
            const IN_MAT = new THREE.LineBasicMaterial({ color: 0x8a8a8a });

            /* ============ 全局 FILL 材质：内置一楼炉火 + 二楼魔法吊灯光照 ============ */
            const FILL = createCabinMaterial({
                uniforms: {
                    uColor: { value: new THREE.Color(0xffffff) },
                    uTint: { value: new THREE.Color(0xffffff) },
                    uFireCenter: { value: new THREE.Vector3(0, 0, 0) },
                    uFireRadius: { value: 11.0 },
                    uFireColorNear: { value: new THREE.Color(1.0, 0.62, 0.26) },
                    uFireColorFar: { value: new THREE.Color(0.78, 0.26, 0.09) },
                    uFireStrength: { value: 0.0 },
                    uLampCenter: { value: new THREE.Vector3(0, 5.45, 0) },
                    uLampRadius: { value: 12.0 },
                    uLampColorNear: { value: new THREE.Color(1.0, 0.80, 0.58) },
                    uLampColorFar: { value: new THREE.Color(0.72, 0.50, 0.85) },
                    uLampStrength: { value: 0.0 },
                    uDaylight: { value: 0.0 },
                    uTime: { value: 0 },
                    uPtPos: { value: [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()] },
                    uPtCol: { value: [new THREE.Color(), new THREE.Color(), new THREE.Color(), new THREE.Color(), new THREE.Color(), new THREE.Color(), new THREE.Color(), new THREE.Color()] },
                    uPtCfg: { value: [new THREE.Vector4(), new THREE.Vector4(), new THREE.Vector4(), new THREE.Vector4(), new THREE.Vector4(), new THREE.Vector4(), new THREE.Vector4(), new THREE.Vector4()] },
                    uPtCount: { value: 8 }
                },
                vertexShader: `
            varying vec3 vWorldPos;
            varying vec3 vWorldNormal;
            void main() {
                vec4 worldPos = modelMatrix * vec4(position, 1.0);
                vWorldPos = worldPos.xyz;
                vWorldNormal = normalize((modelMatrix * vec4(normal, 0.0)).xyz);
                gl_Position = projectionMatrix * viewMatrix * worldPos;
            }
        `,
                fragmentShader: `
            uniform vec3 uColor;
            uniform vec3 uTint;
            uniform vec3 uFireCenter;
            uniform float uFireRadius;
            uniform vec3 uFireColorNear;
            uniform vec3 uFireColorFar;
            uniform float uFireStrength;
            uniform vec3 uLampCenter;
            uniform float uLampRadius;
            uniform vec3 uLampColorNear;
            uniform vec3 uLampColorFar;
            uniform float uLampStrength;
            uniform float uDaylight;
            uniform float uTime;
            uniform vec3 uPtPos[8];
            uniform vec3 uPtCol[8];
            uniform vec4 uPtCfg[8];
            uniform int uPtCount;
            varying vec3 vWorldPos;
            varying vec3 vWorldNormal;

            void main() {
                vec3 finalColor = uColor * uTint;

                float limX = min(4.0, 13.2 - 2.0 * vWorldPos.y);
                float inX = 1.0 - smoothstep(limX, limX + 0.12, abs(vWorldPos.x));
                float inZ = smoothstep(-4.12, -4.0, vWorldPos.z) * (1.0 - smoothstep(4.0, 4.12, vWorldPos.z));

                /* ---- 一楼炉火 ---- */
                float inYF = 1.0 - smoothstep(2.98, 3.10, vWorldPos.y);
                float roomMaskF = inX * inZ * inYF * step(-0.05, vWorldPos.y);
                if (roomMaskF > 0.002 && uFireStrength > 0.002) {
                    vec3 toFire = uFireCenter - vWorldPos;
                    float dist = length(toFire);
                    vec3 dirToFire = toFire / max(dist, 0.0001);
                    float ndl = dot(normalize(vWorldNormal), dirToFire);
                    float facing = smoothstep(-0.08, 0.45, ndl);
                    float t = clamp(1.0 - dist / uFireRadius, 0.0, 1.0);
                    float atten = t * t * 0.78 + t * 0.22;
                    vec3 fireCol = mix(uFireColorFar, uFireColorNear, t);
                    float flicker = 0.87
                        + 0.08 * sin(uTime * 6.7 + dist * 1.3)
                        + 0.03 * sin(uTime * 11.3 + 2.1)
                        + 0.02 * sin(uTime * 19.7 + 5.0);
                    float dayFade = 1.0 - uDaylight * 0.75;
                    float direct = atten * facing * 0.55;
                    float bounce = atten * 0.18 * (0.35 + 0.65 * smoothstep(-0.5, 0.3, ndl));
                    finalColor += fireCol * uFireStrength * flicker * dayFade * (direct + bounce) * roomMaskF;
                }

                /* ---- 二楼魔法吊灯 ---- */
                float inYL = smoothstep(3.0, 3.12, vWorldPos.y) * (1.0 - smoothstep(6.65, 6.95, vWorldPos.y));
                float roomMaskL = inX * inZ * inYL;
                if (roomMaskL > 0.002 && uLampStrength > 0.002) {
                    vec3 toLamp = uLampCenter - vWorldPos;
                    float distL = length(toLamp);
                    vec3 dirToLamp = toLamp / max(distL, 0.0001);
                    float ndlL = dot(normalize(vWorldNormal), dirToLamp);
                    float facingL = smoothstep(-0.08, 0.45, ndlL);
                    float tL = clamp(1.0 - distL / uLampRadius, 0.0, 1.0);
                    float attenL = tL * tL * 0.78 + tL * 0.22;
                    vec3 lampCol = mix(uLampColorFar, uLampColorNear, tL);
                    float flickerL = 0.93 + 0.045 * sin(uTime * 2.1 + distL * 0.8) + 0.025 * sin(uTime * 4.7 + 1.3);
                    float dayFadeL = 1.0 - uDaylight * 0.75;
                    float directL = attenL * facingL * 0.6;
                    float bounceL = attenL * 0.2 * (0.35 + 0.65 * smoothstep(-0.5, 0.3, ndlL));
                    finalColor += lampCol * uLampStrength * flickerL * dayFadeL * (directL + bounceL) * roomMaskL;
                }

                /* ---- 室内点光源（吊挂木灯·坩埚魔火·魔法阵·暖桌·水晶球·蜡烛·星象仪·月光盆栽） ---- */
                for (int i = 0; i < 8; i++) {
                    if (i >= uPtCount) break;
                    float ptS = uPtCfg[i].y;
                    if (ptS < 0.003) continue;
                    float yMaskPt = smoothstep(uPtCfg[i].z, uPtCfg[i].z + 0.12, vWorldPos.y)
                        * (1.0 - smoothstep(uPtCfg[i].w - 0.12, uPtCfg[i].w, vWorldPos.y));
                    float roomPt = inX * inZ * yMaskPt;
                    if (roomPt < 0.003) continue;
                    vec3 toPt = uPtPos[i] - vWorldPos;
                    float dPt = length(toPt);
                    float tPt = clamp(1.0 - dPt / uPtCfg[i].x, 0.0, 1.0);
                    float aPt = tPt * tPt * 0.78 + tPt * 0.22;
                    vec3 cPt = uPtCol[i] * (0.60 + 0.40 * tPt);
                    vec3 dirPt = toPt / max(dPt, 0.0001);
                    float ndlPt = dot(normalize(vWorldNormal), dirPt);
                    float facingPt = smoothstep(-0.08, 0.45, ndlPt);
                    float flickPt = 0.90 + 0.06 * sin(uTime * (5.3 + float(i) * 1.7) + dPt * 1.1 + float(i) * 2.4)
                        + 0.04 * sin(uTime * (9.1 + float(i) * 0.9) + float(i));
                    float fadePt = 1.0 - uDaylight * 0.75;
                    float dirLPt = aPt * facingPt * 0.50;
                    float bncPt = aPt * 0.16 * (0.35 + 0.65 * smoothstep(-0.5, 0.3, ndlPt));
                    finalColor += cPt * ptS * flickPt * fadePt * (dirLPt + bncPt) * roomPt;
                }

                gl_FragColor = vec4(finalColor, 1.0);
            }
        `,
                side: THREE.DoubleSide,
                polygonOffset: true,
                polygonOffsetFactor: 1,
                polygonOffsetUnits: 1
            });

            /* ============ 彩色物品材质工厂：与 FILL 共享环境/光照 uniform（uTint 独立） ============ */
            function LITMAT(hex, opts) {
                const u = { uTint: { value: new THREE.Color(hex) } };
                for (const k in FILL.uniforms) if (k !== 'uTint') u[k] = FILL.uniforms[k];
                const m = createCabinMaterial({
                    uniforms: u, vertexShader: FILL.vertexShader, fragmentShader: FILL.fragmentShader
                });
                if (opts) for (const k in opts) m[k] = opts[k];
                return m;
            }

            const WIN_GLASS = new THREE.MeshBasicMaterial({ color: 0xffffff, side: THREE.DoubleSide, transparent: true, opacity: 0.5 });
            const WIN_GLASS_UP = new THREE.MeshBasicMaterial({ color: 0xffffff, side: THREE.DoubleSide, transparent: true, opacity: 0.5 });

            const V = (x, y, z) => new THREE.Vector3(x, y, z);
            const geo = pts => new THREE.BufferGeometry().setFromPoints(pts.map(p => V(p[0], p[1], p[2])));
            const line = pts => new THREE.Line(geo(pts), MAT);
            const iline = pts => new THREE.Line(geo(pts), IN_MAT);
            function dline(pts) { const l = new THREE.Line(geo(pts), DASHMAT); l.computeLineDistances(); return l; }

            function edge(g, threshold = 1, lmat) {
                const grp = new THREE.Group();
                grp.add(new THREE.Mesh(g, FILL));
                grp.add(new THREE.LineSegments(new THREE.EdgesGeometry(g, threshold), lmat || MAT));
                return grp;
            }
            const box = (w, h, d) => edge(new THREE.BoxGeometry(w, h, d));
            const log = (len, r = 0.15) => edge(new THREE.CylinderGeometry(r, r, len, 8));
            function put(o, x, y, z, rx, ry, rz, parent) {
                o.position.set(x, y, z); if (rx) o.rotation.x = rx; if (ry) o.rotation.y = ry; if (rz) o.rotation.z = rz; (parent || scene).add(o); return o;
            }
            function logBetween(p1, p2, r, parent) {
                const v = V(p2[0] - p1[0], p2[1] - p1[1], p2[2] - p1[2]); const L = edge(new THREE.CylinderGeometry(r, r, v.length(), 8));
                L.position.set((p1[0] + p2[0]) / 2, (p1[1] + p2[1]) / 2, (p1[2] + p2[2]) / 2);
                L.quaternion.setFromUnitVectors(V(0, 1, 0), v.normalize()); (parent || scene).add(L); return L;
            }

            put(new THREE.Mesh(new THREE.PlaneGeometry(28, 28), FILL), 0, -0.01, 0, -Math.PI / 2, 0, 0);
            for (let z = -9; z <= 9; z += 1.5) put(line([[-10, 0.01, z], [10, 0.01, z]]), 0, 0, 0);

            const HOLE_R = 1.7, FLOOR_TOP = 3.12;
            const DOOR_HOLE = { c: 0, hw: 0.78, y0: 0, y1: 2.35 };
            const WIN_F_L = { c: -2.4, hw: 0.58, y0: 1.1, y1: 2.1 };
            const WIN_F_R = { c: 2.4, hw: 0.58, y0: 1.1, y1: 2.1 };
            const WIN_LEFT = { c: -1.5, hw: 0.58, y0: 1.1, y1: 2.1 };
            const WIN_GABLE = { c: 0, hw: 0.52, y0: 4.95, y1: 5.8 };
            const LOG_R = 0.15, LOG_GAP = 0.27, WALL_TOP = 4.42, WALL_Y0 = 0;

            function logWall(along, fixed, halfLen, openings, cornerExt, parent) {
                const g = new THREE.Group(); const nLogs = Math.floor((WALL_TOP - WALL_Y0) / LOG_GAP);
                for (let i = 0; i <= nLogs; i++) {
                    const y = WALL_Y0 + LOG_R + i * LOG_GAP; if (y > WALL_TOP) break;
                    let segs = [[-halfLen - cornerExt, halfLen + cornerExt]];
                    for (const op of openings) {
                        if (y > op.y0 && y < op.y1) {
                            const next = [];
                            for (const [a, b] of segs) {
                                const lo = op.c - op.hw, hi = op.c + op.hw;
                                if (hi <= a || lo >= b) { next.push([a, b]); continue; }
                                if (lo > a) next.push([a, lo]); if (hi < b) next.push([hi, b]);
                            } segs = next;
                        }
                    }
                    for (const [a, b] of segs) {
                        if (b - a < 0.15) continue; const L = log(b - a);
                        if (along === 'x') { L.rotation.z = Math.PI / 2; L.position.set((a + b) / 2, y, fixed); }
                        else { L.rotation.x = Math.PI / 2; L.position.set(fixed, y, (a + b) / 2); }
                        g.add(L);
                    }
                } (parent || scene).add(g);
            }

            const D_HALF = 4;
            logWall('x', 4, D_HALF, [DOOR_HOLE, WIN_F_L, WIN_F_R], 0.18);
            logWall('z', -4, D_HALF, [WIN_LEFT], 0);

            const dashedGroup = new THREE.Group(); scene.add(dashedGroup);
            const WX = 4.18;
            put(dline([[4, 0.02, -WX], [4, 0.02, WX], [4, WALL_TOP, WX], [4, WALL_TOP, -WX], [4, 0.02, -WX]]), 0, 0, 0, 0, 0, 0, dashedGroup);
            put(dline([[4, 0.02, -WX], [4, WALL_TOP, -WX]]), 0, 0, 0, 0, 0, 0, dashedGroup);
            put(dline([[4, 0.02, WX], [4, WALL_TOP, WX]]), 0, 0, 0, 0, 0, 0, dashedGroup);
            put(dline([[-WX, 0.02, -4], [WX, 0.02, -4], [WX, WALL_TOP, -4], [-WX, WALL_TOP, -4], [-WX, 0.02, -4]]), 0, 0, 0, 0, 0, 0, dashedGroup);
            put(dline([[-WX, 0.02, -4], [-WX, WALL_TOP, -4]]), 0, 0, 0, 0, 0, 0, dashedGroup);
            put(dline([[WX, 0.02, -4], [WX, WALL_TOP, -4]]), 0, 0, 0, 0, 0, 0, dashedGroup);
            put(dline([[-4, 4.5, -4], [0, 6.35, -4], [4, 4.5, -4], [-4, 4.5, -4]]), 0, 0, 0, 0, 0, 0, dashedGroup);
            put(dline([[0, 6.7, 4.6], [4.4, 4.4, 4.6]]), 0, 0, 0, 0, 0, 0, dashedGroup);
            put(dline([[0, 6.7, -4.6], [4.4, 4.4, -4.6]]), 0, 0, 0, 0, 0, 0, dashedGroup);
            put(dline([[4.4, 4.4, -4.6], [4.4, 4.4, 4.6]]), 0, 0, 0, 0, 0, 0, dashedGroup);

            const ridgeY = 6.6, eaveY = 4.4, eaveX = 4.4, roofSpan = 9.2;
            const roofAng = Math.atan2(ridgeY - eaveY, eaveX);
            const slopeLen = Math.hypot(eaveX, ridgeY - eaveY);
            put(box(slopeLen, 0.08, roofSpan), -eaveX / 2, (eaveY + ridgeY) / 2 + 0.04, 0, 0, 0, roofAng);
            put(log(roofSpan, 0.1), 0, ridgeY + 0.05, 0, Math.PI / 2, 0, 0);
            for (let t = 0.14; t < 0.96; t += 0.145) { const px = -eaveX + t * eaveX, py = eaveY + t * (ridgeY - eaveY) + 0.13; put(log(roofSpan, 0.09), px, py, 0, Math.PI / 2, 0, 0); }
            put(log(slopeLen + 0.15, 0.1), -eaveX / 2, (eaveY + ridgeY) / 2 + 0.02, 4.55, 0, 0, roofAng - Math.PI / 2);
            put(line([[0, ridgeY + 0.05, -4.55], [-eaveX, eaveY, -4.55]]), 0, 0, 0);
            put(log(9.1, 0.12), 0, eaveY - 0.12, 4.55, 0, 0, Math.PI / 2);
            put(edge(new THREE.CircleGeometry(0.1, 8)), 0, ridgeY + 0.05, -4.6, 0, Math.PI / 2, 0);
            put(box(0.68, 0.045, 9.0), -4.12, 4.45, 0, 0, 0, roofAng);
            for (const zs of [4.28, -4.28]) put(box(slopeLen - 0.1, 0.05, 0.6), -eaveX / 2, (eaveY + ridgeY) / 2 - 0.03, zs, 0, 0, roofAng);

            const GABLE_TOP = ridgeY - 0.25;
            function logGable(z, openings, parent) {
                const g = new THREE.Group(); let y = WALL_TOP + LOG_R;
                while (true) {
                    const halfW = D_HALF * (GABLE_TOP - y) / (GABLE_TOP - WALL_TOP); if (halfW < 0.3) break;
                    let segs = [[-halfW, halfW]];
                    for (const op of openings) {
                        if (y > op.y0 && y < op.y1) {
                            const next = [];
                            for (const [a, b] of segs) { const lo = op.c - op.hw, hi = op.c + op.hw; if (hi <= a || lo >= b) { next.push([a, b]); continue; } if (lo > a) next.push([a, lo]); if (hi < b) next.push([hi, b]); }
                            segs = next;
                        }
                    }
                    for (const [a, b] of segs) { if (b - a < 0.15) continue; const L = log(b - a); L.rotation.z = Math.PI / 2; L.position.set((a + b) / 2, y, z); g.add(L); }
                    y += LOG_GAP;
                } (parent || scene).add(g);
            }
            logGable(4, [WIN_GABLE]);

            const fullHouseGroup = new THREE.Group(); fullHouseGroup.visible = false; scene.add(fullHouseGroup); let fullHouse = false;
            {
                const WIN_R = { c: -1.5, hw: 0.52, y0: 1.1, y1: 2.1 }; const WIN_B = { c: 1.5, hw: 0.52, y0: 1.1, y1: 2.1 };
                logWall('z', 4, D_HALF, [WIN_R], 0.18, fullHouseGroup); logWall('x', -4, D_HALF, [WIN_B], 0.18, fullHouseGroup); logGable(-4, [], fullHouseGroup);
                put(box(slopeLen, 0.08, roofSpan), eaveX / 2, (eaveY + ridgeY) / 2 + 0.04, 0, 0, 0, -roofAng, fullHouseGroup);
                for (let t = 0.14; t < 0.96; t += 0.145) { const px = eaveX - t * eaveX, py = eaveY + t * (ridgeY - eaveY) + 0.13; put(log(roofSpan, 0.09), px, py, 0, Math.PI / 2, 0, 0, fullHouseGroup); }
                put(log(slopeLen + 0.15, 0.1), eaveX / 2, (eaveY + ridgeY) / 2 + 0.02, 4.55, 0, 0, -(roofAng - Math.PI / 2), fullHouseGroup);
                put(line([[0, ridgeY + 0.05, -4.55], [eaveX, eaveY, -4.55]]), 0, 0, 0, 0, 0, 0, fullHouseGroup);
                put(box(0.68, 0.045, 9.0), 4.12, 4.45, 0, 0, 0, -roofAng, fullHouseGroup);
                for (const zs of [4.28, -4.28]) put(box(slopeLen - 0.1, 0.05, 0.6), eaveX / 2, (eaveY + ridgeY) / 2 - 0.03, zs, 0, 0, -roofAng, fullHouseGroup);
            }

            const floorShape = new THREE.Shape();
            floorShape.moveTo(-4, -4); floorShape.lineTo(4, -4); floorShape.lineTo(4, 4); floorShape.lineTo(-4, 4); floorShape.closePath();
            const holePath = new THREE.Path(); holePath.absarc(0, 0, HOLE_R, 0, Math.PI * 2, true); floorShape.holes.push(holePath);
            const floorGeo = new THREE.ExtrudeGeometry(floorShape, { depth: 0.12, bevelEnabled: false });
            floorGeo.rotateX(-Math.PI / 2); floorGeo.translate(0, 3, 0); scene.add(edge(floorGeo));
            const ring = edge(new THREE.TorusGeometry(HOLE_R, 0.04, 8, 32)); ring.rotation.x = Math.PI / 2; ring.position.set(0, FLOOR_TOP + 0.01, 0); scene.add(ring);

            // Landing must cover the spiral stair TOP exit (θ≈-73.5° → atan2(z,x)≈163.5°).
            // Ending at 150° left a wedge under the 2F slab; the agent stepped off into the hole
            // and got PHYSICS_BLOCKED against the floor underside. Extend just past the top step.
            const landingShape = new THREE.Shape(); landingShape.moveTo(0, 0); landingShape.absarc(0, 0, HOLE_R, Math.PI / 6, Math.PI - Math.PI / 12, false); landingShape.lineTo(0, 0);
            const landingGeo = new THREE.ExtrudeGeometry(landingShape, { depth: 0.12, bevelEnabled: false, curveSegments: 10 });
            landingGeo.rotateX(Math.PI / 2); put(edge(landingGeo), 0, FLOOR_TOP + 0.01, 0);

            const RAIL_R = 1.74, RAIL_H = 0.85, D2R = Math.PI / 180;
            for (let deg = 60; deg <= 300; deg += 30) { const th = deg * D2R; put(edge(new THREE.CylinderGeometry(0.025, 0.025, RAIL_H, 6)), Math.sin(th) * RAIL_R, FLOOR_TOP + RAIL_H / 2, Math.cos(th) * RAIL_R, 0, 0, 0); }
            for (const hy of [RAIL_H, 0.45]) { const pts = []; for (let deg = 60; deg <= 300; deg += 5) { const th = deg * D2R; pts.push(new THREE.Vector3(Math.sin(th) * RAIL_R, FLOOR_TOP + hy, Math.cos(th) * RAIL_R)); } put(edge(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 72, 0.035, 6, false)), 0, 0, 0); }
            const eX = Math.sin(60 * D2R), eZ = Math.cos(60 * D2R);
            for (const r of [0.38, 0.8]) put(edge(new THREE.CylinderGeometry(0.025, 0.025, RAIL_H, 6)), eX * r, FLOOR_TOP + RAIL_H / 2, eZ * r, 0, 0, 0);
            for (const hy of [RAIL_H, 0.45]) put(line([[eX * 0.15, FLOOR_TOP + hy, eZ * 0.15], [eX * RAIL_R, FLOOR_TOP + hy, eZ * RAIL_R]]), 0, 0, 0);
            for (let z = -3.2; z <= 3.2; z += 0.9) { const avoidR = HOLE_R + 0.05; if (Math.abs(z) >= avoidR) { put(log(8, 0.07), 0, 2.86, z, 0, 0, Math.PI / 2); } else { const dx = Math.sqrt(avoidR * avoidR - z * z); put(log(4 - dx, 0.07), -(4 + dx) / 2, 2.86, z, 0, 0, Math.PI / 2); put(log(4 - dx, 0.07), (4 + dx) / 2, 2.86, z, 0, 0, Math.PI / 2); } }

            function interiorWallLines(along, fixed, openings, skipV) {
                for (let y = 0.6; y < 4.4; y += 0.8) {
                    let segs = [[-3.9, 3.9]];
                    for (const op of openings) { if (y > op.y0 && y < op.y1) { const next = []; for (const [a, b] of segs) { const lo = op.c - op.hw, hi = op.c + op.hw; if (hi <= a || lo >= b) { next.push([a, b]); continue; } if (lo > a) next.push([a, lo]); if (hi < b) next.push([hi, b]); } segs = next; } }
                    for (const [a, b] of segs) { if (b - a < 0.2) continue; if (along === 'x') put(line([[a, y, fixed], [b, y, fixed]]), 0, 0, 0); else put(line([[fixed, y, a], [fixed, y, b]]), 0, 0, 0); }
                }
                for (let p = -3; p <= 3; p += 1.5) {
                    if (skipV && skipV.indexOf(p) !== -1) continue; let segs = [[0.1, 4.4]];
                    for (const op of openings) { if (p > op.c - op.hw && p < op.c + op.hw) { const next = []; for (const [a, b] of segs) { if (op.y1 <= a || op.y0 >= b) { next.push([a, b]); continue; } if (op.y0 > a) next.push([a, op.y0]); if (op.y1 < b) next.push([op.y1, b]); } segs = next; } }
                    for (const [a, b] of segs) { if (b - a < 0.2) continue; if (along === 'x') put(line([[p, a, fixed], [p, b, fixed]]), 0, 0, 0); else put(line([[fixed, a, p], [fixed, b, p]]), 0, 0, 0); }
                }
            }
            interiorWallLines('x', 3.9, [DOOR_HOLE, WIN_F_L, WIN_F_R], [0]);
            interiorWallLines('z', -3.9, [WIN_LEFT]);

            const architectureRoots = [...scene.children];
            const hinges = [], hingeMeshes = [], slides = [];
            function registerHinge(g) { g.userData.spring = { cur: 0, vel: 0, open: false }; hinges.push(g); g.traverse(o => { if (o.isMesh) { o.userData.hingeGroup = g; hingeMeshes.push(o); } }); }
            function regSlide(g, axis, dist) { g.userData.slide = { cur: 0, vel: 0, open: false, base: g.position[axis], axis: axis, dist: dist }; slides.push(g); return g; }
            function updateSprings() { for (const g of hinges) { const s = g.userData.spring; const target = s.open ? 1 : 0; s.vel += (target - s.cur) * 0.015; s.vel *= 0.95; s.cur += s.vel; if (s.cur < 0 && g.userData.bounce) { s.cur = 0; s.vel = -s.vel * 0.35; } g.rotation.y = g.userData.base + g.userData.delta * s.cur; } for (const g of slides) { const s = g.userData.slide; const target = s.open ? 1 : 0; s.vel += (target - s.cur) * 0.02; s.vel *= 0.92; s.cur += s.vel; g.position[s.axis] = s.base + s.dist * s.cur; } }

            function squareWindow(cx, cy, cz, face, w, h, holeHw, parent, glassMat) {
                const g = new THREE.Group(); g.userData = { base: 0, delta: 0 }; const parts = new THREE.Group(); const t = 0.09, d = 0.12;
                put(box(w, t, d), w / 2, h / 2 - t / 2, 0, 0, 0, 0, parts); put(box(w, t, d), w / 2, -h / 2 + t / 2, 0, 0, 0, 0, parts);
                put(box(t, h, d), t / 2, 0, 0, 0, 0, 0, parts); put(box(t, h, d), w - t / 2, 0, 0, 0, 0, 0, parts);
                put(box(w - 2 * t, 0.05, 0.07), w / 2, 0, 0.02, 0, 0, 0, parts); put(box(0.05, h - 2 * t, 0.07), w / 2, 0, 0.02, 0, 0, 0, parts);
                { const gg = new THREE.BoxGeometry(w - 2 * t, h - 2 * t, 0.04); const glass = new THREE.Mesh(gg, glassMat || WIN_GLASS); glass.position.set(w / 2, 0, 0); parts.add(glass); const glassEdge = new THREE.LineSegments(new THREE.EdgesGeometry(gg), MAT); glassEdge.position.set(w / 2, 0, 0); parts.add(glassEdge); }
                g.add(parts); put(box(0.07, 0.16, 0.16), 0.02, h / 2 - 0.2, 0, 0, 0, 0, g); put(box(0.07, 0.16, 0.16), 0.02, -h / 2 + 0.2, 0, 0, 0, 0, g);
                const P = parent || scene; const sideOff = holeHw - 0.045;
                if (face === '+z' || face === '-z') {
                    for (const s of [-1, 1]) put(box(0.1, h + 0.24, 0.22), cx + s * sideOff, cy + 0.02, cz, 0, 0, 0, P);
                    put(box(2 * holeHw + 0.06, 0.1, 0.22), cx, cy + h / 2 + 0.06, cz, 0, 0, 0, P);
                    if (face === '+z') put(box(w + 0.24, 0.08, 0.2), cx, cy - h / 2 - 0.06, cz + 0.02, 0, 0, 0, P);
                    if (face === '-z') put(box(w + 0.24, 0.08, 0.2), cx, cy - h / 2 - 0.06, cz - 0.02, 0, 0, 0, P);
                } else {
                    for (const s of [-1, 1]) put(box(0.22, h + 0.24, 0.1), cx, cy + 0.02, cz + s * sideOff, 0, 0, 0, P);
                    put(box(0.22, 0.1, 2 * holeHw + 0.06), cx, cy + h / 2 + 0.06, cz, 0, 0, 0, P);
                    if (face === '-x') put(box(0.2, 0.08, w + 0.24), cx - 0.02, cy - h / 2 - 0.06, cz, 0, 0, 0, P);
                    if (face === '+x') put(box(0.2, 0.08, w + 0.24), cx + 0.02, cy - h / 2 - 0.06, cz, 0, 0, 0, P);
                }
                if (face === '+z') { g.userData.base = 0; g.position.set(cx - w / 2, cy, cz); }
                if (face === '-x') { g.userData.base = -Math.PI / 2; g.position.set(cx, cy, cz - w / 2); }
                if (face === '+x') { g.userData.base = Math.PI / 2; g.position.set(cx, cy, cz + w / 2); }
                if (face === '-z') { g.userData.base = Math.PI; g.position.set(cx + w / 2, cy, cz); }
                g.userData.delta = -1.35; P.add(g); registerHinge(g); return g;
            }
            const winFL = squareWindow(WIN_F_L.c, 1.6, 4.03, '+z', 0.95, 0.9, WIN_F_L.hw);
            const winFR = squareWindow(WIN_F_R.c, 1.6, 4.03, '+z', 0.95, 0.9, WIN_F_R.hw);
            const winL = squareWindow(-4.03, 1.6, WIN_LEFT.c, '-x', 0.95, 0.9, WIN_LEFT.hw);
            const winG = squareWindow(WIN_GABLE.c, 5.38, 4.03, '+z', 0.85, 0.75, WIN_GABLE.hw, null, WIN_GLASS_UP);
            const winR = squareWindow(4.03, 1.6, -1.5, '+x', 0.95, 0.9, 0.52, fullHouseGroup);
            const winB = squareWindow(1.5, 1.6, -4.03, '-z', 0.95, 0.9, 0.52, fullHouseGroup);

            put(log(2.42, 0.1), -0.84, 1.21, 4.02, 0, 0, 0); put(log(2.42, 0.1), 0.84, 1.21, 4.02, 0, 0, 0); put(box(1.7, 0.1, 0.28), 0, 0.05, 4.12);
            const doorGroup = new THREE.Group(); doorGroup.userData = { base: 0, delta: 1.9 };
            const doorShape = new THREE.Shape(); doorShape.moveTo(-0.72, 0); doorShape.lineTo(-0.72, 1.63); doorShape.absarc(0, 1.63, 0.72, Math.PI, 0, true); doorShape.lineTo(0.72, 0); doorShape.lineTo(-0.72, 0);
            put(edge(new THREE.ExtrudeGeometry(doorShape, { depth: 0.07, bevelEnabled: false }).translate(0.72, 0, 0)), 0, 0, 0, 0, 0, 0, doorGroup);
            for (const px of [0.28, 0.54, 0.8, 1.06]) put(line([[px, 0.05, 0.09], [px, 1.63, 0.09]]), 0, 0, 0, doorGroup);
            put(box(0.22, 0.07, 0.04), 0.13, 0.5, 0.09, 0, 0, 0, doorGroup);
            put(edge(new THREE.TorusGeometry(0.07, 0.02, 6, 16)), 1.2, 1.05, 0.10, 0, 0, 0, doorGroup);
            doorGroup.position.set(-0.72, 0, 3.96); scene.add(doorGroup); registerHinge(doorGroup);
            doorGroup.userData.aimLabel = '打开 / 关上大门';
            winFL.userData.aimLabel = '开 / 关前左窗'; winFR.userData.aimLabel = '开 / 关前右窗'; winL.userData.aimLabel = '开 / 关左侧窗'; winG.userData.aimLabel = '开 / 关阁楼窗'; winR.userData.aimLabel = '开 / 关右侧窗'; winB.userData.aimLabel = '开 / 关后窗';

            const CHX = -3.35, CHZ = 1.5, HEARTH = 0.12, FX = CHX + 0.15, FZ = CHZ;
            FILL.uniforms.uFireCenter.value.set(FX, 0.55, FZ);

            const fireMeshes = []; let fireLit = true; let fireP = 1;
            function regFire(o) { o.traverse(m => { if (m.isMesh) { m.userData.isFire = true; fireMeshes.push(m); } }); return o; }
            regFire(put(box(1.0, 0.12, 1.9), CHX, 0.06, CHZ)); regFire(put(box(0.08, 1.33, 1.8), CHX - 0.46, 0.785, CHZ)); regFire(put(box(0.94, 1.33, 0.35), CHX, 0.785, CHZ - 0.725)); regFire(put(box(0.94, 1.33, 0.35), CHX, 0.785, CHZ + 0.725));
            regFire(put(box(0.94, 0.25, 1.8), CHX, 1.325, CHZ)); regFire(put(box(1.05, 0.12, 2.2), CHX, 1.46, CHZ)); regFire(put(box(0.7, 0.08, 2.0), CHX + 0.8, 0.04, CHZ));
            const fwShape = new THREE.Shape(); fwShape.moveTo(-0.9, 0); fwShape.lineTo(0.9, 0); fwShape.lineTo(0.9, 1.52); fwShape.lineTo(-0.9, 1.52); fwShape.closePath();
            const fwHole = new THREE.Path(); fwHole.moveTo(-0.55, 0.12); fwHole.lineTo(-0.55, 0.62); fwHole.absarc(0, 0.62, 0.55, Math.PI, 0, true); fwHole.lineTo(0.55, 0.12); fwHole.closePath(); fwShape.holes.push(fwHole);
            const fwGeo = new THREE.ExtrudeGeometry(fwShape, { depth: 0.08, bevelEnabled: false, curveSegments: 12 }); fwGeo.rotateY(-Math.PI / 2); regFire(put(edge(fwGeo), CHX + 0.5, 0, CHZ));
            const BK = CHX - 0.42;
            for (let y = 0.26; y <= 1.0; y += 0.22) put(iline([[BK, y, CHZ - 0.5], [BK, y, CHZ + 0.5]]), 0, 0, 0);
            for (let r = 0; r < 4; r++) { const y0 = 0.26 + r * 0.22; for (let zq = -0.44; zq <= 0.44; zq += 0.22) { const zo = zq + (r % 2 ? 0.11 : 0); if (Math.abs(zo) < 0.5) put(iline([[BK, y0, CHZ + zo], [BK, y0 + 0.22, CHZ + zo]]), 0, 0, 0); } }
            for (let i = 0; i < 5; i++) put(iline([[FX - 0.18 + i * 0.07, HEARTH, FZ - 0.28 + i * 0.13], [FX - 0.10 + i * 0.07, HEARTH, FZ - 0.22 + i * 0.13]]), 0, 0, 0);
            const WOOD_R = 0.05;
            regFire(logBetween([FX - 0.06, HEARTH + WOOD_R, FZ - 0.42], [FX - 0.06, HEARTH + WOOD_R, FZ + 0.42], WOOD_R));
            regFire(logBetween([FX + 0.12, HEARTH + WOOD_R, FZ - 0.38], [FX + 0.12, HEARTH + WOOD_R, FZ + 0.38], WOOD_R));
            regFire(logBetween([FX - 0.34, HEARTH + WOOD_R * 3, FZ + 0.05], [FX + 0.38, HEARTH + WOOD_R * 3, FZ - 0.03], WOOD_R));
            for (const p of [[FX - 0.06, HEARTH + WOOD_R, FZ - 0.42], [FX + 0.12, HEARTH + WOOD_R, FZ + 0.38]]) { put(edge(new THREE.CircleGeometry(WOOD_R * 0.9, 8)), p[0], p[1], p[2], 0, 0, 0); put(edge(new THREE.CircleGeometry(WOOD_R * 0.35, 6)), p[0], p[1], p[2], 0, 0, 0); }
            const TEEPEE_BASE_R = 0.30, TEEPEE_TOP_Y = HEARTH + 0.62, STICK_Y = HEARTH + WOOD_R * 0.9;
            for (let i = 0; i < 5; i++) { const a = i * (Math.PI * 2 / 5) + 0.35; const bx = FX + Math.cos(a) * TEEPEE_BASE_R; const bz = FZ + Math.sin(a) * TEEPEE_BASE_R; regFire(logBetween([bx, STICK_Y, bz], [FX, TEEPEE_TOP_Y, FZ], WOOD_R * 0.9)); put(edge(new THREE.CircleGeometry(WOOD_R * 0.8, 8)), bx + Math.cos(a) * 0.005, STICK_Y, bz + Math.sin(a) * 0.005, 0, 0, 0); }

            const fireOut = new THREE.LineBasicMaterial({ color: 0xb8421f }), fireMid = new THREE.LineBasicMaterial({ color: 0xe0862e }), fireIn = new THREE.LineBasicMaterial({ color: 0xf5c542 });
            const wavyFlames = [];
            function makeWavyFlame(x0, z0, y0, h, w, mat, phase, speed, list) { const K = 24; const count = (K + 1) * 2; const geom = new THREE.BufferGeometry(); geom.setAttribute('position', new THREE.BufferAttribute(new Float32Array(count * 3), 3)); const ln = makeLineLoop(geom, mat); ln.frustumCulled = false; scene.add(ln); const f = { obj: ln, x0, z0, y0, h, w, phase, speed, geom, K }; (list || wavyFlames).push(f); return f; }
            function updateWavyFlame(f, time, pw) { const p = f.geom.attributes.position.array; const K = f.K; const hh = f.h * pw; const wsc = 0.3 + 0.7 * pw; let idx = 0; for (let k = 0; k <= K; k++) { const t = k / K; const ww = f.w * wsc * Math.sin(Math.PI * (0.16 + 0.84 * t)); const wob = Math.sin(t * 5.2 - time * f.speed + f.phase) * 0.028 * t * pw; const zo = Math.sin(t * 4 - time * f.speed * 0.7 + f.phase * 1.7) * 0.02 * t * pw; p[idx++] = f.x0 + wob + ww; p[idx++] = f.y0 + t * hh; p[idx++] = f.z0 + zo; } for (let k = K; k >= 0; k--) { const t = k / K; const ww = f.w * wsc * Math.sin(Math.PI * (0.16 + 0.84 * t)); const wob = Math.sin(t * 5.2 - time * f.speed + f.phase) * 0.028 * t * pw; const zo = Math.sin(t * 4 - time * f.speed * 0.7 + f.phase * 1.7) * 0.02 * t * pw; p[idx++] = f.x0 + wob - ww; p[idx++] = f.y0 + t * hh; p[idx++] = f.z0 + zo; } f.geom.attributes.position.needsUpdate = true; }
            makeWavyFlame(FX, FZ, HEARTH + 0.02, 0.80, 0.30, fireOut, 0.0, 2.6); makeWavyFlame(FX + 0.01, FZ - 0.01, HEARTH + 0.04, 0.60, 0.20, fireMid, 2.3, 3.1); makeWavyFlame(FX - 0.01, FZ + 0.01, HEARTH + 0.06, 0.38, 0.11, fireIn, 4.1, 3.6); makeWavyFlame(FX - 0.14, FZ - 0.10, HEARTH + 0.02, 0.34, 0.11, fireOut, 1.2, 3.3); makeWavyFlame(FX + 0.15, FZ + 0.12, HEARTH + 0.02, 0.28, 0.10, fireOut, 3.4, 3.0);
            const sparks = [];
            for (let i = 0; i < 6; i++) { const sp = edge(new THREE.OctahedronGeometry(0.016)); sp.userData.phase = i / 6; sp.userData.drift = (Math.random() - 0.5) * 0.25; scene.add(sp); sparks.push(sp); }
            put(box(0.85, 1.0, 1.6), CHX, 1.9, CHZ); put(box(0.7, 4.9, 0.7), CHX, 4.85, CHZ);
            put(line([[CHX - 0.42, 3.13, CHZ - 0.42], [CHX + 0.42, 3.13, CHZ - 0.42], [CHX + 0.42, 3.13, CHZ + 0.42], [CHX - 0.42, 3.13, CHZ + 0.42], [CHX - 0.42, 3.13, CHZ - 0.42]]), 0, 0, 0);
            const smokePuffs = [];
            for (let i = 0; i < 5; i++) { const p = edge(new THREE.TorusGeometry(0.14, 0.035, 6, 20)); p.rotation.x = Math.PI / 2; p.userData.phase = i / 5; scene.add(p); smokePuffs.push(p); }

            const magicMeshes = [];
            function regMagic(o, onClick) { o.userData.onClick = onClick; o.traverse(m => { if (m.isMesh && !m.userData.noHit) { m.userData.magicRoot = o; magicMeshes.push(m); } }); return o; }

            const STAIR_N = 10;
            function buildStairs() {
                const g = new THREE.Group(); const N = STAIR_N; const riseTotal = FLOOR_TOP; const stepH = riseTotal / (N + 1); const dTheta = 270 / N; const rI = 0.14, rO = 1.9; const railH = 0.85, rPost = rO - 0.07; const treadHalf = dTheta * 0.52; const thick = 0.06;
                put(log(FLOOR_TOP + RAIL_H, 0.08), 0, (FLOOR_TOP + RAIL_H) / 2, 0, 0, 0, 0, g);
                function treadGeo(a0, a1) { const s = new THREE.Shape(); s.moveTo(rI * Math.sin(a0), rI * Math.cos(a0)); s.lineTo(rO * Math.sin(a0), rO * Math.cos(a0)); const nSeg = 5; for (let j = 1; j <= nSeg; j++) { const a = a0 + (a1 - a0) * j / nSeg; s.lineTo(rO * Math.sin(a), rO * Math.cos(a)); } s.lineTo(rI * Math.sin(a1), rI * Math.cos(a1)); s.closePath(); const gg = new THREE.ExtrudeGeometry(s, { depth: thick, bevelEnabled: false }); gg.rotateX(Math.PI / 2); gg.translate(0, thick, 0); return gg; }
                const thetaEnd = -60 - dTheta / 2; const railPts = [];
                for (let k = 0; k < N; k++) { const thDeg = thetaEnd - (N - 1 - k) * dTheta; const th = thDeg * D2R; const yTop = (k + 1) * stepH; const tread = edge(treadGeo(th - treadHalf * D2R, th + treadHalf * D2R)); tread.position.y = yTop - thick; g.add(tread); const norm = ((thDeg % 360) + 360) % 360; const underPlatform = (norm <= 60 || norm >= 300) && (yTop + railH > FLOOR_TOP - 0.1); if (!underPlatform) { put(edge(new THREE.CylinderGeometry(0.02, 0.02, railH, 6)), rPost * Math.sin(th), yTop + railH / 2, rPost * Math.cos(th), 0, 0, 0, g); } railPts.push(V(rPost * Math.sin(th), yTop + railH, rPost * Math.cos(th))); }
                g.add(edge(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(railPts), 64, 0.03, 6, false)));
                
                return g;
            }
            const stairs = buildStairs(); scene.add(stairs); architectureRoots.push(stairs);

            put(box(1.25, 0.06, 1.0), -0.58, 2.98, 4.55, 0, 0, 0.35); put(box(1.25, 0.06, 1.0), 0.58, 2.98, 4.55, 0, 0, -0.35);
            put(log(2.78, 0.06), -1.15, 1.39, 4.95, 0, 0, 0.03); put(log(2.78, 0.06), 1.15, 1.39, 4.95, 0, 0, -0.03);
            put(line([[-1.15, 2.5, 4.95], [-0.7, 2.92, 4.55]]), 0, 0, 0); put(line([[1.15, 2.5, 4.95], [0.7, 2.92, 4.55]]), 0, 0, 0); put(box(1.4, 0.03, 0.6), 0, 0.02, 4.45);
            for (let i = 0; i < 4; i++) put(box(0.7, 0.05, 0.5), (i % 2) * 0.25 - 0.1, 0.025, 5.1 + i * 0.85);

            const signG = new THREE.Group(); signG.position.set(3.1, 0, 6.3); signG.rotation.y = -0.45; scene.add(signG);
            put(edge(new THREE.CylinderGeometry(0.035, 0.05, 1.5, 8)), 0, 0.75, 0, 0.04, 0, 0.05, signG);
            const signCanvas = document.createElement('canvas'); signCanvas.width = 256; signCanvas.height = 128; const sctx = signCanvas.getContext('2d');
            const signTexture = new THREE.CanvasTexture(signCanvas); let signText = '魔女小屋';
            function drawSign(text) { const n = Math.max(text.length, 1); const size = n <= 4 ? 46 : n <= 6 ? 36 : n <= 8 ? 28 : 22; sctx.fillStyle = '#ffffff'; sctx.fillRect(0, 0, 256, 128); sctx.strokeStyle = '#111111'; sctx.lineWidth = 5; sctx.strokeRect(5, 5, 246, 118); sctx.lineWidth = 1.5; sctx.strokeRect(14, 14, 228, 100); sctx.fillStyle = '#111111'; sctx.font = 'bold ' + size + 'px "Microsoft YaHei", monospace'; sctx.textAlign = 'center'; sctx.textBaseline = 'middle'; sctx.fillText(text, 128, 66); signTexture.needsUpdate = true; }
            drawSign(signText);
            const signSideMat = new THREE.MeshBasicMaterial({ color: 0xffffff }); const signFaceMat = new THREE.MeshBasicMaterial({ map: signTexture });
            const signBoardG = new THREE.Group(); signBoardG.position.set(0, 1.5, 0.10); signBoardG.rotation.z = 0.07; signBoardG.rotation.x = 0.03; signG.add(signBoardG);
            { const boardMesh = new THREE.Mesh(new THREE.BoxGeometry(0.85, 0.48, 0.045), [signSideMat, signSideMat, signSideMat, signSideMat, signFaceMat, signSideMat]); signBoardG.add(boardMesh); signBoardG.add(new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.BoxGeometry(0.85, 0.48, 0.045)), MAT)); for (const [nx, ny] of [[-0.36, 0.19], [0.36, 0.19], [-0.36, -0.19], [0.36, -0.19]]) put(edge(new THREE.CylinderGeometry(0.008, 0.008, 0.014, 6)), nx, ny, 0.028, 0, 0, 0, signBoardG); }
            function openSignEditor() { if (document.pointerLockElement) document.exitPointerLock(); const ed = editorHost.querySelector('#signEditor'); const inp = editorHost.querySelector('#signInput'); inp.value = signText; ed.classList.add('show'); inp.focus(); inp.select(); }
            signG.userData.aimLabel = '编辑路牌文字'; regMagic(named(signG, 'signG', '交互'), openSignEditor);

            put(edge(new THREE.CylinderGeometry(0.02, 0.02, 0.7, 6)), 0, ridgeY + 0.4, 0); put(edge(new THREE.CylinderGeometry(0.015, 0.015, 0.5, 6)), 0, ridgeY + 0.55, 0, 0, 0, Math.PI / 2); put(edge(new THREE.ConeGeometry(0.06, 0.16, 6)), 0.3, ridgeY + 0.55, 0, 0, 0, -Math.PI / 2); put(edge(new THREE.ConeGeometry(0.06, 0.14, 4)), -0.28, ridgeY + 0.55, 0, 0, 0, Math.PI / 2);

            const GATE_L = -1.4, GATE_R = 1.4;
            for (let x = -7; x <= 7; x += 0.8) { if (x > GATE_L - 0.1 && x < GATE_R + 0.1) continue; const picket = new THREE.Group(); put(box(0.12, 0.9, 0.06), 0, 0.45, 0, 0, 0, 0, picket); put(edge(new THREE.ConeGeometry(0.09, 0.22, 4)), 0, 1.0, 0, 0, 0, 0, picket); put(picket, x, 0, 7.5); }
            for (const cy of [0.75, 0.35]) { const len = 7 - GATE_R; put(log(len, 0.04), (GATE_L - 7) / 2, cy, 7.5, 0, 0, Math.PI / 2); put(log(len, 0.04), (GATE_R + 7) / 2, cy, 7.5, 0, 0, Math.PI / 2); }
            for (const gx of [GATE_L - 0.08, GATE_R + 0.08]) { put(box(0.14, 1.15, 0.1), gx, 0.575, 7.5); put(edge(new THREE.ConeGeometry(0.1, 0.2, 4)), gx, 1.25, 7.5); }
            function mushroom(x, z, s) { const g = new THREE.Group(); put(edge(new THREE.CylinderGeometry(0.05 * s, 0.08 * s, 0.3 * s, 8)), 0, 0.15 * s, 0, 0, 0, 0, g); put(edge(new THREE.SphereGeometry(0.22 * s, 12, 8, 0, Math.PI * 2, 0, Math.PI / 2)), 0, 0.28 * s, 0, 0, 0, 0, g); put(g, x, 0, z); }
            mushroom(-5.8, 6.2, 1.2); mushroom(-5.2, 6.8, 0.8); mushroom(5.6, 6.5, 1.0);

            /* ========================================================== */
            /* ============ 室外场景：森林 · 草地 · 石头 · 花 · 萤火虫 ============ */
            /* ========================================================== */
            const staticFillGeoms = [], staticEdgeGeoms = [];
            function addStatic(g, x, y, z, rx, ry, rz, sx, sy, sz) {
                const m = new THREE.Matrix4();
                const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(rx || 0, ry || 0, rz || 0));
                const s = (sx === undefined) ? 1 : sx;
                m.compose(new THREE.Vector3(x, y, z), q, new THREE.Vector3(s, (sy === undefined) ? s : sy, (sz === undefined) ? s : sz));
                const g2 = g.clone().applyMatrix4(m);
                staticFillGeoms.push(g2);
                staticEdgeGeoms.push(new THREE.EdgesGeometry(g2, 1));
            }

            const STUMPS = [[7.6, -5.8], [-8.2, 3.6], [-6.5, -8.5]];
            function yardSpotFree(x, z) {
                if (x > -5.05 && x < 5.05 && z > -5.05 && z < 5.05) return false;
                if (x > -1.35 && x < 1.35 && z > 4.35 && z < 5.3) return false;
                if (x > -0.7 && x < 0.7 && z > 4.9 && z < 7.9) return false;
                if (x > 2.5 && x < 3.7 && z > 5.7 && z < 6.9) return false;
                for (const st of STUMPS) if (Math.hypot(x - st[0], z - st[1]) < 0.6) return false;
                return true;
            }

            const TREE_TRUNK = new THREE.CylinderGeometry(0.10, 0.17, 1.3, 7);
            const TREE_C1 = new THREE.ConeGeometry(1.35, 1.7, 7);
            const TREE_C2 = new THREE.ConeGeometry(1.05, 1.55, 7);
            const TREE_C3 = new THREE.ConeGeometry(0.75, 1.4, 7);
            const TREE_C4 = new THREE.ConeGeometry(0.45, 1.2, 7);
            {
                for (let r = 20.8; r < 34.5; r += 2.9) {
                    const circ = Math.PI * 2 * r;
                    const step = 3.4 + Math.random() * 1.9;
                    const n = Math.max(8, Math.floor(circ / step));
                    for (let i = 0; i < n; i++) {
                        const a = (i / n) * Math.PI * 2 + r * 0.53;
                        const rr = r + (Math.random() - 0.5) * 2.1;
                        const aa = a + (Math.random() - 0.5) * 0.5 * (step / r);
                        const tx = Math.cos(aa) * rr, tz = Math.sin(aa) * rr;
                        if (Math.abs(tx) < 2.4 && tz > 14) continue;
                        const s = 1.2 + ((rr - 20.8) / 13.7) * 0.5 + Math.random() * 0.75;
                        const ry = Math.random() * Math.PI * 2;
                        addStatic(TREE_TRUNK, tx, 0.65 * s, tz, 0, ry, 0, s, s, s);
                        addStatic(TREE_C1, tx, 1.78 * s, tz, 0, ry, 0, s, s, s);
                        addStatic(TREE_C2, tx, 2.30 * s, tz, 0, ry, 0, s, s, s);
                        addStatic(TREE_C3, tx, 2.82 * s, tz, 0, ry, 0, s, s, s);
                        addStatic(TREE_C4, tx, 3.35 * s, tz, 0, ry, 0, s, s, s);
                    }
                }
            }

            const GRASS_BLADE = new THREE.ConeGeometry(0.022, 1, 4);
            function grassClumpStatic(x, z) {
                const n = 2 + Math.floor(Math.random() * 2);
                for (let i = 0; i < n; i++) {
                    const h = 0.10 + Math.random() * 0.12;
                    const ang = Math.random() * Math.PI * 2;
                    const bx = Math.cos(ang) * 0.04, bz = Math.sin(ang) * 0.04;
                    const lean = 0.18 + Math.random() * 0.22;
                    addStatic(GRASS_BLADE, x + bx, h * 0.5 - 0.01, z + bz,
                        Math.cos(ang) * lean, Math.random() * Math.PI, Math.sin(ang) * lean,
                        1, h, 1);
                }
            }

            function vHash(x, y, z, seed) {
                const s = Math.sin(x * 127.1 + y * 311.7 + z * 74.7 + seed) * 43758.5453;
                return s - Math.floor(s);
            }
            function stoneStatic(x, z) {
                const s = 0.05 + Math.random() * 0.07;
                const g = new THREE.IcosahedronGeometry(1, 0);
                const pa = g.attributes.position;
                const seed = Math.random() * 100;
                for (let i = 0; i < pa.count; i++) {
                    const vx = pa.getX(i), vy = pa.getY(i), vz = pa.getZ(i);
                    const jx = 0.78 + vHash(vx, vy, vz, seed) * 0.44;
                    const jy = 0.72 + vHash(vx + 1.3, vy + 0.7, vz + 2.1, seed) * 0.44;
                    const jz = 0.78 + vHash(vx + 3.7, vy + 5.9, vz + 8.3, seed) * 0.44;
                    pa.setXYZ(i, vx * jx, vy * jy, vz * jz);
                }
                g.computeVertexNormals();
                addStatic(g, x, s * 0.35, z,
                    (Math.random() - 0.5) * 0.6, Math.random() * Math.PI, (Math.random() - 0.5) * 0.6,
                    s * (0.85 + Math.random() * 0.5), s * (0.6 + Math.random() * 0.5), s * (0.85 + Math.random() * 0.5));
            }

            const STUMP_G = new THREE.CylinderGeometry(0.24, 0.3, 0.55, 9);
            for (const [sx, sz] of STUMPS) addStatic(STUMP_G, sx, 0.26, sz, 0, Math.random() * Math.PI, 0, 1, 1, 1);
            for (const [px, pz] of [[0, 5.55], [0.34, 6.15], [-0.18, 6.75], [0.22, 7.32]]) {
                addStatic(new THREE.BoxGeometry(0.62, 0.05, 0.46), px, 0.028, pz, 0, (Math.random() - 0.5) * 0.35, 0, 1, 1, 1);
            }

            {
                let gN = 0, guard = 0;
                while (gN < 70 && guard++ < 1200) {
                    const x = (Math.random() - 0.5) * 30, z = (Math.random() - 0.5) * 30;
                    if (Math.abs(x) > 15 || Math.abs(z) > 15) continue;
                    if (!yardSpotFree(x, z)) continue;
                    grassClumpStatic(x, z); gN++;
                }
                let sN = 0; guard = 0;
                while (sN < 26 && guard++ < 1200) {
                    const x = (Math.random() - 0.5) * 30, z = (Math.random() - 0.5) * 30;
                    if (Math.abs(x) > 15 || Math.abs(z) > 15) continue;
                    if (!yardSpotFree(x, z)) continue;
                    stoneStatic(x, z); sN++;
                }
            }

            const flowerMats = [];
            const PETAL_G = new THREE.ConeGeometry(0.055, 0.09, 6);
            const FLOWER_COLORS = [0xd95763, 0xe8b64c, 0x9a6fd0, 0xe07fa8];
            {
                let fN = 0, guard = 0;
                while (fN < 12 && guard++ < 800) {
                    const x = (Math.random() - 0.5) * 30, z = (Math.random() - 0.5) * 30;
                    if (Math.abs(x) > 15 || Math.abs(z) > 15) continue;
                    if (!yardSpotFree(x, z)) continue;
                    addStatic(new THREE.CylinderGeometry(0.012, 0.018, 0.24, 5), x, 0.12, z, 0, 0, 0, 1, 1, 1);
                    const hex = FLOWER_COLORS[fN % FLOWER_COLORS.length];
                    const mat = new THREE.MeshBasicMaterial({ color: hex });
                    flowerMats.push({ mat, base: new THREE.Color(hex) });
                    const head = new THREE.Group();
                    head.add(new THREE.Mesh(PETAL_G, mat));
                    head.add(new THREE.LineSegments(new THREE.EdgesGeometry(PETAL_G), MAT));
                    put(head, x, 0.295, z, 0, Math.random() * Math.PI, 0);
                    fN++;
                }
            }

            (function mergeStatic() {
                let vTotal = 0, iTotal = 0;
                for (const g of staticFillGeoms) { vTotal += g.attributes.position.count; iTotal += g.index ? g.index.count : g.attributes.position.count; }
                const pos = new Float32Array(vTotal * 3), nor = new Float32Array(vTotal * 3);
                const idx = new Uint32Array(iTotal);
                let vo = 0, io = 0;
                for (const g of staticFillGeoms) {
                    pos.set(g.attributes.position.array, vo * 3);
                    if (g.attributes.normal) nor.set(g.attributes.normal.array, vo * 3);
                    const vc = g.attributes.position.count;
                    if (g.index) { const ia = g.index.array; for (let i = 0; i < ia.length; i++) idx[io + i] = ia[i] + vo; io += ia.length; }
                    else { for (let i = 0; i < vc; i++) idx[io + i] = i + vo; io += vc; }
                    vo += vc;
                }
                const fillGeo = new THREE.BufferGeometry();
                fillGeo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
                fillGeo.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
                fillGeo.setIndex(new THREE.BufferAttribute(idx, 1));
                scene.add(new THREE.Mesh(fillGeo, FILL));
                let eTotal = 0;
                for (const g of staticEdgeGeoms) eTotal += g.attributes.position.count;
                const epos = new Float32Array(eTotal * 3);
                let eo = 0;
                for (const g of staticEdgeGeoms) { epos.set(g.attributes.position.array, eo * 3); eo += g.attributes.position.count; }
                const edgeGeo = new THREE.BufferGeometry();
                edgeGeo.setAttribute('position', new THREE.BufferAttribute(epos, 3));
                scene.add(new THREE.LineSegments(edgeGeo, MAT));
            })();

            const FF_N = 26;
            const fireflies = [];
            for (let i = 0; i < FF_N; i++) {
                let x = 0, z = 0, ok = false, guard = 0;
                while (!ok && guard++ < 200) {
                    x = (Math.random() - 0.5) * 33; z = (Math.random() - 0.5) * 33;
                    if (Math.abs(x) > 16.5 || Math.abs(z) > 16.5) continue;
                    ok = yardSpotFree(x, z);
                }
                fireflies.push({ bx: x, by: 0.35 + Math.random() * 1.25, bz: z, ph: Math.random() * 7, sp: 0.45 + Math.random() * 0.7, amp: 0.5 + Math.random() * 0.9 });
            }
            const ffPos = new Float32Array(FF_N * 3);
            const ffPhase = new Float32Array(FF_N);
            for (let i = 0; i < FF_N; i++) { ffPos[i * 3] = fireflies[i].bx; ffPos[i * 3 + 1] = fireflies[i].by; ffPos[i * 3 + 2] = fireflies[i].bz; ffPhase[i] = Math.random(); }
            const ffGeo = new THREE.BufferGeometry();
            ffGeo.setAttribute('position', new THREE.BufferAttribute(ffPos, 3));
            ffGeo.setAttribute('aPhase', new THREE.BufferAttribute(ffPhase, 1));
            const ffUniforms = { uTime: { value: 0 }, uOpacity: { value: 0 } };
            const ffMat = createCabinMaterial({
                uniforms: ffUniforms,
                vertexShader: `
        attribute float aPhase;
        uniform float uTime;
        varying float vBlink;
        void main() {
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          gl_Position = projectionMatrix * mv;
          float tw = abs(sin(uTime * 1.25 + aPhase * 6.2831));
          vBlink = 0.15 + 0.85 * pow(tw, 3.0);
          gl_PointSize = (2.2 + 2.6 * vBlink) * (150.0 / -mv.z);
        }`,
                fragmentShader: `
        varying float vBlink;
        uniform float uOpacity;
        void main() {
          vec2 c = gl_PointCoord - 0.5;
          float d = length(c);
          if (d > 0.5) discard;
          float a = (1.0 - d * 2.0) * (1.0 - d * 2.0) * vBlink * uOpacity * 0.9;
          gl_FragColor = vec4(0.82, 1.0, 0.52, a);
        }`,
                transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false
            });
            const fireflyPts = new THREE.Points(ffGeo, ffMat); fireflyPts.frustumCulled = false; scene.add(fireflyPts);
            let ffOpacity = 0;

            /* ========================================================== */
            /* ============ 室内陈设专用：圆角几何与材质工具 ============ */
            /* ========================================================== */
            function roundBoxGeo(w, h, d, r, seg) {
                if (seg === undefined) seg = 2;
                r = Math.min(r, w / 2, h / 2, d / 2);
                const g = new THREE.BoxGeometry(w, h, d, seg * 2 + 1, seg * 2 + 1, seg * 2 + 1);
                const pa = g.attributes.position;
                const hw = w / 2 - r, hh = h / 2 - r, hd = d / 2 - r;
                for (let i = 0; i < pa.count; i++) {
                    const x = pa.getX(i), y = pa.getY(i), z = pa.getZ(i);
                    const cx = Math.max(-hw, Math.min(hw, x));
                    const cy = Math.max(-hh, Math.min(hh, y));
                    const cz = Math.max(-hd, Math.min(hd, z));
                    const dx = x - cx, dy = y - cy, dz = z - cz;
                    const len = Math.sqrt(dx * dx + dy * dy + dz * dz);
                    if (len > 1e-9) {
                        pa.setXYZ(i, cx + dx / len * r, cy + dy / len * r, cz + dz / len * r);
                    } else {
                        pa.setXYZ(i, cx, cy, cz);
                    }
                }
                g.computeVertexNormals();
                return g;
            }

            const rbox = (w, h, d, r, seg) => edge(roundBoxGeo(w, h, d, r, seg === undefined ? 2 : seg), 12);

            /* —— 一楼陈设专用：材质与工具 —— */

            const HITMAT = new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false });
            const DARK = LITMAT(0x2b2b2b);
            const PINK = LITMAT(0xd98a94);

            const CATMAT = LITMAT(0xece6da);
            const CATMAT2 = LITMAT(0xe2dbcd);
            const lloop = (pts, parent) => { const l = makeLineLoop(geo(pts), MAT); (parent || scene).add(l); return l; };
            const sm01 = t => t * t * (3 - 2 * t);
            function solid(g, mat, lmat) {
                const grp = new THREE.Group();
                grp.add(new THREE.Mesh(g, mat));
                grp.add(new THREE.LineSegments(new THREE.EdgesGeometry(g, 1), lmat || MAT));
                return grp;
            }
            function solidCyl(p1, p2, r, parent, mat) {
                const v = V(p2[0] - p1[0], p2[1] - p1[1], p2[2] - p1[2]);
                const m = new THREE.Mesh(new THREE.CylinderGeometry(r, r, v.length(), 8), mat || CATMAT);
                m.position.set((p1[0] + p2[0]) / 2, (p1[1] + p2[1]) / 2, (p1[2] + p2[2]) / 2);
                m.quaternion.setFromUnitVectors(V(0, 1, 0), v.normalize());
                (parent || scene).add(m);
                return m;
            }

            /* ========================================================== */
            /* ============ 一楼生活陈设（魔法餐桌·书架·暖桌·猫等） ============ */
            /* ========================================================== */
            const MTX = 1.8, MTZ = 2.2, MTTOP = 0.78;

            // ---- 12.1 原木餐桌 ----
            put(box(1.15, 0.06, 0.8), MTX, 0.75, MTZ);
            put(box(1.27, 0.04, 0.92), MTX, 0.70, MTZ);
            for (const [sx, sz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]])
                put(edge(new THREE.CylinderGeometry(0.035, 0.028, 0.7, 6)),
                    MTX + sx * 0.47, 0.36, MTZ + sz * 0.28, 0, 0, 0);
            put(log(0.94, 0.02), MTX, 0.28, MTZ - 0.28, 0, 0, Math.PI / 2);
            put(log(0.94, 0.02), MTX, 0.28, MTZ + 0.28, 0, 0, Math.PI / 2);

            // ---- 12.2 星象仪 ----
            let orbOn = true, orbP = 1;
            const OX = MTX - 0.38, OZ = MTZ - 0.14;
            const orbG = new THREE.Group();
            orbG.position.set(OX, MTTOP, OZ);
            put(edge(new THREE.CylinderGeometry(0.09, 0.12, 0.06, 10)), 0, 0.03, 0, 0, 0, 0, orbG);
            put(edge(new THREE.CylinderGeometry(0.035, 0.05, 0.05, 8)), 0, 0.08, 0, 0, 0, 0, orbG);
            put(edge(new THREE.SphereGeometry(0.15, 14, 10)), 0, 0.21, 0, 0, 0, 0, orbG);
            put(line([[0, 0.14, 0.13], [0, 0.24, 0.145], [0, 0.29, 0.08]]), 0, 0, 0, orbG);
            put(line([[0, 0.14, -0.13], [0, 0.24, -0.145], [0, 0.29, -0.08]]), 0, 0, 0, orbG);

            const orbRings = [];
            for (const [tilt, spd] of [[0.5, 1.0], [-0.42, -0.75], [Math.PI / 2, 0.55]]) {
                const holder = new THREE.Group();
                holder.position.y = 0.21;
                const t = edge(new THREE.TorusGeometry(0.21, 0.006, 6, 44));
                t.rotation.x = tilt;
                holder.add(t);
                const pl = edge(new THREE.SphereGeometry(0.018, 8, 6));
                pl.position.set(0.21, 0, 0);
                holder.add(pl);
                orbG.add(holder);
                orbRings.push({ holder, spd });
            }
            const orbStars = new THREE.Group();
            orbStars.position.y = 0.21;
            for (let i = 0; i < 4; i++) {
                const a = i * Math.PI / 2;
                const st = edge(new THREE.OctahedronGeometry(0.022));
                st.position.set(Math.cos(a) * 0.27, Math.sin(a * 2) * 0.07, Math.sin(a) * 0.27);
                orbStars.add(st);
            }
            orbG.add(orbStars);
            scene.add(orbG);
            regMagic(named(orbG, 'orbG', '转动星象仪'), () => { orbOn = !orbOn; });
            orbG.userData.sfx = 'magic';

            // ---- 12.3 魔法药剂瓶 ----
            let corkOut = false, corkT = 0;
            const PX = MTX + 0.05, PZ = MTZ + 0.24;
            const potG = new THREE.Group();
            potG.position.set(PX, MTTOP, PZ);
            const PROF = [[0.018, 0.038], [0.035, 0.062], [0.05, 0.076], [0.065, 0.085], [0.08, 0.089],
            [0.10, 0.090], [0.12, 0.086], [0.14, 0.075], [0.16, 0.056], [0.178, 0.034], [0.19, 0.026]];
            for (const [yy, rr] of PROF) {
                const pts = [];
                for (let i = 0; i <= 20; i++) { const a = i / 20 * Math.PI * 2; pts.push([Math.cos(a) * rr, yy, Math.sin(a) * rr]); }
                lloop(pts, potG);
            }
            for (const ang of [0, Math.PI / 2, Math.PI / 4, -Math.PI / 4]) {
                const c = Math.cos(ang), s = Math.sin(ang);
                const pts = PROF.map(([yy, rr]) => [c * rr, yy, s * rr]);
                put(line(pts), 0, 0, 0, 0, 0, 0, potG);
            }
            put(edge(new THREE.CylinderGeometry(0.024, 0.024, 0.055, 8)), 0, 0.228, 0, 0, 0, 0, potG);
            put(edge(new THREE.TorusGeometry(0.027, 0.006, 6, 14)), 0, 0.258, 0, Math.PI / 2, 0, 0, potG);

            const LIQ_Y = 0.078;
            const waterMat = new THREE.MeshBasicMaterial({
                color: 0x5aa8dd, transparent: true, opacity: 0.34, depthWrite: false, side: THREE.DoubleSide
            });
            const waterBody = new THREE.Mesh(new THREE.SphereGeometry(0.082, 14, 10, 0, Math.PI * 2, 0, Math.PI * 0.42), waterMat);
            put(waterBody, 0, 0.006, 0, 0, 0, 0, potG);
            const waterDisc = new THREE.Mesh(new THREE.CircleGeometry(0.077, 20), waterMat);
            put(waterDisc, 0, LIQ_Y - 0.004, 0, -Math.PI / 2, 0, 0, potG);
            const liquidMat = new THREE.LineBasicMaterial({ color: 0x2e6fa3 });
            const liquidMat2 = new THREE.LineBasicMaterial({ color: 0x7db8dd });
            const liquidGeom = new THREE.BufferGeometry();
            liquidGeom.setAttribute('position', new THREE.BufferAttribute(new Float32Array(24 * 3), 3));
            const liquidLoop = makeLineLoop(liquidGeom, liquidMat);
            liquidLoop.frustumCulled = false;
            potG.add(liquidLoop);
            const liquidGeom2 = new THREE.BufferGeometry();
            liquidGeom2.setAttribute('position', new THREE.BufferAttribute(new Float32Array(24 * 3), 3));
            const liquidLoop2 = makeLineLoop(liquidGeom2, liquidMat2);
            liquidLoop2.frustumCulled = false;
            potG.add(liquidLoop2);
            scene.add(potG);

            function updateLiquid(time) {
                const arr = liquidGeom.attributes.position.array;
                const amp = corkOut ? 0.007 : 0.0025;
                const spd = corkOut ? 3.2 : 1.1;
                for (let i = 0; i < 24; i++) {
                    const a = i / 24 * Math.PI * 2;
                    const rr = 0.080 + Math.sin(a * 3 + time * spd) * amp;
                    arr[i * 3] = Math.cos(a) * rr;
                    arr[i * 3 + 1] = LIQ_Y + Math.sin(a * 3 - time * spd * 1.3) * amp * 0.6;
                    arr[i * 3 + 2] = Math.sin(a) * rr;
                }
                liquidGeom.attributes.position.needsUpdate = true;
                const arr2 = liquidGeom2.attributes.position.array;
                for (let i = 0; i < 24; i++) {
                    const a = i / 24 * Math.PI * 2;
                    const rr = 0.072 + Math.sin(a * 3 + time * spd + 1.2) * amp * 0.7;
                    arr2[i * 3] = Math.cos(a) * rr;
                    arr2[i * 3 + 1] = LIQ_Y - 0.003 + Math.sin(a * 3 - time * spd * 1.3 + 0.8) * amp * 0.4;
                    arr2[i * 3 + 2] = Math.sin(a) * rr;
                }
                liquidGeom2.attributes.position.needsUpdate = true;
                waterMat.opacity = corkOut ? 0.38 : 0.32;
            }

            const CORK_M = [PX, MTTOP + 0.29, PZ];
            const CORK_L = [PX + 0.17, MTTOP + 0.018, PZ - 0.07];
            const corkG = new THREE.Group();
            put(edge(new THREE.CylinderGeometry(0.021, 0.024, 0.038, 8)), 0, 0, 0, 0, 0, 0, corkG);
            put(line([[0, 0.014, 0.022], [0, -0.008, 0.023]]), 0, 0, 0, corkG);
            corkG.position.set(CORK_M[0], CORK_M[1], CORK_M[2]);
            scene.add(corkG);

            const bubbleMat = new THREE.LineBasicMaterial({ color: 0x2e6fa3 });
            const potBubbles = [];
            for (let i = 0; i < 4; i++) {
                const b = edge(new THREE.SphereGeometry(0.009, 6, 5), 1, bubbleMat);
                b.userData.phase = i / 4;
                b.userData.wob = Math.random() * 6.28;
                b.visible = false;
                scene.add(b);
                potBubbles.push(b);
            }
            regMagic(named(potG, 'potG', '拔出 / 塞回药剂瓶塞'), () => { corkOut = !corkOut; });
            regMagic(named(corkG, 'corkG', '拔出 / 塞回瓶塞'), () => { corkOut = !corkOut; });

            // ---- 12.4 魔法书 ----
            let bookOn = true, bookP = 1;
            let flipCur = 0, flipping = false;
            const BX = MTX + 0.30, BZ = MTZ - 0.12;
            const dineBookG = new THREE.Group();
            dineBookG.position.set(BX, MTTOP, BZ);
            dineBookG.rotation.y = 0.4;
            put(box(0.30, 0.018, 0.38), -0.15, 0.012, 0, 0, 0, -0.14, dineBookG);
            put(box(0.30, 0.018, 0.38), 0.15, 0.012, 0, 0, 0, 0.14, dineBookG);
            put(box(0.26, 0.014, 0.34), -0.14, 0.032, 0, 0, 0, -0.12, dineBookG);
            put(box(0.26, 0.014, 0.34), 0.14, 0.032, 0, 0, 0, 0.12, dineBookG);
            put(line([[0, 0.055, -0.19], [0, 0.055, 0.19]]), 0, 0, 0, dineBookG);
            for (const [px, pz] of [[-0.16, -0.08], [-0.10, 0.06], [-0.19, 0.10], [0.08, -0.10], [0.15, 0.05], [0.19, -0.04]])
                put(line([[px - 0.025, 0.045, pz - 0.025], [px + 0.025, 0.045, pz + 0.025]]), 0, 0, 0, dineBookG);
            const pagePivot = new THREE.Group();
            put(box(0.24, 0.007, 0.31), 0.12, 0.0395, 0, 0, 0, 0, pagePivot);
            pagePivot.rotation.z = 0.12;
            pagePivot.visible = false;
            dineBookG.add(pagePivot);
            scene.add(dineBookG);

            const glyphs = [];
            for (let i = 0; i < 7; i++) {
                const g = new THREE.Group();
                for (let s = 0; s < 3; s++) {
                    const a = Math.random() * 1.2 - 0.6;
                    const l = 0.02 + Math.random() * 0.02;
                    put(line([[0, s * 0.028, 0], [Math.sin(a) * l, s * 0.028 + 0.026, 0]]), 0, 0, 0, g);
                }
                g.userData = {
                    age: Math.random() * 2.5, life: 2.5 + Math.random() * 1.2,
                    ox: (Math.random() - 0.5) * 0.22, oz: (Math.random() - 0.5) * 0.18,
                    sway: Math.random() * 6.28
                };
                g.visible = false;
                scene.add(g);
                glyphs.push(g);
            }
            regMagic(named(dineBookG, 'dineBookG', '翻开魔法书'), () => {
                bookOn = !bookOn;
                if (!flipping) { flipping = true; flipCur = 0; }
            });

            // ---- 12.5 三脚圆凳 ----
            const stools = [];
            function makeStool(x, z, dz) {
                const g = new THREE.Group();
                put(edge(new THREE.CylinderGeometry(0.21, 0.18, 0.05, 12)), 0, 0.45, 0, 0, 0, 0, g);
                for (let i = 0; i < 3; i++) {
                    const a = i * (Math.PI * 2 / 3) + 0.55;
                    logBetween([Math.cos(a) * 0.12, 0.43, Math.sin(a) * 0.12],
                        [Math.cos(a) * 0.19, 0.03, Math.sin(a) * 0.19], 0.024, g);
                }
                g.position.set(x, 0, z);
                g.userData = { bx: x, bz: z, dz, cur: 0, vel: 0, open: false };
                scene.add(g);
                stools.push(g);
                regMagic(named(g, 'g', '拉出 / 推回座椅'), () => { g.userData.open = !g.userData.open; });
            }
            makeStool(MTX, MTZ - 0.85, -1);
            makeStool(MTX, MTZ + 0.85, 1);

            // ---- 12.6 桌下椭圆地毯 ----
            {
                const r1 = [], r2 = [];
                for (let i = 0; i <= 44; i++) {
                    const a = i / 44 * Math.PI * 2;
                    r1.push([MTX + Math.cos(a) * 1.05, 0.008, MTZ + Math.sin(a) * 0.75]);
                    r2.push([MTX + Math.cos(a) * 0.82, 0.008, MTZ + Math.sin(a) * 0.57]);
                }
                lloop(r1); lloop(r2);
                for (let i = 0; i < 8; i++) {
                    const a = i / 8 * Math.PI * 2;
                    put(line([[MTX + Math.cos(a) * 0.82, 0.008, MTZ + Math.sin(a) * 0.57],
                    [MTX + Math.cos(a) * 1.05, 0.008, MTZ + Math.sin(a) * 0.75]]), 0, 0, 0);
                }
            }

            // ---- 12.7 吊挂木灯 ----
            let lanternLit = true;
            const lanternPivot = new THREE.Group();
            lanternPivot.position.set(MTX, 2.88, MTZ);
            scene.add(lanternPivot);
            put(line([[0, 0, 0], [0, -0.26, 0]]), 0, 0, 0, 0, 0, 0, lanternPivot);
            const lantG = new THREE.Group();
            lantG.position.y = -0.44;
            lanternPivot.add(lantG);
            put(edge(new THREE.ConeGeometry(0.09, 0.07, 4)), 0, 0.13, 0, 0, 0, 0, lantG);
            put(box(0.16, 0.2, 0.16), 0, 0, 0, 0, 0, 0, lantG);
            for (const s of [[0, 0.085], [0, -0.085], [0.085, 0], [-0.085, 0]])
                put(line([[s[0], 0.1, s[1]], [s[0], -0.1, s[1]]]), 0, 0, 0, 0, 0, 0, lantG);
            const lanternFlame = new THREE.Group();
            put(line([[0, -0.06, 0], [0.014, -0.02, 0], [0.014, 0.015, 0], [0, 0.06, 0]]), 0, 0, 0, 0, 0, 0, lanternFlame);
            lantG.add(lanternFlame);

            const haloMat = new THREE.MeshBasicMaterial({ color: 0xffd88f, transparent: true, opacity: 0.14, depthWrite: false });
            const halo = new THREE.Mesh(new THREE.SphereGeometry(0.13, 12, 8), haloMat);
            halo.userData.noHit = true;
            put(halo, 0, 0, 0, 0, 0, 0, lantG);

            const beamMat = new THREE.MeshBasicMaterial({ color: 0xffc46b, transparent: true, opacity: 0.09, depthWrite: false, side: THREE.DoubleSide });
            const beam = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.85, 2.35, 24, 1, true), beamMat);
            beam.userData.noHit = true;
            put(beam, 0, -1.52, 0, 0, 0, 0, lanternPivot);

            const glowMatA = new THREE.MeshBasicMaterial({ color: 0xffc46b, transparent: true, opacity: 0.09, depthWrite: false, side: THREE.DoubleSide });
            const glowMatB = new THREE.MeshBasicMaterial({ color: 0xffd88f, transparent: true, opacity: 0.075, depthWrite: false, side: THREE.DoubleSide });
            const floorPool = new THREE.Mesh(new THREE.CircleGeometry(1.15, 28), glowMatA);
            floorPool.userData.noHit = true;
            put(floorPool, MTX, 0.012, MTZ, -Math.PI / 2, 0, 0);
            const floorPool2 = new THREE.Mesh(new THREE.CircleGeometry(0.7, 24), glowMatB);
            floorPool2.userData.noHit = true;
            put(floorPool2, MTX, 0.014, MTZ, -Math.PI / 2, 0, 0);
            const tablePool = new THREE.Mesh(new THREE.CircleGeometry(0.8, 24), glowMatB);
            tablePool.userData.noHit = true;
            put(tablePool, MTX, 0.795, MTZ, -Math.PI / 2, 0, 0);
            regMagic(named(lanternPivot, 'lanternPivot', '点亮 / 熄灭木灯'), () => { lanternLit = !lanternLit; });

            /* ---- 12.8 壁炉旁的猫 ---- */
            let catAwake = false, catP = 0;
            const catG = new THREE.Group();
            catG.position.set(-1.85, 0, 1.45);
            catG.rotation.y = Math.PI;
            scene.add(catG);
            const catBody = new THREE.Group();
            catG.add(catBody);
            {
                const bodyMesh = new THREE.Mesh(new THREE.SphereGeometry(0.175, 16, 12), CATMAT);
                bodyMesh.scale.set(1.28, 0.74, 0.95);
                put(bodyMesh, 0, 0.125, 0, 0, 0, 0, catBody);

                for (const s of [1, -1]) {
                    const paw = new THREE.Mesh(new THREE.SphereGeometry(0.048, 10, 8), CATMAT2);
                    paw.scale.set(0.9, 0.55, 1.15);
                    put(paw, 0.20, 0.072, s * 0.082, 0, 0, s * 0.18, catBody);
                }
            }
            const catHead = new THREE.Group();
            catHead.position.set(0.215, 0.265, 0.02);
            catBody.add(catHead);
            put(new THREE.Mesh(new THREE.SphereGeometry(0.105, 16, 12), CATMAT), 0, 0, 0, 0, 0, 0, catHead);
            const earLG = new THREE.Group();
            earLG.position.set(-0.052, 0.078, 0.012);
            catHead.add(earLG);
            put(new THREE.Mesh(new THREE.ConeGeometry(0.042, 0.092, 8), CATMAT), 0, 0.034, 0, 0, Math.PI / 4, -0.20, earLG);
            put(new THREE.Mesh(new THREE.ConeGeometry(0.023, 0.058, 6), PINK), 0, 0.030, 0.011, 0, Math.PI / 4, -0.20, earLG);
            const earRG = new THREE.Group();
            earRG.position.set(0.046, 0.080, 0.014);
            catHead.add(earRG);
            put(new THREE.Mesh(new THREE.ConeGeometry(0.042, 0.092, 8), CATMAT), 0, 0.034, 0, 0, Math.PI / 4, 0.20, earRG);
            put(new THREE.Mesh(new THREE.ConeGeometry(0.023, 0.058, 6), PINK), 0, 0.030, 0.011, 0, Math.PI / 4, 0.20, earRG);
            const eyesOpen = new THREE.Group();
            catHead.add(eyesOpen);
            for (const ex of [-0.038, 0.034]) {
                put(new THREE.Mesh(new THREE.SphereGeometry(0.013, 8, 6), DARK), ex, 0.008, 0.088, 0, 0, 0, eyesOpen);
                put(new THREE.Mesh(new THREE.SphereGeometry(0.0042, 6, 4),
                    LITMAT(0xffffff)), ex + 0.005, 0.014, 0.096, 0, 0, 0, eyesOpen);
            }
            /* 闭眼：= 号（每眼两条短横线） */
            const eyesClosed = new THREE.Group();
            eyesClosed.visible = false;
            catHead.add(eyesClosed);
            for (const ex of [-0.038, 0.034]) {
                put(line([[ex - 0.016, 0.012, 0.091], [ex + 0.016, 0.012, 0.091]]), 0, 0, 0, 0, 0, 0, eyesClosed);
                put(line([[ex - 0.016, -0.002, 0.091], [ex + 0.016, -0.002, 0.091]]), 0, 0, 0, 0, 0, 0, eyesClosed);
            }
            put(new THREE.Mesh(new THREE.OctahedronGeometry(0.011), PINK), 0, -0.014, 0.100, 0, 0, 0, catHead);
            put(line([[0, -0.019, 0.100], [0, -0.026, 0.098]]), 0, 0, 0, 0, 0, 0, catHead);
            put(line([
                [-0.017, -0.024, 0.096],
                [-0.014, -0.034, 0.098],
                [-0.006, -0.038, 0.100],
                [0.000, -0.030, 0.100],
                [0.006, -0.038, 0.100],
                [0.014, -0.034, 0.098],
                [0.017, -0.024, 0.096]
            ]), 0, 0, 0, 0, 0, 0, catHead);
            for (const s of [-1, 1])
                put(new THREE.Mesh(new THREE.SphereGeometry(0.014, 8, 6),
                    new THREE.MeshBasicMaterial({ color: 0xf2b0b6, transparent: true, opacity: 0.55 })),
                    s * 0.063, -0.012, 0.075, 0, 0, 0, catHead);
            for (const s of [-1, 1]) {
                put(line([[s * 0.070, 0.008, 0.075], [s * 0.142, 0.016, 0.081]]), 0, 0, 0, 0, 0, 0, catHead);
                put(line([[s * 0.070, -0.006, 0.075], [s * 0.142, -0.012, 0.081]]), 0, 0, 0, 0, 0, 0, catHead);
            }
            const tailSegs = [];
            {
                const seg1 = new THREE.Group();
                seg1.position.set(-0.20, 0.10, 0.11);
                catBody.add(seg1);
                solidCyl([0, 0, 0], [0.06, 0.00, 0.15], 0.023, seg1);
                const seg2 = new THREE.Group();
                seg2.position.set(0.06, 0.00, 0.15);
                seg1.add(seg2);
                solidCyl([0, 0, 0], [0.17, -0.01, 0.03], 0.021, seg2);
                const seg3 = new THREE.Group();
                seg3.position.set(0.17, -0.01, 0.03);
                seg2.add(seg3);
                solidCyl([0, 0, 0], [0.14, -0.02, -0.06], 0.019, seg3);
                put(new THREE.Mesh(new THREE.SphereGeometry(0.024, 8, 6), CATMAT2), 0.14, -0.02, -0.06, 0, 0, 0, seg3);
                tailSegs.push(seg1, seg2, seg3);
            }
            const catHit = new THREE.Mesh(new THREE.SphereGeometry(0.20, 8, 6), HITMAT);
            catHit.position.set(0, 0.12, 0);
            catG.add(catHit);
            regMagic(named(catG, 'catG', '唤醒 / 哄睡小猫'), () => { catAwake = !catAwake; });
            catG.userData.sfx = 'cat';

            /* ---- 猫旁边：毛线球 ---- */
            const yarnG = new THREE.Group();
            yarnG.position.set(-1.28, 0, 1.02);
            scene.add(yarnG);
            const yarnBall = new THREE.Group();
            yarnG.add(yarnBall);
            {
                put(edge(new THREE.SphereGeometry(0.085, 12, 9)), 0, 0.085, 0, 0, 0, 0, yarnBall);
                for (const [rx, ry] of [[Math.PI / 2, 0], [Math.PI / 2, 0.9], [Math.PI / 2, -0.7], [0.5, 0.3], [-0.6, 1.2]]) {
                    const pts = [];
                    for (let i = 0; i <= 20; i++) { const a = i / 20 * Math.PI * 2; pts.push([Math.cos(a) * 0.086, Math.sin(a) * 0.086, 0]); }
                    put(makeLineLoop(geo(pts), MAT), 0, 0.085, 0, rx, ry, 0, yarnBall);
                }
                put(line([[0.06, 0.115, 0.05], [0.14, 0.096, 0.09], [0.22, 0.091, 0.04], [0.28, 0.091, -0.05]]), 0, 0, 0, 0, 0, 0, yarnBall);
            }
            yarnG.userData = { vy: 0, y: 0, spinV: 0 };
            regMagic(named(yarnG, 'yarnG', '拨动毛线球'), () => {
                yarnG.userData.vy = 2.4;
                yarnG.userData.spinV = (Math.random() - 0.5) * 12;
            });

            /* ---- 12.9 左墙书架 + 可抽拉的书 ---- */
            const shelfBooks = [];
            const SFX = -3.72, SFZ = -2.85, SFW = 1.3;
            {
                put(box(0.3, 1.86, 0.05), SFX, 1.05, SFZ - SFW / 2);
                put(box(0.3, 1.86, 0.05), SFX, 1.05, SFZ + SFW / 2);
                put(box(0.02, 1.86, 1.3), SFX - 0.15, 1.05, SFZ);
                for (const sy of [0.18, 0.78, 1.38, 1.95]) put(box(0.3, 0.05, 1.3), SFX, sy, SFZ);

                function addBook(z, yBase, h, th) {
                    const g = new THREE.Group();
                    put(box(0.18, h, th), 0, h / 2, 0, 0, 0, 0, g);
                    put(line([[0.092, h * 0.55, -th * 0.3], [0.092, h * 0.55, th * 0.3]]), 0, 0, 0, 0, 0, 0, g);
                    g.position.set(SFX + 0.02, yBase, z);
                    g.userData = { out: false, cur: 0, vel: 0, bx: SFX + 0.02 };
                    scene.add(g);
                    shelfBooks.push(g);
                    regMagic(named(g, 'g', '抽出 / 放回书架上的书'), () => { g.userData.out = !g.userData.out; });
                }
                const HS = [0.36, 0.30, 0.40, 0.33, 0.27, 0.38, 0.31, 0.35, 0.29, 0.37, 0.34, 0.28];
                const TS = [0.07, 0.06, 0.075, 0.065, 0.07, 0.062, 0.072];
                let hi = 0, ti = 0;
                for (const s of [{ y: 0.205, z0: -3.42, z1: -2.30 },
                { y: 0.805, z0: -3.42, z1: -2.78 },
                { y: 1.405, z0: -3.42, z1: -2.30 }]) {
                    let z = s.z0;
                    while (z < s.z1 - 0.07) {
                        const h = HS[hi++ % HS.length];
                        const th = TS[ti++ % TS.length];
                        addBook(z + th / 2, s.y, h, th);
                        z += th + 0.012;
                    }
                }
            }

            /* ---- 12.9a 左窗下魔法书堆 ---- */
            const bookPileG = new THREE.Group();
            bookPileG.position.set(-3.62, 0, -1.4);
            scene.add(bookPileG);
            const pileBooks = [];
            let pileState = 'stacked', pileT = 0;
            {
                const DIMS = [
                    [0.24, 0.058, 0.17], [0.21, 0.052, 0.155], [0.25, 0.062, 0.16],
                    [0.24, 0.024, 0.17],
                    [0.235, 0.055, 0.165], [0.22, 0.050, 0.15], [0.245, 0.060, 0.17],
                    [0.22, 0.024, 0.155],
                    [0.23, 0.056, 0.16], [0.20, 0.046, 0.15],
                    [0.24, 0.024, 0.165],
                    [0.235, 0.058, 0.16], [0.22, 0.055, 0.155]
                ];
                let cy = 0;
                DIMS.forEach((dm, i) => {
                    const [w, h, d] = dm;
                    const b = new THREE.Group();
                    const isOpen = (h < 0.03);
                    if (isOpen) {
                        const lp = box(w / 2 - 0.012, 0.010, d - 0.02); lp.rotation.z = 0.10;
                        put(lp, -(w / 4 - 0.004), 0.006, 0, 0, 0, 0, b);
                        const rp = box(w / 2 - 0.012, 0.010, d - 0.02); rp.rotation.z = -0.10;
                        put(rp, (w / 4 - 0.004), 0.006, 0, 0, 0, 0, b);
                        put(line([[-(w / 4) + 0.01, 0.013, -d * 0.36], [-(w / 4) + 0.03, 0.013, d * 0.34]]), 0, 0, 0, 0, 0, 0, b);
                        put(line([[(w / 4) - 0.03, 0.013, -d * 0.34], [(w / 4) - 0.01, 0.013, d * 0.36]]), 0, 0, 0, 0, 0, 0, b);
                    } else {
                        put(box(w, h, d), 0, h / 2, 0, 0, 0, 0, b);
                        put(line([[w / 2, h * 0.35, -d * 0.42], [w / 2, h * 0.35, d * 0.42]]), 0, 0, 0, 0, 0, 0, b);
                        put(line([[w / 2, h * 0.65, -d * 0.42], [w / 2, h * 0.65, d * 0.42]]), 0, 0, 0, 0, 0, 0, b);
                    }
                    const fy = isOpen ? 0.014 : h / 2 + 0.004;
                    b.userData = {
                        sx: (Math.random() - 0.5) * 0.04, sy: cy, sz: (Math.random() - 0.5) * 0.04,
                        sry: (Math.random() - 0.5) * 0.35,
                        fx: 0.16 + i * 0.048 + (Math.random() - 0.5) * 0.04,
                        fz: -(0.22 + i * 0.052 + (Math.random() - 0.5) * 0.06),
                        fy, fry: Math.random() * Math.PI * 2
                    };
                    b.position.set(b.userData.sx, cy, b.userData.sz);
                    b.rotation.y = b.userData.sry;
                    cy += h + 0.003;
                    bookPileG.add(b);
                    pileBooks.push(b);
                });
            }
            regMagic(named(bookPileG, 'bookPileG', '唤起魔法书堆'), () => {
                if (pileState === 'stacked') { pileState = 'falling'; pileT = 0; }
                else if (pileState === 'fallen') { pileState = 'rising'; pileT = 0; }
            });

            /* ---- 12.9b 沙漏 ---- */
            let hgFlip = false, hgRun = 0, hgRot = 0, hgRotV = 0, hgSand = 1;
            const sandMat = new THREE.LineBasicMaterial({ color: 0xb08948 });
            const sloop = (pts, parent) => { const l = makeLineLoop(geo(pts), sandMat); (parent || scene).add(l); return l; };
            const HG_H = 0.36, HG_MID = HG_H / 2;
            const hg = new THREE.Group();
            hg.position.set(SFX, 0.805 + HG_MID, -2.44);
            scene.add(hg);
            const hgInner = new THREE.Group();
            hgInner.position.y = -HG_MID;
            hg.add(hgInner);
            {
                put(box(0.17, 0.016, 0.17), 0, 0.008, 0, 0, 0, 0, hgInner);
                put(box(0.17, 0.016, 0.17), 0, HG_H - 0.008, 0, 0, 0, 0, hgInner);
                for (const [px, pz] of [[-0.066, -0.066], [0.066, -0.066], [-0.066, 0.066], [0.066, 0.066]])
                    put(edge(new THREE.CylinderGeometry(0.008, 0.008, HG_H - 0.032, 6)),
                        px, HG_MID, pz, 0, 0, 0, hgInner);
                lloop([[-0.056, HG_H - 0.022], [-0.052, HG_H - 0.055], [-0.04, HG_H - 0.10], [-0.02, HG_H - 0.145],
                [-0.009, HG_H - 0.17], [0.009, HG_H - 0.17], [0.02, HG_H - 0.145], [0.04, HG_H - 0.10],
                [0.052, HG_H - 0.055], [0.056, HG_H - 0.022]], hgInner);
                lloop([[-0.009, 0.17], [-0.02, 0.145], [-0.04, 0.10], [-0.052, 0.055], [-0.056, 0.022],
                [0.056, 0.022], [0.052, 0.055], [0.04, 0.10], [0.02, 0.145], [0.009, 0.17]], hgInner);
            }
            const pileTopG = new THREE.Group(); pileTopG.position.set(0, 0.315, 0); hgInner.add(pileTopG);
            sloop([[-0.045, 0.02], [0.045, 0.02], [0, -0.08]], pileTopG);
            sloop([[-0.030, 0.02], [0.030, 0.02], [0, -0.05]], pileTopG);
            const pileBotG = new THREE.Group(); pileBotG.position.set(0, 0.045, 0); hgInner.add(pileBotG);
            sloop([[-0.045, -0.02], [0.045, -0.02], [0, 0.09]], pileBotG);
            sloop([[-0.030, -0.02], [0.030, -0.02], [0, 0.055]], pileBotG);
            const hgStreams = [];
            for (let i = 0; i < 3; i++) {
                const s = new THREE.Line(geo([[0, 0, 0], [0, -0.02, 0]]), sandMat);
                hgInner.add(s);
                s.visible = false;
                hgStreams.push(s);
            }
            regMagic(named(hg, 'hg', '翻转沙漏'), () => { hgFlip = !hgFlip; hgSand = 1; hgRun = 5; });

            /* ---- 12.9c 宝箱 ---- */
            let chestOpen = false, chestP = 0, chestV = 0;
            const chest = new THREE.Group();
            chest.position.set(SFX, 0.805, -2.66);
            scene.add(chest);
            put(box(0.16, 0.1, 0.12), 0, 0.05, 0, 0, 0, 0, chest);
            const chestLid = new THREE.Group();
            chestLid.position.set(0, 0.1, -0.06);
            put(box(0.16, 0.035, 0.12), 0, 0.0175, 0.06, 0, 0, 0, chestLid);
            chest.add(chestLid);
            put(line([[-0.05, 0.101, 0.06], [-0.05, 0.101, -0.06]]), 0, 0, 0, 0, 0, 0, chest);
            put(line([[0.05, 0.101, 0.06], [0.05, 0.101, -0.06]]), 0, 0, 0, 0, 0, 0, chest);
            const chestGem = edge(new THREE.OctahedronGeometry(0.02), 1, new THREE.LineBasicMaterial({ color: 0x2e8b57 }));
            put(chestGem, 0, 0.115, 0, 0, 0, 0, chest);
            chestGem.visible = false;
            regMagic(named(chest, 'chest', '打开 / 关闭宝箱'), () => { chestOpen = !chestOpen; });

            /* ---- 12.9d 旋转星铃 ---- */
            let carOn = false, carP = 0;
            const car = new THREE.Group();
            car.position.set(SFX, 1.975, -3.05);
            scene.add(car);
            put(edge(new THREE.CylinderGeometry(0.075, 0.09, 0.05, 10)), 0, 0.025, 0, 0, 0, 0, car);
            put(edge(new THREE.CylinderGeometry(0.012, 0.012, 0.32, 6)), 0, 0.21, 0, 0, 0, 0, car);
            const carCanopy = new THREE.Group();
            carCanopy.position.y = 0.38;
            car.add(carCanopy);
            put(edge(new THREE.ConeGeometry(0.11, 0.07, 10)), 0, 0.035, 0, 0, 0, 0, carCanopy);
            const carStars = [];
            for (let i = 0; i < 4; i++) {
                const a = i * Math.PI / 2;
                const sx = Math.cos(a) * 0.09, sz = Math.sin(a) * 0.09;
                put(line([[sx, 0, sz], [sx, -0.06, sz]]), 0, 0, 0, 0, 0, 0, carCanopy);
                const st = edge(new THREE.OctahedronGeometry(0.015));
                put(st, sx, -0.072, sz, 0, 0, 0, carCanopy);
                carStars.push(st);
            }
            regMagic(named(car, 'car', '启动玩具车'), () => { carOn = !carOn; });

            /* ---- 12.9e 大魔女坩埚 ---- */
            const CCX = -2.35, CCZ = -0.45;
            const STOVE_TOP = 0.58;
            const CAL_UP = 0.34;
            const cauldronG = new THREE.Group();
            cauldronG.position.set(CCX, 0, CCZ);
            scene.add(cauldronG);
            {
                const BN = 15, BR = 0.62;
                for (let course = 0; course < 4; course++) {
                    const y = 0.075 + course * 0.145;
                    const off = course % 2 ? Math.PI / BN : 0;
                    for (let i = 0; i < BN; i++) {
                        const a = i / BN * Math.PI * 2 + off;
                        let da = Math.abs(a - (-Math.PI / 2));
                        da = Math.min(da, Math.PI * 2 - da);
                        if (da < 0.30) continue;
                        const b = box(0.28, 0.13, 0.17);
                        b.position.set(Math.cos(a) * BR, y, Math.sin(a) * BR);
                        b.rotation.y = -a + Math.PI / 2;
                        cauldronG.add(b);
                    }
                }
                logBetween([-0.30, 0.12, -0.10], [0.30, 0.12, -0.14], 0.05, cauldronG);
                logBetween([-0.26, 0.12, 0.12], [0.28, 0.12, 0.08], 0.05, cauldronG);
                logBetween([-0.28, 0.18, -0.02], [0.30, 0.18, -0.06], 0.045, cauldronG);
                logBetween([0.10, 0.11, -0.30], [0.12, 0.09, -0.78], 0.045, cauldronG);
                const CPROF = [[0.08, 0.40], [0.20, 0.50], [0.34, 0.545], [0.48, 0.555], [0.62, 0.55], [0.74, 0.515], [0.86, 0.455], [0.94, 0.42]];
                const lathePts = [new THREE.Vector2(0.05, 0.08 + CAL_UP)];
                for (const [yy, rr] of CPROF) lathePts.push(new THREE.Vector2(rr, yy + CAL_UP));
                lathePts.push(new THREE.Vector2(0.38, 0.94 + CAL_UP));
                cauldronG.add(new THREE.Mesh(new THREE.LatheGeometry(lathePts, 28), FILL));
                for (const [yy, rr] of CPROF) {
                    const pts = [];
                    for (let i = 0; i <= 28; i++) { const a = i / 28 * Math.PI * 2; pts.push([Math.cos(a) * rr, yy + CAL_UP, Math.sin(a) * rr]); }
                    lloop(pts, cauldronG);
                }
                for (const ang of [0, Math.PI / 2, Math.PI / 4, -Math.PI / 4, Math.PI * 0.75, -Math.PI * 0.75]) {
                    const c = Math.cos(ang), s = Math.sin(ang);
                    put(line(CPROF.map(([yy, rr]) => [c * rr, yy + CAL_UP, s * rr])), 0, 0, 0, 0, 0, 0, cauldronG);
                }
                const rim = edge(new THREE.TorusGeometry(0.42, 0.04, 6, 32));
                rim.rotation.x = Math.PI / 2;
                put(rim, 0, 0.94 + CAL_UP, 0, 0, 0, 0, cauldronG);
                const calLiqMat = new THREE.MeshBasicMaterial({
                    color: 0x4a7d4e, transparent: true, opacity: 0.42, depthWrite: false, side: THREE.DoubleSide
                });
                const calLiq = new THREE.Mesh(new THREE.CircleGeometry(0.37, 28), calLiqMat);
                calLiq.userData.noHit = true;
                put(calLiq, 0, 0.72 + CAL_UP, 0, -Math.PI / 2, 0, 0, cauldronG);
            }
            const calSurfMat = new THREE.LineBasicMaterial({ color: 0x2e5d38 });
            const calSurfGeom = new THREE.BufferGeometry();
            calSurfGeom.setAttribute('position', new THREE.BufferAttribute(new Float32Array(28 * 3), 3));
            const calSurf = makeLineLoop(calSurfGeom, calSurfMat);
            calSurf.frustumCulled = false;
            cauldronG.add(calSurf);
            const stirG = new THREE.Group();
            cauldronG.add(stirG);
            const stickAsm = new THREE.Group();
            stickAsm.position.set(0, 0, 0);
            stirG.add(stickAsm);
            logBetween([0.16, 0.96, 0], [0.30, 1.40, 0], 0.026, stickAsm);
            put(edge(new THREE.SphereGeometry(0.032, 8, 6)), 0.31, 1.44, 0, 0, 0, 0, stickAsm);
            const calFireOutMat = new THREE.LineBasicMaterial({ color: 0x3b6fd6 });
            const calFireMidMat = new THREE.LineBasicMaterial({ color: 0x6fa8ff });
            const calFireInMat = new THREE.LineBasicMaterial({ color: 0xcfe8ff });
            const calWavy = [];
            makeWavyFlame(CCX, CCZ, 0.13, 0.54, 0.21, calFireOutMat, 0.0, 2.6, calWavy);
            makeWavyFlame(CCX + 0.02, CCZ - 0.02, 0.13, 0.38, 0.13, calFireMidMat, 2.3, 3.1, calWavy);
            makeWavyFlame(CCX - 0.02, CCZ + 0.02, 0.13, 0.22, 0.06, calFireInMat, 4.1, 3.6, calWavy);
            makeWavyFlame(CCX - 0.22, CCZ + 0.14, 0.13, 0.34, 0.09, calFireOutMat, 1.2, 3.0, calWavy);
            makeWavyFlame(CCX + 0.23, CCZ - 0.15, 0.13, 0.30, 0.08, calFireOutMat, 3.4, 2.9, calWavy);
            makeWavyFlame(CCX - 0.10, CCZ - 0.40, 0.13, 0.44, 0.11, calFireOutMat, 5.0, 2.8, calWavy);
            makeWavyFlame(CCX + 0.12, CCZ - 0.41, 0.13, 0.40, 0.09, calFireMidMat, 0.8, 3.2, calWavy);
            const calGlowMat = new THREE.MeshBasicMaterial({
                color: 0x6fa8ff, transparent: true, opacity: 0.10, depthWrite: false, side: THREE.DoubleSide
            });
            const calGlow = new THREE.Mesh(new THREE.CircleGeometry(0.80, 28), calGlowMat);
            calGlow.userData.noHit = true;
            put(calGlow, 0, 0.014, 0, -Math.PI / 2, 0, 0, cauldronG);
            const calBubbles = [];
            for (let i = 0; i < 8; i++) {
                const b = edge(new THREE.SphereGeometry(0.026, 6, 5), 1, calSurfMat);
                b.userData.phase = i / 8;
                b.userData.br = 0.05 + Math.random() * 0.26;
                b.userData.ba = Math.random() * 6.28;
                scene.add(b);
                calBubbles.push(b);
            }
            let stirRun = 0, stirAng = 0, bubbleI = 0.3;
            regMagic(named(cauldronG, 'cauldronG', '搅拌魔女坩埚'), () => { stirRun = 4.5; });

            /* ---- 灶台旁：固定木台 ---- */
            const platformG = new THREE.Group();
            platformG.position.set(-1.35, 0, -1.5);
            platformG.rotation.y = 0.4;
            scene.add(platformG);
            put(box(0.72, 0.30, 0.62), 0, 0.15, 0, 0, 0, 0, platformG);
            put(box(0.78, 0.045, 0.68), 0, 0.322, 0, 0, 0, 0, platformG);
            for (const px of [-0.19, 0, 0.19])
                put(line([[px - 0.09, 0.346, -0.335], [px - 0.09, 0.346, 0.335]]), 0, 0, 0, 0, 0, 0, platformG);

            /* ---- 左墙试剂药水架 ---- */
            const reagents = [];
            {
                const SHX = -3.85, SHZ = -0.1;
                for (const sy of [1.42, 1.74])
                    put(box(0.07, 0.035, 1.15), SHX, sy, SHZ);
                for (const sz of [-0.55, -0.1, 0.35])
                    for (const sy of [1.40, 1.72])
                        put(line([[SHX - 0.12, sy - 0.14, sz], [SHX + 0.035, sy, sz]]), 0, 0, 0);
                const reGlassMat = new THREE.MeshBasicMaterial({
                    color: 0xeaf4f0, transparent: true, opacity: 0.22, depthWrite: false, side: THREE.DoubleSide
                });
                const corkMat = LITMAT(0xc9a877);
                function makeReagent(z, baseY, col, r, bh) {
                    const g = new THREE.Group();
                    put(solid(new THREE.CylinderGeometry(r, r * 0.92, bh, 10), reGlassMat), 0, bh / 2, 0, 0, 0, 0, g);
                    const lh = bh * 0.62;
                    const liqMat = new THREE.MeshBasicMaterial({
                        color: col, transparent: true, opacity: 0.8, depthWrite: false, side: THREE.DoubleSide
                    });
                    put(solid(new THREE.CylinderGeometry(r * 0.8, r * 0.75, lh, 10), liqMat), 0, lh / 2 + 0.005, 0, 0, 0, 0, g);
                    const surf = [];
                    for (let k = 0; k <= 14; k++) { const a = k / 14 * Math.PI * 2; surf.push([Math.cos(a) * r * 0.8, lh + 0.006, Math.sin(a) * r * 0.8]); }
                    put(makeLineLoop(geo(surf), new THREE.LineBasicMaterial({ color: col })), 0, 0, 0, 0, 0, 0, g);
                    put(solid(new THREE.CylinderGeometry(r * 0.34, r * 0.82, 0.045, 10), reGlassMat), 0, bh + 0.022, 0, 0, 0, 0, g);
                    put(solid(new THREE.CylinderGeometry(r * 0.34, r * 0.36, 0.05, 10), reGlassMat), 0, bh + 0.069, 0, 0, 0, 0, g);
                    put(solid(new THREE.CylinderGeometry(r * 0.3, r * 0.35, 0.045, 8), corkMat), 0, bh + 0.116, 0, 0, 0, 0, g);
                    g.position.set(SHX + 0.02, baseY, z);
                    g.userData = { run: 0, by: baseY };
                    scene.add(g);
                    reagents.push(g);
                    regMagic(named(g, 'g', '拨动小摆件'), () => { g.userData.run = 1.3; });
                }
                makeReagent(-0.52, 1.4375, 0xc0392b, 0.040, 0.100);
                makeReagent(-0.25, 1.4375, 0x2980b9, 0.045, 0.115);
                makeReagent(0.02, 1.4375, 0x8e44ad, 0.036, 0.090);
                makeReagent(0.28, 1.4375, 0xe67e22, 0.042, 0.100);
                makeReagent(-0.40, 1.7575, 0x27ae60, 0.043, 0.110);
                makeReagent(-0.10, 1.7575, 0xd4ac0d, 0.038, 0.090);
                makeReagent(0.20, 1.7575, 0x16a085, 0.040, 0.100);
            }

            /* ---- 紫色魔法阵 ---- */
            const MC_X = -2.75, MC_Z = -2.15;
            const mcG = new THREE.Group();
            mcG.position.set(MC_X, 0.015, MC_Z);
            scene.add(mcG);
            const mcMat = new THREE.LineBasicMaterial({ color: 0x8a4fd6, transparent: true, opacity: 0.55 });
            const mcLoop = (pts, parent, mat) => { const l = makeLineLoop(geo(pts), mat || mcMat); parent.add(l); return l; };
            const mcBase = new THREE.Group();
            mcG.add(mcBase);
            {
                const ring = (r, seg) => { const p = []; for (let i = 0; i <= seg; i++) { const a = i / seg * Math.PI * 2; p.push([Math.cos(a) * r, 0, Math.sin(a) * r]); } return p; };
                const poly = (r, n, rot) => { const p = []; for (let i = 0; i <= n; i++) { const a = i / n * Math.PI * 2 + rot; p.push([Math.cos(a) * r, 0, Math.sin(a) * r]); } return p; };
                const sc = (cx, cz, r) => { const p = []; for (let i = 0; i <= 10; i++) { const a = i / 10 * Math.PI * 2; p.push([cx + Math.cos(a) * r, 0, cz + Math.sin(a) * r]); } return p; };
                mcLoop(ring(0.72, 48), mcBase);
                mcLoop(ring(0.68, 48), mcBase);
                mcLoop(ring(0.55, 44), mcBase);
                mcLoop(ring(0.36, 40), mcBase);
                mcLoop(ring(0.14, 24), mcBase);
                mcLoop(poly(0.55, 6, 0), mcBase);
                mcLoop(poly(0.50, 3, -Math.PI / 2), mcBase);
                mcLoop(poly(0.50, 3, Math.PI / 2), mcBase);
                for (let i = 0; i < 12; i++) {
                    const a = i / 12 * Math.PI * 2;
                    mcBase.add(new THREE.Line(geo([[Math.cos(a) * 0.14, 0, Math.sin(a) * 0.14], [Math.cos(a) * 0.36, 0, Math.sin(a) * 0.36]]), mcMat));
                }
                for (let i = 0; i < 24; i++) {
                    const a = i / 24 * Math.PI * 2;
                    mcBase.add(new THREE.Line(geo([[Math.cos(a - 0.02) * 0.68, 0, Math.sin(a - 0.02) * 0.68], [Math.cos(a + 0.02) * 0.68, 0, Math.sin(a + 0.02) * 0.68]]), mcMat));
                    mcBase.add(new THREE.Line(geo([[Math.cos(a) * 0.68, 0, Math.sin(a) * 0.68], [Math.cos(a) * 0.72, 0, Math.sin(a) * 0.72]]), mcMat));
                }
                for (let i = 0; i < 6; i++) {
                    const a = i / 6 * Math.PI * 2;
                    mcLoop(sc(Math.cos(a) * 0.62, Math.sin(a) * 0.62, 0.045), mcBase);
                }
            }
            const mcFloats = [];
            {
                const mkMat = c => new THREE.LineBasicMaterial({ color: c, transparent: true, opacity: 0 });
                const ring = (r, seg) => { const p = []; for (let i = 0; i <= seg; i++) { const a = i / seg * Math.PI * 2; p.push([Math.cos(a) * r, 0, Math.sin(a) * r]); } return p; };
                const poly = (r, n, rot) => { const p = []; for (let i = 0; i <= n; i++) { const a = i / n * Math.PI * 2 + rot; p.push([Math.cos(a) * r, 0, Math.sin(a) * r]); } return p; };
                {
                    const g = new THREE.Group(); const m = mkMat(0xd84fd0);
                    mcLoop(ring(0.30, 36), g, m);
                    mcLoop(poly(0.27, 3, -Math.PI / 2), g, m);
                    mcLoop(ring(0.10, 20), g, m);
                    mcFloats.push({ g, m, ty: 0.80, spd: 1.5, ph: 0 });
                }
                {
                    const g = new THREE.Group(); const m = mkMat(0x4f9bd8);
                    mcLoop(poly(0.24, 6, 0), g, m);
                    mcLoop(poly(0.16, 6, Math.PI / 6), g, m);
                    for (let i = 0; i < 6; i++) {
                        const a = i / 6 * Math.PI * 2;
                        g.add(new THREE.Line(geo([[Math.cos(a) * 0.16, 0, Math.sin(a) * 0.16], [Math.cos(a) * 0.24, 0, Math.sin(a) * 0.24]]), m));
                    }
                    mcFloats.push({ g, m, ty: 1.25, spd: -1.1, ph: 1 });
                }
                {
                    const g = new THREE.Group(); const m = mkMat(0xd8a84f);
                    mcLoop(ring(0.26, 32), g, m);
                    mcLoop(ring(0.18, 28), g, m);
                    for (let i = 0; i < 8; i++) {
                        const a = i / 8 * Math.PI * 2;
                        g.add(new THREE.Line(geo([[Math.cos(a) * 0.08, 0, Math.sin(a) * 0.08], [Math.cos(a) * 0.26, 0, Math.sin(a) * 0.26]]), m));
                    }
                    mcFloats.push({ g, m, ty: 1.70, spd: 1.9, ph: 2 });
                }
                {
                    const g = new THREE.Group(); const m = mkMat(0x4fd88a);
                    const star = []; for (let i = 0; i <= 5; i++) { const a = (i * 2 / 5) * Math.PI * 2 - Math.PI / 2; star.push([Math.cos(a) * 0.26, 0, Math.sin(a) * 0.26]); }
                    mcLoop(star, g, m);
                    mcLoop(ring(0.26, 32), g, m);
                    mcLoop(ring(0.10, 20), g, m);
                    mcFloats.push({ g, m, ty: 2.10, spd: -1.6, ph: 3 });
                }
                {
                    const g = new THREE.Group(); const m = mkMat(0x4fd8d8);
                    mcLoop(poly(0.22, 4, 0), g, m);
                    mcLoop(poly(0.22, 4, Math.PI / 4), g, m);
                    mcLoop(ring(0.28, 32), g, m);
                    mcFloats.push({ g, m, ty: 2.45, spd: 1.2, ph: 4 });
                }
                {
                    const g = new THREE.Group(); const m = mkMat(0x9b4fd8);
                    mcLoop(ring(0.34, 36), g, m);
                    mcLoop(poly(0.30, 3, Math.PI / 2), g, m);
                    mcLoop(ring(0.20, 28), g, m);
                    mcFloats.push({ g, m, ty: 0.48, spd: 2.2, ph: 5 });
                }
                for (const f of mcFloats) { f.g.visible = false; mcG.add(f.g); }
            }
            const mcParts = [];
            {
                const cols = [0xd84fd0, 0x4f9bd8, 0xd8a84f, 0x8a4fd6, 0x4fd88a, 0x4fd8d8, 0x9b4fd8];
                for (let i = 0; i < 24; i++) {
                    const m = new THREE.LineBasicMaterial({ color: cols[i % cols.length] });
                    const p = edge(new THREE.OctahedronGeometry(0.016), 1, m);
                    p.visible = false;
                    scene.add(p);
                    mcParts.push({
                        p, a: Math.random() * Math.PI * 2, r: 0.15 + Math.random() * 0.55,
                        ph: Math.random(), spd: 0.6 + Math.random() * 0.8
                    });
                }
            }
            const mcHit = new THREE.Mesh(new THREE.CircleGeometry(0.75, 28), HITMAT);
            mcHit.rotation.x = -Math.PI / 2;
            mcHit.position.y = 0.002;
            mcG.add(mcHit);
            let mcRun = 0;
            regMagic(named(mcG, 'mcG', '启动魔法阵'), () => { if (mcRun <= 0) mcRun = 8.0; });
            mcG.userData.sfx = 'magic';

            /* ---- 12.9f 长餐桌 ---- */
            const DT_X = 1.6, DT_Z = -3.35;
            const DTOP = 0.77;
            put(box(2.6, 0.06, 0.8), DT_X, 0.74, DT_Z);
            put(box(2.72, 0.04, 0.92), DT_X, 0.69, DT_Z);
            for (const [sx, sz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]])
                put(edge(new THREE.CylinderGeometry(0.032, 0.026, 0.68, 6)),
                    DT_X + sx * 1.15, 0.35, DT_Z + sz * 0.32, 0, 0, 0);

            const plates = [];
            function makePlate(x, z, food) {
                const g = new THREE.Group();
                put(edge(new THREE.CylinderGeometry(0.14, 0.115, 0.022, 18)), 0, 0.011, 0, 0, 0, 0, g);
                put(edge(new THREE.TorusGeometry(0.10, 0.005, 6, 26)), 0, 0.022, 0, Math.PI / 2, 0, 0, g);
                if (food === 'fish') {
                    lloop([[0.085, 0.034, 0], [0.07, 0.034, 0.026], [0.03, 0.034, 0.04], [-0.02, 0.034, 0.036],
                    [-0.055, 0.034, 0.012], [-0.055, 0.034, -0.012], [-0.02, 0.034, -0.036],
                    [0.03, 0.034, -0.04], [0.07, 0.034, -0.026]], g);
                    lloop([[-0.05, 0.034, 0], [-0.09, 0.034, 0.032], [-0.078, 0.034, 0], [-0.09, 0.034, -0.032]], g);
                    lloop([[0.012, 0.034, 0.016], [-0.012, 0.034, 0.036], [-0.038, 0.034, 0.010]], g);
                    put(edge(new THREE.CircleGeometry(0.006, 6)), 0.058, 0.037, 0.006, -Math.PI / 2, 0, 0, g);
                    put(line([[0.012, 0.036, -0.028], [0.04, 0.036, -0.004]]), 0, 0, 0, 0, 0, 0, g);
                    put(line([[-0.012, 0.036, -0.026], [0.016, 0.036, -0.002]]), 0, 0, 0, 0, 0, 0, g);
                }
                if (food === 'egg') {
                    const RS = [0.075, 0.088, 0.078, 0.092, 0.070, 0.082, 0.090, 0.076];
                    const w = [];
                    for (let i = 0; i < 8; i++) { const a = i / 8 * Math.PI * 2; w.push([Math.cos(a) * RS[i], 0.030, Math.sin(a) * RS[i]]); }
                    lloop(w, g);
                    put(edge(new THREE.CircleGeometry(0.032, 14)), 0.012, 0.034, 0.006, -Math.PI / 2, 0, 0, g);
                    put(edge(new THREE.CircleGeometry(0.013, 10)), 0.012, 0.036, 0.006, -Math.PI / 2, 0, 0, g);
                }
                if (food === 'pancakes') {
                    for (let i = 0; i < 3; i++)
                        put(edge(new THREE.CylinderGeometry(0.095 - i * 0.008, 0.085 - i * 0.008, 0.02, 16)),
                            0.008 * i, 0.032 + 0.021 * i, 0, 0, 0, 0, g);
                    put(box(0.034, 0.016, 0.026), 0.012, 0.096, 0, 0, 0, 0, g);
                }
                g.position.set(x, DTOP, z);
                scene.add(g);
                g.userData.spinV = 0;
                plates.push(g);
                regMagic(named(g, 'g', '转动餐桌摆件'), () => { g.userData.spinV = 9; });
            }
            makePlate(DT_X - 0.85, DT_Z - 0.12, 'fish');
            makePlate(DT_X + 0.85, DT_Z - 0.12, 'egg');
            makePlate(DT_X + 0.30, DT_Z - 0.32, 'pancakes');

            /* 茶杯（餐桌/暖桌通用） */
            const cups = [];
            function makeCup(x, z, baseY, parent) {
                const by = (baseY === undefined) ? DTOP : baseY;
                const g = new THREE.Group();
                put(edge(new THREE.CylinderGeometry(0.045, 0.038, 0.09, 12)), 0, 0.045, 0, 0, 0, 0, g);
                put(edge(new THREE.TorusGeometry(0.03, 0.008, 6, 12)), 0.052, 0.045, 0, 0, 0, 0, g);
                const steam = new THREE.Group();
                for (const off of [-0.015, 0, 0.015])
                    put(line([[off, 0, 0], [off + 0.012, 0.035, 0.003], [off - 0.01, 0.07, -0.003], [off + 0.008, 0.105, 0.002]]),
                        0, 0, 0, 0, 0, 0, steam);
                steam.position.y = 0.10;
                steam.visible = false;
                g.add(steam);
                g.position.set(x, by, z);
                (parent || scene).add(g);
                g.userData = { run: 0, lift: 0, steam, baseY: by };
                cups.push(g);
                regMagic(named(g, 'g', '拨动小摆件'), () => { g.userData.run = 2.6; });
            }
            makeCup(DT_X - 0.85, DT_Z + 0.20);
            makeCup(DT_X + 0.85, DT_Z + 0.20);
            makeCup(DT_X, DT_Z + 0.20);

            /* ---- 提梁茶壶 ---- */
            const POT_BX = DT_X + 0.42, POT_BZ = DT_Z + 0.02;
            const CUP_T = cups[2];
            const POT_RY = Math.atan2(CUP_T.position.x - POT_BX, CUP_T.position.z - POT_BZ);
            const POT_TILT = 0.65;
            const POT_TIP_FWD = 0.20 * Math.cos(POT_TILT) + 0.175 * Math.sin(POT_TILT);
            const teapotPos = new THREE.Group();
            teapotPos.position.set(POT_BX, DTOP, POT_BZ);
            teapotPos.rotation.y = POT_RY;
            scene.add(teapotPos);
            const teapot = new THREE.Group();
            teapotPos.add(teapot);
            let potHalo, potHaloMat;
            {
                const body = put(edge(new THREE.SphereGeometry(0.105, 14, 11)), 0, 0.10, 0, 0, 0, 0, teapot);
                body.scale.set(1, 0.82, 1);
                put(edge(new THREE.CylinderGeometry(0.07, 0.095, 0.03, 12)), 0, 0.015, 0, 0, 0, 0, teapot);
                put(edge(new THREE.CylinderGeometry(0.055, 0.068, 0.03, 12)), 0, 0.185, 0, 0, 0, 0, teapot);
                put(edge(new THREE.SphereGeometry(0.02, 8, 6)), 0, 0.21, 0, 0, 0, 0, teapot);
                const arcPts = [];
                for (let i = 0; i <= 10; i++) {
                    const a = (20 + i * 14) * D2R;
                    arcPts.push([Math.cos(a) * 0.115, 0.115 + Math.sin(a) * 0.115, 0]);
                }
                for (let i = 0; i < arcPts.length - 1; i++)
                    logBetween(arcPts[i], arcPts[i + 1], 0.011, teapot);
                logBetween([0, 0.07, 0.085], [0, 0.13, 0.145], 0.017, teapot);
                logBetween([0, 0.13, 0.145], [0, 0.175, 0.20], 0.013, teapot);
                potHaloMat = new THREE.MeshBasicMaterial({
                    color: 0xbfe3ff, transparent: true, opacity: 0.12, depthWrite: false
                });
                potHalo = new THREE.Mesh(new THREE.SphereGeometry(0.16, 12, 8), potHaloMat);
                potHalo.userData.noHit = true;
                put(potHalo, 0, 0.10, 0, 0, 0, 0, teapot);
                potHalo.visible = false;
            }
            const potSpoutTip = new THREE.Object3D();
            potSpoutTip.position.set(0, 0.175, 0.20);
            teapot.add(potSpoutTip);
            const potStreamMat = new THREE.LineBasicMaterial({ color: 0x7db8dd });
            const potStreamGeom = new THREE.BufferGeometry();
            potStreamGeom.setAttribute('position', new THREE.BufferAttribute(new Float32Array(10 * 3), 3));
            const potStream = new THREE.Line(potStreamGeom, potStreamMat);
            potStream.frustumCulled = false;
            potStream.visible = false;
            scene.add(potStream);
            const POT_T = 3.6;
            let potRun = 0;
            const _tv = new THREE.Vector3();
            regMagic(named(teapotPos, 'teapotPos', '倒一杯茶'), () => { potRun = POT_T; });

            /* ---- 桌面散放餐具 ---- */
            const tableItems = [];
            function regItem(g) {
                g.userData.run = 0;
                tableItems.push(g);
                regMagic(named(g, 'g', '拨动小摆件'), () => { g.userData.run = 1.4; });
            }
            function baseAt(g, x, z, ry) {
                g.position.set(x, DTOP, z);
                g.rotation.y = ry;
                g.userData.baseY = DTOP;
                g.userData.ry = ry;
            }
            function makeSpoon(x, z, ry) {
                const g = new THREE.Group();
                const handle = edge(new THREE.CylinderGeometry(0.006, 0.0095, 0.22, 6));
                handle.rotation.x = Math.PI / 2;
                put(handle, 0, 0.011, -0.018, 0, 0, 0, g);
                const bowlMesh = new THREE.Mesh(new THREE.SphereGeometry(0.033, 12, 8), FILL);
                bowlMesh.scale.set(0.7, 0.42, 1.2);
                put(bowlMesh, 0, 0.017, 0.082, 0, 0, 0, g);
                const eo = [], ei = [];
                for (let i = 0; i <= 16; i++) {
                    const a = i / 16 * Math.PI * 2;
                    eo.push([Math.cos(a) * 0.023, 0.027, 0.082 + Math.sin(a) * 0.040]);
                    ei.push([Math.cos(a) * 0.014, 0.029, 0.082 + Math.sin(a) * 0.026]);
                }
                lloop(eo, g);
                lloop(ei, g);
                baseAt(g, x, z, ry);
                scene.add(g);
                regItem(g);
            }
            makeSpoon(DT_X - 0.50, DT_Z + 0.06, 0.9);
            makeSpoon(DT_X + 0.58, DT_Z + 0.14, -0.8);
            function makeChopsticks(x, z, ry) {
                const g = new THREE.Group();
                logBetween([-0.008, 0.008, -0.115], [-0.008, 0.014, 0.115], 0.006, g);
                logBetween([0.008, 0.008, -0.115], [0.010, 0.014, 0.115], 0.006, g);
                baseAt(g, x, z, ry);
                scene.add(g);
                regItem(g);
            }
            makeChopsticks(DT_X - 1.02, DT_Z + 0.06, 2.0);
            makeChopsticks(DT_X + 1.02, DT_Z + 0.04, 1.1);
            function makeBowlStack(x, z) {
                const g = new THREE.Group();
                const BP = [[0.045, 0], [0.055, 0.018], [0.062, 0.03], [0.085, 0.042],
                [0.108, 0.068], [0.122, 0.096], [0.128, 0.112], [0.112, 0.112]];
                const lathePts = BP.map(p => new THREE.Vector2(p[0], p[1]));
                for (let i = 0; i < 3; i++) {
                    const b = new THREE.Group();
                    b.position.y = i * 0.062;
                    b.rotation.y = i * 0.4;
                    put(new THREE.Mesh(new THREE.LatheGeometry(lathePts, 18), FILL), 0, 0, 0, 0, 0, 0, b);
                    for (const [ry, rr] of [[0, 0.045], [0.068, 0.108], [0.112, 0.128], [0.112, 0.112]]) {
                        const pts = [];
                        for (let k = 0; k <= 18; k++) { const a = k / 18 * Math.PI * 2; pts.push([Math.cos(a) * rr, ry, Math.sin(a) * rr]); }
                        lloop(pts, b);
                    }
                    for (const ang of [0, 2.1, 4.2]) {
                        const c = Math.cos(ang), s = Math.sin(ang);
                        put(line(BP.map(([px, py]) => [c * px, py, s * px])), 0, 0, 0, 0, 0, 0, b);
                    }
                    g.add(b);
                }
                baseAt(g, x, z, 0.1);
                scene.add(g);
                regItem(g);
            }
            makeBowlStack(DT_X - 0.32, DT_Z - 0.28);

            const chairs = [];
            function makeChair(x, z, ry, ax, az) {
                const g = new THREE.Group();
                put(box(0.42, 0.05, 0.42), 0, 0.45, 0, 0, 0, 0, g);
                put(box(0.42, 0.52, 0.05), 0, 0.73, -0.185, 0, 0, 0, g);
                put(box(0.36, 0.04, 0.03), 0, 0.90, -0.185, 0, 0, 0, g);
                put(box(0.36, 0.04, 0.03), 0, 0.62, -0.185, 0, 0, 0, g);
                for (const [sx, sz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]])
                    put(edge(new THREE.CylinderGeometry(0.022, 0.018, 0.44, 6)), sx * 0.17, 0.22, sz * 0.17, 0, 0, 0, g);
                g.position.set(x, 0, z);
                g.rotation.y = ry;
                g.userData = { bx: x, bz: z, ax, az, cur: 0, vel: 0, open: false };
                scene.add(g);
                chairs.push(g);
                regMagic(named(g, 'g', '拉出 / 推回座椅'), () => { g.userData.open = !g.userData.open; });
            }
            makeChair(DT_X - 0.85, DT_Z + 0.85, Math.PI, 0, 1);
            makeChair(DT_X, DT_Z + 0.85, Math.PI, 0, 1);
            makeChair(DT_X + 0.85, DT_Z + 0.85, Math.PI, 0, 1);
            makeChair(DT_X - 1.42, DT_Z, Math.PI / 2, -1, 0);
            makeChair(DT_X + 1.42, DT_Z, -Math.PI / 2, 1, 0);

            /* ---- 12.10 魔法扫帚 ---- */
            let broomHover = false, broomP = 0;
            const BROOM_REST = { x: -3.3, y: 0.105, z: 3.35, rz: 0.33 };
            const BROOM_FLY = { x: -2.7, y: 0.95, z: 2.65, rz: 0.05 };
            const broomG = new THREE.Group();
            broomG.position.set(BROOM_REST.x, BROOM_REST.y, BROOM_REST.z);
            broomG.rotation.z = BROOM_REST.rz;
            scene.add(broomG);
            {
                put(edge(new THREE.CylinderGeometry(0.022, 0.026, 1.45, 8)), 0, 0.865, 0, 0, 0, 0, broomG);
                put(edge(new THREE.SphereGeometry(0.026, 8, 6)), 0, 1.59, 0, 0, 0, 0, broomG);
                put(line([[-0.026, 1.25, 0], [0.026, 1.25, 0]]), 0, 0, 0, 0, 0, 0, broomG);
                put(line([[-0.026, 0.95, 0], [0.026, 0.95, 0]]), 0, 0, 0, 0, 0, 0, broomG);

                const SEGS = [
                    [0.140, 0.026],
                    [0.090, 0.048],
                    [0.045, 0.072],
                    [0.000, 0.092],
                    [-0.055, 0.104],
                    [-0.100, 0.112]
                ];
                const ringAt = (y, r, seg) => {
                    const pts = [];
                    for (let i = 0; i <= seg; i++) { const a = i / seg * Math.PI * 2; pts.push([Math.cos(a) * r, y, Math.sin(a) * r]); }
                    put(line(pts), 0, 0, 0, 0, 0, 0, broomG);
                };
                for (const [yy, rr] of SEGS) ringAt(yy, rr, yy === 0.140 ? 10 : 14);
                for (let i = 0; i < 16; i++) {
                    const a = i / 16 * Math.PI * 2;
                    const pts = SEGS.map(([yy, rr]) => [Math.cos(a) * rr, yy, Math.sin(a) * rr]);
                    put(line(pts), 0, 0, 0, 0, 0, 0, broomG);
                }
                put(line([[-0.038, 0.09, 0], [0.050, 0.045, 0]]), 0, 0, 0, 0, 0, 0, broomG);
                put(line([[0.038, 0.09, 0], [-0.050, 0.045, 0]]), 0, 0, 0, 0, 0, 0, broomG);
                put(line([[0, 0.09, -0.038], [0, 0.045, 0.050]]), 0, 0, 0, 0, 0, 0, broomG);
                put(line([[0, 0.09, 0.038], [0, 0.045, -0.050]]), 0, 0, 0, 0, 0, 0, broomG);
            }
            const broomGlow = new THREE.Group();
            broomGlow.visible = false;
            {
                const gp = [], gp2 = [];
                for (let i = 0; i <= 30; i++) {
                    const a = i / 30 * Math.PI * 2;
                    gp.push([Math.cos(a) * 0.24, 0, Math.sin(a) * 0.24]);
                    const r2 = 0.24 + Math.sin(a * 4) * 0.02;
                    gp2.push([Math.cos(a) * r2, 0.012, Math.sin(a) * r2]);
                }
                put(line(gp), 0, 0, 0, 0, 0, 0, broomGlow);
                put(line(gp2), 0, 0, 0, 0, 0, 0, broomGlow);
            }
            broomG.add(broomGlow);
            regMagic(named(broomG, 'broomG', '让扫帚悬浮'), () => { broomHover = !broomHover; });

            /* ---- 12.11 水晶球占卜台【门侧前右墙角】 ---- */
            const CBX = 3.05, CBZ = 3.25;
            const orbStandG = new THREE.Group();
            orbStandG.position.set(CBX, 0, CBZ);
            scene.add(orbStandG);
            for (let i = 0; i < 3; i++) {
                const a = i * Math.PI * 2 / 3 + 0.5;
                logBetween([Math.cos(a) * 0.15, 0.62, Math.sin(a) * 0.15],
                    [Math.cos(a) * 0.26, 0.02, Math.sin(a) * 0.26], 0.028, orbStandG);
            }
            put(edge(new THREE.TorusGeometry(0.17, 0.02, 6, 20)), 0, 0.40, 0, Math.PI / 2, 0, 0, orbStandG);
            put(edge(new THREE.CylinderGeometry(0.13, 0.17, 0.06, 12)), 0, 0.62, 0, 0, 0, 0, orbStandG);
            {
                const cbGlassMat = new THREE.MeshBasicMaterial({ color: 0xdceef5, transparent: true, opacity: 0.20, depthWrite: false });
                const cbLineMat = new THREE.LineBasicMaterial({ color: 0x8ab8c8 });
                const cbSphere = new THREE.Group();
                cbSphere.add(new THREE.Mesh(new THREE.SphereGeometry(0.24, 16, 12), cbGlassMat));
                cbSphere.add(new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.SphereGeometry(0.24, 12, 8)), cbLineMat));
                const hc = [];
                for (let i = 0; i <= 24; i++) { const a = i / 24 * Math.PI * 2; hc.push([Math.cos(a) * 0.24, 0, Math.sin(a) * 0.24]); }
                cbSphere.add(makeLineLoop(geo(hc), cbLineMat));
                put(cbSphere, 0, 0.90, 0, 0, 0, 0, orbStandG);
            }
            const cbInner = new THREE.Group();
            cbInner.position.set(0, 0.90, 0);
            orbStandG.add(cbInner);
            const cbMistMat = new THREE.LineBasicMaterial({ color: 0x9b6fd8, transparent: true, opacity: 0.5 });
            const cbMists = [];
            for (let i = 0; i < 3; i++) {
                const pts = [];
                const r = 0.08 + i * 0.045;
                for (let k = 0; k <= 24; k++) {
                    const a = k / 24 * Math.PI * 2;
                    pts.push([Math.cos(a) * r, Math.sin(a * 2 + i) * 0.05, Math.sin(a) * r]);
                }
                const l = new THREE.Line(geo(pts), cbMistMat);
                cbInner.add(l);
                cbMists.push({ l, ph: i });
            }
            const cbStars = [];
            for (let i = 0; i < 5; i++) {
                const st = solid(new THREE.OctahedronGeometry(0.014),
                    new THREE.MeshBasicMaterial({ color: 0xcab4f0 }));
                st.position.set((i - 2) * 0.075, (i % 2 ? 0.07 : -0.05), (Math.random() - 0.5) * 0.1);
                cbInner.add(st);
                cbStars.push(st);
            }
            const cbGlowMat = new THREE.MeshBasicMaterial({ color: 0xb49bf0, transparent: true, opacity: 0, depthWrite: false });
            const cbGlow = new THREE.Mesh(new THREE.SphereGeometry(0.30, 12, 8), cbGlowMat);
            cbGlow.userData.noHit = true;
            put(cbGlow, 0, 0.90, 0, 0, 0, 0, orbStandG);
            const cbHit = new THREE.Mesh(new THREE.SphereGeometry(0.27, 8, 6), HITMAT);
            put(cbHit, 0, 0.90, 0, 0, 0, 0, orbStandG);
            let cbRun = 0;
            regMagic(named(orbStandG, 'orbStandG', '唤醒水晶球'), () => { cbRun = 5.0; });
            orbStandG.userData.sfx = 'magic';

            /* ---- 月光魔法盆栽【门侧前右墙角】 ---- */
            const PLX = 3.55, PLZ = 2.45;
            const plantG = new THREE.Group();
            plantG.position.set(PLX, 0, PLZ);
            scene.add(plantG);
            const potMat = LITMAT(0xa9744f);
            put(solid(new THREE.CylinderGeometry(0.14, 0.10, 0.20, 10), potMat), 0, 0.10, 0, 0, 0, 0, plantG);
            put(solid(new THREE.CylinderGeometry(0.155, 0.155, 0.03, 10), potMat), 0, 0.215, 0, 0, 0, 0, plantG);
            put(solid(new THREE.CylinderGeometry(0.125, 0.125, 0.02, 10),
                LITMAT(0x5a4632)), 0, 0.228, 0, 0, 0, 0, plantG);
            const plantStems = [], plantBerries = [];
            for (let i = 0; i < 5; i++) {
                const a = i * Math.PI * 2 / 5 + 0.4;
                const tipX = Math.cos(a) * 0.17, tipZ = Math.sin(a) * 0.17;
                const stem = new THREE.Group();
                stem.position.set(0, 0.23, 0);
                put(line([[0, 0, 0], [tipX * 0.35, 0.13, tipZ * 0.35], [tipX * 0.8, 0.25, tipZ * 0.8], [tipX, 0.35, tipZ]]), 0, 0, 0, 0, 0, 0, stem);
                const lp = [];
                for (let k = 0; k <= 12; k++) { const t = k / 12 * Math.PI * 2; lp.push([Math.cos(t) * 0.045, Math.sin(t) * 0.035, 0]); }
                put(makeLineLoop(geo(lp), MAT), tipX * 0.45, 0.16, tipZ * 0.45, 0, a, 0, stem);
                const bm = new THREE.MeshBasicMaterial({
                    color: i % 2 ? 0x9b6fd8 : 0x4fb0d8, transparent: true, opacity: 0.85
                });
                const berry = solid(new THREE.SphereGeometry(0.026, 8, 6), bm);
                put(berry, tipX, 0.37, tipZ, 0, 0, 0, stem);
                plantG.add(stem);
                plantStems.push({ stem, ph: i * 1.3 });
                plantBerries.push({ obj: berry, m: bm, ph: i });
            }
            let plantRun = 0;
            regMagic(named(plantG, 'plantG', '唤醒月光盆栽'), () => { plantRun = 4.0; });

            /* ---- 12.11b 滑轮置物台【魔法餐桌另一侧】：可滑动 + 墨水瓶羽毛笔 + 纸堆 ---- */
            const CART_P0 = { x: 2.85, z: 2.2 };   // 魔法餐桌右侧边
            const CART_DIR = { x: 0, z: -1 };      // 【调整】朝被炉方向（-z，向屋内）滑出，不再撞花盆
            const CART_DIST = 0.55;
            let cartOut = false, cartP = 0, cartPrevP = 0;
            const cartG = new THREE.Group();
            cartG.position.set(CART_P0.x, 0, CART_P0.z);
            cartG.rotation.y = Math.atan2(CART_DIR.x, CART_DIR.z);
            scene.add(cartG);

            const cartWheels = [];
            const cartBody = new THREE.Group();
            cartG.add(cartBody);
            {
                const woodMat = LITMAT(0x9c7a58, { side: THREE.DoubleSide });
                const darkMat = LITMAT(0x6b543f, { side: THREE.DoubleSide });
                for (const [sx, sz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
                    const wh = new THREE.Group();
                    wh.rotation.z = Math.PI / 2;
                    put(edge(new THREE.CylinderGeometry(0.034, 0.034, 0.024, 10)), 0, 0, 0, 0, 0, 0, wh);
                    put(edge(new THREE.CylinderGeometry(0.011, 0.011, 0.028, 6)), 0, 0, 0, 0, 0, 0, wh);
                    wh.position.set(sx * 0.15, 0.034, sz * 0.10);
                    cartG.add(wh);
                    cartWheels.push(wh);
                }
                for (const [sx, sz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]])
                    put(edge(new THREE.CylinderGeometry(0.011, 0.011, 0.46, 6)),
                        sx * 0.155, 0.26, sz * 0.115, 0, 0, 0, cartBody);
                put(solid(new THREE.BoxGeometry(0.40, 0.024, 0.30), woodMat), 0, 0.185, 0, 0, 0, 0, cartBody);
                put(solid(new THREE.BoxGeometry(0.40, 0.024, 0.30), woodMat), 0, 0.47, 0, 0, 0, 0, cartBody);
                put(solid(new THREE.BoxGeometry(0.40, 0.05, 0.012), darkMat), 0, 0.21, -0.145, 0, 0, 0, cartBody);
                put(solid(new THREE.BoxGeometry(0.40, 0.05, 0.012), darkMat), 0, 0.495, -0.145, 0, 0, 0, cartBody);
                logBetween([-0.14, 0.48, 0.14], [-0.14, 0.78, 0.14], 0.011, cartBody);
                logBetween([0.14, 0.48, 0.14], [0.14, 0.78, 0.14], 0.011, cartBody);
                logBetween([-0.14, 0.78, 0.14], [0.14, 0.78, 0.14], 0.011, cartBody);
            }

            /* —— 墨水瓶（上层）—— */
            const inkG = new THREE.Group();
            inkG.position.set(-0.10, 0.482, 0.02);
            cartG.add(inkG);
            {
                const glassMat = new THREE.MeshBasicMaterial({ color: 0x2a3a6e, transparent: true, opacity: 0.8, side: THREE.DoubleSide });
                const inkMat = LITMAT(0x1a2a5e);
                put(solid(new THREE.CylinderGeometry(0.036, 0.042, 0.075, 10), glassMat), 0, 0.0375, 0, 0, 0, 0, inkG);
                put(solid(new THREE.CylinderGeometry(0.02, 0.028, 0.024, 8), glassMat), 0, 0.086, 0, 0, 0, 0, inkG);
                put(solid(new THREE.CylinderGeometry(0.031, 0.031, 0.052, 10), inkMat), 0, 0.030, 0, 0, 0, 0, inkG);
            }

            /* —— 羽毛笔（插在墨水瓶里）—— */
            const quillG = new THREE.Group();
            cartG.add(quillG);
            const QUILL_REST = { pos: [-0.10, 0.505, 0.02], rotX: -0.15, rotZ: 0.30 };
            {
                const featherMat = LITMAT(0xf4f0e6, { side: THREE.DoubleSide });
                put(solid(new THREE.CylinderGeometry(0.0035, 0.0035, 0.15, 6),
                    LITMAT(0xd9c9a8)), 0, 0.085, 0, 0, 0, 0, quillG);
                put(solid(new THREE.ConeGeometry(0.0035, 0.03, 6),
                    LITMAT(0x4a3b28)), 0, 0.005, 0, 0, 0, Math.PI, quillG);
                const f = new THREE.Mesh(new THREE.SphereGeometry(0.05, 10, 8), featherMat);
                f.scale.set(0.32, 1.5, 0.55);
                f.position.set(0.012, 0.155, 0);
                f.rotation.z = -0.18;
                quillG.add(f);
                put(line([[0, 0.09, 0], [0.006, 0.22, 0]]), 0, 0, 0, 0, 0, 0, quillG);
                for (let k = 0; k < 5; k++) {
                    const yy = 0.11 + k * 0.024;
                    put(line([[0.002, yy, 0], [0.028 - k * 0.002, yy + 0.014, 0]]), 0, 0, 0, 0, 0, 0, quillG);
                    put(line([[0.002, yy, 0], [-0.016 + k * 0.001, yy + 0.012, 0]]), 0, 0, 0, 0, 0, 0, quillG);
                }
            }
            quillG.position.set(QUILL_REST.pos[0], QUILL_REST.pos[1], QUILL_REST.pos[2]);
            quillG.rotation.set(QUILL_REST.rotX, 0, QUILL_REST.rotZ);

            /* —— 发光魔法符号（Sprite 池：花体/哥特数学字母 + 柔光，无描边）—— */
            const GLYPH_CHARS = ['𝔑', '𝔎', '𝓇', '𝔓', '𝒻', '𝓀', '𝔖', '𝓌'];
            const GLYPH_COLORS = ['#d84fd0', '#4f9bd8', '#d8a84f', '#e05555', '#4fd8b0', '#f0e04f', '#9b6fd8', '#e084f0'];
            const magicGlyphs = [];
            for (let i = 0; i < 8; i++) {
                const cv = document.createElement('canvas');
                cv.width = cv.height = 128;
                const cx = cv.getContext('2d');
                cx.font = 'bold 84px "STIX Two Math", "Cambria Math", serif';
                cx.textAlign = 'center';
                cx.textBaseline = 'middle';
                cx.shadowColor = GLYPH_COLORS[i];
                cx.shadowBlur = 12;
                cx.fillStyle = GLYPH_COLORS[i];
                cx.fillText(GLYPH_CHARS[i], 64, 68);
                cx.fillText(GLYPH_CHARS[i], 64, 68);
                const tex = new THREE.CanvasTexture(cv);
                const mat = new THREE.SpriteMaterial({
                    map: tex, transparent: true, opacity: 0, depthWrite: false
                });
                const sp = new THREE.Sprite(mat);
                sp.scale.setScalar(0.001);
                sp.visible = false;
                scene.add(sp);
                magicGlyphs.push({ sp, mat, active: false, age: 0, life: 2.4, base: new THREE.Vector3() });
            }

            /* 书写路径（世界坐标）：餐桌上方空中（右侧） */
            const QW_A = new THREE.Vector3(2.75, 1.30, 1.75);
            const QW_B = new THREE.Vector3(1.65, 1.55, 1.05);
            for (let i = 0; i < 8; i++) {
                magicGlyphs[i].base.lerpVectors(QW_A, QW_B, (i + 0.5) / 8);
                magicGlyphs[i].base.y += Math.sin(i * 2.2) * 0.05;
            }

            let quillRun = 0;
            const QUILL_T = 7.0;
            function startQuill() {
                if (quillRun <= 0.4) {
                    quillRun = QUILL_T;
                    for (const g of magicGlyphs) { g.active = false; g.sp.visible = false; g.mat.opacity = 0; }
                }
            }

            /* —— 纸堆（下层）—— */
            const paperG = new THREE.Group();
            cartG.add(paperG);
            const papers = [];
            for (let i = 0; i < 8; i++) {
                const pg = new THREE.Group();
                put(solid(new THREE.BoxGeometry(0.13, 0.0022, 0.18), FILL), 0, 0, 0, 0, 0, 0, pg);
                for (const ly of [-0.03, 0, 0.03])
                    put(line([[-0.045, 0.0025, ly], [0.045, 0.0025, ly]]), 0, 0, 0, 0, 0, 0, pg);
                const ry0 = (Math.random() - 0.5) * 0.3;
                pg.position.set(0.08 + (i % 3) * 0.003, 0.198 + i * 0.0028, -0.02 + (Math.random() - 0.5) * 0.012);
                pg.rotation.y = ry0;
                paperG.add(pg);
                papers.push({ g: pg, home: pg.position.clone(), ry0, a0: 1.0 + i * 0.8, r: 2.1 + (i % 3) * 0.28 });
            }
            let paperRun = 0;
            const PAPER_T = 8.5;
            const _cw = new THREE.Vector3();

            regMagic(named(cartBody, 'cartBody', '拉出 / 推回小推车'), () => { cartOut = !cartOut; });
            regMagic(named(inkG, 'inkG', '让羽毛笔写字'), () => { startQuill(); });
            regMagic(named(quillG, 'quillG', '让羽毛笔写字'), () => { startQuill(); });
            regMagic(named(paperG, 'paperG', '唤起纸张'), () => { if (paperRun <= 0) paperRun = PAPER_T; });

            /* ---- 12.12 塔罗牌牌堆 ---- */
            const tarotG = new THREE.Group();
            tarotG.position.set(-0.75, 0, -2.8);
            scene.add(tarotG);
            {
                for (let i = 0; i < 3; i++) {
                    const a = i * Math.PI * 2 / 3 + 0.9;
                    logBetween([Math.cos(a) * 0.10, 0.44, Math.sin(a) * 0.10],
                        [Math.cos(a) * 0.17, 0.02, Math.sin(a) * 0.17], 0.024, tarotG);
                }
                put(edge(new THREE.CylinderGeometry(0.24, 0.20, 0.035, 14)), 0, 0.46, 0, 0, 0, 0, tarotG);
            }
            const tarotCards = [];
            let tarotState = 'stacked', tarotT = 0;
            const TAROT_N = 9;
            for (let i = 0; i < TAROT_N; i++) {
                const c = new THREE.Group();
                put(box(0.15, 0.005, 0.23), 0, 0, 0, 0, 0, 0, c);
                put(edge(new THREE.TorusGeometry(0.034, 0.004, 4, 18)), 0, 0.004, 0, Math.PI / 2, 0, 0, c);
                put(edge(new THREE.OctahedronGeometry(0.011)), 0, 0.0055, 0, 0, 0, 0, c);
                for (const s of [-1, 1])
                    put(line([[s * 0.052, 0.004, -0.075], [s * 0.052, 0.004, 0.075]]), 0, 0, 0, 0, 0, 0, c);
                put(line([[-0.055, 0.004, -0.095], [0.055, 0.004, -0.095]]), 0, 0, 0, 0, 0, 0, c);
                put(line([[-0.055, 0.004, 0.095], [0.055, 0.004, 0.095]]), 0, 0, 0, 0, 0, 0, c);
                const sy = 0.482 + i * 0.0065;
                const sry = (i % 2 ? 1 : -1) * (0.08 + i * 0.045);
                c.userData = {
                    sx: (Math.random() - 0.5) * 0.01, sy, sz: (Math.random() - 0.5) * 0.01, sry,
                    fa: i * (Math.PI * 2 * 1.05 / TAROT_N),
                    fr: 0.15 + i * 0.022,
                    fy: 1.05 + i * 0.14,
                    px: 0, py: 0, pz: 0, prx: 0, pry: 0, prz: 0
                };
                c.position.set(c.userData.sx, sy, c.userData.sz);
                c.rotation.y = sry;
                tarotG.add(c);
                tarotCards.push(c);
            }
            function tarotPose(u, i, t) {
                return {
                    x: Math.cos(u.fa) * u.fr,
                    y: u.fy + Math.sin(t * 1.6 + i * 0.9) * 0.03,
                    z: Math.sin(u.fa) * u.fr,
                    ry: u.fa + Math.PI / 2 + Math.sin(t * 0.8 + i * 0.7) * 0.25,
                    rx: -0.30 + Math.sin(t * 0.6 + i) * 0.08,
                    rz: Math.sin(t * 0.7 + i * 1.3) * 0.10
                };
            }
            regMagic(named(tarotG, 'tarotG', '展开塔罗牌'), () => {
                if (tarotState === 'stacked') { tarotState = 'flying'; tarotT = 0; }
                else if (tarotState === 'floating') {
                    for (const c of tarotCards) {
                        const u = c.userData;
                        u.px = c.position.x; u.py = c.position.y; u.pz = c.position.z;
                        u.prx = c.rotation.x; u.pry = c.rotation.y; u.prz = c.rotation.z;
                    }
                    tarotState = 'returning'; tarotT = 0;
                }
            });

            /* ---- 12.13 暖桌（八角桌板 + 等腰梯形垂帘 + 四角倒三角填补）+ 收音机 + 果盆橘子 + 方坐垫 ---- */
            let kotatsuOn = true;
            let kotGlowMat = null;
            let radioNoteRun = 0;
            const KOT_X = 2.55, KOT_Z = -0.5, KTOP = 0.4475;
            const kotatsuG = new THREE.Group();
            kotatsuG.position.set(KOT_X, 0, KOT_Z);
            kotatsuG.rotation.y = 0.22;
            scene.add(kotatsuG);

            const kotBody = new THREE.Group();
            kotatsuG.add(kotBody);
            {
                const tilt = 0.16;
                const C = 0.595;
                const topY = 0.405;
                const Lc = 0.38;
                const bz = C + Lc * Math.sin(tilt);
                const wt = 0.87;
                const wb = 2 * bz;

                const topShape = new THREE.Shape();
                topShape.moveTo(-C, -(C - 0.165));
                topShape.lineTo(-(C - 0.165), -C);
                topShape.lineTo((C - 0.165), -C);
                topShape.lineTo(C, -(C - 0.165));
                topShape.lineTo(C, (C - 0.165));
                topShape.lineTo((C - 0.165), C);
                topShape.lineTo(-(C - 0.165), C);
                topShape.lineTo(-C, (C - 0.165));
                topShape.closePath();
                const topGeo = new THREE.ExtrudeGeometry(topShape, { depth: 0.055, bevelEnabled: false });
                topGeo.rotateX(-Math.PI / 2);
                put(edge(topGeo), 0, KTOP - 0.055, 0, 0, 0, 0, kotBody);

                for (const [sx, sz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]])
                    put(box(0.07, 0.40, 0.07), sx * 0.42, 0.20, sz * 0.42, 0, 0, 0, kotBody);

                const quiltMat = LITMAT(0xc4a484, { side: THREE.DoubleSide });
                const trapShape = new THREE.Shape();
                trapShape.moveTo(-wt / 2, 0);
                trapShape.lineTo(wt / 2, 0);
                trapShape.lineTo(wb / 2, -Lc);
                trapShape.lineTo(-wb / 2, -Lc);
                trapShape.closePath();
                const trapGeo = new THREE.ExtrudeGeometry(trapShape, { depth: 0.03, bevelEnabled: false });
                function makeCurtain() {
                    const g = solid(trapGeo, quiltMat);
                    for (const s of [-0.22, 0.22])
                        put(line([[s, -0.035, 0.034], [s, -Lc + 0.05, 0.034]]), 0, 0, 0, 0, 0, 0, g);
                    const hem = [];
                    for (let i = 0; i <= 24; i++) {
                        const t2 = i / 24;
                        hem.push([-wb / 2 + t2 * wb, -Lc + Math.sin(t2 * Math.PI * 5) * 0.012, 0.034]);
                    }
                    put(line(hem), 0, 0, 0, 0, 0, 0, g);
                    return g;
                }
                for (const ry of [0, Math.PI, Math.PI / 2, -Math.PI / 2]) {
                    const w = new THREE.Group();
                    w.rotation.y = ry;
                    kotBody.add(w);
                    put(makeCurtain(), 0, topY, C, -tilt, 0, 0, w);
                }

                const yBot = topY - Lc * Math.cos(tilt);
                for (const [sx, sz] of [[1, 1], [1, -1], [-1, 1], [-1, -1]]) {
                    const P1 = [sx * (wt / 2), topY, sz * C];
                    const P2 = [sx * C, topY, sz * (wt / 2)];
                    const P3 = [sx * bz, yBot, sz * bz];
                    const triGeo = new THREE.BufferGeometry();
                    triGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array([
                        P1[0], P1[1], P1[2],
                        P2[0], P2[1], P2[2],
                        P3[0], P3[1], P3[2]
                    ]), 3));
                    triGeo.computeVertexNormals();
                    kotBody.add(solid(triGeo, quiltMat));
                }

                kotGlowMat = new THREE.MeshBasicMaterial({
                    color: 0xffab5e, transparent: true, opacity: 0.10, depthWrite: false, side: THREE.DoubleSide
                });
                const kotGlow = new THREE.Mesh(new THREE.CircleGeometry(0.52, 24), kotGlowMat);
                kotGlow.userData.noHit = true;
                put(kotGlow, 0, 0.015, 0, -Math.PI / 2, 0, 0, kotBody);
            }
            regMagic(named(kotBody, 'kotBody', '开启 / 关闭暖桌'), () => { kotatsuOn = !kotatsuOn; });

            /* —— 收音机（点击播放音符）—— */
            const radioG = new THREE.Group();
            radioG.position.set(-0.34, KTOP, 0.30);
            radioG.rotation.y = -0.45;
            kotatsuG.add(radioG);
            {
                const woodMat = LITMAT(0x8f6b4e, { side: THREE.DoubleSide });
                put(solid(new THREE.BoxGeometry(0.20, 0.115, 0.10), woodMat), 0, 0.0575, 0, 0, 0, 0, radioG);
                for (let i = 0; i < 4; i++)
                    put(line([[-0.075, 0.032 + i * 0.018, 0.052], [-0.005, 0.032 + i * 0.018, 0.052]]), 0, 0, 0, 0, 0, 0, radioG);
                put(line([[-0.078, 0.026, 0.052], [-0.078, 0.092, 0.052]]), 0, 0, 0, 0, 0, 0, radioG);
                put(line([[-0.002, 0.026, 0.052], [-0.002, 0.092, 0.052]]), 0, 0, 0, 0, 0, 0, radioG);
                put(edge(new THREE.CylinderGeometry(0.014, 0.014, 0.012, 8)),
                    0.035, 0.080, 0.052, Math.PI / 2, 0, 0, radioG);
                put(edge(new THREE.CylinderGeometry(0.011, 0.011, 0.012, 8)),
                    0.070, 0.080, 0.052, Math.PI / 2, 0, 0, radioG);
                logBetween([0.085, 0.11, 0], [0.150, 0.235, -0.01], 0.005, radioG);
                const noteSrc = new THREE.Object3D();
                noteSrc.position.set(0.150, 0.245, -0.01);
                radioG.add(noteSrc);
                radioG.userData.noteSrc = noteSrc;
            }
            const noteMat = new THREE.LineBasicMaterial({ color: 0x6b4ea8, transparent: true, opacity: 0 });
            const radioNotes = [];
            for (let i = 0; i < 4; i++) {
                const g = new THREE.Group();
                const head = [];
                for (let k = 0; k <= 12; k++) { const a = k / 12 * Math.PI * 2; head.push([Math.cos(a) * 0.013, Math.sin(a) * 0.009, 0]); }
                g.add(makeLineLoop(geo(head), noteMat));
                g.add(new THREE.Line(geo([[0.011, 0.007, 0], [0.011, 0.052, 0]]), noteMat));
                g.add(new THREE.Line(geo([[0.011, 0.052, 0], [0.024, 0.044, 0]]), noteMat));
                g.visible = false;
                scene.add(g);
                radioNotes.push({ g, ph: i / 4 });
            }
            regMagic(named(radioG, 'radioG', '启动魔法收音机'), () => { radioNoteRun = 3.2; });

            /* —— 果盆 + 橘子 6 颗 —— */
            const FB_X = -0.24, FB_Z = 0.10;
            {
                const BP = [[0.055, 0], [0.07, 0.018], [0.10, 0.038], [0.14, 0.058], [0.165, 0.078], [0.155, 0.082]];
                put(new THREE.Mesh(new THREE.LatheGeometry(BP.map(p => new THREE.Vector2(p[0], p[1])), 18), FILL),
                    FB_X, KTOP, FB_Z, 0, 0, 0, kotatsuG);
                for (const [ry, rr] of [[0.038, 0.10], [0.078, 0.165], [0.082, 0.155]]) {
                    const pts = [];
                    for (let k = 0; k <= 18; k++) { const a = k / 18 * Math.PI * 2; pts.push([FB_X + Math.cos(a) * rr, KTOP + ry, FB_Z + Math.sin(a) * rr]); }
                    lloop(pts, kotatsuG);
                }
                for (const ang of [0, 2.1, 4.2]) {
                    const c = Math.cos(ang), s = Math.sin(ang);
                    put(line(BP.map(([px, py]) => [FB_X + c * px, KTOP + py, FB_Z + s * px])), 0, 0, 0, 0, 0, 0, kotatsuG);
                }
            }
            const oranges = [];
            let orangeState = 'inbowl', orangeT = 0;
            const OR = 0.033;
            {
                const orangeG = new THREE.Group();
                orangeG.position.set(FB_X, KTOP, FB_Z);
                kotatsuG.add(orangeG);
                const oMat = LITMAT(0xe8963c);
                const oMat2 = LITMAT(0xf0a44f);
                const RA = 0.075;
                const homes = [
                    [RA, 0.000, 0.050],
                    [RA * Math.cos(1.2566), RA * Math.sin(1.2566), 0.050],
                    [RA * Math.cos(2.5133), RA * Math.sin(2.5133), 0.050],
                    [RA * Math.cos(3.7699), RA * Math.sin(3.7699), 0.050],
                    [RA * Math.cos(5.0265), RA * Math.sin(5.0265), 0.050],
                    [0.000, 0.000, 0.102]
                ];
                const rolls = [
                    [0.42, -0.36],
                    [0.42, -0.12],
                    [0.42, 0.12],
                    [0.42, 0.36],
                    [0.55, -0.24],
                    [0.55, 0.02]
                ];
                for (let i = 0; i < 6; i++) {
                    const mesh = solid(new THREE.SphereGeometry(OR, 10, 8), i % 2 ? oMat2 : oMat);
                    const hx = homes[i][0], hy = homes[i][2], hz = homes[i][1];
                    const tx = rolls[i][0], tz = rolls[i][1];
                    mesh.position.set(hx, hy, hz);
                    orangeG.add(mesh);
                    const dx = tx - hx, dz = tz - hz;
                    oranges.push({ mesh, hx, hy, hz, tx, ty: OR, tz, ax: dz / OR, az: -dx / OR });
                }
                const stem = solid(new THREE.CylinderGeometry(0.004, 0.004, 0.016, 5),
                    LITMAT(0x7a5230));
                put(stem, 0, 0.038, 0, 0, 0, 0, oranges[5].mesh);
                regMagic(named(orangeG, 'orangeG', '剥开橘子'), () => {
                    if (orangeState === 'inbowl') { orangeState = 'out'; orangeT = 0; }
                    else if (orangeState === 'rolled') { orangeState = 'back'; orangeT = 0; }
                });
            }

            /* —— 茶杯 ×2 —— */
            makeCup(-0.34, -0.34, KTOP, kotatsuG);
            makeCup(-0.14, -0.44, KTOP, kotatsuG);

            /* —— 方坐垫 ×2 —— */
            const cushions = [];
            function makeCushion(x, z, ry, col, colBottom) {
                const g = new THREE.Group();
                const m = new THREE.MeshBasicMaterial({ color: col, side: THREE.DoubleSide });
                const m2 = new THREE.MeshBasicMaterial({ color: colBottom, side: THREE.DoubleSide });
                put(solid(new THREE.BoxGeometry(0.44, 0.085, 0.44), m), 0, 0.048, 0, 0, 0, 0, g);
                put(solid(new THREE.BoxGeometry(0.36, 0.032, 0.36), m), 0, 0.098, 0, 0, 0, 0, g);
                put(solid(new THREE.BoxGeometry(0.44, 0.014, 0.44), m2), 0, 0.008, 0, 0, 0, 0, g);
                put(edge(new THREE.CylinderGeometry(0.02, 0.02, 0.012, 8)), 0, 0.118, 0, 0, 0, 0, g);
                for (let k = 0; k < 4; k++) {
                    const a = k / 4 * Math.PI * 2 + Math.PI / 4;
                    put(line([[Math.cos(a) * 0.04, 0.115, Math.sin(a) * 0.04],
                    [Math.cos(a) * 0.15, 0.102, Math.sin(a) * 0.15]]), 0, 0, 0, 0, 0, 0, g);
                }
                g.position.set(x, 0, z);
                g.rotation.y = ry;
                kotatsuG.add(g);
                const c = { g, anim: 0, p: 0, from: 0, to: 0 };
                cushions.push(c);
                regMagic(named(g, 'g', '拨动小摆件'), () => {
                    if (c.anim === 0) {
                        c.from = c.to;
                        c.to = c.to > Math.PI / 2 ? 0 : Math.PI;
                        c.anim = 1; c.p = 0;
                    }
                });
            }
            makeCushion(0.00, 0.98, 0.12, 0xd98a94, 0xb96a75);
            makeCushion(-0.98, 0.02, 1.62, 0x8fae6e, 0x74915a);

            /* ---- 门铃【墙外侧，与门中间齐平高度】 ---- */
            const doorbellG = new THREE.Group();
            doorbellG.position.set(1.25, 1.05, 4.17);
            scene.add(doorbellG);
            const btnG = new THREE.Group();
            {
                put(box(0.15, 0.20, 0.035), 0, 0, 0, 0, 0, 0, doorbellG);
                put(edge(new THREE.TorusGeometry(0.045, 0.008, 6, 18)), 0, 0.025, 0.040, 0, 0, 0, btnG);
                put(edge(new THREE.CylinderGeometry(0.042, 0.042, 0.028, 16)), 0, 0.025, 0.022, Math.PI / 2, 0, 0, btnG);
                put(solid(new THREE.CylinderGeometry(0.024, 0.024, 0.030, 12),
                    LITMAT(0xd98a94)), 0, 0.025, 0.024, Math.PI / 2, 0, 0, btnG);
                doorbellG.add(btnG);
                put(line([[-0.045, -0.050, 0.020], [0.045, -0.050, 0.020]]), 0, 0, 0, 0, 0, 0, doorbellG);
                put(line([[-0.045, -0.065, 0.020], [0.045, -0.065, 0.020]]), 0, 0, 0, 0, 0, 0, doorbellG);
            }
            let bellRun = 0, bellRipple = 0;
            const bellRipples = [];
            for (let i = 0; i < 3; i++) {
                const rm = new THREE.LineBasicMaterial({ color: 0x8a7d5a, transparent: true, opacity: 0 });
                const rp = [];
                for (let k = 0; k <= 20; k++) { const a = k / 20 * Math.PI * 2; rp.push([Math.cos(a) * 0.05, 0, Math.sin(a) * 0.05]); }
                const l = makeLineLoop(geo(rp), rm);
                l.rotation.x = Math.PI / 2;
                l.position.set(1.25, 1.075, 4.22);
                l.frustumCulled = false;
                scene.add(l);
                bellRipples.push({ l, m: rm, ph: i / 3 });
            }
            regMagic(named(doorbellG, 'doorbellG', '摇响门铃'), () => { bellRun = 1.4; bellRipple = 1.1; });
            doorbellG.userData.sfx = 'doorbell';

            /* ---- 门口上方挂杆 ---- */
            const hangBar = new THREE.Group();
            hangBar.position.set(0, 2.66, 3.86);
            scene.add(hangBar);
            put(box(0.95, 0.035, 0.05), 0, 0, 0, 0, 0, 0, hangBar);
            for (const ex of [-0.45, 0.45])
                put(line([[ex, 0, 0.05], [ex * 1.08, 0.10, 0.10]]), 0, 0, 0, 0, 0, 0, hangBar);

            /* —— 晴天娃娃【无眉毛：眼睛 + 大微笑 + 腮红，五官贴球面外】—— */
            const CLOTH = LITMAT(0xfdfcf8, { side: THREE.DoubleSide });
            const sunPivot = new THREE.Group();
            sunPivot.position.set(-0.27, -0.017, 0);
            sunPivot.rotation.y = Math.PI;   /* 转向室内（-z），默认相机可见正脸 */
            hangBar.add(sunPivot);
            {
                /* 头球参数：中心 (0,-0.098,0)，半径 0.058 */
                const HC_Y = -0.098, HC_R = 0.058;
                const fz = (x, y) => Math.sqrt(Math.max(HC_R * HC_R - x * x - (y - HC_Y) * (y - HC_Y), 1e-4)) + 0.004;

                put(line([[0, 0, 0], [0, -0.045, 0]]), 0, 0, 0, 0, 0, 0, sunPivot);
                put(new THREE.Mesh(new THREE.SphereGeometry(HC_R, 14, 10), CLOTH), 0, HC_Y, 0, 0, 0, 0, sunPivot);
                put(new THREE.Mesh(new THREE.CylinderGeometry(0.030, 0.088, 0.24, 12), CLOTH), 0, -0.243, 0, 0, 0, 0, sunPivot);
                const zb = [];
                for (let i = 0; i <= 18; i++) {
                    const a = i / 18 * Math.PI * 2;
                    zb.push([Math.cos(a) * 0.088, -0.363 + Math.sin(a * 3) * 0.014, Math.sin(a) * 0.088]);
                }
                put(makeLineLoop(geo(zb), MAT), 0, 0, 0, 0, 0, 0, sunPivot);
                put(line([[-0.028, -0.135, -0.045], [-0.048, -0.33, -0.062]]), 0, 0, 0, 0, 0, 0, sunPivot);
                put(line([[0.028, -0.135, -0.045], [0.048, -0.33, -0.062]]), 0, 0, 0, 0, 0, 0, sunPivot);
                /* 眼睛（球面外凸，无眉毛） */
                put(new THREE.Mesh(new THREE.SphereGeometry(0.0065, 6, 5), DARK), -0.020, -0.094, fz(-0.020, -0.094), 0, 0, 0, sunPivot);
                put(new THREE.Mesh(new THREE.SphereGeometry(0.0065, 6, 5), DARK), 0.020, -0.094, fz(0.020, -0.094), 0, 0, 0, sunPivot);
                /* 大微笑（五点弧线，贴球面） */
                put(line([
                    [-0.024, -0.112, fz(-0.024, -0.112)],
                    [-0.012, -0.120, fz(-0.012, -0.120)],
                    [0.000, -0.124, fz(0.000, -0.124)],
                    [0.012, -0.120, fz(0.012, -0.120)],
                    [0.024, -0.112, fz(0.024, -0.112)]
                ]), 0, 0, 0, 0, 0, 0, sunPivot);
                /* 腮红（球面外） */
                put(new THREE.Mesh(new THREE.SphereGeometry(0.010, 6, 5),
                    new THREE.MeshBasicMaterial({ color: 0xf2b0b6, transparent: true, opacity: 0.55 })),
                    -0.034, -0.108, fz(-0.034, -0.108), 0, 0, 0, sunPivot);
                put(new THREE.Mesh(new THREE.SphereGeometry(0.010, 6, 5),
                    new THREE.MeshBasicMaterial({ color: 0xf2b0b6, transparent: true, opacity: 0.55 })),
                    0.034, -0.108, fz(0.034, -0.108), 0, 0, 0, sunPivot);
            }
            sunPivot.userData = { energy: 0, ph: 0 };

            /* —— 玻璃风铃 —— */
            const glassMat = new THREE.MeshBasicMaterial({
                color: 0x9fdce8, transparent: true, opacity: 0.45, depthWrite: false, side: THREE.DoubleSide
            });
            const glassLineMat = new THREE.LineBasicMaterial({ color: 0x4f9bb0 });
            const glass = g => {
                const grp = new THREE.Group();
                grp.add(new THREE.Mesh(g, glassMat));
                grp.add(new THREE.LineSegments(new THREE.EdgesGeometry(g, 1), glassLineMat));
                return grp;
            };
            const chimePivot = new THREE.Group();
            chimePivot.position.set(0.27, -0.017, 0);
            hangBar.add(chimePivot);
            {
                put(line([[0, 0, 0], [0, -0.05, 0]]), 0, 0, 0, 0, 0, 0, chimePivot);
                put(edge(new THREE.TorusGeometry(0.026, 0.005, 6, 14)), 0, -0.056, 0, 0, 0, 0, chimePivot);
                const prof = [];
                for (let i = 0; i <= 6; i++) {
                    const a = i / 6 * Math.PI / 2;
                    prof.push(new THREE.Vector2(Math.sin(a) * 0.055, -0.062 - Math.cos(a) * 0.055));
                }
                prof.push(new THREE.Vector2(0.075, -0.140));
                prof.push(new THREE.Vector2(0.078, -0.148));
                const dome = new THREE.Mesh(new THREE.LatheGeometry(prof, 14), glassMat);
                put(dome, 0, 0, 0, 0, 0, 0, chimePivot);
                const rimPts = [];
                for (let i = 0; i <= 18; i++) { const a = i / 18 * Math.PI * 2; rimPts.push([Math.cos(a) * 0.078, -0.148, Math.sin(a) * 0.078]); }
                put(makeLineLoop(geo(rimPts), glassLineMat), 0, 0, 0, 0, 0, 0, chimePivot);
                const midPts = [];
                for (let i = 0; i <= 18; i++) { const a = i / 18 * Math.PI * 2; midPts.push([Math.cos(a) * 0.055, -0.062, Math.sin(a) * 0.055]); }
                put(makeLineLoop(geo(midPts), glassLineMat), 0, 0, 0, 0, 0, 0, chimePivot);
                put(line([[0, -0.062, 0], [0, -0.165, 0]]), 0, 0, 0, 0, 0, 0, chimePivot);
                put(new THREE.Mesh(new THREE.SphereGeometry(0.014, 8, 6), DARK), 0, -0.170, 0, 0, 0, 0, chimePivot);
                put(line([[0, -0.178, 0], [0, -0.19, 0.002]]), 0, 0, 0, 0, 0, 0, chimePivot);
                put(edge(new THREE.BoxGeometry(0.038, 0.26, 0.005)), 0, -0.32, 0, 0, 0.12, 0, chimePivot);
                put(line([[-0.018, -0.275, 0.004], [0.018, -0.30, 0.004]]), 0, 0, 0, 0, 0, 0, chimePivot);
                put(line([[-0.018, -0.335, 0.004], [0.018, -0.36, 0.004]]), 0, 0, 0, 0, 0, 0, chimePivot);
                put(line([[0, -0.45, 0], [0.022, -0.50, 0.01]]), 0, 0, 0, 0, 0, 0, chimePivot);
                put(line([[0, -0.45, 0], [-0.022, -0.50, 0.01]]), 0, 0, 0, 0, 0, 0, chimePivot);
            }
            chimePivot.userData = { energy: 0, ph: 2 };
            regMagic(named(sunPivot, 'sunPivot', '拨动太阳挂饰'), () => { sunPivot.userData.energy = 1; });
            regMagic(named(chimePivot, 'chimePivot', '摇响风铃'), () => { chimePivot.userData.energy = 1; });

            /* ============ 楼梯下储物箱（点击开盖，内藏彩色矿石） ============ */
            let storageOpen = false, storageP = 0, storageV = 0;
            const storageChest = new THREE.Group();
            storageChest.position.set(0, 0, -0.78);
            storageChest.rotation.y = Math.PI;
            scene.add(storageChest);
            const storageLid = new THREE.Group();
            const oreMeshes = [];
            {
                const woodMat = LITMAT(0x8a6a4a, { side: THREE.DoubleSide });
                const darkMat = LITMAT(0x6b4e35, { side: THREE.DoubleSide });
                const W = 0.78, D = 0.52, H = 0.40, T = 0.03;
                put(solid(new THREE.BoxGeometry(W, T, D), woodMat), 0, T / 2, 0, 0, 0, 0, storageChest);
                put(solid(new THREE.BoxGeometry(W, H, T), woodMat), 0, T + H / 2, D / 2 - T / 2, 0, 0, 0, storageChest);
                put(solid(new THREE.BoxGeometry(W, H, T), woodMat), 0, T + H / 2, -D / 2 + T / 2, 0, 0, 0, storageChest);
                put(solid(new THREE.BoxGeometry(T, H, D - 2 * T), woodMat), W / 2 - T / 2, T + H / 2, 0, 0, 0, 0, storageChest);
                put(solid(new THREE.BoxGeometry(T, H, D - 2 * T), woodMat), -W / 2 + T / 2, T + H / 2, 0, 0, 0, 0, storageChest);
                put(solid(new THREE.BoxGeometry(W + 0.04, 0.05, 0.05), darkMat), 0, H + 0.015, D / 2, 0, 0, 0, storageChest);
                put(solid(new THREE.BoxGeometry(W + 0.04, 0.05, 0.05), darkMat), 0, H + 0.015, -D / 2, 0, 0, 0, storageChest);
                put(line([[-0.09, H - 0.06, D / 2 + 0.012], [0.09, H - 0.06, D / 2 + 0.012]]), 0, 0, 0, 0, 0, 0, storageChest);
                storageLid.position.set(0, H + 0.03, -D / 2);
                put(solid(new THREE.BoxGeometry(W + 0.04, 0.06, D + 0.04), darkMat), 0, 0.03, D / 2, 0, 0, 0, storageLid);
                put(line([[-W / 2 - 0.02, 0.06, D / 2], [-W / 2 + 0.06, 0.06, D / 2]]), 0, 0, 0, 0, 0, 0, storageLid);
                put(line([[W / 2 - 0.06, 0.06, D / 2], [W / 2 + 0.02, 0.06, D / 2]]), 0, 0, 0, 0, 0, 0, storageLid);
                storageChest.add(storageLid);
                const ORES = [
                    [0x9b4fd8, 'oct'], [0x2fbf6f, 'ico'], [0xd84444, 'oct'],
                    [0x3f7fd8, 'dod'], [0xe8b93a, 'oct'], [0x3fc8d8, 'ico'],
                    [0xe07bb8, 'dod'], [0xd89a3a, 'oct']
                ];
                const oreEdgeMat = new THREE.LineBasicMaterial({ color: 0xffffff });
                ORES.forEach((o, i) => {
                    const g = o[1] === 'oct' ? new THREE.OctahedronGeometry(0.052)
                        : o[1] === 'ico' ? new THREE.IcosahedronGeometry(0.050, 0)
                            : new THREE.DodecahedronGeometry(0.048);
                    const m = solid(g, new THREE.MeshBasicMaterial({ color: o[0] }), oreEdgeMat);
                    const col = i % 4, row = Math.floor(i / 4);
                    m.position.set(-0.27 + col * 0.18, 0.10 + row * 0.045, 0.10 - row * 0.21);
                    m.rotation.y = i * 0.7;
                    m.visible = false;
                    storageChest.add(m);
                    oreMeshes.push({ g: m, by: m.position.y });
                });
            }
            regMagic(named(storageChest, 'storageChest', '打开楼梯下储物箱'), () => { storageOpen = !storageOpen; });

            /* ========================================================== */
            /* ============ 二楼陈设（床·书桌·魔杖·星象仪·挂画等） ============ */
            /* ========================================================== */
            const FY = FLOOR_TOP;
            const BEDX = -2.4, BEDZ = -2.55;

            /* ---- 18.1 大床 ---- */
            for (const sxsz of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
                put(edge(new THREE.CylinderGeometry(0.045, 0.035, 0.32, 8)), BEDX + sxsz[0] * 0.56, FY + 0.16, BEDZ + sxsz[1] * 1.02, 0, 0, 0);
            }
            put(box(1.32, 0.22, 2.24), BEDX, FY + 0.42, BEDZ);
            put(rbox(1.36, 0.80, 0.10, 0.06), BEDX, FY + 0.78, BEDZ - 1.14);
            put(rbox(1.32, 0.32, 2.24, 0.10), BEDX, FY + 0.69, BEDZ);
            let pillowOpen = false, pillowT = 0;
            const pillowG = new THREE.Group();
            pillowG.position.set(BEDX, FY + 0.94, BEDZ - 0.76);
            scene.add(pillowG);
            pillowG.add(rbox(0.66, 0.22, 0.44, 0.08));
            regMagic(named(pillowG, 'pillowG', '翻转枕头'), () => { pillowOpen = !pillowOpen; });
            {
                const bl = rbox(1.24, 0.20, 1.46, 0.08);
                bl.position.set(BEDX, FY + 0.85, BEDZ + 0.40);
                scene.add(bl);
                for (const bx of [-0.18, 0.18]) {
                    put(iline([[BEDX + bx, FY + 0.955, BEDZ - 0.28], [BEDX + bx, FY + 0.955, BEDZ + 1.08]]), 0, 0, 0);
                }
            }

            /* ---- 18.2 床头柜 + 可拉开抽屉 ---- */
            const NSX = -1.15, NSZ = -3.3;
            for (const sxsz of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
                put(edge(new THREE.CylinderGeometry(0.022, 0.018, 0.16, 6)), NSX + sxsz[0] * 0.19, FY + 0.08, NSZ + sxsz[1] * 0.16, 0, 0, 0);
            }
            put(box(0.50, 0.40, 0.42), NSX, FY + 0.36, NSZ);
            put(box(0.56, 0.04, 0.48), NSX, FY + 0.58, NSZ);
            const drawerG = new THREE.Group();
            drawerG.position.set(NSX, FY + 0.40, NSZ + 0.20);
            scene.add(drawerG);
            put(box(0.42, 0.14, 0.05), 0, 0, 0, 0, 0, 0, drawerG);
            put(edge(new THREE.CylinderGeometry(0.017, 0.017, 0.028, 8)), 0, 0, 0.042, Math.PI / 2, 0, 0, drawerG);
            put(box(0.36, 0.11, 0.26), 0, 0, -0.16, 0, 0, 0, drawerG);
            regSlide(drawerG, 'z', 0.26);
            regMagic(named(drawerG, 'drawerG', '拉开 / 关闭床头抽屉'), () => { drawerG.userData.slide.open = !drawerG.userData.slide.open; });

            /* ---- 18.3 蜡烛 ---- */
            let candleLit = true, candleP = 1;
            const candleG = new THREE.Group();
            candleG.position.set(NSX, FY + 0.60, NSZ);
            scene.add(candleG);
            put(edge(new THREE.CylinderGeometry(0.055, 0.075, 0.05, 10)), 0, 0.025, 0, 0, 0, 0, candleG);
            put(edge(new THREE.CylinderGeometry(0.016, 0.016, 0.09, 8)), 0, 0.09, 0, 0, 0, 0, candleG);
            put(edge(new THREE.CylinderGeometry(0.05, 0.06, 0.035, 10)), 0, 0.155, 0, 0, 0, 0, candleG);
            const candleBody = edge(new THREE.CylinderGeometry(0.035, 0.038, 0.20, 10));
            candleBody.position.set(0, 0.27, 0);
            candleG.add(candleBody);
            put(edge(new THREE.CylinderGeometry(0.006, 0.006, 0.035, 6)), 0, 0.385, 0, 0, 0, 0, candleG);
            const candleWavy = [];
            makeWavyFlame(NSX, NSZ, FY + 1.00, 0.12, 0.034, fireMid, 0.0, 3.2, candleWavy);
            makeWavyFlame(NSX, NSZ, FY + 1.02, 0.07, 0.016, fireIn, 2.0, 3.8, candleWavy);
            regMagic(named(candleG, 'candleG', '点燃 / 熄灭蜡烛'), () => { candleLit = !candleLit; });
            const candleGlows = [];

            function makeCandleGlow(r, op, col) {
                const m = new THREE.Mesh(new THREE.SphereGeometry(r, 12, 10), new THREE.MeshBasicMaterial({ color: col, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false }));
                m.position.set(NSX, FY + 1.02, NSZ);
                m.renderOrder = 8;
                scene.add(m);
                candleGlows.push({ m: m, maxOp: op });
            }
            makeCandleGlow(0.045, 0.55, 0xfff0c0);
            makeCandleGlow(0.10, 0.28, 0xffc06a);
            makeCandleGlow(0.18, 0.12, 0xff9a3c);

            /* ---- 18.4 书桌 + 椅子 + 桌面玩具 ---- */
            const TBLX = 2.5, TBLZ = -2.5;
            const TBL_TOP = FY + 0.80;
            for (const sxsz of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
                put(edge(new THREE.CylinderGeometry(0.035, 0.028, 0.72, 8)), TBLX + sxsz[0] * 1.00, FY + 0.36, TBLZ + sxsz[1] * 0.45, 0, 0, 0);
            }
            put(box(2.4, 0.08, 1.1), TBLX, FY + 0.76, TBLZ);
            put(box(2.0, 0.05, 0.05), TBLX, FY + 0.28, TBLZ + 0.45);
            put(box(2.0, 0.05, 0.05), TBLX, FY + 0.28, TBLZ - 0.45);

            /* —— 椅子 —— */
            const CHAIR_IN = -3.20;
            const CHAIR_OUT = -3.60;
            const chairG = new THREE.Group();
            chairG.position.set(2.6, FY, CHAIR_IN);
            scene.add(chairG);
            for (const szx of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
                put(edge(new THREE.CylinderGeometry(0.022, 0.018, 0.44, 6)), szx[0] * 0.18, 0.22, szx[1] * 0.18, 0, 0, 0, chairG);
            }
            put(box(0.44, 0.05, 0.44), 0, 0.465, 0, 0, 0, 0, chairG);
            put(box(0.44, 0.52, 0.045), 0, 0.72, -0.198, 0, 0, 0, chairG);
            let chairOpen = false, chairT = 0;
            regMagic(named(chairG, 'chairG', '拉出 / 推回书桌椅'), () => { chairOpen = !chairOpen; });

            /* —— 魔方 —— */
            const rubikG = new THREE.Group();
            const RUBIK_HOME = V(3.15, TBL_TOP + 0.085, -2.68);
            rubikG.position.copy(RUBIK_HOME);
            scene.add(rubikG);
            const rubikPivot = new THREE.Group();
            rubikG.add(rubikPivot);
            const faceCol = { px: 0xd94a3d, nx: 0xf0a03c, py: 0xf3d04a, ny: 0x53c26a, pz: 0x4a86c8, nz: 0x9a5bb5 };
            const cmMat = {};
            for (const k in faceCol) cmMat[k] = new THREE.MeshBasicMaterial({ color: faceCol[k] });
            const cmDark = LITMAT(0x242424);
            const cubieEdgeMat = new THREE.LineBasicMaterial({ color: 0x0d0d0d });
            const cubies = [];
            for (let cx = -1; cx <= 1; cx++) {
                for (let cy = -1; cy <= 1; cy++) {
                    for (let cz = -1; cz <= 1; cz++) {
                        if (cx === 0 && cy === 0 && cz === 0) continue;
                        const g = new THREE.BoxGeometry(0.046, 0.046, 0.046);
                        const m = new THREE.Mesh(g, [
                            cx === 1 ? cmMat.px : cmDark,
                            cx === -1 ? cmMat.nx : cmDark,
                            cy === 1 ? cmMat.py : cmDark,
                            cy === -1 ? cmMat.ny : cmDark,
                            cz === 1 ? cmMat.pz : cmDark,
                            cz === -1 ? cmMat.nz : cmDark
                        ]);
                        m.add(new THREE.LineSegments(new THREE.EdgesGeometry(g), cubieEdgeMat));
                        m.position.set(cx * 0.05, cy * 0.05, cz * 0.05);
                        rubikG.add(m);
                        cubies.push({ mesh: m, pos: V(cx, cy, cz) });
                    }
                }
            }
            const rubikState = { phase: 'idle', t0: 0, moves: [], mi: 0, scrambled: false, history: [] };
            let layerAnim = null;
            const AXV = { x: V(1, 0, 0), y: V(0, 1, 0), z: V(0, 0, 1) };

            function beginLayer(axis, layer, dir, dur, onDone) {
                rubikPivot.rotation.set(0, 0, 0);
                rubikPivot.updateMatrixWorld(true);
                for (const c of cubies) {
                    if (Math.round(c.pos[axis]) === layer) rubikPivot.attach(c.mesh);
                }
                layerAnim = { axis: axis, layer: layer, dir: dir, t: 0, dur: dur, onDone: onDone };
            }

            function updateLayerAnim(dt) {
                if (!layerAnim) return;
                const la = layerAnim;
                la.t += dt;
                const k = la.t >= la.dur ? 1 : (la.t / la.dur) * (la.t / la.dur) * (3 - 2 * la.t / la.dur);
                rubikPivot.rotation[la.axis] = la.dir * Math.PI / 2 * k;
                if (la.t >= la.dur) {
                    rubikPivot.rotation[la.axis] = la.dir * Math.PI / 2;
                    rubikPivot.updateMatrixWorld(true);
                    for (let i = cubies.length - 1; i >= 0; i--) {
                        const c = cubies[i];
                        if (c.mesh.parent === rubikPivot) {
                            rubikG.attach(c.mesh);
                            c.pos.applyAxisAngle(AXV[la.axis], la.dir * Math.PI / 2);
                            c.pos.set(Math.round(c.pos.x), Math.round(c.pos.y), Math.round(c.pos.z));
                            c.mesh.position.set(
                                Math.round(c.mesh.position.x / 0.05) * 0.05,
                                Math.round(c.mesh.position.y / 0.05) * 0.05,
                                Math.round(c.mesh.position.z / 0.05) * 0.05
                            );
                        }
                    }
                    rubikPivot.rotation.set(0, 0, 0);
                    const cb = la.onDone;
                    layerAnim = null;
                    if (cb) cb();
                }
            }

            function startNextTurn() {
                const s = rubikState;
                const mv = s.moves[s.mi];
                beginLayer(mv.a, mv.l, mv.d, 0.30, () => {
                    s.mi++;
                    if (s.mi < s.moves.length) {
                        startNextTurn();
                    } else {
                        s.phase = 'down';
                        s.t0 = performance.now() * 0.001;
                    }
                });
            }

            regMagic(named(rubikG, 'rubikG', '转动魔方'), () => {
                const s = rubikState;
                if (s.phase !== 'idle') return;
                if (!s.scrambled) {
                    const AX = ['x', 'y', 'z'], LS = [-1, 0, 1];
                    s.moves = [];
                    let lastAxis = '';
                    for (let i = 0; i < 6; i++) {
                        let ax;
                        do {
                            ax = AX[Math.floor(Math.random() * 3)];
                        } while (ax === lastAxis);
                        lastAxis = ax;
                        s.moves.push({ a: ax, l: LS[Math.floor(Math.random() * 3)], d: Math.random() < 0.5 ? 1 : -1 });
                    }
                    s.history = s.moves.slice();
                } else {
                    s.moves = s.history.slice().reverse().map(m => ({ a: m.a, l: m.l, d: -m.d }));
                }
                s.mi = 0;
                s.phase = 'up';
                s.t0 = performance.now() * 0.001;
            });

            function updateRubik(time) {
                const s = rubikState;
                if (s.phase === 'idle') return;
                const e = time - s.t0;
                if (s.phase === 'up') {
                    const k = Math.min(e / 0.4, 1);
                    rubikG.position.y = RUBIK_HOME.y + (k * k * (3 - 2 * k)) * 0.25;
                    if (e >= 0.4) {
                        s.phase = 'turn';
                        startNextTurn();
                    }
                } else if (s.phase === 'turn') {
                    rubikG.position.y = RUBIK_HOME.y + 0.25 + Math.sin(time * 3) * 0.006;
                } else if (s.phase === 'down') {
                    const k = Math.min(e / 0.4, 1);
                    rubikG.position.y = RUBIK_HOME.y + (1 - k * k * (3 - 2 * k)) * 0.25;
                    if (e >= 0.4) {
                        rubikG.position.copy(RUBIK_HOME);
                        s.scrambled = !s.scrambled;
                        s.phase = 'idle';
                    }
                }
            }

            /* —— 通用倒塌/恢复 —— */
            const toppleGroups = [];

            function regTopple(group, items) {
                let maxD = 0;
                for (const it of items) if ((it.delay || 0) > maxD) maxD = it.delay || 0;
                group.userData.tp = { t: 0, open: false, items: items, maxD: maxD };
                toppleGroups.push(group);
                regMagic(named(group, 'group', '推倒 / 扶起书本'), () => { group.userData.tp.open = !group.userData.tp.open; });
            }

            function updateTopple(group) {
                const s = group.userData.tp;
                s.t += ((s.open ? 1 : 0) - s.t) * 0.055;
                for (const it of s.items) {
                    let e = s.t * (1 + s.maxD) - (it.delay || 0);
                    e = Math.max(0, Math.min(1, e));
                    e = e * e * (3 - 2 * e);
                    it.o.position.lerpVectors(it.hp, it.fp, e);
                    it.o.rotation.set(
                        it.hr[0] + (it.fr[0] - it.hr[0]) * e,
                        it.hr[1] + (it.fr[1] - it.hr[1]) * e,
                        it.hr[2] + (it.fr[2] - it.hr[2]) * e
                    );
                }
            }

            /* —— 金币柱 ×3 —— */
            const coinG = new THREE.Group();
            scene.add(coinG);
            {
                const goldMat = LITMAT(0xd9b23a, { polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 });
                const goldEdge = new THREE.LineBasicMaterial({ color: 0x8a6a1e });
                const coinItems = [];
                const cols = [
                    { x: 3.275, z: -2.282, n: 8, dOff: 0.00 },
                    { x: 3.340, z: -2.276, n: 10, dOff: 0.03 },
                    { x: 3.405, z: -2.284, n: 7, dOff: 0.06 }
                ];
                const BASE = { x: 3.34, z: -2.28 };
                const dl = Math.hypot(0.25, 1.0);
                const DIR = { x: 0.25 / dl, z: -1.0 / dl };
                const PER = { x: -DIR.z, z: DIR.x };
                const colOrder = [2, 0, 3, 1];
                const slots = [];
                for (let k = 0; k < 24; k++) {
                    const r = Math.floor(k / 4);
                    const cRaw = colOrder[k % 4];
                    const c = (r % 2 === 1) ? (cRaw + 2) % 4 : cRaw;
                    const d = 0.055 + r * 0.063;
                    const s = (c - 1.5) * 0.064 + (r % 2 === 1 ? 0.032 : 0);
                    slots.push({ x: BASE.x + DIR.x * d + PER.x * s, z: BASE.z + DIR.z * d + PER.z * s });
                }
                const all = [];
                for (const col of cols) {
                    for (let h = 0; h < col.n; h++) all.push({ col: col, h: h });
                }
                all.sort((a, b) => (a.h - b.h) || (a.col.x - b.col.x));
                all.forEach((it, k) => {
                    const c = new THREE.Group();
                    const cg = new THREE.CylinderGeometry(0.030, 0.030, 0.007, 14);
                    c.add(new THREE.Mesh(cg, goldMat));
                    c.add(new THREE.LineSegments(new THREE.EdgesGeometry(cg, 20), goldEdge));
                    const hp = V(it.col.x, TBL_TOP + 0.0035 + it.h * 0.0072, it.col.z);
                    let fp;
                    if (k < 24) {
                        const sl = slots[k];
                        fp = V(sl.x, TBL_TOP + 0.0035, sl.z);
                    } else {
                        const sl = slots[1];
                        fp = V(sl.x, TBL_TOP + 0.0035 + 0.0072, sl.z);
                    }
                    c.position.copy(hp);
                    coinG.add(c);
                    coinItems.push({ o: c, hp: hp, fp: fp, hr: [0, 0, 0], fr: [0, Math.random() * 6.28, 0], delay: it.col.dOff + it.h * 0.055 + Math.random() * 0.02 });
                });
                regTopple(coinG, coinItems);
            }

            /* —— 扑克牌堆 —— */
            const deckG = new THREE.Group();
            const DECK_HOME = V(3.35, TBL_TOP + 0.002, -2.15);
            deckG.position.copy(DECK_HOME);
            scene.add(deckG);
            const DECK_N = 11;
            const deckCards = [];
            let revealCard = null, revealFaceMat = null;
            const SUITS = [
                { ch: '♥', col: '#d0342c' },
                { ch: '♦', col: '#d0342c' },
                { ch: '♣', col: '#222222' },
                { ch: '♠', col: '#222222' }
            ];
            {
                const backCv = document.createElement('canvas');
                backCv.width = 128;
                backCv.height = 180;
                const bc = backCv.getContext('2d');
                bc.fillStyle = '#b04a4a';
                bc.fillRect(0, 0, 128, 180);
                bc.strokeStyle = 'rgba(255,255,255,0.75)';
                bc.lineWidth = 2;
                for (let k = -180; k < 180; k += 14) {
                    bc.beginPath();
                    bc.moveTo(k, 0);
                    bc.lineTo(k + 180, 180);
                    bc.stroke();
                    bc.beginPath();
                    bc.moveTo(k + 180, 0);
                    bc.lineTo(k, 180);
                    bc.stroke();
                }
                bc.strokeStyle = '#7a2a2a';
                bc.lineWidth = 8;
                bc.strokeRect(4, 4, 120, 172);
                const backTex = new THREE.CanvasTexture(backCv);
                const backMat = new THREE.MeshBasicMaterial({ map: backTex });
                const whiteMat = LITMAT(0xfdfdf6);
                const sideMat = LITMAT(0xe8e2d0);
                const cardGeo = new THREE.BoxGeometry(0.055, 0.0016, 0.078);
                const cardEdgeMat = new THREE.LineBasicMaterial({ color: 0x8a3a3a });
                for (let i = 0; i < DECK_N; i++) {
                    const c = new THREE.Group();
                    const m = new THREE.Mesh(cardGeo, [sideMat, sideMat, backMat, whiteMat, sideMat, sideMat]);
                    c.add(m);
                    c.add(new THREE.LineSegments(new THREE.EdgesGeometry(cardGeo), cardEdgeMat));
                    const by = i * 0.0017;
                    c.position.set(0, by, 0);
                    c.userData = { i: i, base: V(0, by, 0) };
                    deckG.add(c);
                    deckCards.push(c);
                }
                const faceCv = document.createElement('canvas');
                faceCv.width = 128;
                faceCv.height = 180;
                const faceTex = new THREE.CanvasTexture(faceCv);
                revealFaceMat = new THREE.MeshBasicMaterial({ map: faceTex });
                revealCard = { canvas: faceCv, tex: faceTex };

                function drawFace(si) {
                    const fc = faceCv.getContext('2d');
                    const su = SUITS[si];
                    fc.fillStyle = '#fdfdf6';
                    fc.fillRect(0, 0, 128, 180);
                    fc.strokeStyle = '#cccccc';
                    fc.lineWidth = 4;
                    fc.strokeRect(4, 4, 120, 172);
                    fc.fillStyle = su.col;
                    fc.textAlign = 'center';
                    fc.textBaseline = 'middle';
                    fc.font = '88px serif';
                    fc.fillText(su.ch, 64, 96);
                    fc.font = '26px serif';
                    fc.fillText(su.ch, 20, 24);
                    fc.fillText(su.ch, 108, 156);
                    faceTex.needsUpdate = true;
                }
                drawFace(0);
                const rc = new THREE.Group();
                const rGeo = new THREE.BoxGeometry(0.055, 0.0016, 0.078);
                const rm = new THREE.Mesh(rGeo, [sideMat, sideMat, backMat, revealFaceMat, sideMat, sideMat]);
                rc.add(rm);
                rc.add(new THREE.LineSegments(new THREE.EdgesGeometry(rGeo), cardEdgeMat));
                rc.position.set(0, DECK_N * 0.0017, 0);
                deckG.add(rc);
                revealCard.grp = rc;
                revealCard.draw = drawFace;
                revealCard.homeY = rc.position.y;
            }
            const deckState = { phase: 'idle', t0: 0 };
            regMagic(named(deckG, 'deckG', '展开纸牌'), () => {
                if (deckState.phase !== 'idle') return;
                revealCard.draw(Math.floor(Math.random() * 4));
                deckState.phase = 'rise';
                deckState.t0 = performance.now() * 0.001;
            });

            function updateDeck(time) {
                const s = deckState;
                if (s.phase === 'idle') return;
                const e = time - s.t0;
                const rc = revealCard.grp;
                const go = ph => { s.phase = ph; s.t0 = time; };
                if (s.phase === 'rise') {
                    const k = smooth(Math.min(e / 0.35, 1));
                    deckG.position.y = DECK_HOME.y + 0.22 * k;
                    if (e >= 0.35) go('split');
                } else if (s.phase === 'split') {
                    deckG.position.y = DECK_HOME.y + 0.22 + Math.sin(time * 5) * 0.004;
                    const k = smooth(Math.min(e / 0.28, 1));
                    for (const c of deckCards) {
                        const side = (c.userData.i < 6) ? -1 : 1;
                        c.position.x = side * 0.052 * k;
                        c.position.y = c.userData.base.y + (side > 0 ? 0.005 : 0) * k;
                        c.rotation.y = side * 0.12 * k;
                    }
                    rc.position.x = 0.026 * k;
                    if (e >= 0.36) go('riffle');
                } else if (s.phase === 'riffle') {
                    deckG.position.y = DECK_HOME.y + 0.22 + Math.sin(time * 5) * 0.004;
                    for (const c of deckCards) {
                        const side = (c.userData.i < 6) ? -1 : 1;
                        const tk = smooth(Math.max(0, Math.min(1, (e - (side > 0 ? 0.14 : 0)) / 0.30)));
                        c.position.x = side * 0.052 * (1 - tk);
                        c.position.y = c.userData.base.y + (side > 0 ? 0.005 : 0) * (1 - tk) + Math.sin(tk * Math.PI) * 0.006;
                        c.rotation.y = side * 0.12 * (1 - tk);
                    }
                    const rtk = smooth(Math.max(0, Math.min(1, (e - 0.14) / 0.30)));
                    rc.position.x = 0.026 * (1 - rtk);
                    if (e >= 0.52) go('settle');
                } else if (s.phase === 'settle') {
                    for (const c of deckCards) {
                        c.position.copy(c.userData.base);
                        c.rotation.y = 0;
                    }
                    rc.position.set(0, revealCard.homeY, 0);
                    if (e >= 0.15) go('rup');
                } else if (s.phase === 'rup') {
                    const k = smooth(Math.min(e / 0.30, 1));
                    rc.position.y = revealCard.homeY + 0.11 * k;
                    if (e >= 0.30) go('rflip');
                } else if (s.phase === 'rflip') {
                    const k = smooth(Math.min(e / 0.45, 1));
                    rc.rotation.x = Math.PI * k;
                    rc.position.y = revealCard.homeY + 0.11 + 0.025 * Math.sin(k * Math.PI);
                    if (e >= 0.45) go('rhold');
                } else if (s.phase === 'rhold') {
                    rc.position.y = revealCard.homeY + 0.11 + Math.sin(time * 2.5) * 0.004;
                    if (e >= 1.5) go('rback');
                } else if (s.phase === 'rback') {
                    const k = smooth(Math.min(e / 0.45, 1));
                    rc.rotation.x = Math.PI * (1 - k);
                    rc.position.y = revealCard.homeY + 0.11 + 0.025 * Math.sin((1 - k) * Math.PI);
                    if (e >= 0.45) go('rdown');
                } else if (s.phase === 'rdown') {
                    const k = smooth(Math.min(e / 0.30, 1));
                    rc.position.y = revealCard.homeY + 0.11 * (1 - k);
                    if (e >= 0.30) go('down');
                } else if (s.phase === 'down') {
                    rc.rotation.x = 0;
                    const k = smooth(Math.min(e / 0.40, 1));
                    deckG.position.y = DECK_HOME.y + 0.22 * (1 - k);
                    if (e >= 0.40) {
                        deckG.position.copy(DECK_HOME);
                        s.phase = 'idle';
                    }
                }
            }

            /* —— 玻璃雪景球 —— */
            const snowG = new THREE.Group();
            snowG.position.set(3.50, TBL_TOP, -2.80);
            scene.add(snowG);
            const SNOW_C = V(0, 0.100, 0);
            const SNOW_R = 0.070;
            const SNOW_FLOOR = 0.040;
            const snowParts = [];
            {
                const woodM = LITMAT(0x8a6238, { polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 });
                const baseG = new THREE.CylinderGeometry(0.052, 0.060, 0.026, 14);
                const base = new THREE.Mesh(baseG, woodM);
                base.position.y = 0.013;
                snowG.add(base);
                snowG.add(new THREE.LineSegments(new THREE.EdgesGeometry(baseG), MAT).translateY(0.013));
                const trim = new THREE.Mesh(new THREE.TorusGeometry(0.052, 0.006, 6, 18), LITMAT(0xcaa273));
                trim.rotation.x = Math.PI / 2;
                trim.position.y = 0.027;
                snowG.add(trim);
                const glass = new THREE.Mesh(new THREE.SphereGeometry(SNOW_R, 16, 12), new THREE.MeshBasicMaterial({ color: 0xdff2f8, transparent: true, opacity: 0.20, depthWrite: false, side: THREE.DoubleSide }));
                glass.position.copy(SNOW_C);
                glass.renderOrder = 6;
                snowG.add(glass);
                const whiteM = LITMAT(0xf4f8fc);
                const ground = new THREE.Mesh(new THREE.SphereGeometry(0.032, 10, 8), whiteM);
                ground.scale.set(1.15, 0.35, 1.15);
                ground.position.y = 0.034;
                snowG.add(ground);
                const TX = 0.018, TZ = 0.006;
                const trunkM = LITMAT(0x6a4a2a);
                const g1 = new THREE.CylinderGeometry(0.004, 0.005, 0.014, 6);
                const trunk = new THREE.Mesh(g1, trunkM);
                trunk.position.set(TX, 0.044, TZ);
                snowG.add(trunk);
                const grn1 = LITMAT(0x2e7a44);
                const grn2 = LITMAT(0x3a8a52);
                const t1 = new THREE.ConeGeometry(0.017, 0.020, 8);
                const m1 = new THREE.Mesh(t1, grn1);
                m1.position.set(TX, 0.054, TZ);
                snowG.add(m1);
                snowG.add(new THREE.LineSegments(new THREE.EdgesGeometry(t1), MAT).translateX(TX).translateY(0.054).translateZ(TZ));
                const t2 = new THREE.ConeGeometry(0.0135, 0.018, 8);
                const m2 = new THREE.Mesh(t2, grn2);
                m2.position.set(TX, 0.064, TZ);
                snowG.add(m2);
                snowG.add(new THREE.LineSegments(new THREE.EdgesGeometry(t2), MAT).translateX(TX).translateY(0.064).translateZ(TZ));
                const t3 = new THREE.ConeGeometry(0.010, 0.016, 8);
                const m3 = new THREE.Mesh(t3, grn1);
                m3.position.set(TX, 0.073, TZ);
                snowG.add(m3);
                snowG.add(new THREE.LineSegments(new THREE.EdgesGeometry(t3), MAT).translateX(TX).translateY(0.073).translateZ(TZ));
                const houseM = LITMAT(0xc9803c);
                const hG = new THREE.BoxGeometry(0.022, 0.016, 0.018);
                const house = new THREE.Mesh(hG, houseM);
                house.position.set(-0.014, 0.048, -0.006);
                snowG.add(house);
                snowG.add(new THREE.LineSegments(new THREE.EdgesGeometry(hG), MAT).translateX(-0.014).translateY(0.048).translateZ(-0.006));
                const roofG = new THREE.ConeGeometry(0.017, 0.012, 4);
                const roof = new THREE.Mesh(roofG, LITMAT(0xa04638));
                roof.position.set(-0.014, 0.062, -0.006);
                roof.rotation.y = Math.PI / 4;
                snowG.add(roof);
                const flakeM = LITMAT(0xffffff);
                for (let i = 0; i < 24; i++) {
                    const m = new THREE.Mesh(new THREE.OctahedronGeometry(0.0032), flakeM);
                    const a = Math.random() * 6.28, ph = Math.acos(2 * Math.random() - 1);
                    const r = 0.015 + Math.random() * 0.042;
                    const p = V(
                        SNOW_C.x + Math.sin(ph) * Math.cos(a) * r,
                        Math.max(SNOW_FLOOR + 0.004, SNOW_C.y + Math.cos(ph) * r),
                        SNOW_C.z + Math.sin(ph) * Math.sin(a) * r
                    );
                    m.position.copy(p);
                    snowG.add(m);
                    snowParts.push({ mesh: m, p: p, v: V(0, -0.008, 0), ph: Math.random() * 6.28, sf: 0.6 + Math.random() });
                }
            }
            regMagic(named(snowG, 'snowG', '摇动雪景球'), () => {
                for (const s of snowParts) {
                    const a = Math.random() * 6.28, ph = Math.acos(2 * Math.random() - 1);
                    s.v.x += Math.sin(ph) * Math.cos(a) * (0.15 + Math.random() * 0.20);
                    s.v.z += Math.sin(ph) * Math.sin(a) * (0.15 + Math.random() * 0.20);
                    s.v.y += 0.10 + Math.random() * 0.14;
                }
            });

            function updateSnow(time, dt) {
                for (const s of snowParts) {
                    s.v.y -= 0.05 * dt;
                    s.v.multiplyScalar(Math.max(0, 1 - 1.4 * dt));
                    s.p.addScaledVector(s.v, dt);
                    s.p.x += Math.sin(time * s.sf + s.ph) * 0.00018;
                    const dx = s.p.x - SNOW_C.x, dy = s.p.y - SNOW_C.y, dz = s.p.z - SNOW_C.z;
                    const L = Math.sqrt(dx * dx + dy * dy + dz * dz);
                    const R = SNOW_R - 0.004;
                    if (L > R) {
                        const k = R / L;
                        s.p.set(SNOW_C.x + dx * k, SNOW_C.y + dy * k, SNOW_C.z + dz * k);
                        s.v.multiplyScalar(0.35);
                    }
                    if (s.p.y < SNOW_FLOOR) {
                        s.p.y = SNOW_FLOOR;
                        s.v.y = Math.max(0, s.v.y);
                        s.v.x *= 0.5;
                        s.v.z *= 0.5;
                        if (s.v.length() < 0.006 && Math.random() < 0.004) {
                            s.p.set(
                                SNOW_C.x + (Math.random() - 0.5) * 0.05,
                                SNOW_C.y + 0.028 + Math.random() * 0.032,
                                SNOW_C.z + (Math.random() - 0.5) * 0.05
                            );
                            s.v.set(0, -0.008, 0);
                        }
                    }
                    s.mesh.position.copy(s.p);
                    s.mesh.rotation.y += 1.8 * dt;
                }
            }

            /* —— 沙漏 —— */
            const hourG = new THREE.Group();
            hourG.position.set(2.15, TBL_TOP + 0.106, -2.50);
            scene.add(hourG);
            let sandUp, sandDn, sandStream;
            const hourSand = { up: 1.0, dn: 0.05 };
            const hourState = { phase: 'flow', t0: performance.now() * 0.001 };
            {
                const woodM = LITMAT(0x8a6238, { polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 });
                const dG = new THREE.CylinderGeometry(0.050, 0.050, 0.012, 14);
                const d1 = new THREE.Mesh(dG, woodM);
                d1.position.y = 0.098;
                hourG.add(d1);
                const d2 = new THREE.Mesh(dG, woodM);
                d2.position.y = -0.098;
                hourG.add(d2);
                hourG.add(new THREE.LineSegments(new THREE.EdgesGeometry(dG), MAT).translateY(0.098));
                hourG.add(new THREE.LineSegments(new THREE.EdgesGeometry(dG), MAT).translateY(-0.098));
                for (let i = 0; i < 3; i++) {
                    const a = i * Math.PI * 2 / 3 + 0.5;
                    const p = new THREE.Mesh(new THREE.CylinderGeometry(0.004, 0.004, 0.20, 6), woodM);
                    p.position.set(Math.cos(a) * 0.044, 0, Math.sin(a) * 0.044);
                    hourG.add(p);
                }
                const glassM = new THREE.MeshBasicMaterial({ color: 0xdff2f8, transparent: true, opacity: 0.28, depthWrite: false, side: THREE.DoubleSide });
                const cupG = new THREE.ConeGeometry(0.038, 0.086, 14);
                const up = new THREE.Mesh(cupG, glassM);
                up.rotation.x = Math.PI;
                up.position.y = 0.047;
                hourG.add(up);
                const dn = new THREE.Mesh(cupG, glassM);
                dn.position.y = -0.047;
                hourG.add(dn);
                const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.006, 0.006, 0.014, 8), glassM);
                hourG.add(neck);
                const sandM = LITMAT(0xe8c26a);
                const gU = new THREE.ConeGeometry(0.031, 0.082, 12);
                gU.rotateX(Math.PI);
                gU.translate(0, 0.041, 0);
                sandUp = new THREE.Mesh(gU, sandM);
                sandUp.position.y = 0.004;
                hourG.add(sandUp);
                const gD = new THREE.ConeGeometry(0.033, 0.070, 12);
                gD.translate(0, 0.035, 0);
                sandDn = new THREE.Mesh(gD, sandM);
                sandDn.position.y = -0.090;
                hourG.add(sandDn);
                sandStream = new THREE.Mesh(new THREE.CylinderGeometry(0.0032, 0.0032, 0.066, 6), LITMAT(0xe8c26a));
                sandStream.position.y = -0.037;
                hourG.add(sandStream);
            }
            regMagic(named(hourG, 'hourG', '翻转二楼沙漏'), () => {
                if (hourState.phase !== 'idle') return;
                hourState.phase = 'flip';
                hourState.t0 = performance.now() * 0.001;
            });

            function updateHourglass(time) {
                const s = hourState;
                if (s.phase === 'flip') {
                    const e = time - s.t0;
                    const kk = smooth(Math.min(e / 0.6, 1));
                    hourG.rotation.z = kk * Math.PI;
                    sandStream.visible = false;
                    if (e >= 0.6) {
                        hourG.rotation.z = 0;
                        const t = hourSand.up;
                        hourSand.up = hourSand.dn;
                        hourSand.dn = t;
                        s.phase = 'flow';
                        s.t0 = time;
                    }
                } else if (s.phase === 'flow') {
                    const e = time - s.t0;
                    const kk = smooth(Math.min(e / 3.0, 1));
                    hourSand.up = 1 - 0.95 * kk;
                    hourSand.dn = 0.05 + 0.95 * kk;
                    sandStream.visible = e < 2.9;
                    if (e >= 3.0) {
                        sandStream.visible = false;
                        s.phase = 'idle';
                    }
                }
                sandUp.scale.setScalar(Math.max(0.05, hourSand.up));
                sandDn.scale.setScalar(Math.max(0.05, hourSand.dn));
            }

            /* ========================================================== */
            /* —— 台历（转轴位于背板面顶端：未翻页贴板前面、翻过页贴板背面， */
            /*       由背板物理隔开，翻到任何月份都互不交叉）—— */
            /* ========================================================== */
            const calG = new THREE.Group();
            calG.position.set(2.62, TBL_TOP, -2.34);
            calG.rotation.y = -0.18;
            scene.add(calG);
            const calState = { month: 1, phase: 'idle', animT: 0, animDur: 0.75, animPage: null };
            const calPages = [];
            {
                function calBox(w, h, d, col) {
                    const grp = new THREE.Group();
                    const g = new THREE.BoxGeometry(w, h, d);
                    grp.add(new THREE.Mesh(g, new THREE.MeshBasicMaterial({ color: col, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 })));
                    grp.add(new THREE.LineSegments(new THREE.EdgesGeometry(g), MAT));
                    return grp;
                }

                // 2026 年各月天数与 1 日星期（0 = 周日）
                const CAL_DAYS = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
                const CAL_FIRST = [4, 0, 0, 3, 5, 1, 3, 6, 2, 4, 0, 2];

                function drawCalPage(month, isFront) {
                    const cv = document.createElement('canvas');
                    cv.width = 128;
                    cv.height = 88;
                    const c = cv.getContext('2d');
                    if (!isFront) {
                        c.fillStyle = '#eae6da';
                        c.fillRect(0, 0, 128, 88);
                        c.strokeStyle = '#c9c2b0';
                        c.lineWidth = 2;
                        c.strokeRect(3, 3, 122, 82);
                        c.fillStyle = '#b8b0a0';
                        c.font = '11px serif';
                        c.textAlign = 'center';
                        c.textBaseline = 'middle';
                        c.fillText('✦ Magic ✦', 64, 44);
                        return new THREE.CanvasTexture(cv);
                    }
                    c.fillStyle = '#fdfdf8';
                    c.fillRect(0, 0, 128, 88);
                    // 标题栏
                    c.fillStyle = '#7a3a4a';
                    c.fillRect(0, 0, 128, 14);
                    c.fillStyle = '#ffffff';
                    c.font = 'bold 10px serif';
                    c.textAlign = 'center';
                    c.textBaseline = 'middle';
                    c.fillText(month + ' 月', 64, 8);
                    // 星期行
                    const days = ['日', '一', '二', '三', '四', '五', '六'];
                    c.textBaseline = 'alphabetic';
                    c.font = '7px serif';
                    for (let i = 0; i < 7; i++) {
                        c.fillStyle = i === 0 ? '#c05a5a' : (i === 6 ? '#5a7ac0' : '#8a8a8a');
                        c.fillText(days[i], 11 + i * 17.7, 24);
                    }
                    // 日期网格：按当月真实天数与首日星期排布（支持 6 行）
                    const nDays = CAL_DAYS[month - 1];
                    const first = CAL_FIRST[month - 1];
                    c.font = '7.5px serif';
                    for (let d = 1; d <= nDays; d++) {
                        const cell = first + d - 1;
                        const col = cell % 7;
                        const row = Math.floor(cell / 7);
                        c.fillStyle = col === 0 ? '#b04a4a' : (col === 6 ? '#4a6ab0' : '#444444');
                        c.fillText(d.toString(), 11 + col * 17.7, 33 + row * 8.6);
                    }
                    return new THREE.CanvasTexture(cv);
                }

                // 底座
                const base = calBox(0.20, 0.024, 0.13, 0x8a6238);
                base.position.y = 0.012;
                calG.add(base);

                // 背板组（前倾 0.32 rad；组内背板为竖直板，y 0~0.14，厚 z ±0.006）
                const backG = new THREE.Group();
                backG.position.set(0, 0.024, -0.028);
                backG.rotation.x = 0.32;
                calG.add(backG);

                // 背板
                const board = calBox(0.19, 0.14, 0.012, 0xa07850);
                board.position.set(0, 0.07, 0);
                backG.add(board);

                // 转轴托块（连接板顶与横杆，位于页面两侧之外）
                for (const sx of [-1, 1]) {
                    const lug = calBox(0.024, 0.022, 0.02, 0x8a6238);
                    lug.position.set(sx * 0.086, 0.146, 0);
                    backG.add(lug);
                }

                // 横杆：精确置于背板面顶端延长处（组内 (0, 0.152, 0)）
                const ROD_Y = 0.152, ROD_Z = 0;
                const rodGeo = new THREE.CylinderGeometry(0.005, 0.005, 0.19, 6);
                rodGeo.rotateZ(Math.PI / 2);
                const rodMesh = new THREE.Mesh(rodGeo, LITMAT(0x5a3c1e, { polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 }));
                rodMesh.position.set(0, ROD_Y, ROD_Z);
                rodMesh.add(new THREE.LineSegments(new THREE.EdgesGeometry(rodGeo, 10), MAT));
                backG.add(rodMesh);

                // 12 页月历：铰点 = 杆心。未翻时贴背板前面层叠（1 月最外、先翻），
                // 翻过后绕杆翻转近一整圈贴背板背面层叠（1 月最贴板）。
                const CAL_W = 0.16, CAL_H = 0.11, CAL_T = 0.0015;
                const pageSideMat = LITMAT(0xf0ede4);
                for (let i = 1; i <= 12; i++) {
                    const pgG = new THREE.Group();
                    pgG.position.set(0, ROD_Y, ROD_Z);
                    const frontMat = new THREE.MeshBasicMaterial({ map: drawCalPage(i, true) });
                    const backMat = new THREE.MeshBasicMaterial({ map: drawCalPage(i, false) });
                    const pgGeo = new THREE.BoxGeometry(CAL_W, CAL_H, CAL_T);
                    // 材质数组：index 5 (-z 面，朝书本) 正面月份；index 4 (+z 面) 背面装饰
                    const pgMesh = new THREE.Mesh(pgGeo, [pageSideMat, pageSideMat, pageSideMat, pageSideMat, backMat, frontMat]);
                    const zInit = -0.0085 - (12 - i) * 0.0016;  // 板前层叠：12 月贴板，1 月最外
                    const zFlip = 0.0085 + (i - 1) * 0.0016;    // 板后层叠：1 月贴板背，12 月最外
                    pgMesh.position.set(0, -CAL_H / 2, zInit);
                    pgMesh.add(new THREE.LineSegments(new THREE.EdgesGeometry(pgGeo), MAT));
                    pgG.add(pgMesh);
                    backG.add(pgG);
                    calPages.push({
                        grp: pgG,
                        mesh: pgMesh,
                        zInit: zInit,
                        zFlip: zFlip,
                        initRot: 0,
                        flippedRot: Math.PI * 2 - 0.03 - (i - 1) * 0.004
                    });
                }
            }
            regMagic(named(calG, 'calG', '翻动日历'), () => {
                if (calState.phase !== 'idle') return;
                if (calState.month <= 12) {
                    calState.phase = 'flipping';
                    calState.animPage = calPages[calState.month - 1];
                    calState.animT = 0;
                    calState.animDur = 0.75;
                } else {
                    calState.phase = 'returning';
                    calState.animT = 0;
                    calState.animDur = 0.9;
                }
            });

            // 根据当前旋转角计算页面沿杆的 z 偏移：
            // 前半圈（页在前方）保持板前层叠位置，翻过顶部（rot > π）后平滑滑到板后层叠位置
            function calZFor(pg, rot) {
                const kk = smooth(Math.max(0, Math.min(1, (rot - Math.PI) / Math.PI)));
                return pg.zInit + (pg.zFlip - pg.zInit) * kk;
            }

            function updateCal(dt) {
                if (calState.phase === 'idle') return;
                calState.animT += dt;
                const e = calState.animT;
                const k = smooth(Math.min(e / calState.animDur, 1));
                if (calState.phase === 'flipping') {
                    const pg = calState.animPage;
                    const rot = pg.initRot + (pg.flippedRot - pg.initRot) * k;
                    pg.grp.rotation.x = rot;
                    pg.mesh.position.z = calZFor(pg, rot);
                    if (e >= calState.animDur) {
                        pg.grp.rotation.x = pg.flippedRot;
                        pg.mesh.position.z = pg.zFlip;
                        calState.month++;
                        calState.phase = 'idle';
                    }
                } else if (calState.phase === 'returning') {
                    for (const pg of calPages) {
                        const rot = pg.flippedRot + (pg.initRot - pg.flippedRot) * k;
                        pg.grp.rotation.x = rot;
                        pg.mesh.position.z = calZFor(pg, rot);
                    }
                    if (e >= calState.animDur) {
                        for (const pg of calPages) {
                            pg.grp.rotation.x = pg.initRot;
                            pg.mesh.position.z = pg.zInit;
                        }
                        calState.month = 1;
                        calState.phase = 'idle';
                    }
                }
            }

            /* ========================================================== */
            /* —— 魔法书本 —— */
            /* ========================================================== */
            const bookG = new THREE.Group();
            bookG.position.set(2.58, TBL_TOP + 0.001, -2.80);
            bookG.rotation.y = -0.35;
            scene.add(bookG);
            let coverPivot;
            let spineG;
            const flipperPivots = [];
            const fanPivots = [];
            const FAN_FIN = [0.40, 0.80, 1.20, 1.60, 2.00, 2.40, 2.80];
            const COVER_FIN = Math.PI;
            const COVER_Y0 = 0.039;
            const COVER_Y1 = 0.006;
            const FLIP_CLOSED_Y = [];
            const FLIP_OPEN_Y = [];
            for (let i = 0; i < 6; i++) {
                FLIP_CLOSED_Y.push(0.0222 + i * 0.0019);
                FLIP_OPEN_Y.push(0.0128 + i * 0.0019);
            }
            {
                const covMat = LITMAT(0x7a4638, { polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 });
                const covEdge = new THREE.LineBasicMaterial({ color: 0x4a2820 });
                const pgMat = LITMAT(0xf3ecd8, { polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 });
                const pgEdge = new THREE.LineBasicMaterial({ color: 0xb8ad8e });

                function plate(w, t, d, mat, emat) {
                    const g = new THREE.BoxGeometry(w, t, d);
                    const grp = new THREE.Group();
                    const m = new THREE.Mesh(g, mat);
                    m.position.x = w / 2;
                    grp.add(m);
                    const e = new THREE.LineSegments(new THREE.EdgesGeometry(g), emat);
                    e.position.x = w / 2;
                    grp.add(e);
                    return grp;
                }

                function pageStack(count) {
                    const grp = new THREE.Group();
                    const t = 0.0012, gap = 0.00025;
                    for (let i = 0; i < count; i++) {
                        const pg = plate(0.19, t, 0.245, pgMat, pgEdge);
                        pg.position.y = i * (t + gap);
                        grp.add(pg);
                    }
                    return grp;
                }
                const back = plate(0.20, 0.012, 0.26, covMat, covEdge);
                back.position.set(0, 0.006, 0);
                bookG.add(back);
                const rightStack = pageStack(6);
                rightStack.position.set(0, 0.0125, 0);
                bookG.add(rightStack);
                for (let i = 0; i < 6; i++) {
                    const pg = plate(0.19, 0.0016, 0.245, pgMat, pgEdge);
                    pg.position.set(0, FLIP_CLOSED_Y[i], 0);
                    bookG.add(pg);
                    flipperPivots.push(pg);
                }
                for (let i = 0; i < 7; i++) {
                    const pg = plate(0.19, 0.0016, 0.245, pgMat, pgEdge);
                    pg.position.set(0, 0.0222 + i * 0.0009, 0);
                    pg.visible = false;
                    bookG.add(pg);
                    fanPivots.push(pg);
                }
                coverPivot = plate(0.20, 0.012, 0.26, covMat, covEdge);
                coverPivot.position.set(0, COVER_Y0, 0);
                bookG.add(coverPivot);
                const SPINE_R = 0.0225;
                const spineGeo = new THREE.CylinderGeometry(SPINE_R, SPINE_R, 0.27, 12, 1, false, 0, Math.PI);
                spineGeo.rotateX(Math.PI / 2);
                const spineMat = LITMAT(0x7a4638, { side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 });
                spineG = new THREE.Group();
                spineG.position.set(0, SPINE_R, 0);
                spineG.rotation.z = Math.PI;
                spineG.add(new THREE.Mesh(spineGeo, spineMat));
                spineG.add(new THREE.LineSegments(new THREE.EdgesGeometry(spineGeo, 10), covEdge));
                bookG.add(spineG);
            }
            const bookState = { phase: 'closed', t0: 0 };
            regMagic(named(bookG, 'bookG', '翻阅二楼魔法书'), () => {
                const s = bookState;
                if (s.phase === 'closed') {
                    s.phase = 'opening';
                    s.t0 = performance.now() * 0.001;
                } else if (s.phase === 'open') {
                    s.phase = 'closing';
                    s.t0 = performance.now() * 0.001;
                }
            });
            const GLYPH_SYMS = ['✦', '☾', '✧', '∴', '⟡', '✱', '☽', '✸', '❖', '✺', '✜', '✻'];
            const GLYPH_COLS = ['#ff6a4a', '#ffd94a', '#6affd9', '#6aa8ff', '#c86aff', '#ff6ad5', '#fff2b0'];
            const glyphTexCache = {};

            function getGlyphTex(sym, col) {
                const key = sym + col;
                if (glyphTexCache[key]) return glyphTexCache[key];
                const cv = document.createElement('canvas');
                cv.width = 128;
                cv.height = 128;
                const cx = cv.getContext('2d');
                cx.font = '84px serif';
                cx.textAlign = 'center';
                cx.textBaseline = 'middle';
                cx.shadowColor = col;
                cx.shadowBlur = 22;
                cx.fillStyle = col;
                cx.fillText(sym, 64, 68);
                cx.shadowBlur = 0;
                cx.fillStyle = '#ffffff';
                cx.fillText(sym, 64, 68);
                const tex = new THREE.CanvasTexture(cv);
                glyphTexCache[key] = tex;
                return tex;
            }
            const glyphObjs = [];
            const glyphGeoShared = new THREE.PlaneGeometry(0.05, 0.05);

            function spawnGlyphs(n) {
                for (let i = 0; i < n; i++) {
                    const sym = GLYPH_SYMS[Math.floor(Math.random() * GLYPH_SYMS.length)];
                    const col = GLYPH_COLS[Math.floor(Math.random() * GLYPH_COLS.length)];
                    const m = new THREE.Mesh(
                        glyphGeoShared,
                        new THREE.MeshBasicMaterial({ map: getGlyphTex(sym, col), transparent: true, opacity: 0, depthWrite: false })
                    );
                    m.renderOrder = 11;
                    m.position.set(
                        bookG.position.x + (Math.random() - 0.5) * 0.12,
                        bookG.position.y + 0.10 + Math.random() * 0.03,
                        bookG.position.z + (Math.random() - 0.5) * 0.10
                    );
                    scene.add(m);
                    glyphObjs.push({
                        m: m,
                        v: V((Math.random() - 0.5) * 0.06, 0.10 + Math.random() * 0.07, (Math.random() - 0.5) * 0.06),
                        life: 1.8 + Math.random() * 1.0,
                        t: 0,
                        ph: Math.random() * 6.28,
                        rs: (Math.random() - 0.5) * 3
                    });
                }
            }

            function updateGlyphs(time, dt) {
                for (let i = glyphObjs.length - 1; i >= 0; i--) {
                    const g = glyphObjs[i];
                    g.t += dt;
                    if (g.t >= g.life) {
                        scene.remove(g.m);
                        g.m.material.dispose();
                        glyphObjs.splice(i, 1);
                        continue;
                    }
                    g.m.position.addScaledVector(g.v, dt);
                    g.m.position.x += Math.sin(time * 3 + g.ph) * 0.0004;
                    g.v.multiplyScalar(Math.max(0, 1 - 0.25 * dt));
                    const fade = g.t / (g.life - 0.7);
                    g.m.material.opacity = Math.min(1, g.t / 0.25) * (1 - smooth(Math.max(0, Math.min(1, fade))));
                    const sc = 0.8 + 0.3 * Math.abs(Math.sin(time * 4 + g.ph));
                    g.m.scale.set(sc, sc, sc);
                    g.m.quaternion.copy(camera.quaternion);
                    g.m.rotation.z += g.rs * dt;
                }
            }
            let bookGlyphT = 0;

            function updateBook(time, dt) {
                const s = bookState;
                const e = time - s.t0;
                const ck = Math.max(0, Math.min(1, coverPivot.rotation.z / Math.PI));
                spineG.rotation.z = Math.PI + (Math.PI / 2) * ck;
                spineG.position.y = 0.0225 + (0.008 - 0.0225) * ck;
                const ss = 1 - 0.3 * ck;
                spineG.scale.set(ss, ss, 1);
                if (s.phase === 'opening') {
                    const CO = 0.55, W = 0.18;
                    const k = smooth(Math.min(e / CO, 1));
                    coverPivot.rotation.z = COVER_FIN * k;
                    coverPivot.position.y = COVER_Y0 + (COVER_Y1 - COVER_Y0) * k;
                    if (e >= CO + W) {
                        coverPivot.rotation.z = COVER_FIN;
                        coverPivot.position.y = COVER_Y1;
                        s.phase = 'flipping';
                        s.t0 = time;
                    }
                } else if (s.phase === 'flipping') {
                    const D = 0.10, DUR = 0.13, W = 0.25;
                    for (let i = 0; i < 6; i++) {
                        const kk = smooth(Math.max(0, Math.min(1, (e - i * D) / DUR)));
                        flipperPivots[i].rotation.z = 3.05 * kk;
                        flipperPivots[i].position.y = FLIP_OPEN_Y[i] + (FLIP_CLOSED_Y[i] - FLIP_OPEN_Y[i]) * (1 - kk);
                    }
                    if (e >= 5 * D + DUR + W) {
                        for (const fp of fanPivots) fp.visible = true;
                        s.phase = 'fanning';
                        s.t0 = time;
                    }
                } else if (s.phase === 'fanning') {
                    const F = 0.40;
                    const k = smooth(Math.min(e / F, 1));
                    for (let i = 0; i < 7; i++) {
                        fanPivots[i].rotation.z = FAN_FIN[i] * k;
                    }
                    if (e >= F) {
                        s.phase = 'open';
                        spawnGlyphs(8);
                        bookGlyphT = 0.45;
                    }
                } else if (s.phase === 'open') {
                    bookGlyphT -= dt;
                    if (bookGlyphT <= 0 && glyphObjs.length < 16) {
                        spawnGlyphs(1);
                        bookGlyphT = 0.45;
                    }
                } else if (s.phase === 'closing') {
                    const FAN = 0.35, W1 = 0.15;
                    const D = 0.08, DUR = 0.12, W2 = 0.22, CO = 0.50;
                    const tFanEnd = FAN;
                    const tFlipStart = FAN + W1;
                    const tFlipEnd = tFlipStart + 5 * D + DUR;
                    const tCoverStart = tFlipEnd + W2;
                    const tEnd = tCoverStart + CO;
                    if (e < tFanEnd) {
                        const k = smooth(e / FAN);
                        for (let i = 0; i < 7; i++) {
                            fanPivots[i].rotation.z = FAN_FIN[i] * (1 - k);
                        }
                    } else {
                        for (const fp of fanPivots) {
                            fp.visible = false;
                            fp.rotation.z = 0;
                        }
                    }
                    for (let i = 0; i < 6; i++) {
                        const j = 5 - i;
                        const kk = smooth(Math.max(0, Math.min(1, (e - tFlipStart - i * D) / DUR)));
                        flipperPivots[j].rotation.z = 3.05 * (1 - kk);
                        flipperPivots[j].position.y = FLIP_OPEN_Y[j] + (FLIP_CLOSED_Y[j] - FLIP_OPEN_Y[j]) * kk;
                    }
                    if (e >= tCoverStart) {
                        const k2 = smooth(Math.min((e - tCoverStart) / CO, 1));
                        coverPivot.rotation.z = COVER_FIN * (1 - k2);
                        coverPivot.position.y = COVER_Y1 + (COVER_Y0 - COVER_Y1) * k2;
                    }
                    if (e >= tEnd) {
                        coverPivot.rotation.z = 0;
                        coverPivot.position.y = COVER_Y0;
                        for (let i = 0; i < 6; i++) {
                            flipperPivots[i].rotation.z = 0;
                            flipperPivots[i].position.y = FLIP_CLOSED_Y[i];
                        }
                        s.phase = 'closed';
                    }
                }
            }

            /* ========================================================== */
            /* 18.5 星象仪 */
            /* ========================================================== */
            let magicOn = false, magicP = 0;
            const GOLD = new THREE.LineBasicMaterial({ color: 0xc9a227 });
            const GOLDL = new THREE.LineBasicMaterial({ color: 0xb8912a });
            const astro = new THREE.Group();
            astro.position.set(1.75, TBL_TOP, -2.72);
            scene.add(astro);
            put(edge(new THREE.CylinderGeometry(0.15, 0.19, 0.09, 10)), 0, 0.045, 0, 0, 0, 0, astro);
            put(edge(new THREE.CylinderGeometry(0.055, 0.085, 0.16, 8)), 0, 0.17, 0, 0, 0, 0, astro);
            put(edge(new THREE.SphereGeometry(0.04, 8, 6)), 0, 0.265, 0, 0, 0, 0, astro);
            const tiltG = new THREE.Group();
            tiltG.position.y = 0.30;
            tiltG.rotation.z = 0.41;
            astro.add(tiltG);
            const spinG = new THREE.Group();
            spinG.position.y = 0.16;
            tiltG.add(spinG);
            put(edge(new THREE.CylinderGeometry(0.011, 0.011, 0.60, 6)), 0, 0, 0, 0, 0, 0, spinG);
            put(edge(new THREE.SphereGeometry(0.062, 10, 8), 1, GOLD), 0, 0, 0, 0, 0, 0, spinG);
            put(edge(new THREE.TorusGeometry(0.27, 0.011, 6, 34), 1, GOLD), 0, 0, 0, 0, 0, Math.PI / 2, spinG);
            put(edge(new THREE.TorusGeometry(0.27, 0.011, 6, 34), 1, GOLD), 0, 0, 0, 0, 0, 0, spinG);
            const innerG = new THREE.Group();
            spinG.add(innerG);
            put(edge(new THREE.TorusGeometry(0.21, 0.009, 6, 28), 1, GOLDL), 0, 0, 0, Math.PI / 3, 0, Math.PI / 4, innerG);
            put(edge(new THREE.TorusGeometry(0.15, 0.008, 6, 24), 1, GOLDL), 0, 0, 0, Math.PI / 2, 0.8, 0, innerG);

            function glowBall(r, op) {
                const m = new THREE.Mesh(new THREE.SphereGeometry(r, 16, 12), new THREE.MeshBasicMaterial({ color: 0xffe08a, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false }));
                m.renderOrder = 9;
                m.userData.maxOp = op;
                spinG.add(m);
                return m;
            }
            const glows = [glowBall(0.10, 0.55), glowBall(0.20, 0.28), glowBall(0.34, 0.12)];
            regMagic(named(astro, 'astro', '启动二楼星象仪'), () => { magicOn = !magicOn; });

            /* ========================================================== */
            /* 18.6 二楼夜幕 */
            /* ========================================================== */
            const veilShape = new THREE.Shape();
            veilShape.moveTo(-3.8, 0);
            veilShape.lineTo(3.8, 0);
            veilShape.lineTo(3.8, 1.35);
            veilShape.lineTo(0.0, 3.20);
            veilShape.lineTo(-3.8, 1.35);
            veilShape.closePath();
            const veilGeo = new THREE.ExtrudeGeometry(veilShape, { depth: 7.6, bevelEnabled: false });
            veilGeo.translate(0, 0, -3.8);
            veilGeo.translate(0, FLOOR_TOP, 0);
            const veil = new THREE.Mesh(veilGeo, new THREE.MeshBasicMaterial({ color: 0x5f5480, transparent: true, opacity: 0, depthWrite: false, side: THREE.DoubleSide }));
            veil.renderOrder = 4;
            scene.add(veil);

            /* ========================================================== */
            /* 18.7 宇宙星空粒子系统 */
            /* ========================================================== */
            const STAR_COLORS = [0xffffff, 0xbfd8ff, 0xffe9b0, 0xd9c1ff, 0x9fd8ff, 0xc9a2ff, 0x9ffce8, 0xffd166];
            const VIVID_COLORS = [0xff2255, 0x22ee66, 0x00b4ff, 0xffee00, 0xff00cc, 0x00ffe0];
            const magicParts = [];

            function addHalo(parent, color, r, opIn, opOut) {
                const h1 = new THREE.Mesh(new THREE.SphereGeometry(r, 10, 8), new THREE.MeshBasicMaterial({ color: color, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false }));
                const h2 = new THREE.Mesh(new THREE.SphereGeometry(r * 1.5, 10, 8), new THREE.MeshBasicMaterial({ color: color, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false }));
                h1.renderOrder = 7;
                h2.renderOrder = 7;
                parent.add(h1);
                parent.add(h2);
                return { h1: h1, h2: h2, opIn: opIn, opOut: opOut };
            }
            for (let i = 0; i < 96; i++) {
                const typ = i % 6;
                const g = new THREE.Group();
                let cl;
                if (typ === 5) {
                    cl = VIVID_COLORS[i % VIVID_COLORS.length];
                    g.add(new THREE.Mesh(new THREE.SphereGeometry(0.012, 8, 6), new THREE.MeshBasicMaterial({ color: cl })));
                    g.userData.halo = addHalo(g, cl, 0.028, 0.42, 0.14);
                    g.userData.vivid = true;
                } else {
                    cl = STAR_COLORS[i % STAR_COLORS.length];
                    if (typ === 0) {
                        g.add(new THREE.Mesh(new THREE.OctahedronGeometry(0.013), new THREE.MeshBasicMaterial({ color: cl })));
                        g.userData.halo = addHalo(g, cl, 0.026, 0.35, 0.12);
                        g.userData.sharp = true;
                    } else if (typ === 1) {
                        g.add(new THREE.Mesh(new THREE.SphereGeometry(0.017, 8, 6), LITMAT(0xffffff)));
                        const spikeMat = new THREE.LineBasicMaterial({ color: cl, transparent: true, opacity: 0 });
                        const spikeLen = 0.075;
                        g.add(new THREE.LineSegments(
                            new THREE.BufferGeometry().setFromPoints([
                                V(-spikeLen, 0, 0), V(spikeLen, 0, 0),
                                V(0, -spikeLen * 0.7, 0), V(0, spikeLen * 0.7, 0)
                            ]), spikeMat
                        ));
                        g.userData.spikes = spikeMat;
                        g.userData.halo = addHalo(g, cl, 0.040, 0.45, 0.16);
                    } else if (typ === 2) {
                        g.add(new THREE.Mesh(
                            new THREE.SphereGeometry(0.015, 10, 8),
                            new THREE.MeshBasicMaterial({ color: cl, transparent: true, opacity: 0.75 })
                        ));
                        g.userData.halo = addHalo(g, cl, 0.070, 0.30, 0.22);
                        g.userData.nebula = true;
                    } else if (typ === 3) {
                        g.add(new THREE.Mesh(new THREE.SphereGeometry(0.016, 8, 6), LITMAT(0xffffff)));
                        g.userData.tails = [];
                        for (let s = 1; s <= 4; s++) {
                            const tp = new THREE.Mesh(
                                new THREE.SphereGeometry(0.016 * (1 - (s - 1) * 0.16), 6, 5),
                                new THREE.MeshBasicMaterial({ color: cl, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false })
                            );
                            tp.renderOrder = 7;
                            g.add(tp);
                            g.userData.tails.push({ m: tp, s: s });
                        }
                        g.userData.halo = addHalo(g, cl, 0.036, 0.40, 0.14);
                    } else {
                        g.userData.cluster = [];
                        for (let c = 0; c < 3; c++) {
                            const sg = new THREE.Group();
                            sg.add(new THREE.Mesh(new THREE.OctahedronGeometry(0.009), new THREE.MeshBasicMaterial({ color: c === 0 ? 0xffffff : cl })));
                            g.add(sg);
                            g.userData.cluster.push({ g: sg, ph: c * 2.09 });
                        }
                        g.userData.halo = addHalo(g, cl, 0.042, 0.22, 0.10);
                    }
                }
                g.visible = false;
                const th = Math.random() * 6.28, orbR = 1.0 + Math.random() * 2.6;
                g.userData.p = {
                    cx: Math.cos(th) * orbR * 0.85,
                    cz: Math.sin(th) * orbR,
                    y0: FY + 0.40 + Math.random() * 2.5,
                    ph: Math.random() * 6.28,
                    sp: 0.10 + Math.random() * 0.28,
                    bob: 0.06 + Math.random() * 0.10,
                    rs: (Math.random() - 0.5) * 0.012
                };
                scene.add(g);
                magicParts.push(g);
            }

            /* ========================================================== */
            /* 18.8 小魔女计划板 */
            /* ========================================================== */
            const boardG = new THREE.Group();
            boardG.position.set(-2.9, FY, 2.8);
            boardG.rotation.y = 2.33;
            scene.add(boardG);
            const boardTilt = new THREE.Group();
            boardTilt.rotation.x = -0.09;
            boardG.add(boardTilt);
            const boardCanvas = document.createElement('canvas');
            boardCanvas.width = 512;
            boardCanvas.height = 392;
            const bctx = boardCanvas.getContext('2d');

            function drawBoardFace() {
                bctx.fillStyle = '#2f4136';
                bctx.fillRect(0, 0, 512, 392);
                for (let i = 0; i < 340; i++) {
                    bctx.fillStyle = 'rgba(255,255,255,' + (Math.random() * 0.045).toFixed(3) + ')';
                    bctx.fillRect(Math.random() * 512, Math.random() * 392, 2, 2);
                }
                const chalk = 'rgba(238,244,238,0.88)';
                bctx.fillStyle = chalk;
                bctx.strokeStyle = chalk;
                bctx.font = '34px serif';
                bctx.textAlign = 'center';
                bctx.textBaseline = 'alphabetic';
                bctx.fillText('✦ ✧ ❖ ✧ ✦', 256, 52);
                bctx.lineWidth = 2;
                bctx.beginPath();
                bctx.moveTo(120, 68);
                bctx.lineTo(392, 68);
                bctx.stroke();
                bctx.beginPath();
                bctx.moveTo(150, 76);
                bctx.lineTo(362, 76);
                bctx.stroke();
                bctx.lineWidth = 2.2;
                bctx.beginPath();
                bctx.arc(120, 215, 62, 0, 7);
                bctx.stroke();
                bctx.beginPath();
                bctx.arc(120, 215, 40, 0, 7);
                bctx.stroke();
                bctx.beginPath();
                bctx.moveTo(120, 162);
                bctx.lineTo(167, 246);
                bctx.lineTo(73, 246);
                bctx.closePath();
                bctx.stroke();
                bctx.beginPath();
                bctx.moveTo(120, 268);
                bctx.lineTo(73, 184);
                bctx.lineTo(167, 184);
                bctx.closePath();
                bctx.stroke();
                for (let k = 0; k < 8; k++) {
                    const a = k * Math.PI / 4;
                    bctx.beginPath();
                    bctx.moveTo(120 + Math.cos(a) * 62, 215 + Math.sin(a) * 62);
                    bctx.lineTo(120 + Math.cos(a) * 70, 215 + Math.sin(a) * 70);
                    bctx.stroke();
                }
                bctx.font = '22px serif';
                bctx.fillText('✦', 120, 223);
                bctx.textAlign = 'left';
                bctx.font = '26px serif';
                bctx.fillText('△ + ◯ ⇒ ✦', 245, 130);
                bctx.fillText('∴ ✦ ∝ ☽', 262, 172);
                bctx.fillText('☾ ∝ ✱ ∝ ❍', 248, 214);
                bctx.fillText('⟡ ☽ → ● ⟡', 250, 258);
                bctx.fillText('☽ ◐ ● ◑ ☾', 250, 308);
                bctx.font = '16px serif';
                bctx.fillText('✧', 60, 110);
                bctx.fillText('✦', 440, 100);
                bctx.fillText('✧', 470, 225);
                bctx.fillText('✦', 62, 335);
                bctx.fillText('✧', 310, 350);
                bctx.fillText('❖', 455, 175);

                function sticker(x, y, w, h, col, rot) {
                    bctx.save();
                    bctx.translate(x, y);
                    bctx.rotate(rot);
                    bctx.fillStyle = col;
                    bctx.fillRect(-w / 2, -h / 2, w, h);
                    bctx.strokeStyle = 'rgba(0,0,0,0.35)';
                    bctx.lineWidth = 2;
                    bctx.strokeRect(-w / 2, -h / 2, w, h);
                    bctx.fillStyle = 'rgba(255,255,255,0.45)';
                    bctx.fillRect(-w / 2 - 8, -h / 2 - 6, 16, 10);
                    bctx.restore();
                }
                sticker(455, 335, 46, 34, '#ffd166', 0.3);
                sticker(52, 185, 38, 30, '#ff8fab', -0.35);
                sticker(462, 58, 36, 28, '#8fd6ff', 0.15);
                boardTex.needsUpdate = true;
            }
            const boardTex = new THREE.CanvasTexture(boardCanvas);
            drawBoardFace();
            put(log(1.55, 0.035), -0.56, 0.77, 0.04, 0.05, 0, 0.05, boardTilt);
            put(log(1.55, 0.035), 0.56, 0.77, 0.04, 0.05, 0, -0.05, boardTilt);
            put(log(1.40, 0.035), 0.00, 0.70, -0.32, 0.30, 0, 0, boardTilt);
            put(log(1.10, 0.025), 0.00, 0.45, 0.06, 0, 0, Math.PI / 2, boardTilt);
            put(log(1.10, 0.025), 0.00, 1.30, 0.02, 0, 0, Math.PI / 2, boardTilt);
            put(box(1.27, 1.00, 0.06), 0, 1.00, 0, 0, 0, 0, boardTilt);
            {
                const woodSide = LITMAT(0xe8e2d0);
                const faceMat = new THREE.MeshBasicMaterial({ map: boardTex });
                const faceMesh = new THREE.Mesh(new THREE.BoxGeometry(1.13, 0.86, 0.03), [woodSide, woodSide, woodSide, woodSide, faceMat, woodSide]);
                faceMesh.position.set(0, 1.00, 0.032);
                boardTilt.add(faceMesh);
                const eLines = new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.BoxGeometry(1.13, 0.86, 0.03)), MAT);
                eLines.position.set(0, 1.00, 0.032);
                boardTilt.add(eLines);
            }
            put(box(1.20, 0.04, 0.14), 0, 0.54, 0.09, 0, 0, 0, boardTilt);
            const notes = [
                { col: '#ffe66d', txt: '采月光草', rz: 0.12, px: -0.40, py: 1.26 },
                { col: '#ffb3c6', txt: '归还魔法书', rz: -0.08, px: -0.05, py: 1.14 },
                { col: '#aecdff', txt: '作者：YIBI2333', rz: 0.18, px: 0.36, py: 0.84 }
            ];
            let noteEditing = 0;
            for (let i = 0; i < notes.length; i++) {
                const n = notes[i];
                n.canvas = document.createElement('canvas');
                n.canvas.width = 128;
                n.canvas.height = 128;
                n.ctx = n.canvas.getContext('2d');
                n.tex = new THREE.CanvasTexture(n.canvas);
                drawNote(i);
                const g = new THREE.Group();
                const sideMat = LITMAT(0xffffff);
                const faceMat = new THREE.MeshBasicMaterial({ map: n.tex });
                g.add(new THREE.Mesh(new THREE.BoxGeometry(0.17, 0.17, 0.008), [sideMat, sideMat, sideMat, sideMat, faceMat, sideMat]));
                g.add(new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.BoxGeometry(0.17, 0.17, 0.008)), MAT));
                g.position.set(n.px, n.py, 0.052);
                g.rotation.z = n.rz;
                boardTilt.add(g); n.object = g;
                regMagic(named(g, 'g', '编辑计划板便签'), () => openNoteEditor(i));
            }

            function drawNote(i) {
                const n = notes[i];
                const c = n.ctx;
                c.fillStyle = n.col;
                c.fillRect(0, 0, 128, 128);
                c.fillStyle = 'rgba(0,0,0,0.08)';
                c.fillRect(0, 112, 128, 16);
                c.fillStyle = 'rgba(255,255,255,0.55)';
                c.fillRect(44, 0, 40, 14);
                const len = Math.max(n.txt.length, 1);
                const size = len <= 3 ? 34 : len <= 5 ? 26 : len <= 7 ? 20 : 16;
                c.fillStyle = '#3a3a3a';
                c.font = 'bold ' + size + 'px "Microsoft YaHei", monospace';
                c.textAlign = 'center';
                c.textBaseline = 'middle';
                c.fillText(n.txt, 64, 68);
                n.tex.needsUpdate = true;
            }

            function openNoteEditor(i) {
                noteEditing = i;
                const ed = editorHost.querySelector('#noteEditor');
                const inp = editorHost.querySelector('#noteInput');
                inp.value = notes[i].txt;
                ed.classList.add('show');
                inp.focus();
                inp.select();
            }
            let eraserOpen = false, eraserT = 0;
            const eraserG = new THREE.Group();
            eraserG.position.set(-0.30, 0.585, 0.09);
            boardTilt.add(eraserG);
            put(box(0.18, 0.05, 0.08), 0, 0, 0, 0, 0, 0, eraserG);
            put(iline([[-0.08, 0.028, -0.035], [-0.08, 0.028, 0.035]]), 0, 0, 0, 0, 0, 0, eraserG);
            regMagic(named(eraserG, 'eraserG', '翻转黑板擦'), () => { eraserOpen = !eraserOpen; });
            const GLYPHS = ['✦', '☾', '✧', '∴', '⟡', '✱', '☽', '✸'];
            const GLYPH_WARM = ['#fff3c9', '#ffd97a'];
            const GLYPH_COOL = ['#d9fbff', '#8ff3ff'];
            const glyphCanvas = document.createElement('canvas');
            glyphCanvas.width = 512;
            glyphCanvas.height = 200;
            const gctx = glyphCanvas.getContext('2d');
            const glyphTex = new THREE.CanvasTexture(glyphCanvas);
            const glyphPlane = new THREE.Mesh(new THREE.PlaneGeometry(1.0, 0.4), new THREE.MeshBasicMaterial({ map: glyphTex, transparent: true, opacity: 0, depthWrite: false }));
            glyphPlane.position.set(0, 0.95, 0.056);
            glyphPlane.renderOrder = 10;
            boardTilt.add(glyphPlane);

            function drawGlyphSet(curIdx, prog) {
                gctx.clearRect(0, 0, 512, 200);
                for (let i = 0; i < GLYPHS.length; i++) {
                    const gx = 40 + i * 62;
                    const gy = 100 + Math.sin(i * 1.3) * 14;
                    const warm = i % 2 === 1;
                    const col = warm ? GLYPH_WARM[0] : GLYPH_COOL[0];
                    const tr0 = warm ? 'rgba(255,243,201,0)' : 'rgba(217,251,255,0)';
                    gctx.save();
                    gctx.shadowColor = warm ? GLYPH_WARM[1] : GLYPH_COOL[1];
                    gctx.shadowBlur = 22;
                    gctx.font = 'bold 64px serif';
                    gctx.textAlign = 'center';
                    gctx.textBaseline = 'middle';
                    if (i < curIdx) {
                        gctx.fillStyle = col;
                        gctx.fillText(GLYPHS[i], gx, gy);
                    } else if (i === curIdx) {
                        const p = Math.max(0, Math.min(1, prog));
                        const top = gy - 38, bot = gy + 38;
                        const grad = gctx.createLinearGradient(0, top, 0, bot);
                        const wipe = top + (bot - top) * p;
                        const g0 = Math.max(0, (wipe - top) / (bot - top));
                        grad.addColorStop(0, col);
                        grad.addColorStop(Math.max(0.001, g0 - 0.02), col);
                        grad.addColorStop(Math.min(0.999, g0 + 0.02), tr0);
                        grad.addColorStop(1, tr0);
                        gctx.fillStyle = grad;
                        gctx.fillText(GLYPHS[i], gx, gy);
                    }
                    gctx.restore();
                }
                glyphTex.needsUpdate = true;
            }
            drawGlyphSet(0, 0);
            const chalkG = new THREE.Group();
            const CHALK_HOME = V(0.18, 0.578, 0.09);
            chalkG.position.copy(CHALK_HOME);
            boardTilt.add(chalkG);
            put(edge(new THREE.CylinderGeometry(0.013, 0.013, 0.11, 8)), 0, 0, 0, 0, 0, Math.PI / 2, chalkG);
            put(edge(new THREE.CircleGeometry(0.011, 8)), 0.056, 0, 0, 0, Math.PI / 2, 0, chalkG);
            const chalkState = { active: false, start: 0 };
            const glyphLocalX = i => ((40 + i * 62) / 512 - 0.5) * 1.0;
            const glyphLocalY = i => 0.95 - (Math.sin(i * 1.3) * 14) / 200 * 0.4;
            const smooth = k => k * k * (3 - 2 * k);
            regMagic(named(chalkG, 'chalkG', '让粉笔画画'), () => {
                if (!chalkState.active) {
                    chalkState.active = true;
                    chalkState.start = performance.now() * 0.001;
                }
            });

            function updateChalk(time) {
                if (!chalkState.active) return;
                const RISE = 0.7, WPS = 0.55, HOLD = 1.8, FADE = 0.8, FALL = 0.7;
                const N = GLYPHS.length;
                const tWrite = RISE + N * WPS;
                const tHold = tWrite + HOLD;
                const tFade = tHold + FADE;
                const tEnd = tFade + FALL;
                const e = time - chalkState.start;
                if (e < RISE) {
                    const k = smooth(e / RISE);
                    const i = 0;
                    chalkG.position.lerpVectors(CHALK_HOME, V(glyphLocalX(i) + 0.06, glyphLocalY(i) + 0.05, 0.10), k);
                    chalkG.position.y += Math.sin(e * 10) * 0.02 * k;
                    glyphPlane.material.opacity = 0;
                } else if (e < tWrite) {
                    const k = (e - RISE) / WPS;
                    const i = Math.min(Math.floor(k), N - 1);
                    const prog = k - i;
                    drawGlyphSet(i, prog);
                    glyphPlane.material.opacity = Math.min(1, (e - RISE) * 3);
                    const revealY = glyphLocalY(i) + (prog - 0.5) * 0.15;
                    chalkG.position.set(
                        glyphLocalX(i) + 0.06 + Math.sin(time * 26) * 0.012,
                        Math.min(glyphLocalY(i) + 0.05, revealY + 0.03) + Math.sin(time * 19) * 0.008, 0.10
                    );
                } else if (e < tHold) {
                    drawGlyphSet(N, 1);
                    glyphPlane.material.opacity = 0.75 + 0.25 * Math.sin(time * 4);
                    const i = N - 1;
                    chalkG.position.set(glyphLocalX(i) + 0.06, glyphLocalY(i) + 0.05, 0.10);
                } else if (e < tFade) {
                    glyphPlane.material.opacity = Math.max(0, 1 - (e - tHold) / FADE);
                    const i = N - 1;
                    chalkG.position.set(glyphLocalX(i) + 0.06, glyphLocalY(i) + 0.05, 0.10);
                } else if (e < tEnd) {
                    const k = smooth((e - tFade) / FALL);
                    glyphPlane.material.opacity = 0;
                    chalkG.position.lerpVectors(V(glyphLocalX(N - 1) + 0.06, glyphLocalY(N - 1) + 0.05, 0.10), CHALK_HOME, k);
                } else {
                    chalkState.active = false;
                    glyphPlane.material.opacity = 0;
                    drawGlyphSet(0, 0);
                    chalkG.position.copy(CHALK_HOME);
                }
            }
            const SCROLL_R = 0.055;

            function scrollRoll(x, z, ry, y) {
                const s = new THREE.Group();
                const body = edge(new THREE.CylinderGeometry(SCROLL_R, SCROLL_R, 0.52, 10));
                body.rotation.z = Math.PI / 2;
                s.add(body);
                for (const ex of [-0.26, 0.26]) {
                    const c = edge(new THREE.CircleGeometry(SCROLL_R * 0.9, 10), 1, IN_MAT);
                    c.position.x = ex;
                    c.rotation.y = Math.sign(ex) * Math.PI / 2;
                    s.add(c);
                }
                const band = edge(new THREE.TorusGeometry(SCROLL_R + 0.003, 0.012, 6, 16));
                band.rotation.y = Math.PI / 2;
                band.position.x = 0.10;
                s.add(band);
                s.position.set(x, y !== undefined ? y : FY + SCROLL_R, z);
                s.rotation.y = ry;
                scene.add(s);
            }
            scrollRoll(-3.42, 3.28, 0.42);
            scrollRoll(-3.44, 3.50, 0.42);
            scrollRoll(-3.43, 3.39, 0.42, FY + SCROLL_R * (1 + Math.sqrt(3)));
            scrollRoll(-3.72, 3.02, 1.05);

            /* ========================================================== */
            /* 18.9 左墙中央的魔法杖 */
            /* ========================================================== */
            const WAND_Y = FY + 1.18;
            const WAND_Z = 0;
            const HOOK_X = -3.72;
            const WAND_REST = V(HOOK_X, WAND_Y - 0.012, WAND_Z);
            const WAND_HOVER = V(-2.95, FY + 1.60, -0.10);
            const CAST_POS = V(-0.60, FY + 1.50, 0.15);
            const wandWoodMat = LITMAT(0xcaa273, { polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 });
            const wandDarkMat = LITMAT(0x8a6238, { polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 });
            const wandEdgeMat = new THREE.LineBasicMaterial({ color: 0x5a4128 });

            function woodPart(g, mat) {
                const grp = new THREE.Group();
                grp.add(new THREE.Mesh(g, mat || wandWoodMat));
                grp.add(new THREE.LineSegments(new THREE.EdgesGeometry(g, 20), wandEdgeMat));
                return grp;
            }
            const hookArcPts = [];
            for (let k = 0; k <= 22; k++) {
                const a = Math.PI * 0.75 + k / 22 * Math.PI * 1.5;
                hookArcPts.push(V(Math.cos(a) * 0.058, Math.sin(a) * 0.058, 0));
            }
            for (const hz of [WAND_Z - 0.30, WAND_Z + 0.30]) {
                put(box(0.03, 0.18, 0.08), -3.865, WAND_Y, hz);
                put(log(0.15, 0.013), -3.79, WAND_Y, hz, 0, 0, Math.PI / 2);
                const hook = woodPart(new THREE.TorusGeometry(0.058, 0.011, 6, 16, Math.PI * 1.5), wandDarkMat);
                hook.position.set(HOOK_X, WAND_Y, hz);
                hook.rotation.z = Math.PI * 0.75;
                scene.add(hook);
                const outline = makeLineLoop(new THREE.BufferGeometry().setFromPoints(hookArcPts), wandEdgeMat);
                outline.position.set(HOOK_X, WAND_Y, hz);
                scene.add(outline);
            }
            const wandG = new THREE.Group();
            wandG.position.copy(WAND_REST);
            scene.add(wandG);
            {
                const main = woodPart(new THREE.CylinderGeometry(0.014, 0.022, 0.72, 10));
                main.rotation.x = Math.PI / 2;
                main.position.z = 0.00;
                wandG.add(main);
                const tip = woodPart(new THREE.CylinderGeometry(0.008, 0.014, 0.30, 10));
                tip.rotation.x = Math.PI / 2;
                tip.position.z = 0.51;
                wandG.add(tip);
                const knob = woodPart(new THREE.SphereGeometry(0.034, 10, 8), wandDarkMat);
                knob.position.z = -0.40;
                wandG.add(knob);
                const guard = woodPart(new THREE.TorusGeometry(0.030, 0.008, 6, 14), wandDarkMat);
                guard.position.z = -0.28;
                wandG.add(guard);
            }
            const crystalG = new THREE.Group();
            crystalG.position.set(0, 0, 0.78);
            wandG.add(crystalG);
            const cryGeo = new THREE.OctahedronGeometry(0.055);
            cryGeo.scale(0.8, 0.8, 1.9);
            const crystalMat = new THREE.MeshBasicMaterial({ color: 0xd8dce0, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 });
            crystalG.add(new THREE.Mesh(cryGeo, crystalMat));
            crystalG.add(new THREE.LineSegments(new THREE.EdgesGeometry(cryGeo, 1), new THREE.LineBasicMaterial({ color: 0x8a9096 })));
            const cryCore = new THREE.Mesh(new THREE.SphereGeometry(0.018, 8, 6), new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.75, blending: THREE.AdditiveBlending, depthWrite: false }));
            crystalG.add(cryCore);

            function wandGlowSphere(r, op) {
                const m = new THREE.Mesh(new THREE.SphereGeometry(r, 12, 10), new THREE.MeshBasicMaterial({ color: 0xd8dce0, transparent: true, opacity: op, blending: THREE.AdditiveBlending, depthWrite: false }));
                m.scale.set(0.8, 0.8, 1.5);
                m.renderOrder = 9;
                crystalG.add(m);
                return m;
            }
            const wGlow1 = wandGlowSphere(0.070, 0.15);
            const wGlow2 = wandGlowSphere(0.13, 0.05);
            const ELEMENTS = [
                { nm: 'fire', col: 0xff5a2a, glow: 0xff9a4a },
                { nm: 'water', col: 0x3c8aff, glow: 0x8fd4ff },
                { nm: 'ice', col: 0xaef0ff, glow: 0xe8fcff },
                { nm: 'earth', col: 0xc08a4a, glow: 0xe0b070 },
                { nm: 'bolt', col: 0xffe94a, glow: 0xfff8a0 },
                { nm: 'wind', col: 0x7dffb8, glow: 0xd0ffe4 }
            ];
            const loopLine = (pts, m) => makeLineLoop(new THREE.BufferGeometry().setFromPoints(pts), m);
            const openLine = (pts, m) => new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), m);

            function ringPts2(r, n) {
                const a = [];
                for (let i = 0; i < n; i++) {
                    const t = i / n * Math.PI * 2;
                    a.push(V(Math.cos(t) * r, Math.sin(t) * r, 0));
                }
                return a;
            }

            function polyPts2(r, k, rot) {
                const a = [];
                for (let i = 0; i < k; i++) {
                    const t = rot + i / k * Math.PI * 2;
                    a.push(V(Math.cos(t) * r, Math.sin(t) * r, 0));
                }
                return a;
            }

            function starPts2(rO, rI, k, rot) {
                const a = [];
                for (let i = 0; i < k * 2; i++) {
                    const t = rot + i / (k * 2) * Math.PI * 2;
                    const r = i % 2 === 0 ? rO : rI;
                    a.push(V(Math.cos(t) * r, Math.sin(t) * r, 0));
                }
                return a;
            }

            function spiralPts2(rMax, turns, n, rot) {
                const a = [];
                for (let i = 0; i <= n; i++) {
                    const t = i / n;
                    const ang = rot + t * turns * Math.PI * 2;
                    a.push(V(Math.cos(ang) * t * rMax, Math.sin(ang) * t * rMax, 0));
                }
                return a;
            }

            function buildMagicCircle(el, idx) {
                const g = new THREE.Group();
                const m1 = new THREE.LineBasicMaterial({ color: el.col, transparent: true, opacity: 0.95 });
                const m2 = new THREE.LineBasicMaterial({ color: el.glow, transparent: true, opacity: 0.55 });
                m1.userData.op = 0.95;
                m2.userData.op = 0.55;
                g.add(loopLine(ringPts2(0.50, 56), m1));
                g.add(loopLine(ringPts2(0.44, 56), m2));
                g.add(loopLine(ringPts2(0.30, 48), m2));
                const tick = [];
                for (let i = 0; i < 24; i++) {
                    const a = i / 24 * Math.PI * 2;
                    tick.push(
                        V(Math.cos(a) * 0.44, Math.sin(a) * 0.44, 0),
                        V(Math.cos(a) * 0.50, Math.sin(a) * 0.50, 0)
                    );
                }
                g.add(new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(tick), m2));
                if (idx === 0) {
                    g.add(loopLine(polyPts2(0.36, 3, -Math.PI / 2), m1));
                    g.add(loopLine(polyPts2(0.20, 3, Math.PI / 2), m2));
                } else if (idx === 1) {
                    g.add(loopLine(polyPts2(0.36, 6, 0), m1));
                    g.add(loopLine(ringPts2(0.18, 32), m1));
                } else if (idx === 2) {
                    g.add(loopLine(polyPts2(0.36, 3, 0), m1));
                    g.add(loopLine(polyPts2(0.36, 3, Math.PI), m1));
                } else if (idx === 3) {
                    g.add(loopLine(polyPts2(0.34, 4, Math.PI / 4), m1));
                    g.add(loopLine(polyPts2(0.34, 4, 0), m2));
                } else if (idx === 4) {
                    g.add(loopLine(starPts2(0.38, 0.15, 5, -Math.PI / 2), m1));
                } else {
                    g.add(openLine(spiralPts2(0.40, 2.2, 90, 0), m1));
                    g.add(openLine(spiralPts2(0.40, 2.2, 90, Math.PI), m2));
                }
                g.userData.mats = [m1, m2];
                return g;
            }

            function hash01(s) {
                let h = 0;
                for (let i = 0; i < s.length; i++) {
                    h = (h * 31 + s.charCodeAt(i)) % 997;
                }
                return h / 997;
            }

            function jitterGeo(geo, amp) {
                const pa = geo.attributes.position;
                for (let i = 0; i < pa.count; i++) {
                    const k = pa.getX(i).toFixed(3) + ',' + pa.getY(i).toFixed(3) + ',' + pa.getZ(i).toFixed(3);
                    pa.setXYZ(i,
                        pa.getX(i) + (hash01(k + 'x') - 0.5) * 2 * amp,
                        pa.getY(i) + (hash01(k + 'y') - 0.5) * 2 * amp,
                        pa.getZ(i) + (hash01(k + 'z') - 0.5) * 2 * amp
                    );
                }
                geo.computeVertexNormals();
                return geo;
            }

            function makeSolidFlame(h, w, color, phase, speed) {
                const K = 20;
                const geom = new THREE.BufferGeometry();
                const pos = new Float32Array((K + 1) * 2 * 3);
                geom.setAttribute('position', new THREE.BufferAttribute(pos, 3));
                const idx = [];
                for (let k = 0; k < K; k++) {
                    const a = k * 2, b = k * 2 + 1, c = k * 2 + 2, d = k * 2 + 3;
                    idx.push(a, b, c, b, d, c);
                }
                geom.setIndex(idx);
                const mat = new THREE.MeshBasicMaterial({ color: color, depthWrite: false, side: THREE.DoubleSide });
                const grp = new THREE.Group();
                for (let i = 0; i < 3; i++) {
                    const mesh = new THREE.Mesh(geom, mat);
                    mesh.rotation.y = i * Math.PI / 3;
                    mesh.frustumCulled = false;
                    grp.add(mesh);
                }
                const f = { mesh: grp, geom: geom, h: h, w: w, phase: phase, speed: speed, K: K };
                f.update = time => {
                    const p = pos;
                    let i = 0;
                    for (let k = 0; k <= K; k++) {
                        const t = k / K;
                        const ww = w * Math.sin(Math.PI * (0.16 + 0.84 * t));
                        const wob = Math.sin(t * 5.2 - time * speed + phase) * 0.03 * t;
                        const y = -0.14 + t * h;
                        p[i++] = wob + ww;
                        p[i++] = y;
                        p[i++] = 0;
                        p[i++] = wob - ww;
                        p[i++] = y;
                        p[i++] = 0;
                    }
                    geom.attributes.position.needsUpdate = true;
                };
                return f;
            }

            function buildCreation(idx, el) {
                const g = new THREE.Group();
                const A = (col, op) => new THREE.MeshBasicMaterial({ color: col, transparent: true, opacity: op, blending: THREE.AdditiveBlending, depthWrite: false });
                if (idx === 0) {
                    const fOut = makeSolidFlame(0.46, 0.115, 0xc23c10, 0.0, 2.6);
                    const fMid = makeSolidFlame(0.36, 0.080, 0xff7a1a, 2.3, 3.1);
                    const fIn = makeSolidFlame(0.24, 0.045, 0xffd868, 4.1, 3.6);
                    g.add(fOut.mesh);
                    g.add(fMid.mesh);
                    g.add(fIn.mesh);
                    const embers = [];
                    for (let i = 0; i < 9; i++) {
                        const e = new THREE.Mesh(new THREE.OctahedronGeometry(0.014), A(0xff8c3a, 0.9));
                        e.userData.ph = i / 9;
                        e.userData.rd = Math.random() * 0.09;
                        g.add(e);
                        embers.push(e);
                    }
                    g.userData.update = time => {
                        fOut.update(time);
                        fMid.update(time);
                        fIn.update(time);
                        for (const e of embers) {
                            const p = (time * 0.85 + e.userData.ph) % 1;
                            const a = e.userData.ph * 6.28;
                            e.position.set(
                                Math.cos(a) * e.userData.rd * (1 - p),
                                -0.08 + p * 0.48,
                                Math.sin(a) * e.userData.rd * (1 - p)
                            );
                            const s = (1 - p) * 0.9 + 0.12;
                            e.scale.set(s, s, s);
                        }
                    };
                } else if (idx === 1) {
                    const wOuter = new THREE.MeshBasicMaterial({ color: 0x2f7fe8, transparent: true, opacity: 0.55 });
                    const wInner = new THREE.MeshBasicMaterial({ color: 0x9cc4ec, transparent: true, opacity: 0.60 });
                    const main = new THREE.Group();
                    main.add(new THREE.Mesh(new THREE.SphereGeometry(0.10, 14, 12), wOuter));
                    main.add(new THREE.Mesh(new THREE.SphereGeometry(0.082, 12, 10), wInner));
                    g.add(main);
                    const hi1 = new THREE.Mesh(new THREE.SphereGeometry(0.020, 8, 6), new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.9 }));
                    hi1.position.set(-0.038, 0.042, 0.052);
                    g.add(hi1);
                    const hi2 = new THREE.Mesh(new THREE.SphereGeometry(0.010, 8, 6), new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.9 }));
                    hi2.position.set(-0.018, 0.085, 0.030);
                    g.add(hi2);
                    const drops = [];
                    for (let i = 0; i < 6; i++) {
                        const d = new THREE.Group();
                        d.add(new THREE.Mesh(new THREE.SphereGeometry(0.026, 10, 8), wOuter));
                        d.add(new THREE.Mesh(new THREE.SphereGeometry(0.020, 8, 6), wInner));
                        const dh = new THREE.Mesh(new THREE.SphereGeometry(0.006, 6, 5), new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.85 }));
                        dh.position.set(-0.010, 0.011, 0.014);
                        d.add(dh);
                        d.userData.ph = i / 6;
                        g.add(d);
                        drops.push(d);
                    }
                    g.userData.update = time => {
                        const sq = 0.05 * Math.sin(time * 3.2);
                        main.scale.set(1 - sq, 1 + sq, 1 - sq);
                        main.rotation.y += 0.012;
                        const hs = 1 - sq * 0.5;
                        hi1.scale.set(hs, hs, hs);
                        hi2.scale.set(hs, hs, hs);
                        for (const d of drops) {
                            const a = time * 1.5 + d.userData.ph * 6.28;
                            const wob = 0.20 + 0.03 * Math.sin(time * 2 + d.userData.ph * 9);
                            d.position.set(Math.cos(a) * wob, Math.sin(a * 2 + d.userData.ph) * 0.09, Math.sin(a) * wob);
                            d.scale.setScalar(0.85 + 0.3 * Math.abs(Math.sin(a * 2)));
                        }
                    };
                } else if (idx === 2) {
                    function iceShard(r, h, tilt) {
                        const sg = new THREE.Group();
                        const mat = new THREE.MeshBasicMaterial({ color: 0xc8f4ff, transparent: true, opacity: 0.72, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 });
                        const eMat = new THREE.LineBasicMaterial({ color: 0xeafcff, transparent: true, opacity: 0.85 });
                        const bodyG = new THREE.CylinderGeometry(r, r, h, 6);
                        sg.add(new THREE.Mesh(bodyG, mat));
                        sg.add(new THREE.LineSegments(new THREE.EdgesGeometry(bodyG, 20), eMat));
                        const capG = new THREE.ConeGeometry(r, r * 1.6, 6);
                        const cap = new THREE.Mesh(capG, mat);
                        cap.position.y = h / 2 + r * 0.8;
                        sg.add(cap);
                        const capEdge = new THREE.LineSegments(new THREE.EdgesGeometry(capG, 20), eMat);
                        capEdge.position.y = h / 2 + r * 0.8;
                        sg.add(capEdge);
                        const botG = new THREE.ConeGeometry(r, r * 1.0, 6);
                        const bot = new THREE.Mesh(botG, mat);
                        bot.position.y = -h / 2 - r * 0.5;
                        bot.rotation.z = Math.PI;
                        sg.add(bot);
                        const botEdge = new THREE.LineSegments(new THREE.EdgesGeometry(botG, 20), eMat);
                        botEdge.position.y = -h / 2 - r * 0.5;
                        botEdge.rotation.z = Math.PI;
                        sg.add(botEdge);
                        if (tilt) {
                            sg.rotation.z = tilt[0];
                            sg.rotation.x = tilt[1];
                        }
                        return sg;
                    }
                    const main = iceShard(0.052, 0.24);
                    g.add(main);
                    const subs = [];
                    for (let i = 0; i < 4; i++) {
                        const a = i / 4 * Math.PI * 2 + 0.5;
                        const s = iceShard(0.026, 0.13 + (i % 2) * 0.05, [Math.cos(a) * 0.55, Math.sin(a) * 0.55]);
                        s.position.set(Math.cos(a) * 0.10, -0.06, Math.sin(a) * 0.10);
                        g.add(s);
                        subs.push(s);
                    }
                    const sparkles = [];
                    for (let i = 0; i < 5; i++) {
                        const sp = new THREE.Mesh(new THREE.OctahedronGeometry(0.011), A(0xffffff, 0.9));
                        sp.userData.ph = i / 5;
                        g.add(sp);
                        sparkles.push(sp);
                    }
                    g.userData.update = time => {
                        g.rotation.y += 0.008;
                        for (const s of subs) s.rotation.y += 0.02;
                        for (const sp of sparkles) {
                            const a = time * 0.6 + sp.userData.ph * 6.28;
                            sp.position.set(Math.cos(a) * 0.19, 0.05 + Math.sin(a * 1.7) * 0.10, Math.sin(a) * 0.19);
                            sp.material.opacity = 0.3 + 0.7 * Math.abs(Math.sin(time * 5 + sp.userData.ph * 8));
                            const k = 0.7 + 0.5 * Math.abs(Math.sin(time * 4 + sp.userData.ph * 7));
                            sp.scale.set(k, k, k);
                        }
                    };
                } else if (idx === 3) {
                    const rockMat = LITMAT(0x9a6c3c, { polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 });
                    const rockEdgeMat = new THREE.LineBasicMaterial({ color: 0x5a3c1e, transparent: true, opacity: 0.8 });

                    function makeRock(r, amp) {
                        const rg = jitterGeo(new THREE.IcosahedronGeometry(r, 0), amp);
                        const rm = new THREE.Mesh(rg, rockMat);
                        rm.add(new THREE.LineSegments(new THREE.EdgesGeometry(rg, 5), rockEdgeMat));
                        return rm;
                    }
                    const rock = makeRock(0.13, 0.03);
                    g.add(rock);
                    const rocks = [];
                    for (let i = 0; i < 4; i++) {
                        const r = makeRock(0.045, 0.014);
                        r.userData.ph = i / 4;
                        g.add(r);
                        rocks.push(r);
                    }
                    g.userData.update = time => {
                        rock.rotation.y += 0.010;
                        rock.rotation.x += 0.004;
                        for (const r of rocks) {
                            const a = time * 0.5 + r.userData.ph * 6.28;
                            r.position.set(Math.cos(a) * 0.23, Math.sin(a * 2 + r.userData.ph) * 0.07, Math.sin(a) * 0.23);
                            r.rotation.x += 0.02;
                            r.rotation.y += 0.015;
                        }
                    };
                } else if (idx === 4) {
                    const core = new THREE.Mesh(new THREE.SphereGeometry(0.055, 12, 10), A(0xffe94a, 0.95));
                    const glow1 = new THREE.Mesh(new THREE.SphereGeometry(0.11, 12, 10), A(0xfff8a0, 0.30));
                    const glow2 = new THREE.Mesh(new THREE.SphereGeometry(0.20, 12, 10), A(0xffe94a, 0.12));
                    g.add(core);
                    g.add(glow1);
                    g.add(glow2);
                    const boltMatW = new THREE.LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.95 });
                    const boltMatY = new THREE.LineBasicMaterial({ color: 0xffe94a, transparent: true, opacity: 0.70 });
                    const bolts = [];
                    const NB = 5;
                    for (let i = 0; i < NB; i++) {
                        const lw = new THREE.Line(new THREE.BufferGeometry(), boltMatW);
                        const ly = new THREE.Line(new THREE.BufferGeometry(), boltMatY);
                        g.add(lw);
                        g.add(ly);
                        bolts.push({ w: lw, y: ly });
                    }

                    function genBolt(pair) {
                        const th = Math.random() * Math.PI * 2;
                        const ph = Math.acos(2 * Math.random() - 1);
                        const dir = V(Math.sin(ph) * Math.cos(th), Math.cos(ph), Math.sin(ph) * Math.sin(th));
                        const len = 0.20 + Math.random() * 0.12;
                        const pts = [dir.clone().multiplyScalar(0.05)];
                        const nSeg = 5;
                        for (let k = 1; k <= nSeg; k++) {
                            const t = k / nSeg;
                            const jitter = 0.05 * (1 - t * 0.5);
                            const p = dir.clone().multiplyScalar(0.05 + t * len);
                            p.x += (Math.random() - 0.5) * jitter * 2;
                            p.y += (Math.random() - 0.5) * jitter * 2;
                            p.z += (Math.random() - 0.5) * jitter * 2;
                            pts.push(p);
                        }
                        pair.w.geometry.dispose();
                        pair.w.geometry = new THREE.BufferGeometry().setFromPoints(pts);
                        pair.y.geometry.dispose();
                        pair.y.geometry = new THREE.BufferGeometry().setFromPoints(pts.map(p => p.clone().multiplyScalar(0.86)));
                    }
                    for (const b of bolts) genBolt(b);
                    let last = 0;
                    g.userData.update = time => {
                        if (time - last > 0.15) {
                            last = time;
                            for (const b of bolts) genBolt(b);
                        }
                        const f = Math.abs(Math.sin(time * 22));
                        core.scale.setScalar(1 + 0.15 * f);
                        glow1.material.opacity = 0.18 + 0.20 * f;
                        glow2.material.opacity = 0.07 + 0.08 * f;
                        boltMatW.opacity = 0.45 + 0.55 * f;
                        boltMatY.opacity = 0.35 + 0.45 * Math.abs(Math.sin(time * 22 + 1.1));
                    };
                } else {
                    const coreGlow = new THREE.Mesh(new THREE.SphereGeometry(0.045, 10, 8), A(0xbfffe0, 0.4));
                    g.add(coreGlow);
                    const ribbons = [];
                    for (let i = 0; i < 3; i++) {
                        const pts = [];
                        for (let k = 0; k <= 40; k++) {
                            const t = k / 40;
                            const a = t * Math.PI * 2 * 1.6 + i * 2.09;
                            const r = 0.05 + t * 0.17;
                            pts.push(V(Math.cos(a) * r, -0.09 + t * 0.18, Math.sin(a) * r));
                        }
                        const rb = new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 48, 0.007, 5), A(i % 2 ? 0x7dffb8 : 0xd0ffe4, 0.8));
                        g.add(rb);
                        ribbons.push(rb);
                    }
                    const slashes = [];
                    for (let i = 0; i < 2; i++) {
                        const s = new THREE.Mesh(new THREE.TorusGeometry(0.21, 0.008, 6, 20, Math.PI * 0.65), A(0xa8ffce, 0.85));
                        s.rotation.set(1.2 + i * 0.5, i * 1.8, i * 0.9);
                        g.add(s);
                        slashes.push(s);
                    }
                    const rings = [];
                    for (let i = 0; i < 3; i++) {
                        const r = loopLine(ringPts2(0.14, 40), new THREE.LineBasicMaterial({ color: el.glow, transparent: true, opacity: 0.8 }));
                        r.rotation.x = Math.PI / 2;
                        r.userData.ph = i / 3;
                        g.add(r);
                        rings.push(r);
                    }
                    g.userData.update = time => {
                        g.rotation.y += 0.03;
                        for (let i = 0; i < ribbons.length; i++) {
                            ribbons[i].rotation.y = time * (0.9 + i * 0.2) * (i % 2 ? -1 : 1);
                        }
                        for (let i = 0; i < slashes.length; i++) {
                            slashes[i].rotation.z += 0.09;
                            slashes[i].rotation.y = time * 1.2 * (i % 2 ? -1 : 1);
                        }
                        for (const r of rings) {
                            const p = (time * 0.8 + r.userData.ph) % 1;
                            const sc = 0.4 + p * 1.9;
                            r.scale.set(sc, sc, sc);
                            r.material.opacity = 0.85 * (1 - p);
                            r.position.y = Math.sin(p * Math.PI) * 0.12;
                        }
                    };
                }
                return g;
            }
            const wandState = { phase: 'idle', t0: 0, idx: 0, el: null, circleHolder: null, circleSpin: null, crea: null, dir: new THREE.Vector3(1, 0, 0) };
            const crystalColor = new THREE.Color(0xd8dce0);
            const crystalTarget = new THREE.Color(0xd8dce0);
            const IDENTITY_Q = new THREE.Quaternion();
            const aimQ = new THREE.Quaternion();
            {
                const m = new THREE.Matrix4().lookAt(CAST_POS, WAND_HOVER, V(0, 1, 0));
                aimQ.setFromRotationMatrix(m);
            }
            regMagic(named(wandG, 'wandG', '挥动魔杖'), () => {
                if (wandState.phase !== 'idle') return;
                wandState.idx = Math.floor(Math.random() * ELEMENTS.length);
                wandState.el = ELEMENTS[wandState.idx];
                wandState.phase = 'fly';
                wandState.t0 = performance.now() * 0.001;
            });

            function clearCast() {
                if (wandState.circleHolder) {
                    scene.remove(wandState.circleHolder);
                    wandState.circleHolder = null;
                    wandState.circleSpin = null;
                }
                if (wandState.crea) {
                    scene.remove(wandState.crea);
                    wandState.crea = null;
                }
            }

            function updateWand2(time) {
                crystalG.position.z = 0.78 + Math.sin(time * 2) * 0.02;
                crystalG.rotation.z += 0.025;
                crystalColor.lerp(crystalTarget, 0.08);
                crystalMat.color.copy(crystalColor);
                wGlow1.material.color.copy(crystalColor);
                wGlow2.material.color.copy(crystalColor);
                const FLY = 0.8, GROW = 0.5, HOLD = 2.3, FADE = 0.6, RET = 0.8;
                const s = wandState;
                const e = time - s.t0;
                if (s.phase === 'idle') {
                    wGlow1.material.opacity = 0.13 + 0.04 * Math.sin(time * 1.6);
                    wGlow2.material.opacity = 0.04 + 0.02 * Math.sin(time * 1.6);
                    cryCore.material.opacity = 0.55 + 0.10 * Math.sin(time * 1.6);
                    return;
                }
                if (s.phase === 'fly') {
                    const k = smooth(Math.min(e / FLY, 1));
                    wandG.position.lerpVectors(WAND_REST, WAND_HOVER, k);
                    wandG.position.y += Math.sin(k * Math.PI) * 0.10;
                    wandG.quaternion.slerp(aimQ, 0.06);
                    crystalTarget.set(s.el.col);
                    wGlow1.material.opacity = 0.20 + 0.20 * k;
                    wGlow2.material.opacity = 0.06 + 0.08 * k;
                    cryCore.material.opacity = 0.65 + 0.25 * k;
                    if (e >= FLY) {
                        s.phase = 'cast';
                        s.t0 = time;
                        wandG.quaternion.copy(aimQ);
                        s.dir.copy(CAST_POS).sub(WAND_HOVER).normalize();
                        s.circleSpin = buildMagicCircle(s.el, s.idx);
                        s.circleSpin.scale.setScalar(0.01);
                        s.circleHolder = new THREE.Group();
                        s.circleHolder.position.copy(CAST_POS);
                        s.circleHolder.quaternion.copy(aimQ);
                        s.circleHolder.add(s.circleSpin);
                        scene.add(s.circleHolder);
                        s.crea = buildCreation(s.idx, s.el);
                        s.crea.position.copy(CAST_POS).addScaledVector(s.dir, 0.42);
                        s.crea.scale.setScalar(0.01);
                        scene.add(s.crea);
                    }
                } else if (s.phase === 'cast') {
                    const gk = smooth(Math.min(e / GROW, 1));
                    s.circleSpin.scale.setScalar(0.01 + gk * 0.99);
                    s.circleSpin.rotation.z += 0.025;
                    s.crea.scale.setScalar(Math.max(0.01, gk));
                    if (s.crea.userData.update) s.crea.userData.update(time);
                    wandG.position.copy(WAND_HOVER);
                    wandG.position.y += Math.sin(time * 3) * 0.008;
                    wGlow1.material.opacity = 0.42 + 0.14 * Math.sin(time * 4);
                    wGlow2.material.opacity = 0.16 + 0.06 * Math.sin(time * 4);
                    if (e >= GROW + HOLD) {
                        s.phase = 'fade';
                        s.t0 = time;
                    }
                } else if (s.phase === 'fade') {
                    const k = Math.min(e / FADE, 1);
                    for (const m of s.circleSpin.userData.mats) m.opacity = m.userData.op * (1 - k);
                    s.circleSpin.rotation.z += 0.05;
                    s.crea.scale.setScalar(Math.max(0.01, 1 - k));
                    if (s.crea.userData.update) s.crea.userData.update(time);
                    wGlow1.material.opacity = 0.40 * (1 - k);
                    wGlow2.material.opacity = 0.15 * (1 - k);
                    if (e >= FADE) {
                        clearCast();
                        crystalTarget.set(0xd8dce0);
                        s.phase = 'return';
                        s.t0 = time;
                    }
                } else if (s.phase === 'return') {
                    const k = smooth(Math.min(e / RET, 1));
                    wandG.position.lerpVectors(WAND_HOVER, WAND_REST, k);
                    wandG.position.y += Math.sin(k * Math.PI) * 0.10;
                    wandG.quaternion.slerp(IDENTITY_Q, 0.07);
                    if (e >= RET) {
                        wandG.position.copy(WAND_REST);
                        wandG.quaternion.copy(IDENTITY_Q);
                        s.phase = 'idle';
                    }
                }
            }

            /* ========================================================== */
            /* 18.10 垃圾桶 / 抽纸盒 / 衣柜（二楼） */
            /* ========================================================== */
            function cbox(w, h, d, col) {
                const grp = new THREE.Group();
                const g = new THREE.BoxGeometry(w, h, d);
                grp.add(new THREE.Mesh(g, new THREE.MeshBasicMaterial({ color: col, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 })));
                grp.add(new THREE.LineSegments(new THREE.EdgesGeometry(g), MAT));
                return grp;
            }

            function crboxCol(w, h, d, r, col) {
                const grp = new THREE.Group();
                const g = roundBoxGeo(w, h, d, r);
                grp.add(new THREE.Mesh(g, new THREE.MeshBasicMaterial({ color: col, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 })));
                grp.add(new THREE.LineSegments(new THREE.EdgesGeometry(g, 12), MAT));
                return grp;
            }

            function crumpleBall(r) {
                const grp = new THREE.Group();
                const g = jitterGeo(new THREE.SphereGeometry(r, 10, 8), r * 0.15);
                grp.add(new THREE.Mesh(g, LITMAT(0xffffff, { polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 })));
                grp.add(new THREE.LineSegments(new THREE.EdgesGeometry(g, 20), MAT));
                return grp;
            }

            function arcPos(a, b, t, h) {
                const p = a.clone().lerp(b, t);
                p.y += Math.sin(Math.PI * t) * h;
                return p;
            }
            const wobblers = [];

            function regWobble(g) {
                g.userData.wob = { amp: 0, t: 0 };
                wobblers.push(g);
                regMagic(named(g, 'g', '拨动小摆件'), function () {
                    g.userData.wob.amp = 1;
                    g.userData.wob.t = 0;
                });
            }

            function updateWobblers(dt) {
                for (const g of wobblers) {
                    const w = g.userData.wob;
                    if (w.amp < 0.005) {
                        g.rotation.z = 0;
                        continue;
                    }
                    w.t += dt;
                    w.amp *= Math.pow(0.10, dt);
                    g.rotation.z = Math.sin(w.t * 13) * 0.42 * w.amp;
                }
            }

            /* ========================================================== */
            /* 衣柜 */
            /* ========================================================== */
            const WD_W = 1.25;
            const WD_D = 0.58;
            const WD_H = 1.95;
            const WD_COL = 0xc9b391;
            const WD_DARK = 0x9a7d55;
            const wardrobeG = new THREE.Group();
            wardrobeG.position.set(-1.40, FY, 3.55);
            wardrobeG.rotation.y = Math.PI;
            scene.add(wardrobeG);
            {
                put(cbox(WD_W, WD_H, 0.04, WD_COL), 0, WD_H / 2, -WD_D / 2 + 0.02, 0, 0, 0, wardrobeG);
                put(cbox(0.04, WD_H, WD_D, WD_COL), -WD_W / 2 + 0.02, WD_H / 2, 0, 0, 0, 0, wardrobeG);
                put(cbox(0.04, WD_H, WD_D, WD_COL), WD_W / 2 - 0.02, WD_H / 2, 0, 0, 0, 0, wardrobeG);
                put(cbox(WD_W, 0.04, WD_D, WD_COL), 0, WD_H - 0.02, 0, 0, 0, 0, wardrobeG);
                put(cbox(WD_W, 0.45, WD_D, WD_COL), 0, 0.225, 0, 0, 0, 0, wardrobeG);
                const wardrobeDrawerG = new THREE.Group();
                wardrobeDrawerG.position.set(0, 0.20, WD_D / 2 - 0.10);
                wardrobeG.add(wardrobeDrawerG);
                {
                    const p = crboxCol(WD_W - 0.08, 0.35, 0.05, 0.01, WD_DARK);
                    p.position.set(0, 0, 0.05);
                    wardrobeDrawerG.add(p);
                    const knob = edge(new THREE.CylinderGeometry(0.017, 0.017, 0.03, 8));
                    knob.rotation.x = Math.PI / 2;
                    knob.position.set(0, 0, 0.092);
                    wardrobeDrawerG.add(knob);
                    const drawerInsideMat = new THREE.MeshBasicMaterial({ color: WD_DARK, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 });
                    const insideGeo = new THREE.BoxGeometry(WD_W - 0.12, 0.25, WD_D - 0.2);
                    const inside = new THREE.Group();
                    inside.add(new THREE.Mesh(insideGeo, drawerInsideMat));
                    inside.add(new THREE.LineSegments(new THREE.EdgesGeometry(insideGeo), MAT));
                    inside.position.set(0, 0, -0.10);
                    wardrobeDrawerG.add(inside);
                }
                regSlide(wardrobeDrawerG, 'z', 0.25);
                regMagic(named(wardrobeDrawerG, 'wardrobeDrawerG', '交互'), () => {
                    const sl = wardrobeDrawerG.userData.slide;
                    if (!sl.open && !doorsBothOpen()) { SND.play('ui'); return; }
                    sl.open = !sl.open;
                });
                const ROD_Y = 1.50;
                const ROD_Z = -0.05;
                for (const sx of [-1, 1]) {
                    put(cbox(0.07, 0.07, 0.07, WD_DARK), sx * (WD_W / 2 - 0.06), ROD_Y, ROD_Z, 0, 0, 0, wardrobeG);
                }
                const rod = edge(new THREE.CylinderGeometry(0.016, 0.016, WD_W - 0.10, 8));
                rod.rotation.z = Math.PI / 2;
                rod.position.set(0, ROD_Y, ROD_Z);
                wardrobeG.add(rod);

                function makeHanger(hx, clothCol) {
                    const hg = new THREE.Group();
                    hg.position.set(hx, ROD_Y, ROD_Z);
                    hg.rotation.y = Math.PI / 2;
                    wardrobeG.add(hg);
                    const hook = edge(new THREE.TorusGeometry(0.026, 0.005, 6, 12));
                    hg.add(hook);
                    put(edge(new THREE.CylinderGeometry(0.006, 0.006, 0.05, 6)), 0, -0.04, 0, 0, 0, 0, hg);
                    logBetween([0, -0.065, 0], [-0.15, -0.17, 0], 0.007, hg);
                    logBetween([0, -0.065, 0], [0.15, -0.17, 0], 0.007, hg);
                    logBetween([-0.15, -0.17, 0], [0.15, -0.17, 0], 0.007, hg);
                    if (clothCol !== null && clothCol !== undefined) {
                        const cl = crboxCol(0.27, 0.30, 0.03, 0.035, clothCol);
                        cl.position.set(0, -0.34, 0);
                        hg.add(cl);
                        hg.add(iline([[-0.05, -0.20, 0.018], [0, -0.23, 0.018], [0.05, -0.20, 0.018]]));
                    }
                    regWobble(hg);
                }
                makeHanger(-0.40, 0xe3b3b8);
                makeHanger(-0.12, null);
                makeHanger(0.34, 0xa9c6e2);
                const stackCols = [0xd9a5a0, 0xbcd4b0, 0xe6d9b8, 0xb9aede];
                let syL = 0.45;
                for (let i = 0; i < 4; i++) {
                    const w = 0.35 - (i % 2) * 0.03;
                    const d = 0.32 - (i % 2) * 0.02;
                    const c = crboxCol(w, 0.07, d, 0.032, stackCols[i % stackCols.length]);
                    c.position.set(-0.28, syL + 0.035, (i % 2 ? -0.012 : 0.010));
                    c.rotation.y = (i % 2 ? 0.05 : -0.06);
                    wardrobeG.add(c);
                    syL += 0.07;
                }
                let syR = 0.45;
                for (let i = 0; i < 4; i++) {
                    const w = 0.35 - (i % 2) * 0.03;
                    const d = 0.32 - (i % 2) * 0.02;
                    const c = crboxCol(w, 0.07, d, 0.032, stackCols[(i + 2) % stackCols.length]);
                    c.position.set(0.28, syR + 0.035, (i % 2 ? -0.012 : 0.010));
                    c.rotation.y = (i % 2 ? 0.05 : -0.06);
                    wardrobeG.add(c);
                    syR += 0.07;
                }
                const doorW = WD_W / 2 - 0.02;
                const doorH = WD_H - 0.10;
                const dl = new THREE.Group();
                dl.userData = { base: 0, delta: -1.8 };
                dl.position.set(-WD_W / 2 + 0.02, WD_H / 2, WD_D / 2 + 0.025);
                wardrobeG.add(dl);
                {
                    const p = crboxCol(doorW - 0.03, doorH, 0.035, 0.012, WD_COL);
                    p.position.set(doorW / 2, 0, 0);
                    dl.add(p);
                    const hw = doorW / 2 - 0.10, hh = doorH / 2 - 0.14;
                    dl.add(iline([
                        [doorW / 2 - hw, -hh, 0.022], [doorW / 2 + hw, -hh, 0.022],
                        [doorW / 2 + hw, hh, 0.022], [doorW / 2 - hw, hh, 0.022],
                        [doorW / 2 - hw, -hh, 0.022]
                    ]));
                    const knob = edge(new THREE.CylinderGeometry(0.016, 0.016, 0.03, 8));
                    knob.rotation.x = Math.PI / 2;
                    knob.position.set(doorW - 0.10, 0, 0.038);
                    dl.add(knob);
                }
                registerHinge(dl);
                const dr = new THREE.Group();
                dr.userData = { base: 0, delta: 1.8 };
                dr.position.set(WD_W / 2 - 0.02, WD_H / 2, WD_D / 2 + 0.025);
                wardrobeG.add(dr);
                {
                    const p = crboxCol(doorW - 0.03, doorH, 0.035, 0.012, WD_COL);
                    p.position.set(-doorW / 2, 0, 0);
                    dr.add(p);
                    const hw = doorW / 2 - 0.10, hh = doorH / 2 - 0.14;
                    dr.add(iline([
                        [-doorW / 2 - hw, -hh, 0.022], [-doorW / 2 + hw, -hh, 0.022],
                        [-doorW / 2 + hw, hh, 0.022], [-doorW / 2 - hw, hh, 0.022],
                        [-doorW / 2 - hw, -hh, 0.022]
                    ]));
                    const knob = edge(new THREE.CylinderGeometry(0.016, 0.016, 0.03, 8));
                    knob.rotation.x = Math.PI / 2;
                    knob.position.set(-(doorW - 0.10), 0, 0.038);
                    dr.add(knob);
                }
                registerHinge(dr);
                /* 关衣柜门时若底部抽屉还开着，先收抽屉再关门，避免穿模；抽屉必须两扇门都开才能拉出 */
                const doorsBothOpen = () => dl.userData.spring.open && dr.userData.spring.open && !dl.userData.closing && !dr.userData.closing;
                const closeWardrobeDoor = door => {
                    const s = door.userData.spring;
                    if (!s.open || !wardrobeDrawerG.userData.slide.open) { s.open = !s.open; SND.play('toggle'); return; }
                    wardrobeDrawerG.userData.slide.open = false; SND.play('toggle');
                    door.userData.closing = true;
                    setTimeout(() => { door.userData.closing = false; s.open = false; SND.play('toggle'); }, 420);
                };
                dl.userData.onToggle = () => closeWardrobeDoor(dl);
                dr.userData.onToggle = () => closeWardrobeDoor(dr);
                dl.userData.aimLabel = dr.userData.aimLabel = '开 / 关衣柜门';
                dl.userData.bounce = dr.userData.bounce = true; /* 关门回弹打到关闭位反弹，不向内穿进柜体 */
                wardrobeDrawerG.userData.aimLabel = '开 / 关抽屉';
            }

            /* ========================================================== */
            /* 18.11 墙钩挎包 / 置物箱与魔女帽 / 可推拉小凳子 */
            /* ========================================================== */
            const wallHookZ = 3.825;
            const hookBaseY = FY + 1.38;
            const bagHookX = 0.15;

            // J 形墙钩：钩身向下再向上勾起，开口朝上
            function makeWallHook(x, y, z) {
                const g = new THREE.Group();
                put(cbox(0.06, 0.09, 0.028, 0x9a7d55), 0, 0.03, 0.014, 0, 0, 0, g);
                const hookCurve = new THREE.CatmullRomCurve3([
                    V(0, 0.05, 0.012),
                    V(0, 0.015, -0.008),
                    V(0, -0.02, -0.038),
                    V(0, -0.06, -0.055),
                    V(0, -0.048, -0.078),
                    V(0, -0.012, -0.082)
                ]);
                const tubeGeo = new THREE.TubeGeometry(hookCurve, 32, 0.008, 6, false);
                const hookMat = LITMAT(0x5a4128, { polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 });
                g.add(new THREE.Mesh(tubeGeo, hookMat));
                g.add(new THREE.LineSegments(new THREE.EdgesGeometry(tubeGeo, 20), MAT));
                const tip = edge(new THREE.SphereGeometry(0.011, 8, 6));
                tip.position.set(0, -0.012, -0.082);
                g.add(tip);
                g.position.set(x, y, z);
                scene.add(g);
                return g;
            }

            makeWallHook(bagHookX, hookBaseY, wallHookZ);

            /* —— 挎包：两条绷紧的背带从包顶两角拉向钩上挂环，构成三角 —— */
            const bagG = new THREE.Group();
            const bagHookPt = V(bagHookX, hookBaseY - 0.055, wallHookZ - 0.05);
            const BAG_DROP = 0.50;
            bagG.position.set(bagHookPt.x, bagHookPt.y - BAG_DROP, bagHookPt.z + 0.02);
            scene.add(bagG);
            {
                const strapMat = LITMAT(0x4a2a1a, { polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 });

                // 包身
                bagG.add(crboxCol(0.24, 0.24, 0.10, 0.03, 0x8a5a3a));
                // 包盖
                const flap = crboxCol(0.245, 0.018, 0.108, 0.012, 0x6a3a2a);
                flap.position.y = 0.125;
                bagG.add(flap);
                const front = crboxCol(0.245, 0.095, 0.016, 0.012, 0x6a3a2a);
                front.position.set(0, 0.072, 0.051);
                bagG.add(front);
                // 金色搭扣
                put(cbox(0.048, 0.03, 0.014, 0xc9a05a), 0, 0.052, 0.062, 0, 0, 0, bagG);
                // 缝线装饰
                bagG.add(iline([[-0.10, -0.11, 0.052], [0.10, -0.11, 0.052]]));
                bagG.add(iline([[-0.10, -0.02, 0.052], [0.10, -0.02, 0.052]]));

                // 顶部挂环
                const hookLocal = V(0, BAG_DROP, -0.02);
                const ringGeo = new THREE.TorusGeometry(0.022, 0.006, 6, 14);
                const ring = new THREE.Mesh(ringGeo, strapMat);
                ring.add(new THREE.LineSegments(new THREE.EdgesGeometry(ringGeo), MAT));
                ring.rotation.y = Math.PI / 2;
                ring.position.copy(hookLocal);
                bagG.add(ring);

                // 两条绷紧的背带
                const strapTop = V(0, hookLocal.y - 0.02, hookLocal.z);
                function tautStrapGeo(x0) {
                    const from = V(x0, 0.115, 0.015);
                    const mid = from.clone().lerp(strapTop, 0.5);
                    mid.y -= 0.005;
                    return new THREE.TubeGeometry(new THREE.CatmullRomCurve3([from, mid, strapTop]), 24, 0.008, 6, false);
                }
                const strapLGeo = tautStrapGeo(-0.095);
                bagG.add(new THREE.Mesh(strapLGeo, strapMat));
                bagG.add(new THREE.LineSegments(new THREE.EdgesGeometry(strapLGeo, 20), MAT));
                const strapRGeo = tautStrapGeo(0.095);
                bagG.add(new THREE.Mesh(strapRGeo, strapMat));
                bagG.add(new THREE.LineSegments(new THREE.EdgesGeometry(strapRGeo, 20), MAT));
            }

            /* ========================================================== */
            /* 置物箱（挎包旁边地上）：加宽 + 简化 + 颜色统一 */
            /* ========================================================== */
            const crateX = 0.95, crateZ = 3.48;
            const CR_W = 0.68, CR_D = 0.55, CR_H = 0.32;
            const CRATE_TOP = FY + CR_H + 0.092;
            {
                const CR_COL = 0xa07850;
                const CR_DARK = 0x8a6238;
                // 箱体
                put(cbox(CR_W, CR_H, CR_D, CR_COL), crateX, FY + CR_H / 2, crateZ, 0, 0, 0);
                // 箱盖沿（略大一圈）
                put(cbox(CR_W + 0.04, 0.07, CR_D + 0.04, CR_DARK), crateX, FY + CR_H + 0.035, crateZ, 0, 0, 0);
                // 盖顶面板
                put(cbox(CR_W - 0.10, 0.022, CR_D - 0.10, CR_COL), crateX, FY + CR_H + 0.081, crateZ, 0, 0, 0);
                // 正面搭扣（朝向房间一侧）
                put(cbox(0.10, 0.11, 0.02, CR_DARK), crateX, FY + CR_H / 2, crateZ - CR_D / 2 - 0.006, 0, 0, 0);
            }

            /* ========================================================== */
            /* 可推拉小凳子（挎包下方、箱子旁的地上，点击拉出/推回） */
            /* ========================================================== */
            const stoolG = new THREE.Group();
            stoolG.position.set(0.22, FY, 3.50);
            scene.add(stoolG);
            {
                const ST_COL = 0xa07850;   // 与置物箱统一木色
                const ST_DARK = 0x8a6238;
                // 凳面（圆角）
                const seat = crboxCol(0.34, 0.05, 0.30, 0.02, ST_COL);
                seat.position.y = 0.27;
                stoolG.add(seat);
                // 四条腿（微微外撇）
                for (const sx of [-1, 1]) {
                    for (const sz of [-1, 1]) {
                        const leg = edge(new THREE.CylinderGeometry(0.02, 0.024, 0.25, 8));
                        leg.position.set(sx * 0.13, 0.135, sz * 0.11);
                        leg.rotation.z = sx * 0.05;
                        leg.rotation.x = -sz * 0.05;
                        stoolG.add(leg);
                    }
                }
                // 侧面横撑
                put(cbox(0.24, 0.025, 0.025, ST_DARK), 0, 0.10, 0.105, 0, 0, 0, stoolG);
                put(cbox(0.24, 0.025, 0.025, ST_DARK), 0, 0.10, -0.105, 0, 0, 0, stoolG);
                put(cbox(0.025, 0.025, 0.19, ST_DARK), 0.125, 0.10, 0, 0, 0, 0, stoolG);
                put(cbox(0.025, 0.025, 0.19, ST_DARK), -0.125, 0.10, 0, 0, 0, 0, stoolG);
                // 凳面小坐垫
                const cushion = crboxCol(0.26, 0.045, 0.22, 0.02, 0x7a5a8a);
                cushion.position.y = 0.305;
                stoolG.add(cushion);
            }
            regSlide(stoolG, 'z', -0.38);
            regMagic(named(stoolG, 'stoolG', '拨动小凳子'), () => {
                stoolG.userData.slide.open = !stoolG.userData.slide.open;
            });

            /* ========================================================== */
            /* 魔女帽：更大帽檐 + 低弯折尖，点击飞起撒糖果 */
            /* ========================================================== */
            const hatG = new THREE.Group();
            const HAT_HOME_POS = V(crateX, CRATE_TOP, crateZ);
            const HAT_HOVER_POS = V(crateX - 0.05, FY + 1.45, crateZ - 0.10);
            const HAT_TILT = 1.35;
            hatG.position.copy(HAT_HOME_POS);
            hatG.rotation.z = 0.05;
            scene.add(hatG);
            {
                const hatMat = LITMAT(0x2a1a3a, { polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 });
                const ribbonMat = LITMAT(0x5a2a4a, { polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 });
                const buckleMat = LITMAT(0xc9a05a, { polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 });

                // 超大帽檐
                const brimGeo = new THREE.CylinderGeometry(0.24, 0.24, 0.022, 22);
                const brim = new THREE.Mesh(brimGeo, hatMat);
                brim.add(new THREE.LineSegments(new THREE.EdgesGeometry(brimGeo, 20), MAT));
                brim.position.y = 0.011;
                hatG.add(brim);

                // 帽身（锥台，底接帽檐）
                const bodyGeo = new THREE.CylinderGeometry(0.052, 0.16, 0.30, 18);
                const body = new THREE.Mesh(bodyGeo, hatMat);
                body.add(new THREE.LineSegments(new THREE.EdgesGeometry(bodyGeo, 20), MAT));
                body.position.y = 0.17;
                hatG.add(body);

                // 弯折关节球（弯折点 y = 0.32）
                const jointGeo = new THREE.SphereGeometry(0.052, 10, 8);
                const joint = new THREE.Mesh(jointGeo, hatMat);
                joint.add(new THREE.LineSegments(new THREE.EdgesGeometry(jointGeo, 15), MAT));
                joint.position.y = 0.32;
                hatG.add(joint);

                // 弯折帽尖（从低处关节向侧上方伸出并微微下垂）
                const tipGeo = new THREE.ConeGeometry(0.052, 0.17, 12);
                const tip = new THREE.Mesh(tipGeo, hatMat);
                tip.add(new THREE.LineSegments(new THREE.EdgesGeometry(tipGeo, 15), MAT));
                tip.rotation.z = -1.0;
                tip.position.set(0.072, 0.366, 0);
                hatG.add(tip);

                // 缎带环
                const bandGeo = new THREE.TorusGeometry(0.136, 0.015, 6, 20);
                const band = new THREE.Mesh(bandGeo, ribbonMat);
                band.add(new THREE.LineSegments(new THREE.EdgesGeometry(bandGeo), MAT));
                band.rotation.x = Math.PI / 2;
                band.position.y = 0.075;
                hatG.add(band);

                // 金色带扣
                const buckleGeo = new THREE.BoxGeometry(0.04, 0.03, 0.012);
                const buckle = new THREE.Mesh(buckleGeo, buckleMat);
                buckle.add(new THREE.LineSegments(new THREE.EdgesGeometry(buckleGeo), MAT));
                buckle.position.set(0, 0.075, 0.157);
                hatG.add(buckle);
            }

            /* —— 魔女帽交互：飞起悬浮撒糖果后落回 —— */
            const hatState = { phase: 'idle', t0: 0 };
            let hatCandyT = 0;
            const candies = [];
            const CANDY_COLORS = [0xe05555, 0xf0973c, 0xf0d355, 0x66c266, 0x5a9ad8, 0xa86ac9, 0xe07ab0, 0x8adfcb];

            function makeCandy() {
                const g = new THREE.Group();
                const col = CANDY_COLORS[Math.floor(Math.random() * CANDY_COLORS.length)];
                const mat = new THREE.MeshBasicMaterial({ color: col, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 });
                const type = Math.floor(Math.random() * 3);
                if (type === 0) {
                    // 包裹糖：圆球 + 两侧糖纸角
                    const sg = new THREE.SphereGeometry(0.02, 10, 8);
                    const s = new THREE.Mesh(sg, mat);
                    s.add(new THREE.LineSegments(new THREE.EdgesGeometry(sg, 15), MAT));
                    g.add(s);
                    for (const sd of [-1, 1]) {
                        const cg = new THREE.ConeGeometry(0.012, 0.022, 6);
                        cg.rotateZ(sd * Math.PI / 2);
                        cg.translate(sd * 0.03, 0, 0);
                        const cm = new THREE.Mesh(cg, mat);
                        cm.add(new THREE.LineSegments(new THREE.EdgesGeometry(cg, 20), MAT));
                        g.add(cm);
                    }
                } else if (type === 1) {
                    // 方块糖
                    g.add(crboxCol(0.036, 0.036, 0.036, 0.008, col));
                } else {
                    // 圆环糖
                    const tg = new THREE.TorusGeometry(0.018, 0.009, 6, 14);
                    const tm = new THREE.Mesh(tg, mat);
                    tm.add(new THREE.LineSegments(new THREE.EdgesGeometry(tg), MAT));
                    g.add(tm);
                }
                scene.add(g);
                return g;
            }

            function spawnCandy() {
                const obj = makeCandy();
                const mouth = V(Math.sin(hatG.rotation.z), -Math.cos(hatG.rotation.z), 0);
                const p = hatG.position.clone().addScaledVector(mouth, 0.03);
                p.x += (Math.random() - 0.5) * 0.06;
                p.y += (Math.random() - 0.5) * 0.04;
                p.z += (Math.random() - 0.5) * 0.06;
                obj.position.copy(p);
                obj.rotation.set(Math.random() * 6.28, Math.random() * 6.28, Math.random() * 6.28);
                candies.push({
                    obj: obj,
                    v: mouth.clone().multiplyScalar(0.35 + Math.random() * 0.35)
                        .add(V((Math.random() - 0.5) * 0.3, 0.1 + Math.random() * 0.3, (Math.random() - 0.62) * 0.5)),
                    av: V((Math.random() - 0.5) * 10, (Math.random() - 0.5) * 10, (Math.random() - 0.5) * 10),
                    r: 0.024,
                    onCrate: false,
                    resting: false, restT: 0,
                    dying: false, dieT: 0
                });
            }

            function updateHat(time, dt) {
                const s = hatState;
                if (s.phase === 'idle') return;
                const e = time - s.t0;
                if (s.phase === 'rising') {
                    const D = 0.9;
                    const k = smooth(Math.min(e / D, 1));
                    hatG.position.lerpVectors(HAT_HOME_POS, HAT_HOVER_POS, k);
                    hatG.position.y += Math.sin(k * Math.PI) * 0.18;
                    hatG.rotation.z = 0.05 + (HAT_TILT - 0.05) * k;
                    if (e >= D) {
                        s.phase = 'floating';
                        s.t0 = time;
                        hatCandyT = 0.3;
                    }
                } else if (s.phase === 'floating') {
                    const D = 3.4;
                    hatG.position.copy(HAT_HOVER_POS);
                    hatG.position.y += Math.sin(time * 2.6) * 0.03;
                    hatG.rotation.z = HAT_TILT + Math.sin(time * 2.0) * 0.10;
                    hatG.rotation.x = Math.sin(time * 1.5) * 0.07;
                    hatCandyT -= dt;
                    if (e < 2.1 && hatCandyT <= 0) {
                        hatCandyT = 0.13;
                        spawnCandy();
                    }
                    if (e >= D) {
                        s.phase = 'returning';
                        s.t0 = time;
                    }
                } else if (s.phase === 'returning') {
                    const D = 0.9;
                    const k = smooth(Math.min(e / D, 1));
                    hatG.position.lerpVectors(HAT_HOVER_POS, HAT_HOME_POS, k);
                    hatG.position.y += Math.sin(k * Math.PI) * 0.12;
                    hatG.rotation.z = HAT_TILT + (0.05 - HAT_TILT) * k;
                    hatG.rotation.x = Math.sin(time * 1.5) * 0.07 * (1 - k);
                    if (e >= D) {
                        hatG.position.copy(HAT_HOME_POS);
                        hatG.rotation.set(0, 0, 0.05);
                        s.phase = 'idle';
                    }
                }
            }

            function updateCandies(dt) {
                for (let i = candies.length - 1; i >= 0; i--) {
                    const c = candies[i];
                    if (c.dying) {
                        c.dieT += dt;
                        const k = Math.min(c.dieT / 0.5, 1);
                        c.obj.scale.setScalar(Math.max(0.001, 1 - k));
                        if (k >= 1) {
                            scene.remove(c.obj);
                            c.obj.traverse(o => {
                                if (o.geometry) o.geometry.dispose();
                                if (o.material) o.material.dispose();
                            });
                            candies.splice(i, 1);
                        }
                        continue;
                    }
                    if (c.resting) {
                        c.restT += dt;
                        if (c.restT > (c.onCrate ? 0.8 : 3.2)) {
                            c.dying = true;
                            c.dieT = 0;
                        }
                        continue;
                    }
                    c.v.y -= 3.0 * dt;
                    c.obj.position.addScaledVector(c.v, dt);
                    c.obj.rotation.x += c.av.x * dt;
                    c.obj.rotation.y += c.av.y * dt;
                    c.obj.rotation.z += c.av.z * dt;
                    let floorY = FY;
                    if (Math.abs(c.obj.position.x - crateX) < CR_W / 2 + 0.02 &&
                        Math.abs(c.obj.position.z - crateZ) < CR_D / 2 + 0.02) {
                        floorY = CRATE_TOP;
                    }
                    if (c.obj.position.y < floorY + c.r) {
                        c.obj.position.y = floorY + c.r;
                        c.onCrate = (floorY > FY + 0.1);
                        if (Math.abs(c.v.y) > 0.55) {
                            c.v.y = -c.v.y * 0.42;
                            c.v.x *= 0.72;
                            c.v.z *= 0.72;
                            c.av.multiplyScalar(0.6);
                        } else {
                            c.v.y = 0;
                            c.v.x *= 0.8;
                            c.v.z *= 0.8;
                            c.av.multiplyScalar(0.6);
                            if (c.v.length() < 0.05) {
                                c.resting = true;
                                c.restT = 0;
                                c.v.set(0, 0, 0);
                            }
                        }
                    }
                }
            }

            regMagic(named(hatG, 'hatG', '唤醒魔法帽'), () => {
                if (hatState.phase !== 'idle') return;
                hatState.phase = 'rising';
                hatState.t0 = performance.now() * 0.001;
            });

            /* ========================================================== */
            /* 垃圾桶 */
            /* ========================================================== */
            const BIN_X = 1.85;
            const BIN_Z = -3.40;
            const BIN_H = 0.60;
            const BIN_R = 0.26;
            const binG = new THREE.Group();
            binG.position.set(BIN_X, FY, BIN_Z);
            scene.add(binG);
            {
                const wallG = new THREE.CylinderGeometry(BIN_R, BIN_R - 0.03, BIN_H, 16, 1, true);
                const wall = new THREE.Mesh(wallG, LITMAT(0xeef0ec, { side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 }));
                wall.position.y = BIN_H / 2;
                binG.add(wall);
                const bottomGeo = new THREE.CircleGeometry(BIN_R - 0.026, 16);
                const bottom = new THREE.Mesh(bottomGeo, LITMAT(0xe3e6e3, { side: THREE.DoubleSide }));
                bottom.rotation.x = -Math.PI / 2;
                bottom.position.y = 0.008;
                binG.add(bottom);
                const bottomEdgeGeo = new THREE.EdgesGeometry(bottomGeo);
                const bottomEdge = new THREE.LineSegments(bottomEdgeGeo, MAT);
                bottomEdge.rotation.x = -Math.PI / 2;
                bottomEdge.position.y = 0.008;
                binG.add(bottomEdge);
                const rim = edge(new THREE.TorusGeometry(BIN_R + 0.003, 0.014, 6, 20));
                rim.rotation.x = Math.PI / 2;
                rim.position.y = BIN_H;
                binG.add(rim);
                for (let i = 0; i < 6; i++) {
                    const a = i * Math.PI / 3;
                    const pb = crumpleBall(0.05);
                    pb.position.set(Math.cos(a) * 0.13, 0.065, Math.sin(a) * 0.13);
                    pb.rotation.y = a;
                    binG.add(pb);
                }
                for (let i = 0; i < 6; i++) {
                    const a = i * Math.PI / 3 + Math.PI / 6;
                    const pb = crumpleBall(0.05);
                    pb.position.set(Math.cos(a) * 0.13, 0.16, Math.sin(a) * 0.13);
                    pb.rotation.y = a + 0.7;
                    binG.add(pb);
                }
                for (let i = 0; i < 3; i++) {
                    const a = i * Math.PI * 2 / 3;
                    const pb = crumpleBall(0.05);
                    pb.position.set(Math.cos(a) * 0.105, 0.26, Math.sin(a) * 0.105);
                    pb.rotation.y = a + 1.3;
                    binG.add(pb);
                }
                {
                    const pb = crumpleBall(0.05);
                    pb.position.set(0, 0.26, 0);
                    pb.rotation.y = 0.8;
                    binG.add(pb);
                }
                const boxA = cbox(0.09, 0.05, 0.07, 0xcf8a76);
                boxA.position.set(0.11, 0.34, 0.02);
                boxA.rotation.y = 0.5;
                binG.add(boxA);
                const boxB = cbox(0.09, 0.05, 0.07, 0x8fb4c9);
                boxB.position.set(-0.10, 0.34, -0.06);
                boxB.rotation.y = -0.4;
                binG.add(boxB);
            }

            /* ========================================================== */
            /* 抽纸盒 */
            /* ========================================================== */
            const TISSUE_X = 1.42;
            const TISSUE_Z = -2.15;
            const tissueBoxG = new THREE.Group();
            tissueBoxG.position.set(TISSUE_X, TBL_TOP, TISSUE_Z);
            tissueBoxG.rotation.y = 0.22;
            scene.add(tissueBoxG);
            let standbyPaper = null;
            {
                const body = crboxCol(0.22, 0.13, 0.16, 0.015, 0xa9c29b);
                body.position.y = 0.065;
                tissueBoxG.add(body);
                const slot = cbox(0.13, 0.008, 0.03, 0x4e5a4e);
                slot.position.y = 0.132;
                tissueBoxG.add(slot);
                standbyPaper = new THREE.Group();
                const sb = crboxCol(0.10, 0.07, 0.005, 0.004, 0xfdfdf6);
                standbyPaper.add(sb);
                standbyPaper.add(iline([[-0.03, -0.028, 0.004], [0.032, -0.028, 0.004]]));
                standbyPaper.position.set(0, 0.168, 0);
                standbyPaper.rotation.x = 0.06;
                tissueBoxG.add(standbyPaper);
            }
            const SLOT_POS = V(TISSUE_X, TBL_TOP + 0.135, TISSUE_Z);
            const DESK_REST = V(2.05, TBL_TOP + 0.008, -2.00);
            const BIN_MOUTH = V(BIN_X, FY + BIN_H + 0.10, BIN_Z);
            const BIN_FALL = V(BIN_X, FY + 0.18, BIN_Z);
            const tissuePaperG = new THREE.Group();
            tissuePaperG.visible = false;
            scene.add(tissuePaperG);
            const paperFlat = new THREE.Group();
            {
                const sheet = crboxCol(0.10, 0.15, 0.005, 0.004, 0xfdfdf6);
                sheet.position.y = 0.075;
                paperFlat.add(sheet);
                paperFlat.add(iline([[-0.025, 0.03, 0.004], [-0.032, 0.12, 0.004]]));
                paperFlat.add(iline([[0.025, 0.03, 0.004], [0.018, 0.12, 0.004]]));
            }
            tissuePaperG.add(paperFlat);
            const paperBallFly = crumpleBall(0.05);
            paperBallFly.visible = false;
            tissuePaperG.add(paperBallFly);
            const tissueState = { phase: 'idle', t: 0 };
            let standbyAnimT = -1;
            regMagic(named(tissueBoxG, 'tissueBoxG', '打开纸巾盒'), function () {
                if (tissueState.phase !== 'idle') return;
                tissueState.phase = 'rise';
                tissueState.t = 0;
                standbyAnimT = 0;
                paperFlat.visible = true;
                paperFlat.scale.set(1, 0.15, 1);
                paperFlat.rotation.set(0, 0, 0);
                paperFlat.position.set(0, 0, 0);
                paperBallFly.visible = false;
                paperBallFly.scale.setScalar(1);
                tissuePaperG.rotation.set(0, 0.22, 0);
                tissuePaperG.position.copy(SLOT_POS);
                tissuePaperG.visible = true;
            });
            regMagic(named(tissuePaperG, 'tissuePaperG', '抽出纸巾'), function () {
                if (tissueState.phase !== 'rest') return;
                tissueState.phase = 'crumple';
                tissueState.t = 0;
            });

            function updateTissue(time, dt) {
                const s = tissueState;
                if (standbyAnimT >= 0) {
                    standbyAnimT += dt;
                    const e = standbyAnimT;
                    if (e < 0.35) {
                        standbyPaper.scale.y = 1 - 0.78 * smooth(e / 0.35);
                    } else if (e < 0.75) {
                        standbyPaper.scale.y = 0.22 + 0.78 * smooth((e - 0.35) / 0.40);
                    } else {
                        standbyPaper.scale.y = 1;
                        standbyAnimT = -1;
                    }
                }
                if (s.phase === 'idle') return;
                s.t += dt;
                const e = s.t;
                if (s.phase === 'rise') {
                    const k = smooth(Math.min(e / 0.50, 1));
                    paperFlat.scale.y = 0.15 + 0.85 * k;
                    if (e >= 0.50) {
                        paperFlat.scale.y = 1;
                        s.phase = 'lift';
                        s.t = 0;
                    }
                } else if (s.phase === 'lift') {
                    const k = smooth(Math.min(e / 0.30, 1));
                    tissuePaperG.position.y = SLOT_POS.y + 0.10 * k;
                    if (e >= 0.30) {
                        s.phase = 'lay';
                        s.t = 0;
                    }
                } else if (s.phase === 'lay') {
                    const k = smooth(Math.min(e / 0.45, 1));
                    const from = V(SLOT_POS.x, SLOT_POS.y + 0.10, SLOT_POS.z);
                    tissuePaperG.position.copy(arcPos(from, DESK_REST, k, 0.03));
                    paperFlat.rotation.x = -Math.PI / 2 * k;
                    if (e >= 0.45) {
                        tissuePaperG.position.copy(DESK_REST);
                        paperFlat.rotation.x = -Math.PI / 2;
                        s.phase = 'rest';
                    }
                } else if (s.phase === 'crumple') {
                    const k = smooth(Math.min(e / 0.70, 1));
                    const sc = 1 - 0.85 * k;
                    paperFlat.scale.set(sc, sc, 1);
                    paperFlat.rotation.z = Math.sin(e * 22) * 0.30 * k;
                    paperFlat.position.x = Math.sin(e * 31) * 0.012 * k;
                    paperFlat.position.y = Math.sin(e * 27) * 0.006 * k;
                    paperBallFly.visible = true;
                    paperBallFly.scale.setScalar(0.15 + 0.85 * k);
                    paperBallFly.rotation.y += dt * 7;
                    paperBallFly.rotation.x += dt * 4;
                    if (e >= 0.70) {
                        paperFlat.visible = false;
                        paperFlat.scale.set(1, 1, 1);
                        paperFlat.rotation.set(-Math.PI / 2, 0, 0);
                        paperFlat.position.set(0, 0, 0);
                        s.phase = 'toss';
                        s.t = 0;
                    }
                } else if (s.phase === 'toss') {
                    const k = smooth(Math.min(e / 1.15, 1));
                    tissuePaperG.position.copy(arcPos(DESK_REST, BIN_MOUTH, k, 1.2));
                    paperBallFly.rotation.x += dt * 9;
                    paperBallFly.rotation.y += dt * 6;
                    if (e >= 1.15) {
                        s.phase = 'drop';
                        s.t = 0;
                    }
                } else if (s.phase === 'drop') {
                    const k = smooth(Math.min(e / 0.5, 1));
                    tissuePaperG.position.lerpVectors(BIN_MOUTH, BIN_FALL, k);
                    paperBallFly.rotation.x += dt * 6;
                    if (k > 0.7) {
                        paperBallFly.scale.setScalar(Math.max(0.001, 1 - (k - 0.7) / 0.3));
                    }
                    if (e >= 0.5) {
                        tissuePaperG.visible = false;
                        paperBallFly.scale.setScalar(1);
                        s.phase = 'idle';
                    }
                }
            }

            /* ========================================================== */
            /* 18.12 烟囱墙：魔法时钟（与现实时间同步） */
            /* ========================================================== */
            function colEdge(g, col, th) {
                const grp = new THREE.Group();
                grp.add(new THREE.Mesh(g, new THREE.MeshBasicMaterial({ color: col, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 })));
                grp.add(new THREE.LineSegments(new THREE.EdgesGeometry(g, th === undefined ? 20 : th), MAT));
                return grp;
            }
            const clockCanvas = document.createElement('canvas');
            clockCanvas.width = 256;
            clockCanvas.height = 256;
            const cctx = clockCanvas.getContext('2d');
            const clockTex = new THREE.CanvasTexture(clockCanvas);
            let clockLastKey = '';
            function clockHand(ang, len, w, col) {
                cctx.strokeStyle = col;
                cctx.lineWidth = w;
                cctx.lineCap = 'round';
                cctx.beginPath();
                cctx.moveTo(128 - Math.cos(ang) * 14, 128 - Math.sin(ang) * 14);
                cctx.lineTo(128 + Math.cos(ang) * len, 128 + Math.sin(ang) * len);
                cctx.stroke();
            }
            function drawClock() {
                const now = new Date();
                const key = now.getHours() + ':' + now.getMinutes() + ':' + now.getSeconds();
                if (key === clockLastKey) return;
                clockLastKey = key;
                const c = cctx;
                c.fillStyle = '#faf4e4';
                c.beginPath(); c.arc(128, 128, 122, 0, 7); c.fill();
                c.strokeStyle = '#3a3a3a';
                c.lineWidth = 4;
                c.beginPath(); c.arc(128, 128, 119, 0, 7); c.stroke();
                for (let i = 0; i < 12; i++) {
                    const a = i / 12 * Math.PI * 2 - Math.PI / 2;
                    c.lineWidth = i % 3 === 0 ? 5 : 2.5;
                    c.beginPath();
                    c.moveTo(128 + Math.cos(a) * 100, 128 + Math.sin(a) * 100);
                    c.lineTo(128 + Math.cos(a) * 112, 128 + Math.sin(a) * 112);
                    c.stroke();
                }
                c.fillStyle = '#5a4a6a';
                c.font = 'bold 26px serif';
                c.textAlign = 'center';
                c.textBaseline = 'middle';
                c.fillText('12', 128, 52);
                c.fillText('3', 204, 128);
                c.fillText('6', 128, 204);
                c.fillText('9', 52, 128);
                c.fillStyle = '#b8912a';
                c.font = '15px serif';
                c.fillText('✦', 128, 94);
                const h = now.getHours() % 12, m = now.getMinutes(), s = now.getSeconds();
                clockHand((h + m / 60) / 12 * Math.PI * 2 - Math.PI / 2, 56, 6.5, '#3a3a3a');
                clockHand((m + s / 60) / 60 * Math.PI * 2 - Math.PI / 2, 86, 4.5, '#3a3a3a');
                clockHand(s / 60 * Math.PI * 2 - Math.PI / 2, 98, 2, '#b04a4a');
                c.fillStyle = '#3a3a3a';
                c.beginPath(); c.arc(128, 128, 7, 0, 7); c.fill();
                c.fillStyle = '#b04a4a';
                c.beginPath(); c.arc(128, 128, 3, 0, 7); c.fill();
                clockTex.needsUpdate = true;
            }
            drawClock();
            const clockG = new THREE.Group();
            clockG.position.set(-2.95, FY + 1.42, CHZ);
            clockG.rotation.y = Math.PI / 2;
            scene.add(clockG);
            {
                clockG.add(edge(new THREE.TorusGeometry(0.30, 0.042, 8, 30)));
                const face = new THREE.Mesh(new THREE.CircleGeometry(0.285, 30), new THREE.MeshBasicMaterial({ map: clockTex }));
                face.position.z = 0.028;
                clockG.add(face);
                put(colEdge(new THREE.OctahedronGeometry(0.05), 0xb8912a), 0, 0.40, 0.02, 0, 0, 0, clockG);
                put(colEdge(new THREE.OctahedronGeometry(0.028), 0xb8912a), -0.36, 0, 0.02, 0, 0, 0, clockG);
                put(colEdge(new THREE.OctahedronGeometry(0.028), 0xb8912a), 0.36, 0, 0.02, 0, 0, 0, clockG);
            }

            /* ========================================================== */
            /* 18.13 前墙挂画（镜子旁，点击编辑链接，支持 gif 动图） */
            /* ========================================================== */
            const picG = new THREE.Group();
            picG.position.set(1.45, FY + 1.55, 3.82);
            picG.rotation.y = Math.PI;
            scene.add(picG);
            {
                const FR_W = 0.72, FR_H = 0.54, FR_B = 0.06;
                put(cbox(FR_W, FR_B, 0.04, 0x8a6238), 0, FR_H / 2 - FR_B / 2, 0, 0, 0, 0, picG);
                put(cbox(FR_W, FR_B, 0.04, 0x8a6238), 0, -FR_H / 2 + FR_B / 2, 0, 0, 0, 0, picG);
                put(cbox(FR_B, FR_H - 2 * FR_B, 0.04, 0x8a6238), -FR_W / 2 + FR_B / 2, 0, 0, 0, 0, 0, picG);
                put(cbox(FR_B, FR_H - 2 * FR_B, 0.04, 0x8a6238), FR_W / 2 - FR_B / 2, 0, 0, 0, 0, 0, picG);
                put(cbox(FR_W - 2 * FR_B, FR_H - 2 * FR_B, 0.016, 0xf5efdf), 0, 0, -0.006, 0, 0, 0, picG);
                put(colEdge(new THREE.CylinderGeometry(0.011, 0.011, 0.05, 6), 0x5a4128), 0, 0.52, -0.03, Math.PI / 2, 0, 0, picG);
                picG.add(iline([[-0.26, 0.25, 0.005], [0, 0.50, -0.012], [0.26, 0.25, 0.005]]));
            }
            const picCv = document.createElement('canvas');
            picCv.width = 256;
            picCv.height = 176;
            const pctx = picCv.getContext('2d');
            const picTex = new THREE.CanvasTexture(picCv);
            const picPlane = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({ map: picTex }));
            picPlane.position.set(0, 0, 0.008);
            picPlane.scale.set(0.58, 0.40, 1);
            picG.add(picPlane);
            const picState = { url: '', img: null, lastT: 0 };
            function drawPicBlank() {
                pctx.fillStyle = '#f7f2e6';
                pctx.fillRect(0, 0, 256, 176);
                pctx.strokeStyle = 'rgba(180,168,140,0.5)';
                pctx.lineWidth = 2;
                pctx.strokeRect(6, 6, 244, 164);
                picTex.needsUpdate = true;
            }
            drawPicBlank();
            function drawPicImage() {
                const img = picState.img;
                if (!img || !img.width || !img.height) return;
                const iw = img.width, ih = img.height;
                const maxW = 244, maxH = 164;
                const a = iw / ih;
                let w = maxW, h = maxW / a;
                if (h > maxH) { h = maxH; w = maxH * a; }
                pctx.fillStyle = '#f7f2e6';
                pctx.fillRect(0, 0, 256, 176);
                pctx.drawImage(img, (256 - w) / 2, (176 - h) / 2, w, h);
                picTex.needsUpdate = true;
            }
            const PIC_SOURCES = [u => u];
            function tryLoadPic(url, idx) {
                if (idx >= PIC_SOURCES.length) {
                    picState.img = null;
                    drawPicBlank();
                    return;
                }
                const img = new Image();
                img.crossOrigin = 'anonymous';
                img.onload = function () {
                    if (disposed) return;
                    if (!img.width || !img.height) { tryLoadPic(url, idx + 1); return; }
                    picState.img = img;
                    picState.lastT = 0;
                    drawPicImage();
                };
                img.onerror = function () { if (!disposed) tryLoadPic(url, idx + 1); };
                img.src = PIC_SOURCES[idx](url);
            }
            function setPicture(url) { tryLoadPic(url, 0); }
            function openPicEditor() {
                const ed = editorHost.querySelector('#picEditor');
                const inp = editorHost.querySelector('#picInput');
                inp.value = picState.url;
                ed.classList.add('show');
                inp.focus();
                inp.select();
            }
            regMagic(named(picG, 'picG', '更换挂画图片'), openPicEditor);
            function applyPic() {
                let u = editorHost.querySelector('#picInput').value.trim();
                editorHost.querySelector('#picEditor').classList.remove('show');
                editorHost.querySelector('#picInput').blur();
                if (!u) return;
                if (!/^(https?:\/\/|data:image\/)/i.test(u)) u = 'https://' + u;
                picState.url = u;
                setPicture(u);
                SND.play('chim');
            }
            editorHost.querySelector('#picOk').addEventListener('click', applyPic);
            editorHost.querySelector('#picInput').addEventListener('keydown', function (e) {
                if (e.key === 'Enter') applyPic();
                if (e.key === 'Escape') {
                    editorHost.querySelector('#picEditor').classList.remove('show');
                    editorHost.querySelector('#picInput').blur();
                }
                e.stopPropagation();
            });


            /* ========================================================== */
            /* 18.14 拱形全身镜（点击镜面泛起水波涟漪） */
            /* ========================================================== */
            const mirrorG = new THREE.Group();
            mirrorG.position.set(2.55, FY, 3.60);
            mirrorG.rotation.y = Math.PI;
            scene.add(mirrorG);
            const mirrorTilt = new THREE.Group();
            mirrorTilt.rotation.x = -0.09;
            mirrorG.add(mirrorTilt);
            const mirrorCv = document.createElement('canvas');
            mirrorCv.width = 160;
            mirrorCv.height = 480;
            const mctx = mirrorCv.getContext('2d');
            const mirrorTex = new THREE.CanvasTexture(mirrorCv);
            const mirrorRipples = [];
            let mirrorPane;
            {
                // ---- 拱形木框：外拱形轮廓挖内拱形孔，挤出厚度 ----
                const OUT_W = 0.66, OUT_H = 1.80;
                const IN_W = 0.54, IN_H = 1.66, IN_Y0 = 0.07;
                const frameShape = new THREE.Shape();
                const oR = OUT_W / 2, oTop = OUT_H - oR;
                frameShape.moveTo(-oR, 0);
                frameShape.lineTo(-oR, oTop);
                frameShape.absarc(0, oTop, oR, Math.PI, 0, true);
                frameShape.lineTo(oR, 0);
                frameShape.closePath();
                const holePath2 = new THREE.Path();
                const iR = IN_W / 2, iBot = IN_Y0, iTop = IN_Y0 + IN_H - iR;
                holePath2.moveTo(-iR, iBot);
                holePath2.lineTo(-iR, iTop);
                holePath2.absarc(0, iTop, iR, Math.PI, 0, true);
                holePath2.lineTo(iR, iBot);
                holePath2.closePath();
                frameShape.holes.push(holePath2);
                const frameGeo = new THREE.ExtrudeGeometry(frameShape, { depth: 0.05, bevelEnabled: false, curveSegments: 20 });
                const frameMesh = new THREE.Mesh(frameGeo, LITMAT(0x7a5a3a, { polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 }));
                frameMesh.add(new THREE.LineSegments(new THREE.EdgesGeometry(frameGeo, 8), MAT));
                frameMesh.position.z = -0.025;
                mirrorTilt.add(frameMesh);
                // ---- 镜面（拱形绘制在 canvas 上，嵌入框内 ----
                mirrorPane = new THREE.Mesh(new THREE.PlaneGeometry(0.54, 1.60), new THREE.MeshBasicMaterial({ map: mirrorTex }));
                mirrorPane.position.set(0, IN_Y0 + IN_H / 2, 0.018);
                mirrorTilt.add(mirrorPane);
                // ---- 框顶金色月牙 ----
                const moonShape = new THREE.Shape();
                moonShape.absarc(0, 0, 0.058, Math.PI / 2, Math.PI * 1.5, false);
                moonShape.absarc(0.024, 0, 0.046, Math.PI * 1.5, Math.PI / 2, true);
                const moonGeo = new THREE.ExtrudeGeometry(moonShape, { depth: 0.012, bevelEnabled: false, curveSegments: 14 });
                const moon = new THREE.Mesh(moonGeo, LITMAT(0xc9a227, { polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 }));
                moon.add(new THREE.LineSegments(new THREE.EdgesGeometry(moonGeo, 8), MAT));
                moon.position.set(0, 1.87, 0);
                mirrorTilt.add(moon);
                // ---- 月牙两侧小星（拉长八面体） ----
                for (const sxy of [[-0.20, 1.74], [0.20, 1.74]]) {
                    const st = colEdge(new THREE.OctahedronGeometry(0.026), 0xc9a227);
                    st.scale.set(0.7, 1.4, 0.7);
                    st.position.set(sxy[0], sxy[1], 0.01);
                    mirrorTilt.add(st);
                }
                // ---- 底部横木底座 ----
                put(cbox(0.58, 0.06, 0.11, 0x5a4128), 0, 0.02, 0.01, 0, 0, 0, mirrorTilt);
            }
            const mirrorStars = [];
            for (let i = 0; i < 16; i++) {
                mirrorStars.push({ x: 12 + (i * 53 + 23) % 136, y: 120 + (i * 97 + 41) % 340, s: i % 3 === 0 ? 1.8 : 1.1 });
            }
            function mirrorArchPath(c) {
                c.beginPath();
                c.moveTo(2, 480);
                c.lineTo(2, 72);
                c.arc(80, 72, 78, Math.PI, 0, false);
                c.lineTo(158, 480);
                c.closePath();
            }
            function drawMirror(time) {
                const c = mctx;
                c.fillStyle = '#4a3a2c';
                c.fillRect(0, 0, 160, 480);
                c.save();
                mirrorArchPath(c);
                c.clip();
                const g = c.createLinearGradient(0, 0, 0, 480);
                g.addColorStop(0, '#eef5f8');
                g.addColorStop(0.5, '#d8e9f0');
                g.addColorStop(1, '#c6dbe6');
                c.fillStyle = g;
                c.fillRect(0, 0, 160, 480);
                const sx = 45 + Math.sin(time * 0.45) * 55;
                const g2 = c.createLinearGradient(sx - 40, 0, sx + 40, 0);
                g2.addColorStop(0, 'rgba(255,255,255,0)');
                g2.addColorStop(0.5, 'rgba(255,255,255,0.4)');
                g2.addColorStop(1, 'rgba(255,255,255,0)');
                c.fillStyle = g2;
                c.fillRect(0, 0, 160, 480);
                c.fillStyle = 'rgba(250,244,214,0.5)';
                c.beginPath(); c.arc(106, 150, 27, 0, 7); c.fill();
                c.fillStyle = 'rgba(214,232,240,0.6)';
                c.beginPath(); c.arc(114, 142, 23, 0, 7); c.fill();
                for (let i = 0; i < mirrorStars.length; i++) {
                    const st = mirrorStars[i];
                    const tw = 0.3 + 0.3 * Math.abs(Math.sin(time * 1.8 + i * 1.7));
                    c.fillStyle = 'rgba(255,255,255,' + tw.toFixed(2) + ')';
                    c.beginPath(); c.arc(st.x, st.y, st.s, 0, 7); c.fill();
                }
                for (const rp of mirrorRipples) {
                    for (let k = 0; k < 3; k++) {
                        const rr = rp.r * (1 - k * 0.18);
                        if (rr < 2) continue;
                        c.strokeStyle = 'rgba(255,255,255,' + (rp.a * (1 - k * 0.28)).toFixed(3) + ')';
                        c.lineWidth = 2.6 - k * 0.8;
                        c.beginPath();
                        c.ellipse(rp.x, rp.y, rr, rr * 0.62, 0, 0, 7);
                        c.stroke();
                        c.strokeStyle = 'rgba(90,130,155,' + (rp.a * 0.35 * (1 - k * 0.28)).toFixed(3) + ')';
                        c.beginPath();
                        c.ellipse(rp.x, rp.y, rr * 0.9, rr * 0.62 * 0.9, 0, 0, 7);
                        c.stroke();
                    }
                }
                c.restore();
                mirrorArchPath(c);
                c.strokeStyle = 'rgba(70,52,36,0.6)';
                c.lineWidth = 3;
                c.stroke();
                mirrorTex.needsUpdate = true;
            }
            function spawnMirrorRipple(x, y) {
                mirrorRipples.push({ x: x, y: y, r: 3, a: 1, max: 130 + Math.random() * 40 });
                for (let i = 0; i < 3; i++) {
                    mirrorRipples.push({
                        x: x + (Math.random() - 0.5) * 46,
                        y: y + (Math.random() - 0.5) * 90,
                        r: 2, a: 0.7, max: 40 + Math.random() * 30
                    });
                }
            }
            let mirrorDown = null;
            const mirrorRay = new THREE.Raycaster();
            const mirrorMouse = new THREE.Vector2();

            /* ========================================================== */
            /* 18.15 毛茸茸大地毯（右前角与书桌之间） */
            /* ========================================================== */
            const rugG = new THREE.Group();
            rugG.position.set(2.7, FY + 0.02, 0.7);
            scene.add(rugG);
            const rugCv = document.createElement('canvas');
            rugCv.width = 512;
            rugCv.height = 420;
            const rctx = rugCv.getContext('2d');
            const rugTex = new THREE.CanvasTexture(rugCv);
            {
                rugG.add(crboxCol(2.2, 0.04, 1.8, 0.02, 0x7d5064));
                const rugPlane = new THREE.Mesh(new THREE.PlaneGeometry(2.2, 1.8), new THREE.MeshBasicMaterial({ map: rugTex }));
                rugPlane.rotation.x = -Math.PI / 2;
                rugPlane.position.y = 0.024;
                rugG.add(rugPlane);
            }
            function canvasRoundRect(c, x, y, w, h, r) {
                c.beginPath();
                c.moveTo(x + r, y);
                c.lineTo(x + w - r, y);
                c.arcTo(x + w, y, x + w, y + r, r);
                c.lineTo(x + w, y + h - r);
                c.arcTo(x + w, y + h, x + w - r, y + h, r);
                c.lineTo(x + r, y + h);
                c.arcTo(x, y + h, x, y + h - r, r);
                c.lineTo(x, y + r);
                c.arcTo(x, y, x + r, y, r);
                c.closePath();
            }
            function drawRug() {
                const c = rctx;
                c.fillStyle = '#8a5a70';
                c.fillRect(0, 0, 512, 420);
                c.strokeStyle = '#e9dcc8';
                c.lineWidth = 7;
                canvasRoundRect(c, 22, 22, 468, 376, 34);
                c.stroke();
                c.lineWidth = 2.5;
                canvasRoundRect(c, 38, 38, 436, 344, 26);
                c.stroke();
                c.fillStyle = '#e9dcc8';
                c.beginPath(); c.arc(225, 210, 60, 0, 7); c.fill();
                c.fillStyle = '#8a5a70';
                c.beginPath(); c.arc(248, 194, 52, 0, 7); c.fill();
                c.fillStyle = '#e9dcc8';
                c.font = '34px serif';
                c.textAlign = 'center';
                c.textBaseline = 'middle';
                c.fillText('✦', 320, 160);
                c.fillText('✧', 360, 215);
                c.fillText('✦', 318, 262);
                c.font = '22px serif';
                c.fillText('✧', 78, 76); c.fillText('✦', 434, 76);
                c.fillText('✦', 78, 344); c.fillText('✧', 434, 344);
                for (let i = 0; i < 3400; i++) {
                    const x = Math.random() * 512, y = Math.random() * 420;
                    const a = Math.random() * Math.PI * 2;
                    const l = 4 + Math.random() * 7;
                    c.strokeStyle = Math.random() < 0.5 ? 'rgba(255,214,228,0.09)' : 'rgba(48,20,36,0.09)';
                    c.lineWidth = 1.6;
                    c.beginPath();
                    c.moveTo(x, y);
                    c.lineTo(x + Math.cos(a) * l, y + Math.sin(a) * l);
                    c.stroke();
                }
                c.strokeStyle = '#c9a2b4';
                c.lineWidth = 2;
                for (let i = 0; i < 58; i++) {
                    const x = 14 + i * 8.4;
                    c.beginPath(); c.moveTo(x, 26); c.lineTo(x + (Math.random() - 0.5) * 7, 5 + Math.random() * 6); c.stroke();
                    c.beginPath(); c.moveTo(x, 394); c.lineTo(x + (Math.random() - 0.5) * 7, 415 - Math.random() * 6); c.stroke();
                }
                for (let i = 0; i < 46; i++) {
                    const y = 14 + i * 8.6;
                    c.beginPath(); c.moveTo(26, y); c.lineTo(5 + Math.random() * 6, y + (Math.random() - 0.5) * 7); c.stroke();
                    c.beginPath(); c.moveTo(486, y); c.lineTo(507 - Math.random() * 6, y + (Math.random() - 0.5) * 7); c.stroke();
                }
                rugTex.needsUpdate = true;
            }
            drawRug();

            /* ========================================================== */
            /* 18.16 右前角杂物纸箱（左右两片盖向外翻开） */
            /* ========================================================== */
            const junkG = new THREE.Group();
            junkG.position.set(3.34, FY, 3.34);
            junkG.rotation.y = Math.PI / 4;
            scene.add(junkG);
            const CB_COL = 0xc9a878, CB_DARK = 0xb0906a;
            let junkOpen = false, junkT = 0;
            const junkFlaps = [];
            const junkInside = new THREE.Group();
            junkG.add(junkInside);
            {
                const S = 0.56, H = 0.40, T = 0.028;
                // 箱体五面（底 + 四壁，顶部敞开由盖子封）
                put(cbox(S, T, S, CB_COL), 0, T / 2, 0, 0, 0, 0, junkG);
                put(cbox(S, H, T, CB_COL), 0, H / 2, -S / 2 + T / 2, 0, 0, 0, junkG);
                put(cbox(S, H, T, CB_COL), 0, H / 2, S / 2 - T / 2, 0, 0, 0, junkG);
                put(cbox(T, H, S - 2 * T, CB_COL), -S / 2 + T / 2, H / 2, 0, 0, 0, 0, junkG);
                put(cbox(T, H, S - 2 * T, CB_COL), S / 2 - T / 2, H / 2, 0, 0, 0, 0, junkG);
                // 正面胶带与手写标签
                put(cbox(0.10, 0.34, 0.008, CB_DARK), 0.07, 0.20, -S / 2 - 0.004, 0, 0, 0, junkG);
                const junkCv = document.createElement('canvas');
                junkCv.width = 96;
                junkCv.height = 48;
                const jc = junkCv.getContext('2d');
                jc.fillStyle = '#f2ead6';
                jc.fillRect(0, 0, 96, 48);
                jc.strokeStyle = '#8a6a4a';
                jc.lineWidth = 3;
                jc.strokeRect(3, 3, 90, 42);
                jc.fillStyle = '#5a4a3a';
                jc.font = 'bold 19px "Microsoft YaHei", serif';
                jc.textAlign = 'center';
                jc.textBaseline = 'middle';
                jc.fillText('杂物 ✦', 48, 26);
                const junkTex = new THREE.CanvasTexture(junkCv);
                const junkLabel = new THREE.Mesh(new THREE.PlaneGeometry(0.20, 0.10), new THREE.MeshBasicMaterial({ map: junkTex }));
                junkLabel.position.set(-0.15, 0.24, -S / 2 - 0.006);
                junkLabel.rotation.y = Math.PI;
                junkG.add(junkLabel);
                // 左盖：铰链在箱口左缘，盖板向右平铺盖住左半箱口
                const flapL = new THREE.Group();
                flapL.position.set(-S / 2, H, 0);
                const pl = cbox(S / 2 - 0.005, 0.018, S - 0.05, CB_COL);
                pl.position.set(S / 4, 0, 0);
                flapL.add(pl);
                junkG.add(flapL);
                junkFlaps.push({ pivot: flapL, target: Math.PI + 0.35 });
                // 右盖：铰链在箱口右缘，盖板向左平铺盖住右半箱口
                const flapR = new THREE.Group();
                flapR.position.set(S / 2, H, 0);
                const pr = cbox(S / 2 - 0.005, 0.018, S - 0.05, CB_COL);
                pr.position.set(-S / 4, 0, 0);
                flapR.add(pr);
                junkG.add(flapR);
                junkFlaps.push({ pivot: flapR, target: -(Math.PI + 0.35) });
                // ---- 箱内杂物 ----
                const bottle = new THREE.Group();
                const bb = colEdge(new THREE.CylinderGeometry(0.040, 0.048, 0.13, 10), 0x6a9a7a);
                bb.position.y = 0.065;
                bottle.add(bb);
                const bn = colEdge(new THREE.CylinderGeometry(0.013, 0.013, 0.05, 8), 0x8a6238);
                bn.position.y = 0.155;
                bottle.add(bn);
                const bc = colEdge(new THREE.SphereGeometry(0.017, 8, 6), 0xb08a5a);
                bc.position.y = 0.185;
                bottle.add(bc);
                bottle.position.set(-0.13, T, 0.07);
                bottle.rotation.y = 0.5;
                junkInside.add(bottle);
                const yarn = colEdge(new THREE.SphereGeometry(0.062, 12, 10), 0xc26a8a, 15);
                yarn.position.set(0.14, T + 0.062, -0.10);
                junkInside.add(yarn);
                for (let k = 0; k < 3; k++) {
                    const tr = colEdge(new THREE.TorusGeometry(0.062, 0.005, 6, 18), 0xe8a8c0);
                    tr.rotation.set(k * 0.9, k * 1.2, 0);
                    tr.position.copy(yarn.position);
                    junkInside.add(tr);
                }
                const bk1 = cbox(0.17, 0.035, 0.12, 0x7a4638);
                bk1.position.set(0.06, T + 0.018, 0.13);
                bk1.rotation.y = 0.45;
                junkInside.add(bk1);
                const bk2 = cbox(0.15, 0.03, 0.11, 0x4a6a8a);
                bk2.position.set(0.075, T + 0.05, 0.125);
                bk2.rotation.y = 0.12;
                junkInside.add(bk2);
                const bone = new THREE.Group();
                const shaft = colEdge(new THREE.CylinderGeometry(0.011, 0.011, 0.15, 8), 0xf0ead8);
                shaft.rotation.z = Math.PI / 2;
                bone.add(shaft);
                for (const e of [-1, 1]) {
                    for (const o of [-0.011, 0.011]) {
                        const knob = colEdge(new THREE.SphereGeometry(0.019, 8, 6), 0xf0ead8);
                        knob.position.set(e * 0.078, o, 0);
                        bone.add(knob);
                    }
                }
                bone.position.set(-0.08, T + 0.02, -0.12);
                bone.rotation.y = 0.6;
                junkInside.add(bone);
            }
            regMagic(named(junkG, 'junkG', '打开 / 关闭置物箱'), function () { junkOpen = !junkOpen; });

            /* ========================================================== */
            /* 18.17 新增装饰统一刷新（独立动画循环） */
            /* ========================================================== */
            function updateNewDecor(time, dt) {
                drawClock();
                if (picState.img && time - picState.lastT > 0.1) {
                    drawPicImage();
                    picState.lastT = time;
                }
                for (let i = mirrorRipples.length - 1; i >= 0; i--) {
                    const rp = mirrorRipples[i];
                    rp.r += 62 * dt;
                    rp.a = Math.max(0, 1 - rp.r / rp.max);
                    if (rp.a <= 0.01) mirrorRipples.splice(i, 1);
                }
                mirrorDirtyT += dt;
                if (mirrorRipples.length || mirrorDirtyT > 0.12) { drawMirror(time); mirrorDirtyT = 0; }
                junkT += ((junkOpen ? 1 : 0) - junkT) * 0.075;
                const jk = smooth(Math.max(0, Math.min(1, junkT)));
                for (const f of junkFlaps) {
                    f.pivot.rotation.z = f.target * jk;
                }
                junkInside.position.y = Math.sin(Math.min(1, junkT) * Math.PI) * 0.05;
            }
            let mirrorDirtyT = 0;
            /* ============ 便签编辑器（二楼计划板） ============ */
            const noteInput = editorHost.querySelector('#noteInput');
            const noteEditor = editorHost.querySelector('#noteEditor');
            function applyNote() {
                if (editorHost.executeWorldEdit) return editorHost.executeWorldEdit({targetId:`cabin:note-${noteEditing+1}`,text:noteInput.value}).then(result=>{if(result.verified) noteEditor.classList.remove('show');});
                notes[noteEditing].txt = noteInput.value.trim() || '...';
                drawNote(noteEditing);
                noteEditor.classList.remove('show');
                noteInput.blur();
                SND.play('chim');
            }
            editorHost.querySelector('#noteOk').addEventListener('click', applyNote);
            noteInput.addEventListener('keydown', e => {
                if (e.key === 'Enter') applyNote();
                if (e.key === 'Escape') {
                    noteEditor.classList.remove('show');
                    noteInput.blur();
                }
                e.stopPropagation();
            });


            /* ========================================================== */
            /* ============ 二楼顶中央魔法吊灯 ============ */
            /* ========================================================== */
            let lampLit = true; let lampP = 1;
            const LAMP_Y = -0.95;
            const chandelier = new THREE.Group();
            chandelier.position.set(0, 6.3, 0);
            scene.add(chandelier);
            put(edge(new THREE.ConeGeometry(0.06, 0.16, 6)), 0, 0.15, 0, 0, 0, 0, chandelier);
            for (let i = 0; i < 4; i++) {
                put(edge(new THREE.TorusGeometry(0.045, 0.013, 6, 12)), 0, -0.03 - i * 0.09, 0, 0, (i % 2) * Math.PI / 2, 0, chandelier);
            }
            put(edge(new THREE.CylinderGeometry(0.02, 0.026, 0.62, 8)), 0, -0.63, 0, 0, 0, 0, chandelier);
            for (let i = 0; i < 3; i++) {
                const ang = i * Math.PI * 2 / 3 + 0.5;
                logBetween([0, -0.6, 0], [Math.cos(ang) * 0.55, LAMP_Y, Math.sin(ang) * 0.55], 0.015, chandelier);
            }
            put(edge(new THREE.TorusGeometry(0.55, 0.035, 8, 26)), 0, LAMP_Y, 0, Math.PI / 2, 0, 0, chandelier);
            for (let i = 0; i < 6; i++) {
                const ang = i * Math.PI / 3 + 0.26;
                const cx = Math.cos(ang) * 0.55, cz = Math.sin(ang) * 0.55;
                put(edge(new THREE.CylinderGeometry(0.014, 0.02, 0.16, 6)), cx, LAMP_Y + 0.08, cz, 0, 0, 0, chandelier);
                put(edge(new THREE.CylinderGeometry(0.052, 0.036, 0.03, 8)), cx, LAMP_Y + 0.175, cz, 0, 0, 0, chandelier);
                put(edge(new THREE.CylinderGeometry(0.028, 0.028, 0.17, 8)), cx, LAMP_Y + 0.27, cz, 0, 0, 0, chandelier);
                put(edge(new THREE.CylinderGeometry(0.006, 0.006, 0.03, 6)), cx, LAMP_Y + 0.365, cz, 0, 0, 0, chandelier);
            }
            const lampCrystalMat = new THREE.MeshBasicMaterial({ color: 0x73737e, transparent: true, opacity: 0.95 });
            const lampCrystal = new THREE.Group();
            { const cryG = new THREE.OctahedronGeometry(0.13); lampCrystal.add(new THREE.Mesh(cryG, lampCrystalMat)); lampCrystal.add(new THREE.LineSegments(new THREE.EdgesGeometry(cryG), MAT)); }
            put(lampCrystal, 0, LAMP_Y + 0.06, 0, 0, 0, 0, chandelier);
            const pendant = new THREE.Group();
            { const pG = new THREE.OctahedronGeometry(0.09); pendant.add(new THREE.Mesh(pG, lampCrystalMat)); pendant.add(new THREE.LineSegments(new THREE.EdgesGeometry(pG), MAT)); }
            put(edge(new THREE.CylinderGeometry(0.008, 0.008, 0.5, 6)), 0, LAMP_Y - 0.25, 0, 0, 0, 0, chandelier);
            put(pendant, 0, LAMP_Y - 0.58, 0, 0, 0, 0, chandelier);
            const lampGlowMatA = new THREE.MeshBasicMaterial({ color: 0xffd9a8, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false });
            const lampGlowMatB = new THREE.MeshBasicMaterial({ color: 0xe0b4ff, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false });
            const glowA = new THREE.Mesh(new THREE.SphereGeometry(0.22, 12, 10), lampGlowMatA);
            const glowB = new THREE.Mesh(new THREE.SphereGeometry(0.5, 12, 10), lampGlowMatB);
            glowA.renderOrder = 7; glowB.renderOrder = 7;
            put(glowA, 0, LAMP_Y + 0.06, 0, 0, 0, 0, chandelier);
            put(glowB, 0, LAMP_Y + 0.06, 0, 0, 0, 0, chandelier);
            const chandelierFlames = [];
            for (let i = 0; i < 6; i++) {
                const ang = i * Math.PI / 3 + 0.26;
                const cx = Math.cos(ang) * 0.55, cz = Math.sin(ang) * 0.55;
                makeWavyFlame(cx, cz, LAMP_Y + 0.375, 0.14, 0.042, fireMid, i * 1.1, 3.3, chandelierFlames);
                makeWavyFlame(cx, cz, LAMP_Y + 0.395, 0.075, 0.02, fireIn, i * 1.1 + 2.0, 3.8, chandelierFlames);
            }
            for (const f of chandelierFlames) chandelier.add(f.obj);
            chandelier.userData.aimLabel = '点亮 / 熄灭魔法吊灯';
            regMagic(named(chandelier, 'chandelier', '交互'), () => { lampLit = !lampLit; });
            chandelier.userData.sfx = 'lamp';

            const platformBoxes = [
                { x1: MTX - 0.64, z1: MTZ - 0.46, x2: MTX + 0.64, z2: MTZ + 0.46, top: MTTOP },          // 原木餐桌
                { x1: DT_X - 1.36, z1: DT_Z - 0.46, x2: DT_X + 1.36, z2: DT_Z + 0.46, top: DTOP },      // 长餐桌
                { x1: KOT_X - 0.62, z1: KOT_Z - 0.62, x2: KOT_X + 0.62, z2: KOT_Z + 0.62, top: KTOP },  // 暖桌
                { radius: 0.28, x1: CBX - 0.28, z1: CBZ - 0.28, x2: CBX + 0.28, z2: CBZ + 0.28, top: 0.65 },         // 水晶球占卜台
                { x1: -1.84, z1: -1.97, x2: -0.86, z2: -1.03, top: 0.345 },                             // 灶台旁固定木台
                { x1: SFX - 0.25, z1: SFZ - 0.70, x2: SFX + 0.25, z2: SFZ + 0.70, top: 2.02 },         // 左墙书架（实心阻挡）
                { radius: 0.66, x1: CCX - 0.66, z1: CCZ - 0.66, x2: CCX + 0.66, z2: CCZ + 0.66, top: 1.28 },         // 大魔女坩埚（实心阻挡）
                { x1: -0.41, z1: -1.06, x2: 0.41, z2: -0.50, top: 0.49 },                              // 楼梯下储物箱
                { radius: 0.24, x1: -0.99, z1: -3.04, x2: -0.51, z2: -2.56, top: 0.48 },                             // 塔罗牌小圆凳
                { x1: BEDX - 0.68, z1: BEDZ - 1.18, x2: BEDX + 0.68, z2: BEDZ + 1.13, top: FY + 0.85, bot: FY }, // 二楼大床
                { x1: NSX - 0.29, z1: NSZ - 0.26, x2: NSX + 0.29, z2: NSZ + 0.26, top: FY + 0.60, bot: FY },    // 二楼床头柜
                { x1: TBLX - 1.22, z1: TBLZ - 0.58, x2: TBLX + 1.22, z2: TBLZ + 0.58, top: FY + 0.80, bot: FY }, // 二楼书桌
                { x1: -2.03, z1: 3.26, x2: -0.77, z2: 3.84, top: FY + 1.95, bot: FY },                 // 二楼衣柜（实心阻挡）
                { x1: 2.22, z1: 3.53, x2: 2.88, z2: 3.68, top: FY + 1.85, bot: FY },                   // 二楼拱形全身镜（实心阻挡）
                { x1: -3.58, z1: 2.28, x2: -2.40, z2: 3.48, top: FY + 2.0, bot: FY },                  // 二楼小黑板画架（实心阻挡）
                { x1: 0.61, z1: 3.21, x2: 1.29, z2: 3.76, top: FY + 0.41, bot: FY },                  // 二楼置物箱
                { radius: 0.26, x1: 1.59, z1: -3.66, x2: 2.11, z2: -3.14, top: FY + 0.60, bot: FY }                 // 二楼垃圾桶
            ];
            const movingPlatforms = [
                { radius: 0.215, g: stools[0], hx: 0.23, hz: 0.23, top: 0.475 },
                { radius: 0.215, g: stools[1], hx: 0.23, hz: 0.23, top: 0.475 },
                { g: cartG, hx: 0.21, hz: 0.16, top: 0.482 },
                { g: chairG, hx: 0.24, hz: 0.24, top: FY + 0.49, bot: FY },
                { g: stoolG, hx: 0.17, hz: 0.15, top: FY + 0.33, bot: FY },
                ...chairs.map(c => ({ g: c, hx: 0.23, hz: 0.23, top: 0.475 }))
            ];
            const toggleSpring = g => { if (g.userData.onToggle) { g.userData.onToggle(); return; } g.userData.spring.open = !g.userData.spring.open; SND.play(g.userData.sfx || 'toggle'); };
            function toggleFire() { fireLit = !fireLit; SND.play('fire'); }
            function toggleLamp() { lampLit = !lampLit; SND.play('lamp'); }
            const fireMagic = o => { SND.play(o.userData.sfx || 'toggle'); o.userData.onClick(); };

  // The host provides one fixed-step update, shared with WorldRuntime.
  let ptLantern = 1, ptKot = 1, ptMc = 0, ptCb = 0, ptPlant = 0;
  const update = (dt) => {
    if (disposed) return;
    elapsed += dt;
    for (const timer of timers) if (elapsed >= timer.at) { timers.delete(timer); timer.callback(); }
    const time = elapsed;
    updateSprings();
    FILL.uniforms.uTime.value = time;
    FILL.uniforms.uFireStrength.value = fireP;
    updateNewDecor(time, dt);
                /* ============ 室内陈设动画（一二楼家具·猫·坩埚·塔罗牌·茶壶等） ============ */
                for (const s of stools) {
                    const u = s.userData;
                    const target = u.open ? 0.42 : 0;
                    u.vel += (target - u.cur) * 0.02;
                    u.vel *= 0.88;
                    u.cur += u.vel;
                    s.position.z = u.bz + u.dz * u.cur;
                }

                for (const c of chairs) {
                    const u = c.userData;
                    const target = u.open ? 0.45 : 0;
                    u.vel += (target - u.cur) * 0.02;
                    u.vel *= 0.88;
                    u.cur += u.vel;
                    c.position.x = u.bx + u.ax * u.cur;
                    c.position.z = u.bz + u.az * u.cur;
                }

                orbP += ((orbOn ? 1 : 0) - orbP) * 0.02;
                for (const r of orbRings) {
                    r.holder.rotation.y += r.spd * 0.02 * orbP;
                    const sc = Math.max(orbP, 0.001);
                    r.holder.scale.set(sc, sc, sc);
                    r.holder.visible = orbP > 0.02;
                }
                orbStars.rotation.y += 0.018 * orbP;
                orbStars.scale.setScalar(Math.max(orbP, 0.001));
                orbStars.visible = orbP > 0.03;

                updateLiquid(time);
                for (const b of potBubbles) {
                    b.visible = corkOut;
                    if (corkOut) {
                        const prog = (time * 0.5 + b.userData.phase) % 1;
                        b.position.set(PX + Math.sin(prog * 9 + b.userData.wob) * 0.018,
                            MTTOP + 0.012 + prog * 0.052,
                            PZ + Math.cos(prog * 7 + b.userData.wob) * 0.018);
                        const sc = 0.55 + prog * 0.95;
                        b.scale.set(sc, sc, sc);
                    }
                }

                corkT += ((corkOut ? 1 : 0) - corkT) * 0.022;
                {
                    const raw = Math.min(Math.max(corkT, 0), 1);
                    const tC = raw * raw * (3 - 2 * raw);
                    let cx, cy, cz;
                    if (tC < 0.5) {
                        const u = tC / 0.5;
                        cx = CORK_M[0]; cz = CORK_M[2];
                        cy = CORK_M[1] + u * 0.20;
                    } else {
                        const u = (tC - 0.5) / 0.5;
                        cx = CORK_M[0] + (CORK_L[0] - CORK_M[0]) * u;
                        cz = CORK_M[2] + (CORK_L[2] - CORK_M[2]) * u;
                        cy = (CORK_M[1] + 0.20) - u * ((CORK_M[1] + 0.20) - CORK_L[1]);
                    }
                    corkG.position.set(cx, cy, cz);
                    corkG.rotation.z = Math.sin(tC * Math.PI) * 0.45;
                }

                bookP += ((bookOn ? 1 : 0) - bookP) * 0.02;
                if (flipping) {
                    flipCur += dt * 1.6;
                    if (flipCur >= 1) { flipCur = 0; flipping = false; }
                }
                pagePivot.visible = flipping;
                if (flipping) {
                    const e = flipCur * flipCur * (3 - 2 * flipCur);
                    pagePivot.rotation.z = 0.12 + e * (Math.PI - 0.24);
                }
                for (const g of glyphs) {
                    const u = g.userData;
                    u.age += dt;
                    if (u.age >= u.life) {
                        if (bookOn && bookP > 0.5) {
                            u.age = 0;
                            u.life = 2.5 + Math.random() * 1.2;
                            u.ox = (Math.random() - 0.5) * 0.22;
                            u.oz = (Math.random() - 0.5) * 0.18;
                            u.sway = Math.random() * 6.28;
                            g.visible = true;
                        } else {
                            g.visible = false;
                        }
                    }
                    if (g.visible) {
                        const p = u.age / u.life;
                        const rise = p * 0.38;
                        const sway = Math.sin(time * 2 + u.sway) * 0.03 * p;
                        g.position.set(BX + u.ox + sway, MTTOP + 0.06 + rise, BZ + u.oz);
                        const env = Math.min(p * 6, 1) * (1 - Math.max(0, (p - 0.65) / 0.35));
                        g.scale.setScalar(Math.max(env, 0.001));
                        g.rotation.y = Math.sin(time * 1.5 + u.sway) * 0.4;
                    }
                }

                /* ---- 书堆 ---- */
                {
                    const n = pileBooks.length;
                    if (pileState === 'falling') {
                        pileT += dt;
                        let done = true;
                        for (let i = 0; i < n; i++) {
                            const b = pileBooks[i], u = b.userData;
                            const delay = (n - 1 - i) * 0.075;
                            const p = Math.min(Math.max((pileT - delay) / 0.55, 0), 1);
                            if (p < 1) done = false;
                            const e = p * p;
                            b.position.x = u.sx + (u.fx - u.sx) * e;
                            b.position.z = u.sz + (u.fz - u.sz) * e;
                            b.position.y = u.sy + (u.fy - u.sy) * e + Math.sin(p * Math.PI) * 0.05;
                            b.rotation.y = u.sry + (u.fry - u.sry) * e;
                            b.rotation.z = Math.sin(p * Math.PI) * 0.45;
                        }
                        if (done) pileState = 'fallen';
                    } else if (pileState === 'rising') {
                        pileT += dt;
                        let done = true;
                        for (let i = 0; i < n; i++) {
                            const b = pileBooks[i], u = b.userData;
                            const delay = i * 0.11;
                            const p = Math.min(Math.max((pileT - delay) / 0.65, 0), 1);
                            if (p < 1) done = false;
                            const e = p * p * (3 - 2 * p);
                            b.position.x = u.fx + (u.sx - u.fx) * e;
                            b.position.z = u.fz + (u.sz - u.fz) * e;
                            b.position.y = u.fy + (u.sy - u.fy) * e + Math.sin(p * Math.PI) * 0.24;
                            b.rotation.y = u.fry + (u.sry - u.fry) * e + Math.sin(p * Math.PI * 2) * 0.4;
                            b.rotation.z = Math.sin((1 - p) * Math.PI) * 0.3;
                        }
                        if (done) pileState = 'stacked';
                    }
                }

                lanternPivot.rotation.x = Math.sin(time * 1.2) * 0.045;
                lanternPivot.rotation.z = Math.sin(time * 0.9 + 1) * 0.05;
                lanternFlame.visible = lanternLit;
                halo.visible = beam.visible = floorPool.visible = floorPool2.visible = tablePool.visible = lanternLit;
                if (lanternLit) {
                    const fk = 1 + Math.sin(time * 9) * 0.10 + Math.sin(time * 13.7) * 0.04;
                    lanternFlame.scale.set(1, fk, 1);
                    haloMat.opacity = 0.11 + 0.04 * fk;
                    beamMat.opacity = 0.07 + 0.025 * fk;
                    glowMatA.opacity = 0.07 + 0.025 * fk;
                    glowMatB.opacity = 0.06 + 0.02 * fk;
                }

                /* ---- 实体猫 ---- */

                {
                    catP += ((catAwake ? 1 : 0) - catP) * 0.03;
                    const br = 1 + Math.sin(time * 2.2) * 0.025 * (1 - 0.6 * catP);
                    catBody.scale.set(1, br, 1);
                    catHead.position.y = 0.265 + 0.05 * catP;
                    catHead.position.x = 0.215 - 0.03 * catP;
                    const blink = catP > 0.5 && (time % 3.6) < 0.14;
                    eyesOpen.visible = catP > 0.5 && !blink;
                    eyesClosed.visible = !eyesOpen.visible;
                    const twitch = Math.max(0, Math.sin(time * 0.37) - 0.985) * 30;
                    earLG.rotation.z = -0.05 + twitch * 0.25;
                    earRG.rotation.z = 0.05 + twitch * 0.25;
                    for (let i = 0; i < tailSegs.length; i++)
                        tailSegs[i].rotation.y = Math.sin(time * 1.1 + i * 0.7) * (0.03 + 0.06 * catP);
                }

                /* ---- 毛线球 ---- */
                {
                    const u = yarnG.userData;
                    u.vy -= 9.8 * dt;
                    u.y += u.vy * dt;
                    if (u.y <= 0) {
                        u.y = 0;
                        if (Math.abs(u.vy) > 0.45) { u.vy = -u.vy * 0.45; u.spinV *= 0.72; }
                        else { u.vy = 0; u.spinV *= (1 - 2.5 * dt); }
                    }
                    yarnBall.position.y = u.y;
                    yarnBall.rotation.y += u.spinV * dt;
                    u.spinV *= (1 - 0.4 * dt);
                }

                /* ---- 水晶球 ---- */
                {
                    if (cbRun > 0) cbRun -= dt;
                    const act = cbRun > 0;
                    for (let i = 0; i < cbMists.length; i++)
                        cbMists[i].l.rotation.y += dt * (act ? 2.0 + i * 0.5 : 0.35 + i * 0.1);
                    for (let i = 0; i < cbStars.length; i++) {
                        cbStars[i].rotation.y += dt * (act ? 3.0 : 0.8);
                        cbStars[i].position.y = (i % 2 ? 0.07 : -0.05) + Math.sin(time * 1.4 + i * 1.7) * 0.02;
                    }
                    cbMistMat.opacity = act ? 0.85 : 0.5;
                    cbGlowMat.opacity = act ? 0.10 + 0.06 * Math.sin(time * 6) : 0;
                }

                /* ---- 月光魔法盆栽 ---- */
                {
                    if (plantRun > 0) plantRun -= dt;
                    const act = plantRun > 0;
                    for (const s of plantStems) {
                        s.stem.rotation.z = Math.sin(time * 1.2 + s.ph) * 0.05 + (act ? Math.sin(time * 5 + s.ph) * 0.06 : 0);
                        s.stem.rotation.x = Math.cos(time * 0.9 + s.ph) * 0.04;
                    }
                    for (const b of plantBerries) {
                        b.obj.scale.setScalar(act ? 1 + 0.25 * Math.sin(time * 7 + b.ph) : 1);
                        b.m.opacity = act ? 1 : 0.85;
                    }
                }

                /* ---- 滑轮置物台：滑动 + 轮子滚动（朝被炉 -z 方向）---- */
                {
                    cartP += ((cartOut ? 1 : 0) - cartP) * 0.07;
                    cartG.position.set(CART_P0.x + CART_DIR.x * CART_DIST * cartP, 0,
                        CART_P0.z + CART_DIR.z * CART_DIST * cartP);
                    cartG.updateMatrixWorld(true);
                    const dC = cartP - cartPrevP;
                    if (Math.abs(dC) > 1e-5)
                        for (const w of cartWheels) w.children[0].rotation.y -= dC * 16;
                    cartPrevP = cartP;
                }

                /* ---- 羽毛笔：飞出书写魔法符号后归位 ---- */
                {
                    if (quillRun > 0) {
                        quillRun -= dt;
                        const p = 1 - Math.max(quillRun, 0) / QUILL_T;
                        _cw.set(QUILL_REST.pos[0], QUILL_REST.pos[1], QUILL_REST.pos[2]);
                        cartG.localToWorld(_cw);
                        const restX = _cw.x, restY = _cw.y, restZ = _cw.z;
                        const sX = QW_A.x, sY = QW_A.y + 0.08, sZ = QW_A.z;
                        const eX = QW_B.x, eY = QW_B.y + 0.08, eZ = QW_B.z;
                        let px, py, pz, rx = QUILL_REST.rotX, rz = QUILL_REST.rotZ;
                        if (p < 0.10) {
                            const u = sm01(p / 0.10);
                            px = restX + (sX - restX) * u;
                            py = restY + (sY - restY) * u + Math.sin(u * Math.PI) * 0.30;
                            pz = restZ + (sZ - restZ) * u;
                            rx = -0.25; rz = 0.10;
                        } else if (p < 0.70) {
                            const u = (p - 0.10) / 0.60;
                            px = sX + (eX - sX) * u;
                            py = sY + (eY - sY) * u + Math.sin(u * Math.PI * 6) * 0.02;
                            pz = sZ + (eZ - sZ) * u;
                            rx = -0.85 + Math.sin(u * Math.PI * 10) * 0.10;
                            rz = 0.22;
                            for (let i = 0; i < 8; i++) {
                                if (!magicGlyphs[i].active && u > (i + 0.25) / 8) {
                                    magicGlyphs[i].active = true;
                                    magicGlyphs[i].age = 0;
                                    magicGlyphs[i].sp.visible = true;
                                }
                            }
                        } else if (p < 0.80) {
                            const u = (p - 0.70) / 0.10;
                            px = eX; py = eY + Math.sin(u * Math.PI) * 0.05; pz = eZ;
                            rx = -0.5; rz = 0.15;
                        } else {
                            const u = sm01((p - 0.80) / 0.20);
                            px = eX + (restX - eX) * u;
                            py = eY + (restY - eY) * u + Math.sin(u * Math.PI) * 0.30;
                            pz = eZ + (restZ - eZ) * u;
                            rx = -0.25 * (1 - u) + QUILL_REST.rotX * u;
                            rz = 0.10 * (1 - u) + QUILL_REST.rotZ * u;
                        }
                        _cw.set(px, py, pz);
                        cartG.worldToLocal(_cw);
                        quillG.position.copy(_cw);
                        quillG.rotation.set(rx, 0, rz);
                        if (quillRun <= 0) {
                            quillG.position.set(QUILL_REST.pos[0], QUILL_REST.pos[1], QUILL_REST.pos[2]);
                            quillG.rotation.set(QUILL_REST.rotX, 0, QUILL_REST.rotZ);
                        }
                    }
                }

                /* ---- 魔法符号：上升渐隐 ---- */
                {
                    for (const g of magicGlyphs) {
                        if (g.active) {
                            g.age += dt;
                            const k = g.age / g.life;
                            if (k >= 1) { g.active = false; g.sp.visible = false; continue; }
                            const pop = Math.min(g.age * 7, 1);
                            g.mat.opacity = 0.95 * pop * (1 - Math.max(0, (k - 0.55) / 0.45));
                            g.sp.position.set(g.base.x + Math.sin(g.age * 2.2) * 0.02,
                                g.base.y + k * 0.20,
                                g.base.z);
                            const s = 0.16 * pop * (1 + 0.10 * Math.sin(g.age * 7));
                            g.sp.scale.set(s, s, 1);
                        }
                    }
                }

                /* ---- 纸堆：腾空扇动绕一楼一圈后飞回 ---- */
                {
                    if (paperRun > 0) {
                        paperRun -= dt;
                        const elapsed = PAPER_T - paperRun;
                        for (let i = 0; i < papers.length; i++) {
                            const pp = papers[i];
                            const delay = i * 0.12;
                            const D = PAPER_T - delay;
                            let ti = (elapsed - delay) / D;
                            if (ti < 0) ti = 0;
                            if (ti > 1) ti = 1;
                            _cw.copy(pp.home);
                            cartG.localToWorld(_cw);
                            const hx = _cw.x, hy = _cw.y, hz = _cw.z;
                            const a0 = pp.a0, r = pp.r;
                            const cirY = (a) => 1.45 + Math.sin(a * 3 + i) * 0.22;
                            let pos;
                            if (ti < 0.18) {
                                const u = sm01(ti / 0.18);
                                const cx = Math.cos(a0) * r, cy = cirY(a0), cz = Math.sin(a0) * r;
                                pos = {
                                    x: hx + (cx - hx) * u,
                                    y: hy + (cy - hy) * u + Math.sin(u * Math.PI) * 0.40,
                                    z: hz + (cz - hz) * u
                                };
                            } else if (ti < 0.78) {
                                const s = (ti - 0.18) / 0.60;
                                const a = a0 + s * Math.PI * 2;
                                pos = { x: Math.cos(a) * r, y: cirY(a), z: Math.sin(a) * r };
                            } else {
                                const u = sm01((ti - 0.78) / 0.22);
                                const cx = Math.cos(a0 + Math.PI * 2) * r, cy = cirY(a0 + Math.PI * 2), cz = Math.sin(a0 + Math.PI * 2) * r;
                                pos = {
                                    x: cx + (hx - cx) * u,
                                    y: cy + (hy - cy) * u + Math.sin(u * Math.PI) * 0.35,
                                    z: cz + (hz - cz) * u
                                };
                            }
                            _cw.set(pos.x, pos.y, pos.z);
                            cartG.worldToLocal(_cw);
                            pp.g.position.copy(_cw);
                            if (ti > 0.02 && ti < 0.98) {
                                pp.g.rotation.set(Math.sin(time * 7 + i * 1.3) * 0.9,
                                    time * 2.5 + i,
                                    Math.cos(time * 5 + i * 0.9) * 0.7);
                            } else {
                                pp.g.rotation.set(0, pp.ry0, 0);
                            }
                        }
                        if (paperRun <= 0) {
                            for (const pp of papers) {
                                pp.g.position.copy(pp.home);
                                pp.g.rotation.set(0, pp.ry0, 0);
                            }
                        }
                    }
                }

                /* ---- 暖桌：暖光呼吸 + 收音机音符 ---- */
                {
                    if (kotGlowMat) {
                        kotGlowMat.opacity = kotatsuOn ? 0.07 + 0.05 * (0.5 + 0.5 * Math.sin(time * 4.2)) : 0;
                    }
                    if (radioNoteRun > 0) {
                        radioNoteRun -= dt;
                        for (const nt of radioNotes) {
                            const p = (time * 0.55 + nt.ph) % 1;
                            if (p < 0.85) {
                                nt.g.visible = true;
                                const env = Math.min(p * 7, 1) * (1 - Math.max(0, (p - 0.7) / 0.15));
                                noteMat.opacity = 0.9 * env;
                                const src = radioG.userData.noteSrc;
                                src.getWorldPosition(_tv);
                                nt.g.position.set(
                                    _tv.x + Math.sin(time * 2 + nt.ph * 6) * 0.030 + p * 0.06,
                                    _tv.y + p * 0.28,
                                    _tv.z + Math.cos(time * 1.6 + nt.ph * 5) * 0.025
                                );
                                nt.g.rotation.y = Math.sin(time * 3 + nt.ph * 4) * 0.6;
                                nt.g.rotation.z = Math.sin(time * 2.5 + nt.ph * 3) * 0.25;
                            } else {
                                nt.g.visible = false;
                            }
                        }
                    } else {
                        for (const nt of radioNotes) nt.g.visible = false;
                    }
                }

                /* ---- 橘子：盆内 ⇄ 滚上桌面 ---- */
                {
                    const n = oranges.length;
                    if (orangeState === 'out' || orangeState === 'back') {
                        orangeT += dt;
                        let done = true;
                        for (let i = 0; i < n; i++) {
                            const o = oranges[i];
                            const delay = i * 0.085;
                            let p = Math.min(Math.max((orangeT - delay) / 0.65, 0), 1);
                            if (p < 1) done = false;
                            const e = p * p * (3 - 2 * p);
                            const f = orangeState === 'out' ? e : 1 - e;
                            o.mesh.position.set(
                                o.hx + (o.tx - o.hx) * f,
                                o.hy + (o.ty - o.hy) * f + Math.sin(f * Math.PI) * 0.09,
                                o.hz + (o.tz - o.hz) * f
                            );
                            o.mesh.rotation.set(o.ax * f, 0, o.az * f);
                        }
                        if (done) orangeState = orangeState === 'out' ? 'rolled' : 'inbowl';
                    }
                }

                /* ---- 坐垫：水平翻滚 180° ---- */
                {
                    for (const c of cushions) {
                        if (c.anim) {
                            c.p += dt * 2.2;
                            if (c.p >= 1) { c.p = 1; c.anim = 0; }
                            const e = c.p * c.p * (3 - 2 * c.p);
                            const ang = c.from + (c.to - c.from) * e;
                            c.g.rotation.x = ang;
                            c.g.position.y = Math.sin(c.p * Math.PI) * 0.24 + (ang / Math.PI) * 0.125;
                        }
                    }
                }

                /* ---- 塔罗牌 ---- */
                {
                    const n = tarotCards.length;
                    if (tarotState === 'flying') {
                        tarotT += dt;
                        let done = true;
                        for (let i = 0; i < n; i++) {
                            const c = tarotCards[i], u = c.userData;
                            const delay = i * 0.08;
                            const p = Math.min(Math.max((tarotT - delay) / 0.75, 0), 1);
                            if (p < 1) done = false;
                            const e = p * p * (3 - 2 * p);
                            const fp = tarotPose(u, i, time);
                            c.position.x = u.sx + (fp.x - u.sx) * e;
                            c.position.y = u.sy + (fp.y - u.sy) * e + Math.sin(p * Math.PI) * 0.18;
                            c.position.z = u.sz + (fp.z - u.sz) * e;
                            c.rotation.y = u.sry + (fp.ry - u.sry) * e;
                            c.rotation.x = fp.rx * e;
                            c.rotation.z = fp.rz * e;
                        }
                        if (done) tarotState = 'floating';
                    } else if (tarotState === 'floating') {
                        for (let i = 0; i < n; i++) {
                            const c = tarotCards[i], u = c.userData;
                            const fp = tarotPose(u, i, time);
                            c.position.set(fp.x, fp.y, fp.z);
                            c.rotation.set(fp.rx, fp.ry, fp.rz);
                        }
                    } else if (tarotState === 'returning') {
                        tarotT += dt;
                        let done = true;
                        for (let i = 0; i < n; i++) {
                            const c = tarotCards[i], u = c.userData;
                            const delay = (n - 1 - i) * 0.07;
                            const p = Math.min(Math.max((tarotT - delay) / 0.65, 0), 1);
                            if (p < 1) done = false;
                            const e = p * p * (3 - 2 * p);
                            c.position.x = u.px + (u.sx - u.px) * e;
                            c.position.y = u.py + (u.sy - u.py) * e + Math.sin(p * Math.PI) * 0.15;
                            c.position.z = u.pz + (u.sz - u.pz) * e;
                            c.rotation.y = u.pry + (u.sry - u.pry) * e;
                            c.rotation.x = u.prx * (1 - e);
                            c.rotation.z = u.prz * (1 - e);
                        }
                        if (done) tarotState = 'stacked';
                    }
                }

                for (const f of candleWavy) {
                    f.obj.visible = true;
                    updateWavyFlame(f, time, 0.9 + 0.1 * Math.sin(time * 11));
                }

                for (const b of shelfBooks) {
                    const u = b.userData;
                    const target = u.out ? 1 : 0;
                    u.vel += (target - u.cur) * 0.03;
                    u.vel *= 0.85;
                    u.cur += u.vel;
                    b.position.x = u.bx + 0.11 * u.cur;
                }

                /* ---- 试剂瓶 ---- */
                for (const rg of reagents) {
                    const u = rg.userData;
                    if (u.run > 0) u.run -= dt;
                    if (u.run > 0) {
                        const k = u.run / 1.3;
                        rg.rotation.z = Math.sin((1.3 - u.run) * 24) * 0.20 * k;
                        rg.position.y = u.by + Math.abs(Math.sin((1.3 - u.run) * 24)) * 0.006 * k;
                    } else {
                        rg.rotation.z = 0;
                        rg.position.y = u.by;
                    }
                }

                /* ---- 紫色魔法阵 ---- */
                {
                    if (mcRun > 0) mcRun -= dt;
                    const prog = mcRun > 0 ? 1 - mcRun / 8.0 : 1;
                    let inten = 0;
                    if (mcRun > 0) {
                        if (prog < 0.12) inten = prog / 0.12;
                        else if (prog < 0.82) inten = 1;
                        else inten = 1 - (prog - 0.82) / 0.18;
                    }
                    mcMat.opacity = 0.5 + 0.5 * inten;
                    mcBase.rotation.y += dt * (0.15 + 2.8 * inten);
                    for (const f of mcFloats) {
                        const ap = Math.min(Math.max((prog - (0.10 + f.ph * 0.07)) / 0.20, 0), 1);
                        const show = mcRun > 0 && ap > 0 && inten > 0.02;
                        f.g.visible = show;
                        if (show) {
                            const e = ap * ap * (3 - 2 * ap);
                            f.g.position.y = 0.05 + f.ty * e + Math.sin(time * 1.5 + f.ph) * 0.03;
                            f.g.rotation.y += dt * f.spd;
                            f.g.scale.setScalar(0.5 + 0.5 * e);
                            f.m.opacity = 0.85 * inten * e;
                        }
                    }
                    for (const q of mcParts) {
                        const show = inten > 0.04;
                        q.p.visible = show;
                        if (show) {
                            const pr = (q.ph + time * 0.35) % 1;
                            const a = q.a + time * q.spd;
                            q.p.position.set(MC_X + Math.cos(a) * q.r, 0.05 + pr * 2.5, MC_Z + Math.sin(a) * q.r);
                            const sc = Math.sin(pr * Math.PI) * inten;
                            q.p.scale.setScalar(Math.max(sc, 0.001));
                            q.p.rotation.y = time * 2;
                        }
                    }
                }

                {
                    const target = hgFlip ? Math.PI : 0;
                    hgRotV += (target - hgRot) * 0.012;
                    hgRotV *= 0.93;
                    hgRot += hgRotV;
                    hg.rotation.x = hgRot;
                    if (hgRun > 0) {
                        hgRun -= dt;
                        hgSand = Math.max(0.2, hgRun / 5);
                    }
                    const topP = hgFlip ? pileBotG : pileTopG;
                    const botP = hgFlip ? pileTopG : pileBotG;
                    topP.scale.setScalar(0.25 + 0.75 * hgSand);
                    botP.scale.setScalar(0.3 + 0.8 * (1 - hgSand));
                    const settled = Math.abs(hgRot - target) < 0.3;
                    const sv = hgRun > 0 && settled;
                    for (let i = 0; i < hgStreams.length; i++) {
                        const s = hgStreams[i];
                        s.visible = sv;
                        if (sv) {
                            const prog = (time * 1.5 + i / 3) % 1;
                            const y0 = 0.185;
                            const y1 = hgFlip ? 0.235 : 0.14;
                            s.position.y = y0 + (y1 - y0) * prog;
                        }
                    }
                }

                {
                    const target = chestOpen ? 1 : 0;
                    chestV += (target - chestP) * 0.02;
                    chestV *= 0.9;
                    chestP += chestV;
                    chestLid.rotation.x = -1.25 * chestP;
                    chestGem.visible = chestP > 0.3;
                    if (chestGem.visible) {
                        chestGem.position.y = 0.11 + Math.sin(time * 2.5) * 0.008 + chestP * 0.015;
                        chestGem.rotation.y = time * 1.2;
                    }
                }

                /* ---- 楼梯下储物箱：开盖 + 矿石旋转起伏 ---- */
                {
                    const target = storageOpen ? 1 : 0;
                    storageV += (target - storageP) * 0.02;
                    storageV *= 0.9;
                    storageP += storageV;
                    storageLid.rotation.x = -1.35 * storageP;
                    const show = storageP > 0.25;
                    for (let i = 0; i < oreMeshes.length; i++) {
                        const o = oreMeshes[i];
                        o.g.visible = show;
                        if (show) {
                            o.g.rotation.y += dt * 0.8;
                            if (storageP > 0.9)
                                o.g.position.y = o.by + Math.sin(time * 2 + i * 1.1) * 0.006;
                        }
                    }
                }

                {
                    carP += ((carOn ? 1 : 0) - carP) * 0.015;
                    carCanopy.rotation.y += 0.05 * carP;
                    for (let i = 0; i < carStars.length; i++) {
                        carStars[i].position.y = -0.072 + Math.sin(time * 3 + i * 1.57) * 0.01 * carP;
                    }
                }

                /* ---- 大魔女坩埚 ---- */
                {
                    if (stirRun > 0) stirRun -= dt;
                    const active = stirRun > 0;
                    const prog = active ? Math.min(Math.max(1 - stirRun / 4.5, 0), 1) : 0;
                    const ramp = Math.min(prog / 0.16, 1);
                    const down = Math.min(Math.max((prog - 0.72) / 0.28, 0), 1);
                    const spdEnv = active ? ramp * (1 - down * down) : 0;
                    stirAng += dt * (0.45 + 3.0 * spdEnv);
                    stirG.rotation.y = stirAng;
                    stickAsm.rotation.z = active ? Math.sin(time * 7) * 0.03 : Math.sin(time * 1.2) * 0.012;
                    bubbleI += ((active ? 1 : 0.3) - bubbleI) * 0.0035;

                    const arr = calSurfGeom.attributes.position.array;
                    const amp = 0.008 + 0.02 * ((bubbleI - 0.3) / 0.7);
                    for (let i = 0; i < 28; i++) {
                        const a = i / 28 * Math.PI * 2;
                        const rr = 0.37 + Math.sin(a * 3 + time * (active ? 2.2 : 1.4)) * amp * 0.8;
                        arr[i * 3] = Math.cos(a) * rr;
                        arr[i * 3 + 1] = 0.74 + CAL_UP + Math.sin(a * 3 - time * 1.8) * amp * 0.5;
                        arr[i * 3 + 2] = Math.sin(a) * rr;
                    }
                    calSurfGeom.attributes.position.needsUpdate = true;

                    for (const b of calBubbles) {
                        const pr = (time * (0.40 + 0.50 * bubbleI) + b.userData.phase) % 1;
                        const ba = b.userData.ba + time * 0.2;
                        b.position.set(CCX + Math.cos(ba) * b.userData.br,
                            0.74 + CAL_UP + pr * 0.14,
                            CCZ + Math.sin(ba) * b.userData.br);
                        const sc = (0.4 + pr * 1.3) * (pr < 0.85 ? 1 : (1 - pr) / 0.15);
                        b.scale.setScalar(Math.max(sc, 0.001));
                    }
                    const calPW = 0.85 + 0.15 * Math.sin(time * 6.3);
                    for (const f of calWavy) {
                        f.obj.visible = true;
                        updateWavyFlame(f, time, calPW);
                    }
                    calGlowMat.opacity = 0.07 + 0.05 * (0.5 + 0.5 * Math.sin(time * 6.3));
                }

                /* ---- 长餐桌 ---- */
                for (const p of plates) {
                    p.rotation.y += p.userData.spinV * dt;
                    p.userData.spinV *= Math.max(0, 1 - 2.0 * dt);
                }
                for (const c of cups) {
                    const u = c.userData;
                    if (u.run > 0) u.run -= dt;
                    const prog = u.run > 0 ? Math.min(Math.max(1 - u.run / 2.6, 0), 1) : 1;
                    const env = u.run > 0 ? Math.sin(Math.PI * prog) : 0;
                    u.lift = env * 0.13;
                    c.position.y = u.baseY + u.lift;
                    u.steam.visible = u.run > 0;
                    if (u.steam.visible) {
                        u.steam.position.y = 0.10 + (time * 0.25) % 0.07;
                        const ss = 0.85 + 0.15 * Math.sin(time * 5);
                        u.steam.scale.set(ss, 1, ss);
                    }
                }
                for (const it of tableItems) {
                    const u = it.userData;
                    if (u.run > 0) u.run -= dt;
                    const pr = u.run > 0 ? 1 - u.run / 1.4 : 1;
                    const env = u.run > 0 ? Math.sin(Math.PI * pr) : 0;
                    it.position.y = u.baseY + env * 0.05;
                    it.rotation.z = env * Math.sin(pr * 12) * 0.18;
                    it.rotation.y = u.ry + env * Math.sin(pr * 8) * 0.3;
                }

                /* ---- 茶壶 ---- */
                {
                    if (potRun > 0) potRun -= dt;
                    const p = potRun > 0 ? 1 - potRun / POT_T : 0;
                    const dirX = Math.sin(POT_RY), dirZ = Math.cos(POT_RY);
                    const hx = CUP_T.position.x - dirX * POT_TIP_FWD;
                    const hz = CUP_T.position.z - dirZ * POT_TIP_FWD;
                    const sm = tt => tt * tt * (3 - 2 * tt);
                    let ly = 0, dx = 0, dz = 0, tilt = 0;
                    if (p > 0) {
                        if (p < 0.14) {
                            ly = sm(p / 0.14) * 0.45;
                        } else if (p < 0.30) {
                            const u = sm((p - 0.14) / 0.16);
                            ly = 0.45; dx = u * (hx - POT_BX); dz = u * (hz - POT_BZ);
                        } else if (p < 0.40) {
                            const u = sm((p - 0.30) / 0.10);
                            ly = 0.45; dx = hx - POT_BX; dz = hz - POT_BZ; tilt = u * POT_TILT;
                        } else if (p < 0.70) {
                            ly = 0.45; dx = hx - POT_BX; dz = hz - POT_BZ; tilt = POT_TILT;
                        } else if (p < 0.80) {
                            const u = sm((p - 0.70) / 0.10);
                            ly = 0.45; dx = hx - POT_BX; dz = hz - POT_BZ; tilt = (1 - u) * POT_TILT;
                        } else if (p < 0.94) {
                            const u = sm((p - 0.80) / 0.14);
                            ly = 0.45; dx = (1 - u) * (hx - POT_BX); dz = (1 - u) * (hz - POT_BZ);
                        } else {
                            const u = sm((p - 0.94) / 0.06);
                            ly = (1 - u) * 0.45;
                        }
                    }
                    const floating = p > 0.02 && p < 0.98;
                    const bob = floating ? Math.sin(time * 3) * 0.012 : 0;
                    teapotPos.position.set(POT_BX + dx, DTOP + ly + bob, POT_BZ + dz);
                    teapot.rotation.x = tilt;
                    potHalo.visible = floating;
                    if (floating) potHaloMat.opacity = 0.09 + 0.04 * (0.5 + 0.5 * Math.sin(time * 5));
                    if (tilt > 0.45) {
                        potStream.visible = true;
                        potSpoutTip.getWorldPosition(_tv);
                        const ex = CUP_T.position.x, ey = CUP_T.position.y + 0.10, ezz = CUP_T.position.z;
                        const arr = potStreamGeom.attributes.position.array;
                        for (let i = 0; i < 10; i++) {
                            const tt = i / 9;
                            const wob = Math.sin(tt * Math.PI);
                            arr[i * 3] = _tv.x + (ex - _tv.x) * tt + Math.sin(tt * 9 + time * 8) * 0.008 * wob;
                            arr[i * 3 + 1] = _tv.y + (ey - _tv.y) * tt - 0.035 * wob;
                            arr[i * 3 + 2] = _tv.z + (ezz - _tv.z) * tt + Math.cos(tt * 7 + time * 6) * 0.008 * wob;
                        }
                        potStreamGeom.attributes.position.needsUpdate = true;
                    } else {
                        potStream.visible = false;
                    }
                }

                {
                    broomP += ((broomHover ? 1 : 0) - broomP) * 0.02;
                    const p = broomP;
                    broomG.position.x = BROOM_REST.x + (BROOM_FLY.x - BROOM_REST.x) * p;
                    broomG.position.z = BROOM_REST.z + (BROOM_FLY.z - BROOM_REST.z) * p;
                    broomG.position.y = BROOM_REST.y + (BROOM_FLY.y - BROOM_REST.y) * p
                        + Math.sin(time * 1.3) * 0.03 * p;
                    broomG.rotation.z = BROOM_REST.rz + (BROOM_FLY.rz - BROOM_REST.rz) * p
                        + Math.sin(time * 1.1) * 0.02 * p;
                    broomG.rotation.x = Math.sin(time * 0.9) * 0.03 * p;
                    broomG.rotation.y = Math.sin(time * 0.5) * 0.12 * p;
                    broomGlow.visible = p > 0.05;
                    if (broomGlow.visible) {
                        broomGlow.position.set(0, -0.20 + Math.sin(time * 2.2) * 0.012, 0);
                        broomGlow.rotation.y = time * 0.6;
                        const gs = 0.85 + 0.15 * Math.sin(time * 2.5);
                        broomGlow.scale.setScalar(gs * Math.min(p * 1.5, 1));
                    }
                }

                /* ---- 门铃：按钮按压 + 音波涟漪 ---- */
                {
                    if (bellRun > 0) bellRun -= dt;
                    if (bellRun > 0) {
                        btnG.position.z = -0.014 * Math.sin(Math.min((1.4 - bellRun) * 9, Math.PI));
                    } else {
                        btnG.position.z = 0;
                    }
                    if (bellRipple > 0) bellRipple -= dt;
                    for (const r of bellRipples) {
                        if (bellRipple > 0) {
                            const s = 1 + (1 - bellRipple) * 2.4;
                            r.l.scale.setScalar(Math.max(s, 0.001));
                            r.m.opacity = Math.max(0, bellRipple * 0.7);
                        } else {
                            r.m.opacity = 0;
                        }
                    }
                }

                /* ---- 晴天娃娃 + 风铃 ---- */
                {
                    for (const h of [sunPivot, chimePivot]) {
                        const u = h.userData;
                        u.energy *= Math.pow(0.35, dt);
                        if (u.energy < 0.002) u.energy = 0;
                        h.rotation.z = Math.sin(time * 1.1 + u.ph) * 0.045 + u.energy * Math.sin(time * 9 + u.ph) * 0.30;
                        h.rotation.x = Math.cos(time * 0.9 + u.ph) * 0.040 + u.energy * Math.cos(time * 8 + u.ph) * 0.22;
                    }
                }

                chairT += ((chairOpen ? 1 : 0) - chairT) * 0.07;
                const ck = smooth(Math.max(0, Math.min(1, chairT)));
                chairG.position.z = CHAIR_IN + (CHAIR_OUT - CHAIR_IN) * ck;
                pillowT += ((pillowOpen ? 1 : 0) - pillowT) * 0.05;
                const pe = pillowT * pillowT * (3 - 2 * pillowT);
                pillowG.rotation.x = Math.PI * pe;
                eraserT += ((eraserOpen ? 1 : 0) - eraserT) * 0.06;
                const ee = eraserT * eraserT * (3 - 2 * eraserT);
                eraserG.rotation.x = Math.PI * ee;
                updateChalk(time);
                updateWand2(time);
                updateRubik(time);
                updateLayerAnim(dt);
                updateSnow(time, dt);
                updateHourglass(time);
                updateDeck(time);
                updateBook(time, dt);
                updateCal(dt);
                updateGlyphs(time, dt);
                for (const tg of toppleGroups) updateTopple(tg);
                updateTissue(time, dt);
                updateWobblers(dt);
                updateHat(time, dt);
                updateCandies(dt);

                candleP += ((candleLit ? 1 : 0) - candleP) * 0.03;
                const candleVisible = candleP > 0.02;
                for (const f of candleWavy) {
                    f.obj.visible = candleVisible;
                    if (candleVisible) {
                        updateWavyFlame(f, time, candleP * (0.9 + 0.1 * Math.sin(time * 9)));
                    }
                }

                magicP += ((magicOn ? 1 : 0) - magicP) * 0.012;
                veil.material.opacity = magicP * 0.28;
                {
                    const flick = 0.9 + 0.1 * Math.sin(time * 9) + 0.04 * Math.sin(time * 23);
                    const boost = 0.30 + 0.50 * magicP;
                    for (const cg of candleGlows) {
                        cg.m.material.opacity = cg.maxOp * candleP * boost * flick;
                        cg.m.scale.setScalar(1 + 0.05 * Math.sin(time * 9 + cg.maxOp * 10));
                    }
                }
                if (magicP > 0.01) {
                    spinG.rotation.y += 0.020 * magicP;
                    innerG.rotation.y -= 0.008 * magicP;
                }
                const pulse = 0.8 + 0.2 * Math.sin(time * 2.4);
                for (let i = 0; i < glows.length; i++) {
                    glows[i].material.opacity = glows[i].userData.maxOp * magicP * pulse;
                    glows[i].scale.setScalar(1 + 0.06 * Math.sin(time * 2.4 + i * 1.1));
                }
                const partsOn = magicP > 0.02;
                for (const g of magicParts) {
                    g.visible = partsOn;
                    if (!partsOn) continue;
                    const b = g.userData.p;
                    const th = time * b.sp + b.ph;
                    g.position.set(
                        b.cx + Math.sin(th * 0.6) * 0.15,
                        b.y0 + Math.sin(th) * b.bob,
                        b.cz + Math.cos(th * 0.5) * 0.12
                    );
                    g.rotation.y += b.rs;
                    let tw;
                    if (g.userData.vivid) {
                        tw = Math.max(0.05, Math.pow(Math.abs(Math.sin(time * 3.4 + b.ph * 11)), 2.5) * 1.25);
                    } else if (g.userData.sharp) {
                        tw = Math.max(0.12, Math.pow(Math.abs(Math.sin(time * 2.2 + b.ph * 7)), 3) * 1.15);
                    } else if (g.userData.nebula) {
                        tw = 0.75 + 0.25 * Math.sin(time * 0.8 + b.ph * 3);
                    } else {
                        tw = 0.7 + 0.4 * Math.sin(time * 2.0 + b.ph * 5);
                    }
                    g.scale.setScalar(Math.max(0.001, magicP * (0.8 + 0.35 * tw)));
                    if (g.userData.halo) {
                        g.userData.halo.h1.material.opacity = g.userData.halo.opIn * tw * magicP;
                        g.userData.halo.h2.material.opacity = g.userData.halo.opOut * tw * magicP;
                    }
                    if (g.userData.spikes) {
                        g.userData.spikes.opacity = 0.85 * tw * magicP;
                    }
                    if (g.userData.cluster) {
                        for (const c of g.userData.cluster) {
                            const a = time * 0.5 + c.ph;
                            c.g.position.set(Math.cos(a) * 0.030, Math.sin(a * 0.8) * 0.008, Math.sin(a) * 0.030);
                        }
                    }
                    if (g.userData.tails) {
                        for (const tl of g.userData.tails) {
                            tl.m.material.opacity = (0.5 / tl.s) * tw * magicP;
                            tl.m.position.set(-Math.sin(th) * 0.045 * tl.s, -Math.cos(th * 0.5) * 0.018 * tl.s, 0);
                        }
                    }
                }
                fireP += ((fireLit ? 1 : 0) - fireP) * 0.016; const fireVisible = fireP > 0.02;
                for (const f of wavyFlames) { f.obj.visible = fireVisible; if (fireVisible) updateWavyFlame(f, time, fireP); }
                for (const sp of sparks) { sp.visible = fireP > 0.05; if (sp.visible) { const prog = (time * 0.22 + sp.userData.phase) % 1; sp.position.set(FX + sp.userData.drift * prog + Math.sin(time * 2.5 + sp.userData.phase * 9) * 0.04, 0.55 + prog * 1.0, FZ + Math.cos(time * 2 + sp.userData.phase * 7) * 0.1); const sc = ((1 - prog) * 0.9 + 0.15) * (0.35 + 0.65 * fireP); sp.scale.set(sc, sc, sc); } }
                for (const p of smokePuffs) { p.visible = fireP > 0.03; if (p.visible) { const prog = (time * 0.25 + p.userData.phase) % 1; const s = (0.5 + prog * 1.6) * fireP; p.scale.set(s, s, s); p.position.set(CHX - prog * 0.7, 7.35 + prog * 1.6, CHZ + Math.sin(time * 2 + p.userData.phase * 10) * 0.08); } }

                lampP += ((lampLit ? 1 : 0) - lampP) * 0.016;
                FILL.uniforms.uLampStrength.value = lampP;
                const lampVisible = lampP > 0.02;
                for (const f of chandelierFlames) { f.obj.visible = lampVisible; if (lampVisible) updateWavyFlame(f, time, lampP * (0.9 + 0.1 * Math.sin(time * 9 + f.phase))); }
                chandelier.rotation.x = Math.sin(time * 0.7) * 0.012;
                chandelier.rotation.z = Math.cos(time * 0.53) * 0.012;
                const lampBreath = 0.9 + 0.1 * Math.sin(time * 2.1);
                lampGlowMatA.opacity = lampP * 0.38 * lampBreath;
                lampGlowMatB.opacity = lampP * 0.13 * (0.9 + 0.1 * Math.sin(time * 2.1 + 1.0));
                lampCrystalMat.color.setRGB(0.45 + 0.55 * lampP, 0.45 + 0.4 * lampP, 0.5 + 0.12 * lampP);
                lampCrystal.rotation.y += 0.012;
                pendant.rotation.y -= 0.008;

                /* ---- 室内点光源：吊挂木灯·坩埚魔火·魔法阵·暖桌·水晶球·蜡烛·星象仪·月光盆栽 ---- */
                ptLantern += ((lanternLit ? 1 : 0) - ptLantern) * 0.07;
                ptKot += ((kotatsuOn ? 1 : 0) - ptKot) * 0.07;
                ptMc += ((mcRun > 0 ? 1 : 0) - ptMc) * 0.055;
                ptCb += ((cbRun > 0 ? 1 : 0) - ptCb) * 0.055;
                ptPlant += ((plantRun > 0 ? 1 : 0) - ptPlant) * 0.055;
                {
                    const PP = FILL.uniforms.uPtPos.value, PC = FILL.uniforms.uPtCol.value, PG = FILL.uniforms.uPtCfg.value;
                    PP[0].set(MTX, 2.52, MTZ); PC[0].set(0xffb066); PG[0].set(4.6, ptLantern, 0.0, 3.04);
                    PP[1].set(CCX, 1.14, CCZ); PC[1].set(0x6fa8ff); PG[1].set(5.6, 0.92, 0.0, 3.04);
                    PP[2].set(MC_X, 0.36, MC_Z); PC[2].set(0x9b6fe8); PG[2].set(5.2, ptMc, 0.0, 3.04);
                    PP[3].set(KOT_X, 0.48, KOT_Z); PC[3].set(0xffa858); PG[3].set(4.2, ptKot * (0.82 + 0.18 * (0.5 + 0.5 * Math.sin(time * 4.2))), 0.0, 3.04);
                    PP[4].set(CBX, 0.88, CBZ); PC[4].set(0xb5a0f2); PG[4].set(3.6, ptCb, 0.0, 3.04);
                    PP[5].set(NSX, FY + 1.00, NSZ); PC[5].set(0xffc06a); PG[5].set(3.6, candleP, 3.02, 6.9);
                    PP[6].set(1.75, TBL_TOP + 0.52, -2.72); PC[6].set(0xffe08a); PG[6].set(4.6, magicP, 3.02, 6.9);
                    PP[7].set(PLX, 0.48, PLZ); PC[7].set(0x9bc0e8); PG[7].set(3.8, ptPlant, 0.0, 3.04);
                }


  };
  const applySign = () => {
    if (editorHost.executeWorldEdit) return editorHost.executeWorldEdit({targetId:'cabin:sign',text:editorHost.querySelector('#signInput').value}).then(result=>{if(result.verified)editorHost.querySelector('#signEditor').classList.remove('show');});
    signText = editorHost.querySelector('#signInput').value.trim() || '魔女小屋';
    drawSign(signText);
    editorHost.querySelector('#signEditor').classList.remove('show');
  };
  editorHost.querySelector('#signOk').addEventListener('click', applySign);
  editorHost.querySelector('#signInput').addEventListener('keydown', event => {
    if (event.key === 'Enter') applySign();
    event.stopPropagation();
  });
  const roots = [...new Set(magicMeshes.map(mesh => mesh.userData.magicRoot))];
  const affordances=createCabinAffordances({
    hinges,
    switches:[
      {id:'cabin:table-lamp',label:'一楼餐桌灯',object:lanternPivot,get:()=>lanternLit,set:value=>{lanternLit=value;}},
      {id:'cabin:chandelier',label:'二楼吊灯',object:chandelier,get:()=>lampLit,set:value=>{lampLit=value;}},
      {id:'cabin:candle',label:'床头蜡烛',object:candleG,get:()=>candleLit,set:value=>{candleLit=value;}},
      {id:'cabin:fireplace',label:'壁炉',object:fireMeshes[0],position:[FX,.8,FZ],get:()=>fireLit,set:value=>{fireLit=value;}},
      {id:'cabin:heated-table',label:'暖桌',object:kotBody,get:()=>kotatsuOn,set:value=>{kotatsuOn=value;}}
    ],
    texts:[
      {id:'cabin:sign',label:'屋外路牌',object:signG,get:()=>signText,set:value=>{signText=value;drawSign(value);}},
      ...notes.map((note,index)=>({id:`cabin:note-${index+1}`,label:`计划板便签 ${index+1}`,object:note.object,get:()=>note.txt,set:value=>{note.txt=value;drawNote(index);}}))
    ],
    drawers:roots.filter(object=>['drawerG','wardrobeDrawerG'].includes(object.name)),books:shelfBooks
  });
  const contractByObject=new Map(affordances.map(contract=>[contract.object,contract]));
  const interactions = roots.map((object, index) => ({
    id:`cabin:object:${index}`, object, label:object.userData.aimLabel || object.name || '交互',
    contractId:contractByObject.get(object)?.id, activate:() => fireMagic(object)
  }));
  for (const [index, object] of hinges.entries()) interactions.push({
    id:`cabin:hinge:${index}`, object, label:object.userData.aimLabel || '打开 / 关闭',
    contractId:contractByObject.get(object)?.id, activate:() => toggleSpring(object)
  });
  for (const [index, object] of fireMeshes.entries()) interactions.push({
    id:`cabin:fire:${index}`, object, label:'点燃 / 熄灭壁炉', contractId:'cabin:fireplace', activate:toggleFire
  });
  interactions.push({id:'cabin:mirror',object:mirrorPane,label:'触碰魔镜',activate:()=>spawnMirrorRipple(80,240)});
  return {
    root:scene, architectureRoots, platformBoxes, movingPlatforms, interactions, affordances, update,
    setCamera(value) { camera = value; },
    resetPendingAnimations() { timers.clear();for(const hinge of hinges)hinge.userData.closing=false; },
    setCutaway(value) { fullHouse = !value; fullHouseGroup.visible = !value; dashedGroup.visible = value; },
    textState() { return { sign:signText, notes:notes.map(note=>note.txt), picture:picState.url }; },
    restoreText(state = {}) {
      if (typeof state.sign === 'string') { signText = state.sign.slice(0,10); drawSign(signText); }
      state.notes?.slice(0,notes.length).forEach((text,index)=>{ notes[index].txt=String(text).slice(0,100); drawNote(index); });
      if (typeof state.picture === 'string' && /^(https?:|data:image\/)/i.test(state.picture)) { picState.url=state.picture; setPicture(state.picture); }
    },
    dispose() { disposed = true; timers.clear(); }
  };
}
