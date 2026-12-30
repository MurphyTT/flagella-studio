/* Local-first annotation app. ZIP work and exported masks never leave this browser. */
(() => {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const canvas = $('canvas');
  const ctx = canvas.getContext('2d');
  const DB_NAME = 'flagella-studio-offline-v1';
  const S = {
    frames: [], index: -1, annotations: new Map(), active: 'A',
    colors: { A: '#e4513f', B: '#a24bc7' }, color: '#e4513f',
    tool: 'brush', width: 5, zoom: 1, opacity: 0.45, showMask: true,
    undo: [], projectId: '', loadSeq: 0, raw: null, mask: null, draft: null,
  };
  const dbPromise = new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () => {
      request.result.createObjectStore('projects');
      request.result.createObjectStore('annotations', { keyPath: 'id' });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });

  function dbRequest(store, mode, operation) {
    return dbPromise.then((db) => new Promise((resolve, reject) => {
      const tx = db.transaction(store, mode);
      const request = operation(tx.objectStore(store));
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    }));
  }
  function notify(message) {
    const toast = $('toast'); toast.textContent = message; toast.classList.add('show');
    setTimeout(() => toast.classList.remove('show'), 2300);
  }
  function current() { return S.frames[S.index]; }
  function annotation(frame = current()) {
    if (!frame) return null;
    if (!S.annotations.has(frame.key)) {
      S.annotations.set(frame.key, { tracks: { A: [], B: [] }, completed: false, note: '', confidence: 'clear' });
    }
    return S.annotations.get(frame.key);
  }
  function baseName(path) { return path.replace(/\\/g, '/').split('/').pop(); }
  function stem(path) { return baseName(path).replace(/\.[^.]+$/, '').replace(/_(raw|omnipose|mask_rgba|mask|reference)$/i, '').toLowerCase(); }
  function isImage(name) { return /\.(png|jpe?g|tiff?)$/i.test(name); }
  function chooseEntries(entries, kind) {
    const pairs = Object.entries(entries).filter(([name]) => isImage(name) && !name.endsWith('/'));
    const dir = kind === 'raw' ? /(^|\/)(images|01_raw|raw)\//i : /(^|\/)(masks|04_original_mask|mask)\//i;
    const inKnownDir = pairs.filter(([name]) => dir.test(name));
    if (kind === 'mask' && inKnownDir.length) return inKnownDir;
    let candidates = inKnownDir.length ? inKnownDir : pairs;
    return candidates.filter(([name]) => kind === 'raw'
      ? !/(overlay|reference|mask_layer|_mask|_omnipose)/i.test(name)
      : /(mask|omnipose)/i.test(name));
  }
  async function bytesFromFiles(files) {
    const out = {};
    for (const file of files) out[file.webkitRelativePath || file.name] = new Uint8Array(await file.arrayBuffer());
    return out;
  }
  async function openBytes(bytes, name) {
    if (/\.tiff?$/i.test(name)) {
      const directories = UTIF.decode(bytes);
      if (!directories.length) throw new Error('TIFF 无法解码：' + name);
      UTIF.decodeImage(bytes, directories[0]);
      const rgba = UTIF.toRGBA8(directories[0]);
      const image = new ImageData(new Uint8ClampedArray(rgba), directories[0].width, directories[0].height);
      const bitmap = document.createElement('canvas'); bitmap.width = image.width; bitmap.height = image.height;
      bitmap.getContext('2d').putImageData(image, 0, 0);
      return bitmap;
    }
    return createImageBitmap(new Blob([bytes]));
  }
  function makeMaskOverlay(bitmap) {
    const layer = document.createElement('canvas'); layer.width = bitmap.width; layer.height = bitmap.height;
    const layerCtx = layer.getContext('2d', { willReadFrequently: true });
    layerCtx.drawImage(bitmap, 0, 0);
    const image = layerCtx.getImageData(0, 0, layer.width, layer.height), pixels = image.data;
    for (let i = 0; i < pixels.length; i += 4) {
      const foreground = Math.max(pixels[i], pixels[i + 1], pixels[i + 2]) > 10 && pixels[i + 3] > 0;
      pixels[i] = 0; pixels[i + 1] = 205; pixels[i + 2] = 224;
      pixels[i + 3] = foreground ? Math.round(255 * S.opacity) : 0;
    }
    layerCtx.putImageData(image, 0, 0);
    return layer;
  }
  async function importEntries(rawEntries, maskEntries, projectName, archiveBytes, projectId = crypto.randomUUID()) {
    const rawFiles = chooseEntries(rawEntries, 'raw');
    const maskFiles = chooseEntries(maskEntries, 'mask');
    const masks = new Map(maskFiles.map(([name, bytes]) => [stem(name), { name: baseName(name), bytes }]));
    const unique = new Set();
    const frames = [];
    for (const [name, bytes] of rawFiles) {
      const key = stem(name);
      if (unique.has(key)) continue;
      unique.add(key);
      frames.push({ key, name: baseName(name), bytes, mask: masks.get(key) || null });
    }
    frames.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }));
    if (!frames.length) throw new Error('未找到原图。ZIP 请包含 images/ 或 01_raw/，也可直接选择原图文件。');
    S.projectId = projectId; S.frames = frames; S.annotations = new Map(); S.index = -1; S.zoom = 1;
    for (const frame of frames) {
      try {
        const saved = await dbRequest('annotations', 'readonly', (store) => store.get(S.projectId + ':' + frame.key));
        if (saved) { S.annotations.set(frame.key, saved.data); frame.width = saved.data.width; frame.height = saved.data.height; }
      } catch { /* The current drawing session still works if storage is unavailable. */ }
    }
    try {
      await dbRequest('projects', 'readwrite', (store) => store.put({ name: projectName, bytes: archiveBytes, id: projectId }, 'last'));
      $('saveState').textContent = '本机已保存';
    } catch {
      $('saveState').textContent = '当前会话';
      notify('本机空间不足，当前绘制可用，请定期导出 ZIP。');
    }
    $('projectInfo').textContent = frames.length + ' 张图 · ' + frames.filter((frame) => frame.mask).length + ' 张配对 mask · ' + projectName;
    $('export').disabled = false; $('completeAll').disabled = false; renderList(); await load(0);
    $('importStatus').textContent = '导入完成。青色为 mask 参考色，A 红色、B 紫色；颜色不会影响二值 mask 导出。';
    notify('导入完成：' + frames.length + ' 张原图，配对 mask ' + frames.filter((frame) => frame.mask).length + ' 张');
  }
  async function importZip(file) {
    $('importStatus').textContent = '正在读取并解压 ZIP…';
    try {
      if (file.size > 1_000_000_000) throw new Error('ZIP 大于 1 GB，请按片段拆分后导入。');
      const archiveBytes = new Uint8Array(await file.arrayBuffer());
      const entries = fflate.unzipSync(archiveBytes);
      const raw = chooseEntries(entries, 'raw'), masks = chooseEntries(entries, 'mask');
      if (!raw.length) throw new Error('压缩包中没有找到原图。');
      await importEntries(Object.fromEntries(raw), Object.fromEntries(masks), file.name, archiveBytes);
    } catch (error) { $('importStatus').textContent = '导入失败：' + error.message; notify('导入失败：' + error.message); }
  }
  async function importSeparate() {
    const rawFiles = $('rawInput').files, maskFiles = $('maskInput').files;
    if (!rawFiles.length) return;
    try {
      const rawInput = await bytesFromFiles(rawFiles), maskInput = await bytesFromFiles(maskFiles);
      const raw = {}, masks = {};
      const zipEntries = {};
      for (const [name, bytes] of Object.entries(rawInput)) { const path = 'images/' + baseName(name); raw[path] = bytes; zipEntries[path] = bytes; }
      for (const [name, bytes] of Object.entries(maskInput)) { const path = 'masks/' + baseName(name); masks[path] = bytes; zipEntries[path] = bytes; }
      const archive = fflate.zipSync(zipEntries, { level: 0 });
      await importEntries(raw, masks, '分别选择的原图 / mask', archive);
    } catch (error) { notify('读取文件失败：' + error.message); }
  }
  function resize() {
    if (!current() || !canvas.width) return;
    const box = $('stage').getBoundingClientRect();
    const scale = Math.min((box.width - 24) / canvas.width, (box.height - 24) / canvas.height) * S.zoom;
    const width = Math.max(1, Math.round(canvas.width * scale)), height = Math.max(1, Math.round(canvas.height * scale));
    $('wrap').style.width = width + 'px'; $('wrap').style.height = height + 'px';
    $('wrap').style.aspectRatio = canvas.width + '/' + canvas.height;
    $('zoomLabel').textContent = S.zoom === 1 ? '适合' : Math.round(S.zoom * 100) + '%';
  }
  function drawStroke(target, stroke, width, height) {
    if (!stroke.points.length) return;
    target.save(); target.globalCompositeOperation = stroke.mode === 'erase' ? 'destination-out' : 'source-over';
    target.strokeStyle = stroke.color; target.fillStyle = stroke.color; target.lineWidth = stroke.width;
    target.lineCap = 'round'; target.lineJoin = 'round';
    const points = stroke.points.map((point) => [point[0] * (width - 1), point[1] * (height - 1)]);
    if (points.length === 1) { target.beginPath(); target.arc(points[0][0], points[0][1], stroke.width / 2, 0, Math.PI * 2); target.fill(); }
    else { target.beginPath(); target.moveTo(points[0][0], points[0][1]); for (const point of points.slice(1)) target.lineTo(point[0], point[1]); target.stroke(); }
    target.restore();
  }
  function trackLayer(track) {
    const layer = document.createElement('canvas'); layer.width = canvas.width; layer.height = canvas.height;
    const layerCtx = layer.getContext('2d');
    for (const stroke of annotation().tracks[track]) drawStroke(layerCtx, stroke, layer.width, layer.height);
    if (S.draft && S.active === track) drawStroke(layerCtx, S.draft, layer.width, layer.height);
    return layer;
  }
  function redraw() {
    if (!current() || !S.raw) return;
    ctx.clearRect(0, 0, canvas.width, canvas.height); ctx.drawImage(S.raw, 0, 0, canvas.width, canvas.height);
    if (S.showMask && S.mask) ctx.drawImage(makeMaskOverlay(S.mask), 0, 0);
    ctx.drawImage(trackLayer('A'), 0, 0); ctx.drawImage(trackLayer('B'), 0, 0);
  }
  async function load(index) {
    if (index < 0 || index >= S.frames.length) return;
    const seq = ++S.loadSeq; S.index = index; S.undo = []; S.draft = null;
    $('empty').hidden = true; $('wrap').hidden = false; $('title').textContent = '读取图像…';
    try {
      const frame = current();
      const [raw, mask] = await Promise.all([openBytes(frame.bytes, frame.name), frame.mask ? openBytes(frame.mask.bytes, frame.mask.name) : null]);
      if (seq !== S.loadSeq) return;
      S.raw = raw; S.mask = mask; frame.width = raw.width; frame.height = raw.height;
      if (mask && (mask.width !== raw.width || mask.height !== raw.height)) notify('此帧原图与 mask 尺寸不同，叠加仍按左上角对齐。');
      canvas.width = raw.width; canvas.height = raw.height;
      $('title').textContent = (index + 1) + ' / ' + S.frames.length + ' · ' + frame.name + (mask ? ' · mask 已配对' : ' · 无配对 mask');
      $('complete').textContent = annotation().completed ? '已完成 ✓' : '本帧完成';
      resize(); redraw(); renderList(); $('rail').classList.remove('open');
    } catch (error) { $('title').textContent = '图像读取失败'; notify(error.message); }
  }
  function renderList() {
    const list = $('frameList'); list.replaceChildren();
    S.frames.forEach((frame, index) => {
      const button = document.createElement('button'); button.className = 'frame-row' + (index === S.index ? ' active' : '');
      const label = document.createElement('span'); label.className = 'name'; label.textContent = String(index + 1).padStart(3, '0') + ' · ' + frame.name;
      const dot = document.createElement('span'); dot.className = 'dot' + (annotation(frame).completed ? ' done' : '');
      button.append(label, dot); button.onclick = () => load(index); list.append(button);
    });
  }
  async function save() {
    if (!current()) return;
    try {
      annotation().width = current().width || S.raw?.width;
      annotation().height = current().height || S.raw?.height;
      await dbRequest('annotations', 'readwrite', (store) => store.put({ id: S.projectId + ':' + current().key, data: annotation() }));
      $('saveState').textContent = '本机已自动保存';
    } catch { $('saveState').textContent = '仅当前会话'; notify('本机存储失败，请及时导出 ZIP。'); }
  }
  function point(event) {
    const rect = canvas.getBoundingClientRect();
    return [Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width)), Math.max(0, Math.min(1, (event.clientY - rect.top) / rect.height))];
  }
  canvas.addEventListener('pointerdown', (event) => {
    if (!current() || !S.raw) return;
    event.preventDefault(); canvas.setPointerCapture(event.pointerId); S.undo.push(JSON.stringify(annotation().tracks));
    S.draft = { color: S.color, width: S.width, mode: S.tool === 'erase' ? 'erase' : 'brush', points: [point(event)] }; redraw();
  });
  canvas.addEventListener('pointermove', (event) => {
    if (!S.draft) return;
    const next = point(event), last = S.draft.points[S.draft.points.length - 1];
    if (Math.hypot(next[0] - last[0], next[1] - last[1]) > 0.0004) { S.draft.points.push(next); redraw(); }
  });
  function finishStroke() { if (!S.draft) return; annotation().tracks[S.active].push(S.draft); S.draft = null; redraw(); save(); }
  canvas.addEventListener('pointerup', finishStroke); canvas.addEventListener('pointercancel', finishStroke); canvas.addEventListener('contextmenu', (event) => event.preventDefault());
  document.querySelectorAll('[data-track]').forEach((button) => button.onclick = () => {
    S.active = button.dataset.track; S.color = S.colors[S.active];
    document.querySelectorAll('[data-track]').forEach((item) => item.classList.toggle('active', item === button));
    document.querySelectorAll('.swatch').forEach((item) => item.classList.toggle('active', item.dataset.color === S.color)); $('customColor').value = S.color;
  });
  document.querySelectorAll('.swatch').forEach((button) => button.onclick = () => {
    S.color = button.dataset.color; S.colors[S.active] = S.color;
    document.querySelectorAll('.swatch').forEach((item) => item.classList.toggle('active', item === button)); $('customColor').value = S.color;
  });
  $('customColor').oninput = (event) => { S.color = event.target.value; S.colors[S.active] = S.color; document.querySelectorAll('.swatch').forEach((item) => item.classList.remove('active')); };
  document.querySelectorAll('[data-tool]').forEach((button) => button.onclick = () => {
    S.tool = button.dataset.tool; document.querySelectorAll('[data-tool]').forEach((item) => item.classList.toggle('active', item === button));
  });
  $('width').oninput = (event) => { S.width = Number(event.target.value); $('widthValue').textContent = event.target.value; };
  $('opacity').oninput = (event) => { S.opacity = Number(event.target.value) / 100; redraw(); };
  $('maskToggle').onchange = (event) => { S.showMask = event.target.checked; redraw(); };
  $('undo').onclick = () => { if (!S.undo.length) return; annotation().tracks = JSON.parse(S.undo.pop()); redraw(); save(); };
  $('clear').onclick = () => { if (!current() || !confirm('清空当前鞭毛 ' + S.active + ' 的所有笔画？')) return; S.undo.push(JSON.stringify(annotation().tracks)); annotation().tracks[S.active] = []; redraw(); save(); };
  $('complete').onclick = () => { if (!current()) return; annotation().completed = !annotation().completed; $('complete').textContent = annotation().completed ? '已完成 ✓' : '本帧完成'; renderList(); save(); };
  $('completeAll').onclick = completeAllDrawnFrames;
  $('prev').onclick = () => load(S.index - 1); $('next').onclick = () => load(S.index + 1);
  $('zoomIn').onclick = () => { S.zoom = Math.min(4, S.zoom * 1.25); resize(); };
  $('zoomOut').onclick = () => { S.zoom = Math.max(0.5, S.zoom / 1.25); resize(); };
  $('fit').onclick = () => { S.zoom = 1; resize(); }; $('menu').onclick = () => $('rail').classList.toggle('open'); window.addEventListener('resize', resize);
  $('zipInput').onchange = (event) => { if (event.target.files[0]) importZip(event.target.files[0]); };
  $('loadFiles').onclick = importSeparate;
  $('resume').onclick = async () => {
    try {
      const project = await dbRequest('projects', 'readonly', (store) => store.get('last'));
      if (!project) { notify('本机还没有保存过项目。'); return; }
      const entries = fflate.unzipSync(project.bytes);
      await importEntries(Object.fromEntries(chooseEntries(entries, 'raw')), Object.fromEntries(chooseEntries(entries, 'mask')), project.name, project.bytes, project.id);
    } catch (error) { notify('恢复项目失败：' + error.message); }
  };
  function drawTrackTo(target, strokes, width, height, binary = true) {
    for (const stroke of strokes) {
      target.save(); target.globalCompositeOperation = stroke.mode === 'erase' ? 'destination-out' : 'source-over';
      target.strokeStyle = binary ? '#fff' : stroke.color; target.fillStyle = binary ? '#fff' : stroke.color; target.lineWidth = stroke.width; target.lineCap = 'round'; target.lineJoin = 'round';
      const points = stroke.points.map((p) => [p[0] * (width - 1), p[1] * (height - 1)]);
      if (points.length === 1) { target.beginPath(); target.arc(points[0][0], points[0][1], stroke.width / 2, 0, Math.PI * 2); target.fill(); }
      else if (points.length > 1) { target.beginPath(); target.moveTo(points[0][0], points[0][1]); for (const p of points.slice(1)) target.lineTo(p[0], p[1]); target.stroke(); }
      target.restore();
    }
  }
  async function completeAllDrawnFrames() {
    const projectId = S.projectId;
    const layer = document.createElement('canvas');
    const ctx = layer.getContext('2d', { willReadFrequently: true });
    const pending = [];
    let skipped = 0;
    for (const frame of S.frames) {
      const data = annotation(frame);
      if (data.completed) continue;
      const width = frame.width || data.width, height = frame.height || data.height;
      const hasInk = (track) => {
        const strokes = data.tracks[track];
        if (!strokes.some((stroke) => stroke.mode === 'brush')) return false;
        ctx.clearRect(0, 0, width, height);
        drawTrackTo(ctx, strokes, width, height);
        return ctx.getImageData(0, 0, width, height).data.some((value, i) => i % 4 === 3 && value > 0);
      };
      if (!width || !height) { skipped++; continue; }
      layer.width = width; layer.height = height;
      if (!hasInk('A') || !hasInk('B')) { skipped++; continue; }
      pending.push({ id: projectId + ':' + frame.key, data });
    }
    if (!pending.length) { notify('没有待完成的双轨帧；跳过 ' + skipped + ' 帧'); return; }
    if (!confirm('将 ' + pending.length + ' 个 A/B 均有笔迹的帧标为完成，跳过 ' + skipped + ' 个未画齐的帧。确定吗？')) return;
    $('completeAll').disabled = true;
    try {
      const db = await dbPromise;
      await new Promise((resolve, reject) => {
        const tx = db.transaction('annotations', 'readwrite');
        tx.oncomplete = resolve;
        tx.onabort = () => reject(tx.error);
        const store = tx.objectStore('annotations');
        for (const entry of pending) store.put({ id: entry.id, data: { ...entry.data, completed: true } });
      });
      for (const entry of pending) entry.data.completed = true;
      if (S.projectId === projectId) {
        renderList();
        if (current()) $('complete').textContent = annotation().completed ? '已完成 ✓' : '本帧完成';
        $('saveState').textContent = '本机已自动保存';
        notify('已完成 ' + pending.length + ' 帧，跳过 ' + skipped + ' 帧');
      }
    } catch {
      notify('批量保存失败，完成状态未修改。');
    } finally {
      if (S.projectId === projectId) $('completeAll').disabled = false;
    }
  }
  async function canvasPng(canvasElement) {
    return new Uint8Array(await (await new Promise((resolve) => canvasElement.toBlob(resolve, 'image/png'))).arrayBuffer());
  }
  function crc32(bytes) {
    let crc = -1;
    for (const byte of bytes) {
      crc ^= byte;
      for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0);
    }
    return (crc ^ -1) >>> 0;
  }
  function grayPng(width, height, values) {
    const raw = new Uint8Array(height * (width + 1));
    for (let y = 0; y < height; y++) raw.set(values.subarray(y * width, (y + 1) * width), y * (width + 1) + 1);
    const chunks = [];
    const chunk = (type, data) => {
      const name = new TextEncoder().encode(type), body = new Uint8Array(name.length + data.length);
      body.set(name); body.set(data, name.length);
      const out = new Uint8Array(12 + data.length), view = new DataView(out.buffer);
      view.setUint32(0, data.length); out.set(body, 4); view.setUint32(4 + body.length, crc32(body)); chunks.push(out);
    };
    const header = new Uint8Array(13), view = new DataView(header.buffer);
    view.setUint32(0, width); view.setUint32(4, height); header[8] = 8; header[9] = 0;
    chunk('IHDR', header); chunk('IDAT', fflate.zlibSync(raw, { level: 0 })); chunk('IEND', new Uint8Array());
    const signature = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
    const size = signature.length + chunks.reduce((sum, item) => sum + item.length, 0), png = new Uint8Array(size);
    png.set(signature); let offset = signature.length;
    for (const item of chunks) { png.set(item, offset); offset += item.length; }
    return png;
  }
  async function exportAnnotations() {
    if (!S.frames.length) return;
    const files = {}, rows = ['frame_key,original_filename,source_mask,track_A_mask,track_B_mask,instance_mask,completed'];
    const encoder = new TextEncoder(); let added = 0;
    try {
      for (const frame of S.frames) {
        const data = S.annotations.get(frame.key);
        if (!data || (!data.tracks.A.length && !data.tracks.B.length && !data.completed)) continue;
        const w = frame.width || data.width || 400, h = frame.height || data.height || 400;
        const a = document.createElement('canvas'), b = document.createElement('canvas'); a.width = b.width = w; a.height = b.height = h;
        drawTrackTo(a.getContext('2d'), data.tracks.A, w, h); drawTrackTo(b.getContext('2d'), data.tracks.B, w, h);
        const instances = document.createElement('canvas'); instances.width = w; instances.height = h;
        const ix = instances.getContext('2d'); ix.drawImage(a, 0, 0);
        const ai = ix.getImageData(0, 0, w, h).data, bi = b.getContext('2d').getImageData(0, 0, w, h).data;
        const labelsA = new Uint8Array(w * h), labelsB = new Uint8Array(w * h), labelsBoth = new Uint8Array(w * h);
        for (let p = 0, q = 0; p < ai.length; p += 4, q++) {
          const aVisible = ai[p + 3] > 0, bVisible = bi[p + 3] > 0;
          labelsA[q] = aVisible ? 255 : 0; labelsB[q] = bVisible ? 255 : 0; labelsBoth[q] = bVisible ? 2 : (aVisible ? 1 : 0);
        }
        const prefix = 'masks/' + frame.key;
        files[prefix + '_A_mask.png'] = grayPng(w, h, labelsA);
        files[prefix + '_B_mask.png'] = grayPng(w, h, labelsB);
        files[prefix + '_instances.png'] = grayPng(w, h, labelsBoth);
        const lineA = document.createElement('canvas'), lineB = document.createElement('canvas');
        lineA.width = lineB.width = w; lineA.height = lineB.height = h;
        drawTrackTo(lineA.getContext('2d'), data.tracks.A, w, h, false);
        drawTrackTo(lineB.getContext('2d'), data.tracks.B, w, h, false);
        files['centerlines/' + frame.key + '_A.png'] = await canvasPng(lineA);
        files['centerlines/' + frame.key + '_B.png'] = await canvasPng(lineB);
        files['annotations_json/' + frame.key + '.json'] = encoder.encode(JSON.stringify({ frame_key: frame.key, original_filename: frame.name, source_mask: frame.mask?.name || null, width: w, height: h, ...data }, null, 2));
        rows.push([frame.key, frame.name, frame.mask?.name || '', prefix + '_A_mask.png', prefix + '_B_mask.png', prefix + '_instances.png', data.completed].map((v) => '"' + String(v).replace(/"/g, '""') + '"').join(',')); added++;
      }
      if (!added) { notify('当前还没有可导出的笔画或已完成帧。'); return; }
      files['manifest.csv'] = encoder.encode('\ufeff' + rows.join('\r\n'));
      files['README.txt'] = encoder.encode('A/B masks are 8-bit binary PNGs: 0 background, 255 flagellum. Instance mask: 0 background, 1 A, 2 B. Source images and masks are not modified.\n');
      const zipped = fflate.zipSync(files, { level: 0 });
      const link = document.createElement('a'); link.href = URL.createObjectURL(new Blob([zipped], { type: 'application/zip' }));
      link.download = 'flagella_annotations_' + new Date().toISOString().replace(/[:.]/g, '-') + '.zip'; link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 15000); notify('导出完成：' + added + ' 帧');
    } catch (error) { notify('导出失败：' + error.message); }
  }
  $('export').onclick = exportAnnotations;
  if ('serviceWorker' in navigator && location.protocol !== 'file:') navigator.serviceWorker.register('sw.js').catch(() => {});
  if (navigator.storage?.persist) navigator.storage.persist().then((ok) => { if (ok) $('saveState').textContent = '离线就绪 · 本机保存'; }).catch(() => {});
})();
