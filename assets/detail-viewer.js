// Adapted from the SnapMat site's gate-inspector.js. Its original copy and tiles
// remain in the reference directory and assets/gate-study, respectively.
(() => {
  "use strict";
  const root = document.getElementById("refinement-gate");
  const samples = window.SnapMatGateSamples;
  if (!root || !samples?.length) return;

  const el = name => root.querySelector("#gs-" + name);
  const photo = el("photo"), overlay = el("overlay"), zoom = el("zoom");
  const canvases = [...root.querySelectorAll(".gs-tiles canvas")];
  const methodButtons = [...el("methods").querySelectorAll("button")];
  const tileCache = new Map();
  const layerFiles = ["mask.png", "trimap.png", "alpha.png", "green.png"];
  const classicalLabels = ["Input mask", "Trimap", "Closed-form alpha", "Green screen"];
  const snapLabels = ["Gate overlay", "Coarse alpha", "Signed correction", "Refined alpha"];
  const probe = document.createElement("canvas");
  probe.width = probe.height = 1;
  const pixel = probe.getContext("2d", {willReadFrequently:true});
  const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
  const source = (row, file) => "assets/gate-study/" + row.id + "/" + file;

  let active, overview, classical, x, y;
  let method = "snapmat", selection = 0, revision = 0, scheduled = 0, drag = null;

  async function load(url) {
    const im = new Image();
    im.src = url;
    await im.decode();
    return im;
  }

  function setPending() {
    root.classList.add("gs-pending");
    root.setAttribute("aria-busy", "true");
    delete root.dataset.crop;
    delete root.dataset.renderedMethod;
    el("status").textContent = "";
  }

  function labels() {
    const snap = method === "snapmat";
    methodButtons.forEach(b => b.setAttribute("aria-pressed", String(b.dataset.method === method)));
    root.querySelectorAll("[data-snapmat-only]").forEach(node => node.hidden = !snap);
    el("mask").hidden = !snap || !overlay.checked;
    const names = snap ? [...snapLabels] : classicalLabels;
    if (snap && !overlay.checked) names[0] = "Input RGB";
    canvases.forEach((canvas, i) => {
      canvas.nextElementSibling.textContent = names[i];
      canvas.setAttribute("aria-label", names[i] + " detail crop");
    });
    root.dataset.method = method;
  }

  const portraits = samples.map((row, i) => {
    const button = document.createElement("button"), thumb = new Image();
    button.type = "button";
    button.setAttribute("aria-label", "Portrait " + (i + 1) + " · " + row.source);
    button.setAttribute("aria-pressed", "false");
    button.title = "Portrait " + (i + 1);
    thumb.alt = "";
    thumb.loading = "lazy";
    thumb.src = source(row,"thumb.jpg");
    button.append(thumb);
    button.addEventListener("click", () => select(row));
    el("samples").append(button);
    return button;
  });

  async function select(row) {
    const request = ++selection;
    ++revision;
    setPending();
    if (active !== row) [x, y] = row.point;
    active = row;
    overview = classical = null;
    tileCache.clear();
    labels();
    portraits.forEach((button, i) => button.setAttribute("aria-pressed", String(samples[i] === row)));
    photo.style.visibility = "hidden";
    photo.style.setProperty("--gs-ratio", row.width / row.height);
    el("status").textContent = "Loading portrait…";
    try {
      const [rgb, mask] = await Promise.all([load(source(row, "overview.jpg")), load(row.mask)]);
      if (request !== selection) return;
      if (mask.naturalWidth !== row.width || mask.naturalHeight !== row.height) throw Error("Gate size mismatch");
      overview = {rgb, mask};
      el("rgb").src = rgb.src;
      el("rgb").alt = "Portrait " + (samples.indexOf(row) + 1) + " input RGB";
      el("mask").src = mask.src;
      el("coverage").textContent = (100 * row.coverage).toFixed(2) + "%";
      photo.style.visibility = "visible";
      paint();
    } catch {
      if (request !== selection) return;
      root.removeAttribute("aria-busy");
      el("status").textContent = "Could not load this portrait. Select its thumbnail to retry.";
    }
  }

  function loadTile(row, tx, ty) {
    const key = tx + "-" + ty;
    let pending = tileCache.get(key);
    if (!pending) {
      const layers = ["rgb.jpg", "coarse.png", "delta.png", "refined.png"];
      pending = Promise.all(layers.map(name => load(source(row, key + "-" + name))));
      pending.catch(() => { if (tileCache.get(key) === pending) tileCache.delete(key); });
    }
    tileCache.delete(key);
    tileCache.set(key, pending);
    if (tileCache.size > 12) tileCache.delete(tileCache.keys().next().value);
    return pending.then(layers => ({tx, ty, layers}));
  }

  function classicalImages(row) {
    if (classical) return classical;
    const dir = "assets/detail-traditional/" + row.id + "/";
    const pending = Promise.all(layerFiles.map(name => load(dir + name)));
    classical = pending;
    pending.catch(() => { if (classical === pending) classical = null; });
    return pending;
  }

  function canvasContext(canvas) {
    const n = Math.max(1, Math.round(canvas.clientWidth * (window.devicePixelRatio || 1)));
    if (canvas.width !== n || canvas.height !== n) canvas.width = canvas.height = n;
    const ctx = canvas.getContext("2d");
    ctx.globalAlpha = 1;
    ctx.clearRect(0, 0, n, n);
    return ctx;
  }

  function drawSiteTiles(chunks, row, left, top, side) {
    canvases.forEach((canvas, i) => {
      const ctx = canvasContext(canvas), n = canvas.width, size = row.tile;
      ctx.imageSmoothingEnabled = true;
      for (const {tx, ty, layers} of chunks) {
        const im = layers[i], dx = tx * size - left, dy = ty * size - top;
        const x0 = Math.round(dx * n / side), y0 = Math.round(dy * n / side);
        ctx.drawImage(im, x0, y0, Math.round((dx + im.naturalWidth) * n / side) - x0,
          Math.round((dy + im.naturalHeight) * n / side) - y0);
      }
      if (i === 0 && overlay.checked) {
        ctx.imageSmoothingEnabled = false;
        ctx.globalAlpha = 0.56;
        ctx.drawImage(overview.mask, left, top, side, side, 0, 0, n, n);
        ctx.globalAlpha = 1;
      }
    });
  }

  function drawClassicalLayers(layers, row, left, top, side) {
    canvases.forEach((canvas, i) => {
      const im = layers[i], ctx = canvasContext(canvas), n = canvas.width;
      // The cursor and crop are always expressed in the original RGB pixel grid.
      const sx = im.naturalWidth / row.width, sy = im.naturalHeight / row.height;
      ctx.imageSmoothingEnabled = i >= 2;
      ctx.drawImage(im, left * sx, top * sy, side * sx, side * sy, 0, 0, n, n);
    });
  }

  async function paint() {
    if (!active || !overview) return;
    const draw = ++revision, row = active, snap = method === "snapmat";
    const w = row.width, h = row.height, side = Math.round(Math.min(w, h) / Number(zoom.value));
    const left = clamp(Math.round(x - side / 2), 0, w - side), top = clamp(Math.round(y - side / 2), 0, h - side);
    Object.assign(el("roi").style, {
      left:100 * left / w + "%", top:100 * top / h + "%",
      width:100 * side / w + "%", height:100 * side / h + "%"
    });
    el("point").style.left = 100 * (x + .5) / w + "%";
    el("point").style.top = 100 * (y + .5) / h + "%";
    const position = "(" + x + ", " + y + ")";
    if (snap) {
      pixel.clearRect(0, 0, 1, 1);
      pixel.drawImage(overview.mask, x, y, 1, 1, 0, 0, 1, 1);
      const inside = pixel.getImageData(0, 0, 1, 1).data[3] !== 0;
      el("position").textContent = (inside ? "Inside" : "Outside") + " gate · " + position;
    } else {
      el("position").textContent = "Original pixel " + position;
    }
    try {
      if (snap) {
        const size = row.tile, jobs = [];
        for (let ty = Math.floor(top / size); ty <= Math.floor((top + side - 1) / size); ty++) {
          for (let tx = Math.floor(left / size); tx <= Math.floor((left + side - 1) / size); tx++) {
            jobs.push(loadTile(row, tx, ty));
          }
        }
        const chunks = await Promise.all(jobs);
        if (draw !== revision) return;
        drawSiteTiles(chunks, row, left, top, side);
      } else {
        const layers = await classicalImages(row);
        if (draw !== revision) return;
        drawClassicalLayers(layers, row, left, top, side);
      }
      el("status").textContent = "";
      root.classList.remove("gs-pending");
      root.dataset.renderedMethod = method;
      root.dataset.crop = [row.id, x, y, zoom.value, snap && overlay.checked].join(":");
    } catch {
      if (draw !== revision) return;
      root.classList.add("gs-pending");
      delete root.dataset.crop;
      el("status").textContent = "Could not load these detail layers. Select the method or portrait to retry.";
    } finally {
      if (draw === revision) root.removeAttribute("aria-busy");
    }
  }

  function schedule() {
    ++revision;
    if (!scheduled) scheduled = requestAnimationFrame(() => { scheduled = 0; paint(); });
  }

  methodButtons.forEach(button => button.addEventListener("click", () => {
    method = button.dataset.method;
    ++revision;
    setPending();
    labels();
    if (!overview) {
      select(active || samples[0]);
    } else {
      el("status").textContent = "Loading detail crops…";
      paint();
    }
  }));
  function move(e) {
    const r = photo.getBoundingClientRect();
    x = clamp(Math.floor((e.clientX - r.left) * active.width / r.width), 0, active.width - 1);
    y = clamp(Math.floor((e.clientY - r.top) * active.height / r.height), 0, active.height - 1);
    schedule();
  }
  photo.addEventListener("pointerdown", e => {
    if (!overview || !e.isPrimary || e.button !== 0) return;
    drag = e.pointerId; photo.setPointerCapture(drag); move(e);
  });
  photo.addEventListener("pointermove", e => { if (drag === e.pointerId) move(e); });
  photo.addEventListener("lostpointercapture", () => { drag = null; });
  photo.addEventListener("keydown", e => {
    if (!overview) return;
    const v = {ArrowRight:[1,0], ArrowLeft:[-1,0], ArrowUp:[0,-1], ArrowDown:[0,1]}[e.key];
    if (!v) return;
    e.preventDefault();
    const step = e.shiftKey ? 32 : 1;
    x = clamp(x + v[0] * step, 0, active.width - 1);
    y = clamp(y + v[1] * step, 0, active.height - 1);
    schedule();
  });
  zoom.addEventListener("change", schedule);
  overlay.addEventListener("change", () => { labels(); schedule(); });
  new ResizeObserver(schedule).observe(canvases[0]);
  const near = new IntersectionObserver(([entry]) => {
    if (entry.isIntersecting) { near.disconnect(); if (!active) select(samples[0]); }
  }, {rootMargin:"250px"});
  near.observe(root);
})();

