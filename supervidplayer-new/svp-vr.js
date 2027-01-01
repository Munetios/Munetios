/*!
 * New SuperVidPlayer 360° and VR videos. The player (svp-player.js) loads this when a video has a layout:
 *   video.vr = { projection: 360 | 180, stereo: "mono" | "top-bottom" | "side-by-side" }
 *
 * The video is drawn on the inside of a sphere:
 *   look around   drag, or W A S D          zoom   mouse wheel, pinch, or + and -
 *   phone         move it (asks for motion access where the browser needs it)
 *   VR headset    both eyes for 3D videos   the compass button faces the front again
 * The video itself keeps playing underneath, so captions, chapters and everything else follow it as usual.
 */
import { el } from "./svp-videos.js";

const ui = window.MunetiosExpressive;
const t = (key) => ui.t(key);
const clamp = (value, low, high) => Math.min(high, Math.max(low, value));
const RAD = Math.PI / 180;
const VIEW = { yaw: 0, pitch: 0, fov: 75 };
const [CLOSEST, WIDEST] = [30, 100];

/* ------------------------------------------------------------- matrices (column-major) */
function perspective(fovy, aspect, near, far) {
  const f = 1 / Math.tan(fovy / 2);
  const nf = 1 / (near - far);
  return [f / aspect, 0, 0, 0, 0, f, 0, 0, 0, 0, (far + near) * nf, -1, 0, 0, 2 * far * near * nf, 0];
}
const rotX = (angle) => { const [c, s] = [Math.cos(angle), Math.sin(angle)]; return [1, 0, 0, 0, 0, c, s, 0, 0, -s, c, 0, 0, 0, 0, 1]; };
const rotY = (angle) => { const [c, s] = [Math.cos(angle), Math.sin(angle)]; return [c, 0, -s, 0, 0, 1, 0, 0, s, 0, c, 0, 0, 0, 0, 1]; };
function multiply(a, b) {
  const out = new Array(16).fill(0);
  for (let column = 0; column < 4; column++) for (let row = 0; row < 4; row++) for (let k = 0; k < 4; k++) out[column * 4 + row] += a[k * 4 + row] * b[column * 4 + k];
  return out;
}
/** A sphere seen from the inside, or its front half for 180° videos. */
function sphere(projection) {
  const span = projection === 180 ? 180 : 360;
  const [rows, columns] = [48, projection === 180 ? 48 : 96];
  const [positions, uvs, indices] = [[], [], []];
  for (let row = 0; row <= rows; row++) {
    const latitude = (90 - (row / rows) * 180) * RAD;
    for (let column = 0; column <= columns; column++) {
      const longitude = (-span / 2 + (column / columns) * span) * RAD;
      positions.push(Math.cos(latitude) * Math.sin(longitude), Math.sin(latitude), -Math.cos(latitude) * Math.cos(longitude));
      uvs.push(column / columns, row / rows);
    }
  }
  for (let row = 0; row < rows; row++) for (let column = 0; column < columns; column++) {
    const a = row * (columns + 1) + column;
    const b = a + columns + 1;
    indices.push(a, b, a + 1, b, b + 1, a + 1);
  }
  return { positions: new Float32Array(positions), uvs: new Float32Array(uvs), indices: new Uint16Array(indices) };
}
// The part of the picture each eye sees
function eyeRect(stereo, eye) {
  if (stereo === "top-bottom") return [0, eye === "right" ? 0.5 : 0, 1, 0.5];
  if (stereo === "side-by-side") return [eye === "right" ? 0.5 : 0, 0, 0.5, 1];
  return [0, 0, 1, 1];
}
const VERTEX = "attribute vec3 position; attribute vec2 uv; uniform mat4 matrix; uniform vec4 rect; varying vec2 vUv; void main() { vUv = rect.xy + uv * rect.zw; gl_Position = matrix * vec4(position, 1.0); }";
const FRAGMENT = "precision mediump float; uniform sampler2D picture; varying vec2 vUv; void main() { gl_FragColor = texture2D(picture, vUv); }";

export function layoutOf(video) {
  const projection = Number(video?.vr?.projection);
  if (![360, 180].includes(projection)) return null;
  return { projection, stereo: ["top-bottom", "side-by-side"].includes(video.vr.stereo) ? video.vr.stereo : "mono" };
}

