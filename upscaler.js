/**
 * Client-side Super-Resolution Upscaler (WebGL2 EASU + RCAS)
 * Implements AMD FSR 1.0 style Edge-Adaptive Spatial Upsampling (EASU)
 * followed by Robust Contrast-Adaptive Sharpening (RCAS), with a CPU
 * sharpening fallback when WebGL2 is unavailable.
 */
(() => {
  "use strict";

  const VERT_SRC = `#version 300 es
    in vec2 aPos;
    out vec2 vUv;
    void main() {
      vUv = aPos * 0.5 + 0.5;
      gl_Position = vec4(aPos, 0.0, 1.0);
    }
  `;

  // Pass 1: Edge-Adaptive Spatial Upsampling (12-tap directional Lanczos-2)
  const EASU_FRAG = `#version 300 es
    precision highp float;
    uniform sampler2D uTex;
    uniform vec2 uSrcSize;
    uniform vec2 uDstSize;
    in vec2 vUv;
    out vec4 fragColor;

    float luma(vec3 c) {
      return dot(c, vec3(0.299, 0.587, 0.114));
    }

    vec3 fetchTexel(vec2 coord) {
      vec2 clamped = clamp(coord, vec2(0.0), uSrcSize - vec2(1.0));
      return texture(uTex, (clamped + 0.5) / uSrcSize).rgb;
    }

    void accumTap(
      inout vec3 col, inout float wSum,
      vec2 off, vec2 dir, vec2 scale, float lob, float clp, vec3 tapColor
    ) {
      vec2 rot = vec2(
        off.x * dir.x + off.y * dir.y,
        off.x * (-dir.y) + off.y * dir.x
      );
      rot *= scale;
      float d2 = min(dot(rot, rot), clp);
      float wB = 0.4 * d2 - 1.0;
      float wA = lob * d2 - 1.0;
      wB *= wB;
      wA *= wA;
      wB = (25.0 / 16.0) * wB - (25.0 / 16.0 - 1.0);
      float w = wB * wA;
      col += tapColor * w;
      wSum += w;
    }

    void main() {
      vec2 pp = vUv * uDstSize * (uSrcSize / uDstSize) - 0.5;
      vec2 fp = floor(pp);
      vec2 frac = pp - fp;

      // 12-tap cross + inner corners neighborhood:
      //     b  c
      //  e  f  g  h
      //  i  j  k  l
      //     n  o
      vec3 b = fetchTexel(fp + vec2( 0.0, -1.0));
      vec3 c = fetchTexel(fp + vec2( 1.0, -1.0));
      vec3 e = fetchTexel(fp + vec2(-1.0,  0.0));
      vec3 f = fetchTexel(fp + vec2( 0.0,  0.0));
      vec3 g = fetchTexel(fp + vec2( 1.0,  0.0));
      vec3 h = fetchTexel(fp + vec2( 2.0,  0.0));
      vec3 i = fetchTexel(fp + vec2(-1.0,  1.0));
      vec3 j = fetchTexel(fp + vec2( 0.0,  1.0));
      vec3 k = fetchTexel(fp + vec2( 1.0,  1.0));
      vec3 l = fetchTexel(fp + vec2( 2.0,  1.0));
      vec3 n = fetchTexel(fp + vec2( 0.0,  2.0));
      vec3 o = fetchTexel(fp + vec2( 1.0,  2.0));

      float lb = luma(b), lc = luma(c);
      float le = luma(e), lf = luma(f), lg = luma(g), lh = luma(h);
      float li = luma(i), lj = luma(j), lk = luma(k), ll = luma(l);
      float ln = luma(n), lo = luma(o);

      // Estimate local edge direction and anisotropy across the 4 inner quadrants
      vec2 dir = vec2(0.0);
      float len = 0.0;

      vec4 w = vec4(
        (1.0 - frac.x) * (1.0 - frac.y),
        frac.x * (1.0 - frac.y),
        (1.0 - frac.x) * frac.y,
        frac.x * frac.y
      );

      // Quadrant gradients
      float dx0 = lg - le, dy0 = lj - lb;
      float dx1 = lh - lf, dy1 = lk - lc;
      float dx2 = lk - li, dy2 = ln - lf;
      float dx3 = ll - lj, dy3 = lo - lg;

      vec2 d0 = vec2(dx0, dy0);
      vec2 d1 = vec2(dx1, dy1);
      vec2 d2 = vec2(dx2, dy2);
      vec2 d3 = vec2(dx3, dy3);

      float e0 = clamp(abs(lg - lf) + abs(lf - le), 0.0, 1.0);
      float e1 = clamp(abs(lh - lg) + abs(lg - lf), 0.0, 1.0);
      float e2 = clamp(abs(lk - lj) + abs(lj - li), 0.0, 1.0);
      float e3 = clamp(abs(ll - lk) + abs(lk - lj), 0.0, 1.0);

      dir = d0 * w.x + d1 * w.y + d2 * w.z + d3 * w.w;
      float dirSq = dot(dir, dir);
      bool hasEdge = dirSq > 1e-5;
      dir = hasEdge ? normalize(dir) : vec2(1.0, 0.0);

      float edgeStrength = (e0 * w.x + e1 * w.y + e2 * w.z + e3 * w.w);
      len = clamp(edgeStrength * 2.0, 0.0, 1.0);
      len *= len;

      // Stretch filter kernel along the edge and compress perpendicular to it
      float stretch = (1.0 / max(abs(dir.x), abs(dir.y)));
      vec2 scale = vec2(
        1.0 + (stretch - 1.0) * len,
        1.0 - 0.5 * len
      );
      float lob = 0.5 + ((1.0 / 4.0 - 0.04) - 0.5) * len;
      float clp = 1.0 / lob;

      vec3 col = vec3(0.0);
      float wSum = 0.0;
      accumTap(col, wSum, vec2( 0.0, -1.0) - frac, dir, scale, lob, clp, b);
      accumTap(col, wSum, vec2( 1.0, -1.0) - frac, dir, scale, lob, clp, c);
      accumTap(col, wSum, vec2(-1.0,  0.0) - frac, dir, scale, lob, clp, e);
      accumTap(col, wSum, vec2( 0.0,  0.0) - frac, dir, scale, lob, clp, f);
      accumTap(col, wSum, vec2( 1.0,  0.0) - frac, dir, scale, lob, clp, g);
      accumTap(col, wSum, vec2( 2.0,  0.0) - frac, dir, scale, lob, clp, h);
      accumTap(col, wSum, vec2(-1.0,  1.0) - frac, dir, scale, lob, clp, i);
      accumTap(col, wSum, vec2( 0.0,  1.0) - frac, dir, scale, lob, clp, j);
      accumTap(col, wSum, vec2( 1.0,  1.0) - frac, dir, scale, lob, clp, k);
      accumTap(col, wSum, vec2( 2.0,  1.0) - frac, dir, scale, lob, clp, l);
      accumTap(col, wSum, vec2( 0.0,  2.0) - frac, dir, scale, lob, clp, n);
      accumTap(col, wSum, vec2( 1.0,  2.0) - frac, dir, scale, lob, clp, o);

      vec3 min4 = min(min(f, g), min(j, k));
      vec3 max4 = max(max(f, g), max(j, k));
      vec3 outCol = clamp(col / max(wSum, 1e-5), min4, max4);
      fragColor = vec4(outCol, 1.0);
    }
  `;

  // Pass 2: Robust Contrast-Adaptive Sharpening (RCAS, halo-free detail recovery)
  const RCAS_FRAG = `#version 300 es
    precision highp float;
    uniform sampler2D uTex;
    uniform vec2 uSize;
    uniform float uSharpness;
    in vec2 vUv;
    out vec4 fragColor;

    void main() {
      vec2 px = 1.0 / uSize;
      vec3 m = texture(uTex, vUv).rgb;
      vec3 n = texture(uTex, vUv + vec2( 0.0, -px.y)).rgb;
      vec3 s = texture(uTex, vUv + vec2( 0.0,  px.y)).rgb;
      vec3 w = texture(uTex, vUv + vec2(-px.x,  0.0)).rgb;
      vec3 e = texture(uTex, vUv + vec2( px.x,  0.0)).rgb;

      vec3 mn = min(min(n, s), min(w, e));
      vec3 mx = max(max(n, s), max(w, e));

      // Compute safe per-channel headroom so sharpening avoids clipping/haloing
      vec3 hitMin = min(mn, m) / max(4.0 * mx, vec3(1e-4));
      vec3 hitMax = (1.0 - max(mx, m)) / max(4.0 * mn - 4.0, vec3(-1e-4));
      vec3 lobeRGB = max(-hitMin, hitMax);
      float lobe = max(-0.1875, min(0.0, max(lobeRGB.r, max(lobeRGB.g, lobeRGB.b))));
      lobe *= uSharpness;

      vec3 outCol = (m + lobe * (n + s + w + e)) / (1.0 + 4.0 * lobe);
      fragColor = vec4(clamp(outCol, 0.0, 1.0), 1.0);
    }
  `;

  function compileShader(gl, type, src) {
    const sh = gl.createShader(type);
    gl.shaderSource(sh, src);
    gl.compileShader(sh);
    if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
      const msg = gl.getShaderInfoLog(sh);
      gl.deleteShader(sh);
      throw new Error(msg || "Shader compile failed");
    }
    return sh;
  }

  function createProgram(gl, vsSrc, fsSrc) {
    const vs = compileShader(gl, gl.VERTEX_SHADER, vsSrc);
    const fs = compileShader(gl, gl.FRAGMENT_SHADER, fsSrc);
    const prog = gl.createProgram();
    gl.attachShader(prog, vs);
    gl.attachShader(prog, fs);
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
      throw new Error(gl.getProgramInfoLog(prog) || "Program link failed");
    }
    return prog;
  }

  function runWebGLSuperRes(img, targetW, targetH, sharpness = 0.85) {
    const canvas = document.createElement("canvas");
    canvas.width = targetW;
    canvas.height = targetH;
    const gl = canvas.getContext("webgl2", {
      alpha: false,
      antialias: false,
      preserveDrawingBuffer: true,
    });
    if (!gl) return null;

    const maxTex = gl.getParameter(gl.MAX_TEXTURE_SIZE) || 4096;
    if (targetW > maxTex || targetH > maxTex) {
      return null;
    }

    const quad = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, quad);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);

    const easuProg = createProgram(gl, VERT_SRC, EASU_FRAG);

    // Upload source texture (preserve top-to-bottom orientation on final readback)
    const srcTex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, srcTex);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img);

    // Intermediate FBO texture for EASU output
    const midTex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, midTex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, targetW, targetH, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);

    const fbo = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, midTex, 0);

    if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) {
      return null;
    }

    // Pass 1: EASU -> FBO
    gl.viewport(0, 0, targetW, targetH);
    gl.useProgram(easuProg);
    const loc1 = gl.getAttribLocation(easuProg, "aPos");
    gl.enableVertexAttribArray(loc1);
    gl.vertexAttribPointer(loc1, 2, gl.FLOAT, false, 0, 0);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, srcTex);
    gl.uniform1i(gl.getUniformLocation(easuProg, "uTex"), 0);
    gl.uniform2f(gl.getUniformLocation(easuProg, "uSrcSize"), img.naturalWidth, img.naturalHeight);
    gl.uniform2f(gl.getUniformLocation(easuProg, "uDstSize"), targetW, targetH);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

    // Pass 2: RCAS -> Screen canvas (flip Y once when drawing to default framebuffer)
    const rcasVert = `#version 300 es
      in vec2 aPos;
      out vec2 vUv;
      void main() {
        vUv = vec2(aPos.x * 0.5 + 0.5, 0.5 - aPos.y * 0.5);
        gl_Position = vec4(aPos, 0.0, 1.0);
      }
    `;
    const rcasFlipProg = createProgram(gl, rcasVert, RCAS_FRAG);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, targetW, targetH);
    gl.useProgram(rcasFlipProg);
    const loc2 = gl.getAttribLocation(rcasFlipProg, "aPos");
    gl.enableVertexAttribArray(loc2);
    gl.vertexAttribPointer(loc2, 2, gl.FLOAT, false, 0, 0);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, midTex);
    gl.uniform1i(gl.getUniformLocation(rcasFlipProg, "uTex"), 0);
    gl.uniform2f(gl.getUniformLocation(rcasFlipProg, "uSize"), targetW, targetH);
    gl.uniform1f(gl.getUniformLocation(rcasFlipProg, "uSharpness"), sharpness);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

    // Cleanup GPU resources after canvas is ready for toBlob
    gl.deleteFramebuffer(fbo);
    gl.deleteTexture(srcTex);
    gl.deleteTexture(midTex);
    gl.deleteProgram(easuProg);
    gl.deleteProgram(rcasFlipProg);
    gl.deleteBuffer(quad);

    return canvas;
  }

  function runCpuSharpenedFallback(img, targetW, targetH, amount = 0.72) {
    const canvas = document.createElement("canvas");
    canvas.width = targetW;
    canvas.height = targetH;
    const ctx = canvas.getContext("2d");
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(img, 0, 0, targetW, targetH);

    // Fast 5-tap unsharp mask pass on typed array
    const imgData = ctx.getImageData(0, 0, targetW, targetH);
    const src = new Uint8ClampedArray(imgData.data);
    const dst = imgData.data;
    const stride = targetW * 4;

    for (let y = 1; y < targetH - 1; y++) {
      let idx = y * stride + 4;
      for (let x = 1; x < targetW - 1; x++) {
        for (let c = 0; c < 3; c++) {
          const center = src[idx + c];
          const avg = (
            src[idx - 4 + c] +
            src[idx + 4 + c] +
            src[idx - stride + c] +
            src[idx + stride + c]
          ) * 0.25;
          const diff = center - avg;
          // Suppress tiny noise, boost real edges
          const boost = Math.abs(diff) > 3 ? diff * amount : 0;
          dst[idx + c] = center + boost;
        }
        idx += 4;
      }
    }
    ctx.putImageData(imgData, 0, 0);
    return canvas;
  }

  window.upscaleImageSuperRes = async function upscaleImageSuperRes(img, scale) {
    const targetW = img.naturalWidth * scale;
    const targetH = img.naturalHeight * scale;

    // Cap giant browser output at 7680px on longest side to keep mobile/desktop browsers responsive
    const maxDim = 7680;
    let outW = targetW;
    let outH = targetH;
    if (outW > maxDim || outH > maxDim) {
      const ratio = Math.min(maxDim / outW, maxDim / outH);
      outW = Math.round(outW * ratio);
      outH = Math.round(outH * ratio);
    }

    let canvas = null;
    let engineLabel = "EASU+RCAS Super-Res";
    try {
      canvas = runWebGLSuperRes(img, outW, outH, 0.92);
    } catch (err) {
      console.warn("WebGL2 upscaler fallback:", err);
      canvas = null;
    }

    if (!canvas) {
      canvas = runCpuSharpenedFallback(img, outW, outH, 0.78);
      engineLabel = "Sharp Resample";
    }

    const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/png"));
    return { blob, width: outW, height: outH, label: engineLabel };
  };
})();
