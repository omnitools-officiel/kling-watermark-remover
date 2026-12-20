import subprocess
import sys
from pathlib import Path


def merge_segments(segments_dir: Path, output_file: Path, source_audio: Path | None = None) -> None:
    segments = sorted(segments_dir.glob("segment_*.mp4"))
    if not segments:
        raise RuntimeError("Aucun segment_*.mp4 trouvé.")

    list_file = segments_dir / "concat_list.txt"
    list_file.write_text(
        "\n".join(f"file '{p.resolve().as_posix()}'" for p in segments) + "\n",
        encoding="utf-8",
    )

    merged_video = segments_dir / "_merged_video.mp4"
    subprocess.run(
        ["ffmpeg", "-y", "-f", "concat", "-safe", "0", "-i", str(list_file), "-c", "copy", str(merged_video)],
        check=True,
    )

    if source_audio and source_audio.exists():
        subprocess.run(
            [
                "ffmpeg", "-y",
                "-i", str(merged_video),
                "-i", str(source_audio),
                "-map", "0:v:0", "-map", "1:a:0?",
                "-c:v", "copy", "-c:a", "aac", "-shortest",
                str(output_file),
            ],
            check=True,
        )
    else:
        merged_video.replace(output_file)


if __name__ == "__main__":
    out = Path(sys.argv[1]) if len(sys.argv) > 1 else Path("final_clean.mp4")
    audio = Path(sys.argv[2]) if len(sys.argv) > 2 else None
    merge_segments(Path("."), out, audio)
    print(f"OK -> {out}")
