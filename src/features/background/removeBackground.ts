// ─── Background Removal Algorithm v2 ──────────────────────────────────────────
// Flood-fill từ viền ảnh với khoảng cách màu Redmean (perceptual).
// Viền được làm mượt bằng Gaussian blur thay vì box blur.
export function removeBackground(data, r0, g0, b0, tolerance, feather, w, h, seeds = []) {
  // Redmean range ≈ 9 × 255² = 585 225. Map slider (0-128) đến cùng tỉ lệ.
  const tol2 = tolerance * tolerance * 9;
  const n    = w * h;
  const mask    = new Uint8Array(n); // 255 = nền (xóa), 0 = vật thể (giữ)
  const visited = new Uint8Array(n);
  const queue   = [];

  // ── Flood-fill từ 4 viền ảnh ──────────────────────────────────────────────
  function tryEnqueue(x, y) {
    const idx = y * w + x;
    if (visited[idx]) return;
    visited[idx] = 1;
    const b = idx * 4;
    if (data[b + 3] < 10 || colorDistance2(data[b], data[b + 1], data[b + 2], r0, g0, b0) <= tol2)
      queue.push(idx);
  }

  for (let x = 0; x < w; x++) { tryEnqueue(x, 0); tryEnqueue(x, h - 1); }
  for (let y = 1; y < h - 1; y++) { tryEnqueue(0, y); tryEnqueue(w - 1, y); }

  // BFS 8 hướng
  while (queue.length) {
    const idx = queue.pop();
    mask[idx] = 255;
    const x = idx % w, y = (idx / w) | 0;
    if (x > 0)         tryEnqueue(x - 1, y);
    if (x < w - 1)     tryEnqueue(x + 1, y);
    if (y > 0)         tryEnqueue(x, y - 1);
    if (y < h - 1)     tryEnqueue(x, y + 1);
    if (x > 0     && y > 0)     tryEnqueue(x - 1, y - 1);
    if (x < w - 1 && y > 0)     tryEnqueue(x + 1, y - 1);
    if (x > 0     && y < h - 1) tryEnqueue(x - 1, y + 1);
    if (x < w - 1 && y < h - 1) tryEnqueue(x + 1, y + 1);
  }

  // ── Seed thủ công (click xóa vùng nền kẹt) ────────────────────────────────
  for (const p of seeds) {
    if (p.x < 0 || p.x >= w || p.y < 0 || p.y >= h) continue;
    const [sr, sg, sb] = p.color;
    const qM = [], vM = new Uint8Array(n);

    const enqM = (x, y) => {
      const idx = y * w + x;
      if (vM[idx] || mask[idx] === 255) return;
      vM[idx] = 1;
      const b = idx * 4;
      if (data[b + 3] < 10 || colorDistance2(data[b], data[b + 1], data[b + 2], sr, sg, sb) <= tol2)
        qM.push(idx);
    };

    enqM(p.x, p.y);
    while (qM.length) {
      const idx = qM.pop();
      mask[idx] = 255;
      const x = idx % w, y = (idx / w) | 0;
      if (x > 0)         enqM(x - 1, y);
      if (x < w - 1)     enqM(x + 1, y);
      if (y > 0)         enqM(x, y - 1);
      if (y < h - 1)     enqM(x, y + 1);
      if (x > 0     && y > 0)     enqM(x - 1, y - 1);
      if (x < w - 1 && y > 0)     enqM(x + 1, y - 1);
      if (x > 0     && y < h - 1) enqM(x - 1, y + 1);
      if (x < w - 1 && y < h - 1) enqM(x + 1, y + 1);
    }
  }

  applyMask(data, mask, r0, g0, b0, tolerance, feather, w, h);
}

