import json
import os
import shutil
import subprocess
import tempfile
from pathlib import Path

from fastapi import FastAPI, File, Form, Header, HTTPException, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse

API_KEY = os.getenv("WORKER_API_KEY", "")
ALLOWED_ORIGIN = os.getenv("ALLOWED_ORIGIN", "*")

app = FastAPI()
app.add_middleware(
    CORSMiddleware,
    allow_origins=[ALLOWED_ORIGIN] if ALLOWED_ORIGIN != "*" else ["*"],
    allow_methods=["POST"],
    allow_headers=["*"],
)


def run_temporal_inpainting(in_path: Path, out_path: Path, roi: dict) -> None:
    """
    Point d'extension GPU :
    Branche ici ton modèle d'inpainting vidéo (ex. ProPainter) en générant
    un masque binaire à partir de `roi` (x, y, w, h) sur les frames du segment.
    Le repli ci-dessous sert uniquement à vérifier le transport de bout en bout.
    """
    subprocess.run(
        [
            "ffmpeg", "-y", "-i", str(in_path),
            "-c:v", "libx264", "-crf", "18", "-preset", "medium",
            "-pix_fmt", "yuv420p", str(out_path),
        ],
        check=True,
    )


@app.post("/clean")
async def clean_segment(
    segment: UploadFile = File(...),
    roi: str = Form(...),
    index: int = Form(0),
    x_api_key: str | None = Header(default=None, alias="X-API-Key"),
):
    if API_KEY and x_api_key != API_KEY:
        raise HTTPException(status_code=401, detail="Unauthorized")

    roi_data = json.loads(roi)
    tmpdir = Path(tempfile.mkdtemp(prefix=f"seg_{index}_"))

    try:
        in_path = tmpdir / "input.webm"
        out_path = tmpdir / "output.mp4"
        in_path.write_bytes(await segment.read())

        run_temporal_inpainting(in_path, out_path, roi_data)

        return FileResponse(
            path=out_path,
            media_type="video/mp4",
            filename=f"segment_{index:03d}.mp4",
        )
    finally:
        # Note : en production, nettoie tmpdir via BackgroundTasks après envoi.
        pass
