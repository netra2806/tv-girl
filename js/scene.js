/* =========================================================================
   TV Girl — scene.

   Composites the two pieces of real artwork (the couple photograph and the
   vinyl sticker) into one 1600x900 "authoring" picture that matches the
   reference composition: the record sits to the left, the couple overlaps it
   on the right.

   Nothing here is redrawn or invented — it is the user's own artwork, placed
   and scaled. The ASCII engine samples this scene pixel by pixel.
   ========================================================================= */
(function (global) {
  'use strict';

  var PI2 = Math.PI * 2;

  /* the fixed authoring canvas every device is fitted to */
  var VW = 1600;
  var VH = 900;

  /* the vinyl sticker. srcCX/srcCY is the centre of the disc inside the
     source image, srcClip the radius the disc should be clipped to. */
  var VINYL = {
    x: 250,            /* disc centre in authoring space */
    y: 452,
    k: 1.50,           /* scale applied to the 736x736 source */
    srcCX: 367,
    srcCY: 366.5,
    srcDisc: 337,
    srcClip: 350,
    rot: -0.22         /* resting tilt */
  };
  VINYL.r = VINYL.srcClip * VINYL.k;
  VINYL.discR = VINYL.srcDisc * VINYL.k;

  /* the couple photograph (736x796), entering from the right */
  var COUPLE = { x: 700, y: -162, scale: 1.545 };

  var images = { couple: null, vinyl: null };
  var pending = 0;
  var listeners = [];

  function finish() {
    pending--;
    if (pending <= 0) {
      var ls = listeners;
      listeners = [];
      for (var i = 0; i < ls.length; i++) ls[i]();
    }
  }

  function load(cb) {
    if (images.couple && images.vinyl) { cb(); return; }
    if (cb) listeners.push(cb);
    if (pending) return;
    ['couple', 'vinyl'].forEach(function (name) {
      var img = new Image();
      pending++;
      img.onload = finish;
      img.onerror = finish;
      images[name] = img;
      img.src = global.TVG_ASSETS[name];
    });
  }

  /* "cover" fit of the 1600x900 authoring space into W x H device pixels */
  function fit(W, H) {
    var scale = Math.max(W / VW, H / VH);
    return {
      scale: scale,
      ox: (W - VW * scale) / 2,
      oy: (H - VH * scale) / 2
    };
  }

  function drawVinyl(ctx, angle) {
    var img = images.vinyl;
    if (!img || !img.naturalWidth) return;
    var s = VINYL.k;
    ctx.save();
    ctx.translate(VINYL.x, VINYL.y);
    ctx.rotate(VINYL.rot + angle);
    ctx.beginPath();
    ctx.arc(0, 0, VINYL.r, 0, PI2);
    ctx.clip();
    ctx.drawImage(
      img,
      -VINYL.srcCX * s, -VINYL.srcCY * s,
      img.naturalWidth * s, img.naturalHeight * s
    );
    ctx.restore();
  }

  function drawCouple(ctx) {
    var img = images.couple;
    if (!img || !img.naturalWidth) return;
    /* ADDITIVE: the photo's black background adds nothing, so the record
       stays visible underneath instead of being punched out. */
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.drawImage(
      img,
      COUPLE.x, COUPLE.y,
      img.naturalWidth * COUPLE.scale, img.naturalHeight * COUPLE.scale
    );
    ctx.restore();
  }

  function draw(ctx, angle) {
    drawVinyl(ctx, angle);
    drawCouple(ctx);
  }

  global.TVG_SCENE = {
    VW: VW, VH: VH,
    VINYL: VINYL, COUPLE: COUPLE,
    load: load,
    fit: fit,
    draw: draw,
    isReady: function () { return !!(images.couple && images.vinyl); }
  };
})(window);