// ── Áp mask mà không làm mòn vật thể ─────────────────────────────────────────
// Trước đây mask được blur rồi nhân thẳng vào alpha: vùng mờ lấn vào trong vật
// thể (râu 1px còn ~20% độ đục, mép thân ~60%) và để lại quầng màu nền bên ngoài.
// Giờ:
//  1. Pixel vật thể giữ nguyên alpha; chỉ hàng pixel sát nền được khử răng cưa
//     theo độ giống màu nền, và được tách bớt màu nền ra (decontaminate).
//  2. Feather chỉ lan RA NGOÀI vật thể, dùng màu của pixel mép gần nhất,
//     nên không có quầng trắng/màu nền và không xóa mất chi tiết.
function applyMask(data, mask, r0, g0, b0, tolerance, feather, w, h) {
  const n = w * h;
  const isBg = (i: number) => mask[i] === 255;

  // 1) Khử răng cưa mép vật thể.
  const tolD  = Math.sqrt(tolerance * tolerance * 9);
  const range = Math.max(tolD, 24);
  const edge  = new Uint8Array(n); // pixel vật thể nằm sát nền
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      if (isBg(i)) continue;
      let touchesBg = false;
      for (let dy = -1; dy <= 1 && !touchesBg; dy++) {
        const ny = y + dy;
        if (ny < 0 || ny >= h) continue;
        for (let dx = -1; dx <= 1; dx++) {
          const nx = x + dx;
          if (nx >= 0 && nx < w && isBg(ny * w + nx)) { touchesBg = true; break; }
        }
      }
      if (!touchesBg) continue;
      edge[i] = 1;
      const b = i * 4;
      const d = Math.sqrt(colorDistance2(data[b], data[b + 1], data[b + 2], r0, g0, b0));
      const a = Math.min(1, Math.max(0.15, (d - tolD) / range + 0.15));
      if (a >= 1) continue;
      // Tách màu nền: C = a·F + (1-a)·B  →  F = (C - (1-a)·B) / a
      data[b]     = clamp255((data[b]     - (1 - a) * r0) / a);
      data[b + 1] = clamp255((data[b + 1] - (1 - a) * g0) / a);
      data[b + 2] = clamp255((data[b + 2] - (1 - a) * b0) / a);
      data[b + 3] = Math.round(data[b + 3] * a);
    }
  }

  // 2) Feather ra ngoài: BFS từ mép vật thể vào vùng nền, mang theo màu mép.
  const radius = feather > 0 ? Math.ceil(feather * 2) : 0;
  const glow = new Float32Array(n); // alpha 0..1 cho pixel nền gần vật thể
  const src  = new Int32Array(n).fill(-1);
  if (radius > 0) {
    const dist = new Uint16Array(n).fill(65535);
    let frontier: number[] = [];
    for (let i = 0; i < n; i++) {
      if (!edge[i] || data[i * 4 + 3] === 0) continue;
      dist[i] = 0; src[i] = i; frontier.push(i);
    }
    for (let step = 1; step <= radius && frontier.length; step++) {
      const next: number[] = [];
      for (const i of frontier) {
        const x = i % w, y = (i / w) | 0;
        for (let dy = -1; dy <= 1; dy++) {
          const ny = y + dy;
          if (ny < 0 || ny >= h) continue;
          for (let dx = -1; dx <= 1; dx++) {
            const nx = x + dx;
            if (nx < 0 || nx >= w) continue;
            const j = ny * w + nx;
            if (!isBg(j) || dist[j] <= step) continue;
            dist[j] = step; src[j] = src[i]; next.push(j);
          }
        }
      }
      frontier = next;
    }
    const sigma = feather;
    for (let i = 0; i < n; i++) {
      if (src[i] < 0 || !isBg(i)) continue;
      const dd = dist[i];
      glow[i] = 0.5 * Math.exp(-(dd * dd) / (2 * sigma * sigma));
    }
  }

  // 3) Ghi alpha cho vùng nền (vật thể đã xử lý ở bước 1).
  for (let i = 0; i < n; i++) {
    if (!isBg(i)) continue;
    const b = i * 4;
    const g = glow[i];
    if (g > 0.004 && src[i] >= 0) {
      const s = src[i] * 4;
      data[b] = data[s]; data[b + 1] = data[s + 1]; data[b + 2] = data[s + 2];
      data[b + 3] = Math.round(data[s + 3] * g);
    } else {
      data[b + 3] = 0;
    }
  }
}

function clamp255(v: number): number {
  return v < 0 ? 0 : v > 255 ? 255 : Math.round(v);
}


// Redmean perceptual colour distance – https://www.compuphase.com/cmetric.htm
// Range: 0 to ≈ 585 225 (vs plain RGB Euclidean 0-195 075).
// Much better at distinguishing reds, greens, blues from similar-lightness neighbours.
function colorDistance2(r1, g1, b1, r2, g2, b2) {
  const rmean = (r1 + r2) >> 1;
  const dr = r1 - r2, dg = g1 - g2, db = b1 - b2;
  return (2 + (rmean >> 8)) * dr * dr + 4 * dg * dg + (2 + ((255 - rmean) >> 8)) * db * db;
}
