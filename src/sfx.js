(function (root) {
  "use strict";

  // HeliDesk sound effects (Increment 8). Everything is synthesized with the
  // Web Audio API from the live sim state, so there are no audio files:
  //   - rotor chop: looped brown-ish noise through a lowpass, amplitude
  //     modulated at the blade-pass rate (2 blades * rotor rev/s)
  //   - turbine whine: two slightly detuned oscillators tracking rotor RPM
  //   - airflow hiss: high-passed noise that rises with airspeed
  //   - cues: touchdown thud, engine-cut spool-down, engine relight
  // The tray's "Sound effects" item (default off) toggles the master gain.
  // The AudioContext is only created the first time the sound is enabled.

  function createSfx() {
    const CFG = root.HeliConfig || {};
    const OMEGA = CFG.OMEGA_HOVER || 40;
    let ctx = null;
    let master, noiseSrc, chopFilter, chopGain, whineGain, whine1, whine2, hissFilter, hissGain;
    let enabled = false;
    let level = 0; // smoothed master level 0..1 (fades on toggle / pause)
    let chopPhase = 0;
    let suspendTimer = null;

    const MIX = {
      master: 0.5,
      chop: 0.3, // blade-slap noise
      whine: 0.02, // turbine tone per oscillator
      hiss: 0.055, // airflow
      thud: 0.5, // touchdown
      engine: 0.07, // engine-cut / relight sweep
    };

    function makeNoise(context, seconds) {
      const len = Math.floor(context.sampleRate * seconds);
      const buf = context.createBuffer(1, len, context.sampleRate);
      const d = buf.getChannelData(0);
      let last = 0;
      for (let i = 0; i < len; i++) {
        const white = Math.random() * 2 - 1;
        last = (last + 0.04 * white) / 1.04; // low rumble
        d[i] = Math.max(-1, Math.min(1, last * 3.6));
      }
      return buf;
    }

    function gainNode(context, value) {
      const g = context.createGain();
      g.gain.value = value;
      return g;
    }

    // Build the graph once. Safe to call repeatedly.
    function ensure() {
      if (ctx) return true;
      const AC = root.AudioContext || root.webkitAudioContext;
      if (!AC) return false;
      try {
        ctx = new AC();
        master = gainNode(ctx, 0);
        master.connect(ctx.destination);

        // Rotor chop: noise -> lowpass -> chop gain -> master
        noiseSrc = ctx.createBufferSource();
        noiseSrc.buffer = makeNoise(ctx, 2.5);
        noiseSrc.loop = true;
        chopFilter = ctx.createBiquadFilter();
        chopFilter.type = "lowpass";
        chopFilter.frequency.value = 200;
        chopFilter.Q.value = 0.7;
        chopGain = gainNode(ctx, 0);
        noiseSrc.connect(chopFilter);
        chopFilter.connect(chopGain);
        chopGain.connect(master);

        // Airflow hiss: the same noise through a high-pass.
        hissFilter = ctx.createBiquadFilter();
        hissFilter.type = "highpass";
        hissFilter.frequency.value = 700;
        hissGain = gainNode(ctx, 0);
        noiseSrc.connect(hissFilter);
        hissFilter.connect(hissGain);
        hissGain.connect(master);

        // Turbine whine: two detuned oscillators, gently low-passed.
        whineGain = gainNode(ctx, 0);
        const tone = ctx.createBiquadFilter();
        tone.type = "lowpass";
        tone.frequency.value = 2600;
        tone.connect(whineGain);
        whineGain.connect(master);
        whine1 = ctx.createOscillator();
        whine1.type = "sawtooth";
        whine1.frequency.value = 150;
        whine1.connect(tone);
        whine2 = ctx.createOscillator();
        whine2.type = "triangle";
        whine2.frequency.value = 225;
        whine2.connect(tone);
        noiseSrc.start();
        whine1.start();
        whine2.start();
        return true;
      } catch (err) {
        ctx = null;
        console.warn("[sfx] audio unavailable: " + (err && err.message ? err.message : String(err)));
        return false;
      }
    }

    function setEnabled(on) {
      enabled = !!on;
      if (enabled) {
        if (!ensure()) return false;
        if (suspendTimer) {
          clearTimeout(suspendTimer);
          suspendTimer = null;
        }
        if (ctx.state === "suspended" && ctx.resume) ctx.resume().catch(() => {});
      } else if (ctx) {
        // Let the master fade out, then park the audio thread.
        if (suspendTimer) clearTimeout(suspendTimer);
        suspendTimer = setTimeout(() => {
          suspendTimer = null;
          if (!enabled && ctx && ctx.state === "running" && ctx.suspend) ctx.suspend().catch(() => {});
        }, 450);
      }
      return true;
    }

    function setParam(param, value, tau) {
      if (!ctx) return;
      const v = Number.isFinite(value) ? value : 0;
      if (param.setTargetAtTime) param.setTargetAtTime(v, ctx.currentTime, tau || 0.04);
      else param.value = v;
    }

    // Per-frame update with the interpolated view state (never writes sim state).
    // st: { omega, vx, vy, u, grounded, engineOut, paused, dt }
    function update(st) {
      if (!ctx) return;
      const dt = st.dt || 0;
      const target = enabled && !st.paused ? 1 : 0;
      level += (target - level) * (1 - Math.exp(-dt / 0.1));
      master.gain.value = level * MIX.master;
      if (level < 0.001 && !enabled) return;

      const omega = Math.max(0, st.omega || 0);
      const r = Math.min(1.15, omega / OMEGA);
      // Blade-pass phase: two blades pass per revolution.
      chopPhase = (chopPhase + 2 * omega * dt) % (Math.PI * 2);
      const pulse = 0.5 + 0.5 * Math.sin(chopPhase);
      const chopLevel = Math.pow(Math.min(1, r), 1.6) * (0.22 + 0.78 * pulse * pulse);
      setParam(chopGain.gain, MIX.chop * chopLevel, 0.02);
      setParam(chopFilter.frequency, 110 + 260 * Math.min(1, r), 0.06);

      // Turbine: tracks rotor RPM; almost silent when the engine is out.
      const f = 150 + 23 * omega;
      setParam(whine1.frequency, f, 0.04);
      setParam(whine2.frequency, f * 1.5 + 2.5, 0.04);
      const turbine = st.engineOut ? 0.08 : 1;
      setParam(whineGain.gain, MIX.whine * Math.pow(Math.min(1.1, r), 1.3) * turbine, 0.05);

      // Airflow rises with airspeed while airborne.
      const speed = Math.hypot(st.vx || 0, st.vy || 0);
      const air = st.grounded ? 0 : Math.min(1, speed / 8);
      setParam(hissGain.gain, MIX.hiss * (0.15 * Math.min(1, r) + air) * (0.35 + 0.65 * Math.min(1, r)), 0.08);
    }

    // Short filtered noise burst through the master bus.
    function burst(freq, q, peak, attack, decay) {
      if (!ctx || !enabled) return;
      const now = ctx.currentTime;
      const src = ctx.createBufferSource();
      src.buffer = makeNoise(ctx, Math.max(0.15, attack + decay + 0.05));
      const flt = ctx.createBiquadFilter();
      flt.type = "lowpass";
      flt.frequency.value = freq;
      flt.Q.value = q;
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, now);
      g.gain.exponentialRampToValueAtTime(peak, now + attack);
      g.gain.exponentialRampToValueAtTime(0.0001, now + attack + decay);
      src.connect(flt);
      flt.connect(g);
      g.connect(master);
      src.start(now);
      src.stop(now + attack + decay + 0.05);
    }

    // Low sine thump with a falling pitch.
    function thump(f0, f1, dur, peak) {
      if (!ctx || !enabled) return;
      const now = ctx.currentTime;
      const osc = ctx.createOscillator();
      osc.type = "sine";
      osc.frequency.setValueAtTime(f0, now);
      osc.frequency.exponentialRampToValueAtTime(f1, now + dur);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, now);
      g.gain.exponentialRampToValueAtTime(peak, now + 0.012);
      g.gain.exponentialRampToValueAtTime(0.0001, now + dur);
      osc.connect(g);
      g.connect(master);
      osc.start(now);
      osc.stop(now + dur + 0.05);
    }

    // Pitch sweep for the engine cutting out and relighting.
    function sweep(f0, f1, dur, peak) {
      if (!ctx || !enabled) return;
      const now = ctx.currentTime;
      const osc = ctx.createOscillator();
      osc.type = "sawtooth";
      osc.frequency.setValueAtTime(f0, now);
      osc.frequency.exponentialRampToValueAtTime(f1, now + dur);
      const flt = ctx.createBiquadFilter();
      flt.type = "lowpass";
      flt.frequency.value = 1400;
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, now);
      g.gain.exponentialRampToValueAtTime(peak, now + 0.03);
      g.gain.exponentialRampToValueAtTime(0.0001, now + dur);
      osc.connect(flt);
      flt.connect(g);
      g.connect(master);
      osc.start(now);
      osc.stop(now + dur + 0.05);
    }

    // Soft landing: thud scaled by the sink rate at touchdown.
    function touchdown(sink) {
      if (!ctx || !enabled) return;
      const k = Math.max(0.25, Math.min(1, (sink || 0) / 1.2));
      thump(120 + 30 * k, 42, 0.24, MIX.thud * k);
      burst(420, 0.8, 0.22 * k, 0.008, 0.14);
    }

    // Engine failure: the turbine spins down with a falling whine and a clunk.
    function engineCut() {
      if (!ctx || !enabled) return;
      sweep(920, 110, 0.75, MIX.engine);
      thump(95, 38, 0.22, 0.3);
      burst(260, 1.2, 0.16, 0.01, 0.2);
    }

    // Engine relights: a short rising whine as the governor takes over again.
    function relight() {
      if (!ctx || !enabled) return;
      sweep(110, 520, 0.55, MIX.engine * 0.7);
    }

    return { setEnabled, update, touchdown, engineCut, relight, isEnabled: () => enabled };
  }

  root.HeliSfx = { createSfx };
})(typeof window !== "undefined" ? window : globalThis);
