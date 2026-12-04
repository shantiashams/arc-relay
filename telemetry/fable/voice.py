"""Arc Relay's offline Kokoro Fable worker. One JSON line per spoken clause."""
import base64
import io
import json
import os
from pathlib import Path
import re
import site
import sys
import wave
import winsound

DATA = Path(os.environ["LOCALAPPDATA"]) / "ArcRelay" / "Fable"
site.addsitedir(str(DATA / "venv" / "Lib" / "site-packages"))

import numpy as np
import onnxruntime as ort
from kokoro_onnx import Kokoro

def load_voice():
    options = ort.SessionOptions()
    options.intra_op_num_threads = min(4, os.cpu_count() or 1)
    options.inter_op_num_threads = 1
    options.add_session_config_entry("session.intra_op.allow_spinning", "0")
    session = ort.InferenceSession(str(DATA / "model_quantized.onnx"), options,
                                   providers=["CPUExecutionProvider"])
    return Kokoro.from_session(session, str(DATA / "fable.npz"))


def pronounce(model, text):
    # Keep the station's written name in captions. Stress the first short A in speech.
    parts = re.split(r"(\bKaraj\b)", text, flags=re.IGNORECASE)
    return " ".join("kˈæɹæʤ" if part.casefold() == "karaj"
                        else model.tokenizer.phonemize(part, "en-gb")
                        for part in parts if part.strip())


def render_briefing(model, lines, rate, volume):
    # A conjunction stays inside the same inference so the voice carries its intonation
    # across the two readings. Queue all sentences in one PCM buffer before playback.
    sentences = []
    for line in lines:
        phones = pronounce(model, line)
        if sentences and line.startswith("and "):
            sentences[-1].append(phones)
        else:
            sentences.append([phones])
    audio_parts, cues = [], []
    cursor = 0
    for parts in sentences:
        samples, sample_rate = model.create(" ".join(parts), voice="bm_fable", is_phonemes=True,
                                             speed=max(0.5, min(2, 0.95 * 1.12 ** rate)))
        audible = np.flatnonzero(np.abs(samples) > .001)
        if audible.size:
            samples = samples[max(0, audible[0]-sample_rate//60):audible[-1]+1+sample_rate//40]
        if cursor:
            breath = np.zeros(sample_rate//20, dtype=samples.dtype)
            audio_parts.append(breath)
            cursor += len(breath)
        # Sentence starts use exact PCM positions. The waveform-only model estimates
        # the conjunction's position by its share of the sentence's spoken phonemes.
        weights = [max(1,len(re.sub(r"[\sˈˌ.,!?]", "", p))) for p in parts]
        preceding = 0
        for weight in weights:
            cues.append(round(1000*(cursor + len(samples)*preceding/sum(weights))/sample_rate))
            preceding += weight
        audio_parts.append(samples)
        cursor += len(samples)
    pcm = (np.clip(np.concatenate(audio_parts), -1, 1) * (32767 * volume / 100)).astype("<i2")
    data = io.BytesIO()
    with wave.open(data, "wb") as audio:
        audio.setparams((1, 2, sample_rate, 0, "NONE", ""))
        audio.writeframes(pcm.tobytes())
    return data.getvalue(), cues


def render(model, text, rate, volume):
    return render_briefing(model, [text], rate, volume)[0]


if __name__ == "__main__":
    model = load_voice()
    for line in sys.stdin.buffer:
        request = json.loads(base64.b64decode(line))
        lines = request.get("lines")
        audio, cues = render_briefing(model, lines or [request["text"]], request["rate"], request["volume"])
        if lines:
            print("times " + ",".join(map(str, cues)), flush=True)
        print("speaking", flush=True)
        winsound.PlaySound(audio, winsound.SND_MEMORY)
        print("done", flush=True)
