/* =========================================================================
   TV Girl — ASCII engine.

   A genuine image -> character conversion. The real artwork is drawn into an
   offscreen canvas, read back with getImageData, and every character cell
   averages the pixels underneath it. That average gives the cell two things:

     * its COLOUR  -> the fill colour of the glyph (pink stays pink, blue
                      stays blue, the record label stays deep red)
     * its VALUES   -> how dense a glyph to use, so bright areas get heavy
                      characters and shadows fall away to sparse ones and
                      eventually to empty space.

   The result is the original picture expressed as individual characters, not
   a new picture made of text.
   ========================================================================= */
(function (global) {
  'use strict';

  /* Density ramp, densest first. Index 0 inks the most pixels, the last
     entry is a blank so dark cells simply disappear. */
  var RAMP = "$@B%8&WM#*oahkbdpqwmZO0QLCJUYXzcvunxrjft/\\|()1{}[]?-_+~<>i!lI;:,\"^`'. ";
  var RAMP_MAX = RAMP.length - 1;

  var COLS_TARGET = 190;   /* character columns across the viewport */
  var ROW_RATIO = 1.28;    /* cell height / cell width */
  var SS = 2;              /* supersampling per cell when reading pixels */
  var MAX_DPR = 2;
  var SPIN_SPEED = 0.62;   /* radians/second while the record is playing */

  /* ---- tone mapping ----------------------------------------------------- */

  var BLACK = 0.05;        /* input black point  */
  var WHITE = 0.74;        /* input white point  */
  var GAMMA = 0.82;        /* midtone curve      */
  var VB = 0.60;           /* value boost gamma, applied at constant hue */
  var MIX = 0.55;          /* how far glyph density leans on boosted value */

  var BG_MIN = 0.03;       /* darkest luminance still given a character */
  var FLOOR = 46;          /* darkest value a colourful cell may reach */
  /* the near-black of the background carries a faint warm-red cast, so the
     empty parts of the frame still read as characters rather than as holes */
  var BG_R = 34, BG_G = 16, BG_B = 26;
  var BG_GREY = 8;

  var LUT = new Uint8Array(256);
  (function () {
    var span = WHITE - BLACK;
    for (var v = 0; v < 256; v++) {
      var t = (v / 255 - BLACK) / span;
      if (t < 0) t = 0; else if (t > 1) t = 1;
      LUT[v] = Math.round(255 * Math.pow(t, GAMMA));
    }
  })();

  /* value of a colour's strongest channel, lifted back up to compensate for
     the ink a glyph cell loses to its own gaps */
  var VB_LUT = new Float32Array(256);
  (function () {
    for (var v = 0; v < 256; v++) VB_LUT[v] = 255 * Math.pow(v / 255, VB);
  })();

  /* ---- fill-style cache ------------------------------------------------- */

  var styles = Object.create(null);
  function styleFor(r, g, b) {
    if (r < 0) r = 0; else if (r > 255) r = 255;
    if (g < 0) g = 0; else if (g > 255) g = 255;
    if (b < 0) b = 0; else if (b > 255) b = 255;
    var qr = r >> 4, qg = g >> 4, qb = b >> 4;
    var key = (qr << 8) | (qg << 4) | qb;
    var s = styles[key];
    if (s === undefined) {
      s = 'rgb(' + (qr * 17) + ',' + (qg * 17) + ',' + (qb * 17) + ')';
      styles[key] = s;
    }
    return s;
  }

  /* ======================================================================= */

  function Ascii(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.angle = 0;
    this.lastPlaybackTime = null;
    this.dpr = Math.min(global.devicePixelRatio || 1, MAX_DPR);

    this.sampler = document.createElement('canvas');
    this.sctx = this.sampler.getContext('2d', { willReadFrequently: true });

    this.resize();

    var self = this;
    global.TVG_SCENE.load(function () { if (self.onready) self.onready(); });
  }

  /* ---- geometry --------------------------------------------------------- */

  Ascii.prototype.resize = function () {
    var S = global.TVG_SCENE;
    var canvas = this.canvas;
    var dpr = this.dpr = Math.min(global.devicePixelRatio || 1, MAX_DPR);

    var cssW = canvas.clientWidth || global.innerWidth;
    var cssH = canvas.clientHeight || global.innerHeight;
    var W = Math.round(cssW * dpr);
    var H = Math.round(cssH * dpr);
    canvas.width = W;
    canvas.height = H;

    var cellW = Math.max(6, Math.round((cssW / COLS_TARGET) * dpr));
    var cellH = Math.max(9, Math.round(cellW * ROW_RATIO));
    var cols = Math.ceil(W / cellW);
    var rows = Math.ceil(H / cellH);

    this.W = W; this.H = H;
    this.cellW = cellW; this.cellH = cellH;
    this.cols = cols; this.rows = rows;

    /* a monospace glyph that fills most of the cell but keeps a gap, so
       neighbouring characters never touch */
    this.font = 'bold ' + Math.round(cellW / 0.70) + 'px "Courier New", Courier, monospace';

    var f = S.fit(W, H);
    this.fit = f;

    /* the sampler holds one block of SS x SS pixels per character cell */
    var sw = (this.sw = cols * SS);
    var sh = (this.sh = rows * SS);
    this.sampler.width = sw;
    this.sampler.height = sh;
    this.sctx.imageSmoothingEnabled = true;

    /* authoring space -> sampler pixels */
    this.tf = {
      a: f.scale * SS / cellW, d: f.scale * SS / cellH,
      e: f.ox * SS / cellW, f: f.oy * SS / cellH
    };

    this.buildCells();
  };

  /* per-cell fixed noise, so texture doesn't crawl between frames */
  Ascii.prototype.buildCells = function () {
    var n = this.cols * this.rows;
    var jit = new Int8Array(n);
    for (var i = 0; i < n; i++) {
      var r = Math.random();
      jit[i] = r < 0.24 ? -1 : (r < 0.76 ? 0 : 1);
    }
    this.jit = jit;
  };

  /* ---- the frame -------------------------------------------------------- */

  Ascii.prototype.render = function (dt, playing, playbackTime, duration, seeking) {
    var S = global.TVG_SCENE;
    if (!S.isReady()) return;

    if (seeking && typeof playbackTime === 'number' && isFinite(playbackTime)) {
      this.angle = playbackTime * SPIN_SPEED;
      this.lastPlaybackTime = playbackTime;
    } else if (typeof playbackTime === 'number' && isFinite(playbackTime)) {
      if (this.lastPlaybackTime === null) {
        if (playing) this.angle += playbackTime * SPIN_SPEED;
      } else {
        var playbackDelta = playbackTime - this.lastPlaybackTime;
        if (playbackDelta < 0 && duration > 0) {
          playbackDelta += duration;
        }
        if (playing && playbackDelta > 0) {
          this.angle += playbackDelta * SPIN_SPEED;
        }
      }
      this.lastPlaybackTime = playbackTime;
    } else if (playing) {
      this.angle += dt * SPIN_SPEED;
    }

    var sctx = this.sctx, sw = this.sw, sh = this.sh, tf = this.tf;

    /* 1. draw the real artwork into the sampler */
    sctx.setTransform(1, 0, 0, 1, 0, 0);
    sctx.clearRect(0, 0, sw, sh);
    sctx.setTransform(tf.a, 0, 0, tf.d, tf.e, tf.f);
    S.draw(sctx, this.angle);

    /* 2. read the pixels back */
    var data = sctx.getImageData(0, 0, sw, sh).data;

    /* 3. turn every cell into a character */
    var ctx = this.ctx;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, this.W, this.H);
    ctx.font = this.font;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    var cols = this.cols, rows = this.rows;
    var cellW = this.cellW, cellH = this.cellH;
    var jit = this.jit;
    var couple = S.COUPLE;
    var coupleRight = couple.x + 736 * couple.scale;
    var coupleBottom = couple.y + 796 * couple.scale;
    var i, j, r, c;

    for (r = 0; r < rows; r++) {
      var y = r * cellH + cellH * 0.5;
      var sourceY = (r * SS + SS * 0.5 - tf.f) / tf.d;
      var inCoupleRow = sourceY >= couple.y && sourceY <= coupleBottom;

      var base = r * cols;
      var sy = r * SS * sw;

      for (c = 0; c < cols; c++) {
        var sourceX = (c * SS + SS * 0.5 - tf.e) / tf.a;
        var onCouple = inCoupleRow && sourceX >= couple.x && sourceX <= coupleRight;
        /* average the SS x SS block of source pixels for this cell */
        var sr = 0, sg = 0, sb = 0;
        for (j = 0; j < SS; j++) {
          var p = (sy + j * sw + c * SS) * 4;
          for (i = 0; i < SS; i++) {
            sr += data[p]; sg += data[p + 1]; sb += data[p + 2];
            p += 4;
          }
        }
        var inv = 1 / (SS * SS);
        var R = LUT[(sr * inv) | 0];
        var G = LUT[(sg * inv) | 0];
        var B = LUT[(sb * inv) | 0];

        /* hue-preserving brighten: lift the strongest channel back up so the
           glyph reads at the value the pixels actually had (a glyph only inks
           part of its cell, so it always looks darker than the source) */
        var m = R > G ? (R > B ? R : B) : (G > B ? G : B);
        var boosted = VB_LUT[m];
        var k = boosted / (m || 1);
        var rr = R * k, gg = G * k, bb = B * k;

        /* no cell is allowed to disappear: dark colourful cells keep their
           hue, genuinely black cells settle on a faint grey so the whole
           frame — background included — is built from characters */
        var mx = rr > gg ? (rr > bb ? rr : bb) : (gg > bb ? gg : bb);
        var mn = rr < gg ? (rr < bb ? rr : bb) : (gg < bb ? gg : bb);
        if (mx < FLOOR) {
          var hs = FLOOR / (mx || 1);
          var sat = mx > 0 ? (mx - mn) / mx : 0;
          var grey = BG_GREY, greyB = BG_GREY + 6;
          rr = rr * hs * sat + grey * (1 - sat);
          gg = gg * hs * sat + grey * (1 - sat);
          bb = bb * hs * sat + greyB * (1 - sat);
        }

        /* glyph density follows perceived luminance, blended with the boosted
           value so saturated colour is not under-rated */
        var L = (0.2126 * R + 0.7152 * G + 0.0722 * B) * (1 / 255);
        var vv = (boosted > 255 ? 255 : boosted) * (1 / 255);
        var Lv = L + MIX * (vv - L);

        var ci = base + c;
        var flicker = playing && onCouple && L > 0.08
          ? ((Math.random() * 13) | 0) - 6 : 0;
        var idx = Math.round((1 - (BG_MIN + Lv * (1 - BG_MIN))) * RAMP_MAX) + jit[ci] + flicker;
        if (idx < 0) idx = 0; else if (idx > RAMP_MAX) idx = RAMP_MAX;
        var ch = RAMP[idx];
        if (ch === ' ') continue;

        ctx.fillStyle = styleFor(rr, gg, bb);
        ctx.fillText(ch, c * cellW + cellW * 0.5, y);
      }
    }
  };

  /* ---- hit testing ------------------------------------------------------ */

  Ascii.prototype.vinylHit = function (x, y) {
    var f = this.fit, V = global.TVG_SCENE.VINYL;
    var dx = x - (V.x * f.scale + f.ox);
    var dy = y - (V.y * f.scale + f.oy);
    var rad = V.discR * f.scale;
    return dx * dx + dy * dy <= rad * rad;
  };

  global.TVG_ASCII = { Ascii: Ascii, SPIN_SPEED: SPIN_SPEED };
})(window);
