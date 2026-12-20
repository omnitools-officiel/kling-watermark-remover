const els = {
  videoInput: document.getElementById("videoInput"),
  chunkSeconds: document.getElementById("chunkSeconds"),
  modeSelect: document.getElementById("modeSelect"),
  apiUrl: document.getElementById("apiUrl"),
  apiKey: document.getElementById("apiKey"),
  roiX: document.getElementById("roiX"),
  roiY: document.getElementById("roiY"),
  roiW: document.getElementById("roiW"),
  roiH: document.getElementById("roiH"),
  startBtn: document.getElementById("startBtn"),
  progressBar: document.getElementById("progressBar"),
  status: document.getElementById("status"),
  previewVideo: document.getElementById("previewVideo"),
  resultsList: document.getElementById("resultsList"),
};

const setStatus = (msg) => { els.status.textContent = msg; };

function getRoi() {
  return {
    x: Math.max(0, Math.min(1, Number(els.roiX.value) / 100)),
    y: Math.max(0, Math.min(1, Number(els.roiY.value) / 100)),
    w: Math.max(0.01, Math.min(1, Number(els.roiW.value) / 100)),
    h: Math.max(0.01, Math.min(1, Number(els.roiH.value) / 100)),
  };
}

function waitEvent(target, eventName) {
  return new Promise((resolve, reject) => {
    const onOk = () => { cleanup(); resolve(); };
    const onErr = (e) => { cleanup(); reject(e); };
    const cleanup = () => {
      target.removeEventListener(eventName, onOk);
      target.removeEventListener("error", onErr);
    };
    target.addEventListener(eventName, onOk, { once: true });
    target.addEventListener("error", onErr, { once: true });
  });
}

async function recordSegment(sourceVideo, startSec, endSec, mode, roi) {
  const vw = sourceVideo.videoWidth || 1280;
  const vh = sourceVideo.videoHeight || 720;

  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d");
  canvas.width = vw;
  canvas.height = mode === "local-crop" ? Math.max(2, Math.round(vh * (1 - roi.h))) : vh;

  const stream = canvas.captureStream(30);
  const mimeType = MediaRecorder.isTypeSupported("video/mp4")
    ? "video/mp4"
    : MediaRecorder.isTypeSupported("video/webm;codecs=vp9")
      ? "video/webm;codecs=vp9"
      : "video/webm";

  const recorder = new MediaRecorder(stream, { mimeType });
  const chunks = [];
  recorder.ondataavailable = (e) => { if (e.data?.size) chunks.push(e.data); };

  sourceVideo.currentTime = startSec;
  await waitEvent(sourceVideo, "seeked");

  const stopped = new Promise((resolve) => {
    recorder.onstop = () => resolve(new Blob(chunks, { type: mimeType }));
  });

  recorder.start(250);
  await sourceVideo.play();

  await new Promise((resolve) => {
    const tick = () => {
      if (sourceVideo.currentTime >= endSec || sourceVideo.ended) {
        sourceVideo.pause();
        resolve();
        return;
      }

      if (mode === "local-crop") {
        ctx.drawImage(sourceVideo, 0, 0, vw, canvas.height, 0, 0, vw, canvas.height);
      } else {
        ctx.drawImage(sourceVideo, 0, 0, vw, vh);
        if (mode === "local-blur") {
          const rx = Math.round(vw * roi.x);
          const ry = Math.round(vh * roi.y);
          const rw = Math.round(vw * roi.w);
          const rh = Math.round(vh * roi.h);
          ctx.save();
          ctx.filter = "blur(18px)";
          ctx.drawImage(sourceVideo, rx, ry, rw, rh, rx, ry, rw, rh);
          ctx.restore();
        }
      }
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });

  recorder.stop();
  return stopped;
}

async function sendToGpuWorker(apiUrl, apiKey, blob, index, roi) {
  const form = new FormData();
  form.append("segment", blob, `segment_${index}.webm`);
  form.append("roi", JSON.stringify(roi));
  form.append("index", String(index));

  const headers = {};
  if (apiKey) headers["X-API-Key"] = apiKey;

  const res = await fetch(apiUrl, { method: "POST", headers, body: form });
  if (!res.ok) throw new Error(`Worker HTTP ${res.status}`);
  return res.blob();
}

els.startBtn.addEventListener("click", async () => {
  const file = els.videoInput.files?.[0];
  if (!file) return setStatus("Sélectionne une vidéo d'abord.");

  const chunkSec = Math.max(3, Number(els.chunkSeconds.value) || 8);
  const mode = els.modeSelect.value;
  const apiUrl = els.apiUrl.value.trim();
  const apiKey = els.apiKey.value.trim();
  const roi = getRoi();

  if (mode === "api" && !apiUrl) {
    return setStatus("Renseigne l'URL du worker GPU ou choisis un repli local.");
  }

  els.startBtn.disabled = true;
  els.resultsList.innerHTML = "";
  els.progressBar.value = 0;

  const url = URL.createObjectURL(file);
  const sourceVideo = document.createElement("video");
  sourceVideo.src = url;
  sourceVideo.muted = true;
  sourceVideo.playsInline = true;
  els.previewVideo.src = url;

  try {
    await waitEvent(sourceVideo, "loadedmetadata");
    const totalChunks = Math.ceil(sourceVideo.duration / chunkSec);

    for (let i = 0; i < totalChunks; i++) {
      const startSec = i * chunkSec;
      const endSec = Math.min(sourceVideo.duration, (i + 1) * chunkSec);

      setStatus(`Découpage segment ${i + 1}/${totalChunks}...`);
      let blob = await recordSegment(sourceVideo, startSec, endSec, mode, roi);

      if (mode === "api") {
        setStatus(`Inpainting GPU segment ${i + 1}/${totalChunks}...`);
        blob = await sendToGpuWorker(apiUrl, apiKey, blob, i + 1, roi);
      }

      const ext = blob.type.includes("mp4") ? "mp4" : "webm";
      const segUrl = URL.createObjectURL(blob);
      const li = document.createElement("li");
      const a = document.createElement("a");
      a.href = segUrl;
      a.download = `segment_${String(i + 1).padStart(3, "0")}.${ext}`;
      a.textContent = `Télécharger segment ${i + 1}/${totalChunks}`;
      li.appendChild(a);
      els.resultsList.appendChild(li);

      els.progressBar.value = Math.round(((i + 1) / totalChunks) * 100);
    }

    setStatus("Segments prêts. Assemble-les avec merge_segments.py.");
  } catch (err) {
    setStatus(`Erreur : ${err.message || err}`);
  } finally {
    URL.revokeObjectURL(url);
    els.startBtn.disabled = false;
  }
});
