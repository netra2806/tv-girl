/* =========================================================================
   TV Girl — interaction.

   The artwork is the player: clicking the record toggles playback, and the
   record spins while the music runs. ASCII glyphs flicker in place while it
   plays.
   ========================================================================= */
(function () {
  'use strict';

  var canvas = document.getElementById('stage');
  var button = document.getElementById('toggle');
  var audio = document.getElementById('track');
  var audioError = document.getElementById('audio-error');
  var seek = document.getElementById('seek');
  var elapsedTime = document.getElementById('elapsed-time');
  var durationTime = document.getElementById('duration-time');

  var ascii = new window.TVG_ASCII.Ascii(canvas);
  var last = 0;
  var seeking = false;

  function formatTime(seconds) {
    if (!isFinite(seconds) || seconds < 0) return '0:00';
    var minutes = Math.floor(seconds / 60);
    var remainder = Math.floor(seconds % 60);
    return minutes + ':' + (remainder < 10 ? '0' : '') + remainder;
  }

  function updateTimeline() {
    var duration = audio.duration;
    var hasDuration = isFinite(duration) && duration > 0;
    var currentTime = seeking ? Number(seek.value) : audio.currentTime;

    seek.disabled = !hasDuration;
    seek.max = hasDuration ? String(duration) : '0';
    if (!seeking) {
      seek.value = hasDuration ? String(Math.min(audio.currentTime, duration)) : '0';
    }

    elapsedTime.textContent = formatTime(currentTime);
    durationTime.textContent = formatTime(duration);
    seek.setAttribute('aria-valuetext', formatTime(currentTime) + ' of ' + formatTime(duration));
  }

  /* ---- the loop --------------------------------------------------------- */

  function frame(now) {
    var t = now / 1000;
    var dt = last ? t - last : 0;
    last = t;
    if (dt > 0.1) dt = 0.1;
    ascii.render(dt, !audio.paused && !audio.ended, audio.currentTime, audio.duration, audio.seeking || seeking);
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);

  /* ---- playback --------------------------------------------------------- */

  function syncButton() {
    var playing = !audio.paused;
    button.classList.toggle('is-playing', playing);
    button.setAttribute('aria-pressed', playing ? 'true' : 'false');
    button.setAttribute('aria-label', playing ? 'Pause' : 'Play');
  }

  function toggle() {
    if (audio.paused) {
      var p = audio.play();
      if (p && typeof p.catch === 'function') {
        p.catch(function () {
          syncButton();
          audioError.textContent = 'Audio could not be played.';
          audioError.hidden = false;
        });
      }
    } else {
      audio.pause();
    }
  }

  audio.addEventListener('error', function () {
    audioError.textContent = 'Audio could not be loaded.';
    audioError.hidden = false;
    updateTimeline();
  });
  audio.addEventListener('playing', function () {
    audioError.hidden = true;
    syncButton();
  });
  audio.addEventListener('play', syncButton);
  audio.addEventListener('pause', syncButton);
  audio.addEventListener('ended', syncButton);
  audio.addEventListener('loadedmetadata', updateTimeline);
  audio.addEventListener('durationchange', updateTimeline);
  audio.addEventListener('timeupdate', updateTimeline);
  audio.addEventListener('seeked', updateTimeline);

  seek.addEventListener('input', function () {
    if (seek.disabled) return;
    seeking = true;
    audio.currentTime = Number(seek.value);
    updateTimeline();
  });
  seek.addEventListener('change', function () {
    if (!seek.disabled) audio.currentTime = Number(seek.value);
    seeking = false;
    updateTimeline();
  });
  seek.addEventListener('blur', function () {
    seeking = false;
    updateTimeline();
  });

  button.addEventListener('click', toggle);
  syncButton();
  updateTimeline();

  /* ---- hit testing ------------------------------------------------------ */

  function toDevice(event) {
    var rect = canvas.getBoundingClientRect();
    return {
      x: (event.clientX - rect.left) * ascii.dpr,
      y: (event.clientY - rect.top) * ascii.dpr
    };
  }

  function overVinyl(event) {
    var p = toDevice(event);
    return ascii.vinylHit(p.x, p.y);
  }

  canvas.addEventListener('pointerdown', function (event) {
    if (overVinyl(event)) {
      event.preventDefault();
      toggle();
    }
  });

  canvas.addEventListener('pointermove', function (event) {
    canvas.classList.toggle('is-over-vinyl', overVinyl(event));
  });

  /* ---- responsive ------------------------------------------------------- */

  var pending = 0;
  function scheduleResize() {
    if (pending) return;
    pending = requestAnimationFrame(function () {
      pending = 0;
      last = 0;
      ascii.resize();
    });
  }

  window.addEventListener('resize', scheduleResize);
  window.addEventListener('orientationchange', scheduleResize);
})();