/** Shows the player's video all around. Returns { key, reset, view, destroy }, or null if this browser can't. */
export function openVr(player, layout) {
  const { media, box } = player;
  const life = new AbortController();
  const canvas = el("canvas", "svp-vr-canvas");
  canvas.setAttribute("aria-hidden", "true");
  let gl = null;
  try { gl = canvas.getContext("webgl", { alpha: false, antialias: true, xrCompatible: true }); } catch { /* below */ }
  const flat = () => { player.say(t("svpVrUnavailable"), "circle-alert"); return null; };
  if (!gl) return flat();

  /* ----------------------------------------------------------- drawing */
  const program = gl.createProgram();
  for (const [type, source] of [[gl.VERTEX_SHADER, VERTEX], [gl.FRAGMENT_SHADER, FRAGMENT]]) {
    const shader = gl.createShader(type);
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    gl.attachShader(program, shader);
  }
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return flat();
  gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
  for (const [name, value] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, name, value);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, 1, 1, 0, gl.RGB, gl.UNSIGNED_BYTE, new Uint8Array(3));
  const shape = sphere(layout.projection);
  gl.useProgram(program);
  for (const [name, data, size] of [["position", shape.positions, 3], ["uv", shape.uvs, 2]]) {
    const at = gl.getAttribLocation(program, name);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(at);
    gl.vertexAttribPointer(at, size, gl.FLOAT, false, 0, 0);
  }
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, shape.indices, gl.STATIC_DRAW);
  const [matrixAt, rectAt] = ["matrix", "rect"].map((name) => gl.getUniformLocation(program, name));
  const drawEye = (matrix, eye) => {
    gl.uniformMatrix4fv(matrixAt, false, matrix);
    gl.uniform4fv(rectAt, eyeRect(layout.stereo, eye));
    gl.drawElements(gl.TRIANGLES, shape.indices.length, gl.UNSIGNED_SHORT, 0);
  };
  const clear = () => { gl.clearColor(0, 0, 0, 1); gl.clear(gl.COLOR_BUFFER_BIT); };

  const view = { ...VIEW };
  let frame = 0;
  let headset = null;
  function upload() {
    if (media.readyState < 2 || !media.videoWidth) return true;
    try { gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, media); return true; } catch (error) {
      console.error("SuperVidPlayer could not draw the 360° video", error); // its files don't allow it
      flat();
      destroy();
      return false;
    }
  }
  function draw() {
    frame = 0;
    if (headset) return;
    const ratio = Math.min(devicePixelRatio || 1, 2);
    const [width, height] = [canvas.clientWidth, canvas.clientHeight].map((size) => Math.max(1, Math.round(size * ratio)));
    if (canvas.width !== width || canvas.height !== height) Object.assign(canvas, { width, height });
    gl.viewport(0, 0, width, height);
    clear();
    if (!upload()) return;
    drawEye(multiply(perspective(view.fov * RAD, width / height, 0.1, 10), multiply(rotX(-view.pitch * RAD), rotY(view.yaw * RAD))), "left");
    start();
  }
  const start = () => { if (!frame && !headset && !life.signal.aborted && !document.hidden) frame = requestAnimationFrame(draw); };
  const stop = () => { cancelAnimationFrame(frame); frame = 0; };

  /* ----------------------------------------------------------- looking around */
  let motion = null; // { life, base }
  const look = (yaw, pitch) => {
    view.yaw = ((view.yaw + yaw) % 360 + 540) % 360 - 180;
    view.pitch = clamp(view.pitch + pitch, -90, 90);
    if (layout.projection === 180) view.yaw = clamp(view.yaw, -90, 90);
  };
  const zoom = (by) => { view.fov = clamp(view.fov + by, CLOSEST, WIDEST); };
  function reset() { Object.assign(view, VIEW); if (motion) motion.base = null; }

  const on = (target, type, act, options) => target.addEventListener(type, act, { signal: life.signal, ...options });
  const pointers = new Map();
  let dragged = false;
  let apart = 0;
  on(canvas, "pointerdown", (event) => {
    if (event.button) return;
    pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    if (pointers.size === 1) dragged = false;
    canvas.setPointerCapture(event.pointerId);
  });
  on(canvas, "pointermove", (event) => {
    const last = pointers.get(event.pointerId);
    if (!last) return;
    const [x, y] = [event.clientX - last.x, event.clientY - last.y];
    if (pointers.size === 1 && !dragged && Math.hypot(x, y) < 6) return;
    dragged = true;
    player.cancelHold();
    pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    if (pointers.size > 1) {
      const [a, b] = [...pointers.values()];
      const distance = Math.hypot(a.x - b.x, a.y - b.y);
      if (apart) zoom((apart - distance) * 0.15);
      apart = distance;
      return;
    }
    // The picture follows the finger
    const degrees = view.fov / Math.max(1, canvas.clientHeight);
    look(-x * degrees, y * degrees);
  });
  const release = (event) => { pointers.delete(event.pointerId); if (pointers.size < 2) apart = 0; };
  on(canvas, "pointerup", release);
  on(canvas, "pointercancel", release);
  // Looking around isn't a click, which would pause
  on(canvas, "click", (event) => { if (dragged) { event.stopPropagation(); dragged = false; } });
  on(canvas, "wheel", (event) => { event.preventDefault(); zoom(event.deltaY * 0.05); }, { passive: false });

  /* ----------------------------------------------------------- moving a phone */
  function stopMotion() {
    motion?.life.abort();
    motion = null;
    moveButton.setAttribute("aria-pressed", "false");
  }
  async function startMotion() {
    try {
      if (typeof DeviceOrientationEvent.requestPermission === "function" && await DeviceOrientationEvent.requestPermission() !== "granted") throw new Error("denied");
    } catch { player.say(t("svpVrMotionDenied"), "circle-alert"); return; }
    if (life.signal.aborted) return;
    motion = { life: new AbortController(), base: null };
    moveButton.setAttribute("aria-pressed", "true");
    player.say(t("svpVrMotionHint"), "smartphone");
    addEventListener("deviceorientation", (event) => {
      if (event.alpha === null) return;
      // Where the back of the phone points
      const [a, b, g] = [event.alpha * RAD, event.beta * RAD, event.gamma * RAD];
      const east = -(Math.cos(a) * Math.sin(g) + Math.sin(a) * Math.sin(b) * Math.cos(g));
      const north = -(Math.sin(a) * Math.sin(g) - Math.cos(a) * Math.sin(b) * Math.cos(g));
      const heading = Math.atan2(east, north) / RAD;
      motion.base ||= { heading, yaw: view.yaw };
      view.yaw = motion.base.yaw;
      look(heading - motion.base.heading, 0);
      view.pitch = clamp(Math.asin(clamp(-Math.cos(b) * Math.cos(g), -1, 1)) / RAD, -90, 90);
    }, { signal: motion.life.signal });
  }

  /* ----------------------------------------------------------- a VR headset (WebXR) */
  async function enterHeadset() {
    if (headset || !navigator.xr) return;
    try {
      await gl.makeXRCompatible?.();
      const session = headset = await navigator.xr.requestSession("immersive-vr");
      stop();
      session.addEventListener("end", () => { headset = null; gl.bindFramebuffer(gl.FRAMEBUFFER, null); start(); });
      session.updateRenderState({ baseLayer: new XRWebGLLayer(session, gl) });
      const space = await session.requestReferenceSpace("local");
      if (media.paused) void player.play();
      const render = (_time, xrFrame) => {
        if (headset !== session) return;
        session.requestAnimationFrame(render);
        const pose = xrFrame.getViewerPose(space);
        if (!pose) return;
        const layer = session.renderState.baseLayer;
        gl.bindFramebuffer(gl.FRAMEBUFFER, layer.framebuffer);
        clear();
        if (!upload()) return;
        for (const eye of pose.views) {
          const port = layer.getViewport(eye);
          gl.viewport(port.x, port.y, port.width, port.height);
          const turned = Array.from(eye.transform.inverse.matrix); // only how the head is turned: the sphere stays around it
          turned[12] = turned[13] = turned[14] = 0;
          drawEye(multiply(Array.from(eye.projectionMatrix), multiply(turned, rotY(view.yaw * RAD))), eye.eye === "right" ? "right" : "left");
        }
      };
      session.requestAnimationFrame(render);
    } catch (error) {
      console.error("SuperVidPlayer could not open the VR headset", error);
      void headset?.end().catch(() => {});
      headset = null;
      player.say(t("svpVrHeadsetFailed"), "circle-alert");
      start();
    }
  }

  /* ----------------------------------------------------------- its buttons */
  const button = (icon, key, act) => {
    const node = el("button", "svp-ctl", ui.icon(icon));
    node.type = "button";
    node.title = t(key);
    node.setAttribute("aria-label", t(key));
    node.addEventListener("click", act);
    return node;
  };
  const moveButton = button("smartphone", "svpVrMotion", () => { if (motion) stopMotion(); else void startMotion(); });
  moveButton.setAttribute("aria-pressed", "false");
  moveButton.hidden = !("DeviceOrientationEvent" in window) || !matchMedia("(pointer: coarse)").matches;
  const headsetButton = button("glasses", "svpVrHeadset", () => void enterHeadset());
  headsetButton.hidden = true;
  navigator.xr?.isSessionSupported?.("immersive-vr").then((can) => { headsetButton.hidden = !can; }).catch(() => {});
  const threeD = layout.stereo !== "mono";
  const badge = el("span", "svp-vr-badge", t(layout.projection === 180 ? threeD ? "svpVrBadge1803d" : "svpVrBadge180" : threeD ? "svpVrBadge3603d" : "svpVrBadge360"));
  const tools = el("div", "svp-glass svp-vr-tools", [badge, button("compass", "svpVrReset", reset), moveButton, headsetButton]);

  function destroy() {
    if (life.signal.aborted) return;
    life.abort();
    stop();
    stopMotion();
    void headset?.end().catch(() => {});
    canvas.remove();
    tools.remove();
    box.classList.remove("is-vr");
    gl.getExtension("WEBGL_lose_context")?.loseContext(); // browsers only allow a few at once
  }
  on(document, "visibilitychange", () => { if (document.hidden) stop(); else start(); });
  media.after(canvas);
  box.append(tools);
  box.classList.add("is-vr");
  player.applyPicture();
  player.say(t("svpVrHint"), "move-3d");
  start();

  const keys = { w: () => look(0, 10), s: () => look(0, -10), a: () => look(-10, 0), d: () => look(10, 0), "+": () => zoom(-5), "=": () => zoom(-5), "-": () => zoom(5), _: () => zoom(5) };
  const paint = () => { stop(); draw(); }; // right before someone saves the picture
  return { canvas, view, reset, destroy, paint, key: (event) => (event.shiftKey && /^[a-z]$/i.test(event.key) ? null : keys[event.key.toLowerCase()]) };
}
