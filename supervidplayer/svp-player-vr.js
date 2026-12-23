/*!
 * SuperVidPlayer 360° and VR videos (svp-player-vr.js), a plugin for SVPPlayer (svp-player.js).
 *
 * A video with a layout (video.vr = { projection: 360 | 180, stereo: "mono" | "top-bottom" | "side-by-side" }, set
 * from the upload's metadata or in Studio) is drawn with WebGL on the inside of a sphere:
 *   look around      drag (mouse or touch), or W A S D
 *   zoom             mouse wheel, pinch, or + and -
 *   phone motion     the Move to look button (asks for motion access where the browser needs it)
 *   VR headset       View in VR (WebXR immersive-vr), both eyes for 3D videos
 *   reset            the compass button puts the view back to the front
 * The video element keeps playing underneath (captions, chapters and progress all follow it as usual).
 * Strings: svp-vr-party-i18n.js (svpVr*).
 */
(function () {
  "use strict";
  const Player = window.SVPPlayer;
  if (!Player || !Player.plugins || Player.vrInstalled) return;
  Player.vrInstalled = true;
  const ui = window.MunetiosExpressive;
  const { h, clamp, typing } = window.SVPPlayerTools;
  const RAD = Math.PI / 180;
  const MIN_FOV = 30, MAX_FOV = 100, START_FOV = 75;

  // ------------------------------------------------------------ matrices (column-major)
  function perspective(fovy, aspect, near, far) {
    const f = 1 / Math.tan(fovy / 2), nf = 1 / (near - far);
    return [f / aspect, 0, 0, 0, 0, f, 0, 0, 0, 0, (far + near) * nf, -1, 0, 0, 2 * far * near * nf, 0];
  }
  const rotX = a => { const c = Math.cos(a), s = Math.sin(a); return [1, 0, 0, 0, 0, c, s, 0, 0, -s, c, 0, 0, 0, 0, 1]; };
  const rotY = a => { const c = Math.cos(a), s = Math.sin(a); return [c, 0, -s, 0, 0, 1, 0, 0, s, 0, c, 0, 0, 0, 0, 1]; };
  function multiply(a, b) {
    const out = new Array(16);
    for (let column = 0; column < 4; column++) for (let row = 0; row < 4; row++) {
      let sum = 0;
      for (let k = 0; k < 4; k++) sum += a[k * 4 + row] * b[column * 4 + k];
      out[column * 4 + row] = sum;
    }
    return out;
  }

  // Inside of a sphere (or half of one for VR180); u/v map the equirectangular picture
  function sphere(projection) {
    const span = projection === 180 ? 180 : 360, rows = 48, columns = projection === 180 ? 48 : 96;
    const positions = [], uvs = [], indices = [];
    for (let row = 0; row <= rows; row++) {
      const latitude = 90 - (row / rows) * 180;
      for (let column = 0; column <= columns; column++) {
        const longitude = -span / 2 + (column / columns) * span;
        const cosLat = Math.cos(latitude * RAD);
        positions.push(cosLat * Math.sin(longitude * RAD), Math.sin(latitude * RAD), -cosLat * Math.cos(longitude * RAD));
        uvs.push(column / columns, row / rows);
      }
    }
    for (let row = 0; row < rows; row++) for (let column = 0; column < columns; column++) {
      const a = row * (columns + 1) + column, b = a + columns + 1;
      indices.push(a, b, a + 1, b, b + 1, a + 1);
    }
    return { positions: new Float32Array(positions), uvs: new Float32Array(uvs), indices: new Uint16Array(indices) };
  }

  const VERTEX = `attribute vec3 position; attribute vec2 uv; uniform mat4 matrix; uniform vec4 rect; varying vec2 vUv;
    void main() { vUv = rect.xy + uv * rect.zw; gl_Position = matrix * vec4(position, 1.0); }`;
  const FRAGMENT = `precision mediump float; uniform sampler2D picture; varying vec2 vUv;
    void main() { gl_FragColor = texture2D(picture, vUv); }`;

  // Which part of the frame each eye sees
  function eyeRect(stereo, eye) {
    if (stereo === "top-bottom") return [0, eye === "right" ? 0.5 : 0, 1, 0.5];
    if (stereo === "side-by-side") return [eye === "right" ? 0.5 : 0, 0, 0.5, 1];
    return [0, 0, 1, 1];
  }

  function vr(player) {
    if (player.options.editorPreview) return null; // the Studio editor edits the flat picture
    const host = player.host, media = player.media;
    const canvas = h("canvas", { class: "svp-vr-canvas", hidden: true, "aria-hidden": "true" });
    const hint = h("p", { class: "svp-vr-hint liquid-glass svp-control-glass", hidden: true, role: "status" });
    const button = (icon, label, handler) => {
      const node = h("button", { type: "button", class: "mx-icon-btn svp-vr-btn", "data-tooltip": "", label }, [ui.icon(icon)]);
      node.addEventListener("click", event => { event.stopPropagation(); handler(); });
      return node;
    };
    const resetButton = button("compass", "svpVrReset", () => resetView());
    const motionButton = button("smartphone", "svpVrMotion", () => void toggleMotion());
    motionButton.setAttribute("aria-pressed", "false");
    const headsetButton = button("glasses", "svpVrHeadset", () => void enterHeadset());
    const badge = h("span", { class: "svp-vr-badge" });
    const tools = h("div", { class: "svp-vr-tools liquid-glass svp-control-glass", hidden: true }, [badge, resetButton, motionButton, headsetButton]);
    tools.addEventListener("click", event => event.stopPropagation());
    host.insertBefore(canvas, player.layer);
    host.append(tools, hint);
    ui.translate(tools); ui.enhance(tools);

    const view = { yaw: 0, pitch: 0, fov: START_FOV };
    let layout = null, gl = null, program = null, buffers = null, texture = null, frame = 0, failed = false;
    let motion = null, xrSession = null, hintTimer = 0;
    const listeners = new AbortController();
    const on = (target, type, handler, options = {}) => target.addEventListener(type, handler, { signal: listeners.signal, ...options });

    // ------------------------------------------------------------ WebGL
    function setup() {
      if (gl) return true;
      gl = canvas.getContext("webgl", { alpha: false, antialias: true, xrCompatible: true }) || canvas.getContext("experimental-webgl");
      if (!gl) return false;
      const shader = (type, source) => { const node = gl.createShader(type); gl.shaderSource(node, source); gl.compileShader(node); return node; };
      program = gl.createProgram();
      gl.attachShader(program, shader(gl.VERTEX_SHADER, VERTEX));
      gl.attachShader(program, shader(gl.FRAGMENT_SHADER, FRAGMENT));
      gl.linkProgram(program);
      if (!gl.getProgramParameter(program, gl.LINK_STATUS)) { gl = null; return false; }
      texture = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, texture);
      for (const [name, value] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, name, value);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, 1, 1, 0, gl.RGB, gl.UNSIGNED_BYTE, new Uint8Array([0, 0, 0]));
      return true;
    }
    function mesh() {
      const shape = sphere(layout.projection);
      const make = (target, data) => { const buffer = gl.createBuffer(); gl.bindBuffer(target, buffer); gl.bufferData(target, data, gl.STATIC_DRAW); return buffer; };
      buffers = { position: make(gl.ARRAY_BUFFER, shape.positions), uv: make(gl.ARRAY_BUFFER, shape.uvs), index: make(gl.ELEMENT_ARRAY_BUFFER, shape.indices), count: shape.indices.length, projection: layout.projection };
    }
    function upload() {
      if (media.readyState < 2 || !media.videoWidth) return;
      gl.bindTexture(gl.TEXTURE_2D, texture);
      try { gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, media); }
      catch { fallBack(); } // a picture from another site without CORS can't be drawn
    }
    function drawEye(matrix, rect) {
      gl.useProgram(program);
      const attribute = (name, buffer, size) => {
        const at = gl.getAttribLocation(program, name);
        gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
        gl.enableVertexAttribArray(at);
        gl.vertexAttribPointer(at, size, gl.FLOAT, false, 0, 0);
      };
      attribute("position", buffers.position, 3);
      attribute("uv", buffers.uv, 2);
      gl.uniformMatrix4fv(gl.getUniformLocation(program, "matrix"), false, matrix);
      gl.uniform4fv(gl.getUniformLocation(program, "rect"), rect);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, texture);
      gl.uniform1i(gl.getUniformLocation(program, "picture"), 0);
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, buffers.index);
      gl.drawElements(gl.TRIANGLES, buffers.count, gl.UNSIGNED_SHORT, 0);
    }
    const cameraRotation = () => multiply(rotX(-view.pitch * RAD), rotY(view.yaw * RAD));
    function draw() {
      frame = 0;
      if (!layout || !gl || xrSession) return;
      const ratio = Math.min(window.devicePixelRatio || 1, 2);
      const width = Math.max(1, Math.round(canvas.clientWidth * ratio)), height = Math.max(1, Math.round(canvas.clientHeight * ratio));
      if (canvas.width !== width || canvas.height !== height) { canvas.width = width; canvas.height = height; }
      gl.viewport(0, 0, width, height);
      gl.clearColor(0, 0, 0, 1);
      gl.clear(gl.COLOR_BUFFER_BIT);
      upload();
      if (!layout) return;
      drawEye(multiply(perspective(view.fov * RAD, width / height, 0.1, 10), cameraRotation()), eyeRect(layout.stereo, "left"));
      frame = requestAnimationFrame(draw);
    }
    const start = () => { if (!frame && layout && !xrSession) frame = requestAnimationFrame(draw); };
    const stopDrawing = () => { cancelAnimationFrame(frame); frame = 0; };

    // ------------------------------------------------------------ turning on and off
    function activate(next) {
      layout = next && [360, 180].includes(Number(next.projection)) ? { projection: Number(next.projection), stereo: ["top-bottom", "side-by-side"].includes(next.stereo) ? next.stereo : "mono" } : null;
      failed = false;
      host.classList.toggle("is-vr", Boolean(layout));
      canvas.hidden = tools.hidden = !layout;
      if (!layout) { stopDrawing(); hint.hidden = true; stopMotion(); return; }
      if (!setup()) { fallBack(); return; }
      if (!buffers || buffers.projection !== layout.projection) mesh();
      Object.assign(view, { yaw: 0, pitch: 0, fov: START_FOV });
      badge.textContent = ui.t(layout.stereo === "mono" ? (layout.projection === 180 ? "svpVrBadge180" : "svpVrBadge360") : (layout.projection === 180 ? "svpVrBadge1803d" : "svpVrBadge3603d"));
      motionButton.hidden = !("DeviceOrientationEvent" in window) || !matchMedia("(pointer: coarse)").matches;
      headsetButton.hidden = true;
      void navigator.xr?.isSessionSupported?.("immersive-vr").then(supported => { headsetButton.hidden = !supported || !layout; }).catch(() => {});
      showHint("svpVrHint");
      start();
    }
    // Can't draw it: show the flat picture, once
    function fallBack() {
      if (failed) return;
      failed = true;
      layout = null; stopDrawing();
      host.classList.remove("is-vr");
      canvas.hidden = tools.hidden = true;
      ui.toast(ui.t("svpVrUnavailable"), { type: "error" });
    }
    function showHint(key) {
      clearTimeout(hintTimer);
      hint.textContent = ui.t(key);
      hint.hidden = false;
      hintTimer = setTimeout(() => { hint.hidden = true; }, 4000);
    }
    function resetView() { Object.assign(view, { yaw: 0, pitch: 0, fov: START_FOV }); if (motion) motion.base = null; }
    const look = (dYaw, dPitch) => {
      view.yaw = ((view.yaw + dYaw) % 360 + 540) % 360 - 180;
      const limit = 90;
      view.pitch = clamp(view.pitch + dPitch, -limit, limit);
      if (layout?.projection === 180) view.yaw = clamp(view.yaw, -90, 90);
    };
    const zoom = delta => { view.fov = clamp(view.fov + delta, MIN_FOV, MAX_FOV); };

    // ------------------------------------------------------------ drag, pinch, wheel
    const pointers = new Map();
    let dragged = false, pinch = 0;
    on(canvas, "pointerdown", event => {
      if (!layout) return;
      pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
      if (pointers.size === 1) dragged = false;
      canvas.setPointerCapture?.(event.pointerId);
    });
    on(canvas, "pointermove", event => {
      const last = pointers.get(event.pointerId);
      if (!last || !layout) return;
      if (pointers.size === 2) {
        const [a, b] = [...pointers.values()];
        pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
        const [c, d] = [...pointers.values()];
        const distance = Math.hypot(c.x - d.x, c.y - d.y), before = Math.hypot(a.x - b.x, a.y - b.y);
        if (pinch) zoom((before - distance) * 0.15);
        pinch = distance; dragged = true;
        return;
      }
      const dx = event.clientX - last.x, dy = event.clientY - last.y;
      if (!dragged && Math.hypot(dx, dy) < 6) return;
      dragged = true;
      pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
      // Drag the picture: right turns the view left. The picture isn't mirrored in right-to-left languages.
      const degreesPerPixel = view.fov / Math.max(1, canvas.clientHeight);
      look(-dx * degreesPerPixel, dy * degreesPerPixel);
      player.wake?.();
    });
    const release = event => { pointers.delete(event.pointerId); if (pointers.size < 2) pinch = 0; };
    on(canvas, "pointerup", release);
    on(canvas, "pointercancel", release);
    // A drag isn't a click (which would pause)
    on(canvas, "click", event => { if (dragged) { event.stopPropagation(); event.preventDefault(); dragged = false; } }, { capture: true });
    on(canvas, "dblclick", event => { if (dragged) event.stopPropagation(); }, { capture: true });
    on(canvas, "wheel", event => { if (!layout) return; event.preventDefault(); zoom(event.deltaY * 0.05); }, { passive: false });

    // ------------------------------------------------------------ phone motion
    function stopMotion() {
      motion?.controller.abort();
      motion = null;
      motionButton.setAttribute("aria-pressed", "false");
      motionButton.classList.remove("is-on");
    }
    async function toggleMotion() {
      if (motion) { stopMotion(); return; }
      try {
        if (typeof DeviceOrientationEvent.requestPermission === "function" && await DeviceOrientationEvent.requestPermission() !== "granted") throw new Error("denied");
      } catch { ui.toast(ui.t("svpVrMotionDenied"), { type: "error" }); return; }
      const controller = new AbortController();
      motion = { controller, base: null };
      motionButton.setAttribute("aria-pressed", "true");
      motionButton.classList.add("is-on");
      showHint("svpVrMotionHint");
      window.addEventListener("deviceorientation", event => {
        if (event.alpha === null || !layout) return;
        // Where the back of the phone points (deviceorientation's Z-X'-Y'' angles): heading and pitch
        const [a, b, g] = [event.alpha * RAD, event.beta * RAD, event.gamma * RAD];
        const fx = -(Math.cos(a) * Math.sin(g) + Math.sin(a) * Math.sin(b) * Math.cos(g));
        const fy = -(Math.sin(a) * Math.sin(g) - Math.cos(a) * Math.sin(b) * Math.cos(g));
        const fz = -Math.cos(b) * Math.cos(g);
        const heading = Math.atan2(fx, fy) / RAD, pitch = Math.asin(clamp(fz, -1, 1)) / RAD;
        if (!motion.base) motion.base = { heading, yaw: view.yaw };
        view.yaw = motion.base.yaw;
        look(heading - motion.base.heading, 0);
        view.pitch = clamp(pitch, -90, 90);
      }, { signal: controller.signal });
    }

    // ------------------------------------------------------------ VR headset (WebXR)
    async function enterHeadset() {
      if (!layout || xrSession || !navigator.xr) return;
      try {
        await gl.makeXRCompatible?.();
        const session = await navigator.xr.requestSession("immersive-vr");
        xrSession = session;
        stopDrawing();
        session.updateRenderState({ baseLayer: new XRWebGLLayer(session, gl) });
        const space = await session.requestReferenceSpace("local");
        if (media.paused) void player.play?.();
        const render = (time, xrFrame) => {
          if (!xrSession) return;
          session.requestAnimationFrame(render);
          const pose = xrFrame.getViewerPose(space);
          if (!pose) return;
          const layer = session.renderState.baseLayer;
          gl.bindFramebuffer(gl.FRAMEBUFFER, layer.framebuffer);
          gl.clearColor(0, 0, 0, 1);
          gl.clear(gl.COLOR_BUFFER_BIT);
          upload();
          for (const eyeView of pose.views) {
            const viewport = layer.getViewport(eyeView);
            gl.viewport(viewport.x, viewport.y, viewport.width, viewport.height);
            // The headset's own rotation only: the sphere stays around your head
            const rotation = eyeView.transform.inverse.matrix.slice();
            rotation[12] = rotation[13] = rotation[14] = 0;
            drawEye(multiply(Array.from(eyeView.projectionMatrix), multiply(rotation, rotY(view.yaw * RAD))), eyeRect(layout.stereo, eyeView.eye === "right" ? "right" : "left"));
          }
        };
        session.requestAnimationFrame(render);
        session.addEventListener("end", () => {
          xrSession = null;
          gl.bindFramebuffer(gl.FRAMEBUFFER, null);
          start();
        });
      } catch {
        xrSession = null;
        ui.toast(ui.t("svpVrHeadsetFailed"), { type: "error" });
        start();
      }
    }

    on(document, "visibilitychange", () => { if (document.hidden) stopDrawing(); else start(); });

    return {
      load(options) { activate(options?.video?.vr || null); },
      key(event, key, lower, done) {
        if (!layout || typing(event.target) || event.ctrlKey || event.metaKey || event.altKey) return false;
        const step = 10;
        if (lower === "w") { done(); look(0, step); return true; }
        if (lower === "s" && !event.shiftKey) { done(); look(0, -step); return true; }
        if (lower === "a") { done(); look(-step, 0); return true; }
        if (lower === "d" && !event.shiftKey) { done(); look(step, 0); return true; }
        if (key === "+" || key === "=") { done(); zoom(-5); return true; }
        if (key === "-" || key === "_") { done(); zoom(5); return true; }
        return false;
      },
      menu() {
        if (!layout) return [];
        return [player.item("svpVrReset", null, () => { player.closeMenu(true); resetView(); }, { icon: "compass" })];
      },
      reset() { stopDrawing(); },
      destroy() {
        listeners.abort();
        stopDrawing(); stopMotion();
        clearTimeout(hintTimer);
        void xrSession?.end().catch(() => {});
        canvas.remove(); tools.remove(); hint.remove();
        host.classList.remove("is-vr");
      },
      // For tests and the stats overlay
      get state() { return { layout, ...view }; },
    };
  }

  Player.plugins.push(vr);
  Player.vrMath = { perspective, rotX, rotY, multiply, sphere, eyeRect };
})();
