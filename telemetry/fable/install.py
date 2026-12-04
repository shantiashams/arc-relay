"""Install the optional Fable voice for the current Windows user."""
from pathlib import Path
import hashlib
import os
import shutil
import subprocess
import sys
import tempfile
import urllib.request
import venv

BASE = "https://huggingface.co/onnx-community/Kokoro-82M-v1.0-ONNX/resolve/1939ad2a8e416c0acfeecc08a694d14ef25f2231/"
FILES = {
    "onnx/model_quantized.onnx": "fbae9257e1e05ffc727e951ef9b9c98418e6d79f1c9b6b13bd59f5c9028a1478",
    "voices/bm_fable.bin": "f889083196807b4adb15e9204252165f503b8d33d3982e681c52443c49d798f1",
}
if not ((3, 10) <= sys.version_info[:2] <= (3, 13)) or sys.maxsize <= 2**32:
    sys.exit("Use 64-bit Python 3.10 through 3.13 on Windows.")
folder = Path(os.environ["LOCALAPPDATA"]) / "ArcRelay" / "Fable"
folder.mkdir(parents=True, exist_ok=True)
python = folder / "venv" / "Scripts" / "python.exe"
if not python.is_file():
    venv.create(folder / "venv", with_pip=True)
subprocess.run([str(python), "-m", "pip", "install", "kokoro-onnx==0.6.1"], check=True)
for remote, digest in FILES.items():
    dest = folder / Path(remote).name
    if dest.is_file() and hashlib.sha256(dest.read_bytes()).hexdigest() == digest:
        continue
    with tempfile.NamedTemporaryFile(dir=folder, delete=False) as staged:
        tmp = Path(staged.name)
    try:
        with urllib.request.urlopen(BASE + remote + "?download=true", timeout=90) as source, tmp.open("wb") as out:
            shutil.copyfileobj(source, out)
        if hashlib.sha256(tmp.read_bytes()).hexdigest() != digest:
            raise ValueError("Voice download failed verification: " + remote)
        tmp.replace(dest)
    finally:
        tmp.unlink(missing_ok=True)
subprocess.run([str(python), "-c",
    "import numpy as n, os; v=n.fromfile('bm_fable.bin','<f4').reshape(-1,1,256); "
    "n.savez('fable-install.npz',bm_fable=v); os.replace('fable-install.npz','fable.npz')"],
    cwd=folder, check=True)
print("Fable installed. Restart the Arc Relay telemetry companion to refresh the voice picker.")
