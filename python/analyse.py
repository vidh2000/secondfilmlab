"""Local worker. Report progress as JSON lines. All times below are source seconds."""
import json
import os
from pathlib import Path
import sys

import av
import numpy as np
from PIL import Image

from models import model_path


def report(stage, index=0, total=0):
    print(json.dumps(dict(stage=stage, index=index, total=total)), flush=True)


def open_media(path):
    return av.open(path, options={"protocol_whitelist": "file",
        "format_whitelist": "mov,matroska,avi,mp3,wav,flac,aac,ogg,image2,png_pipe,jpeg_pipe,webp_pipe,bmp_pipe,gif"})


def audio_samples(path, duration):
    # Preserve lead-in and timestamp gaps so the words match the video clock.
    samples = np.zeros(int((duration + 1) * 16000), dtype=np.float32)
    with open_media(path) as source:
        start = (source.start_time or 0) / av.time_base
        resample = av.AudioResampler(format="fltp", layout="mono", rate=16000)
        cursor = 0
        for frame in source.decode(audio=0):
            for out in resample.resample(frame):
                pos = round((out.time - start) * 16000) if out.pts is not None else cursor
                chunk = out.to_ndarray()[0]
                cursor = pos + len(chunk)
                left, right = max(0, pos), min(cursor, len(samples))
                if right > left:
                    samples[left:right] = chunk[left - pos:right - pos]
    return samples


def scenes(path, duration, audio, cache, asset_id):
    """Compare small RGB frames four times a second. Keep one JPEG per shot or 5s."""
    shots = []
    previous = None
    best = None
    motion = []
    begin = 0
    next_time = 0
    last_percent = -1

    def finish(end):
        if best is None or end <= begin:
            return
        _, at, image, brightness, contrast = best
        image.save(cache / f"{asset_id}-{len(shots)}.jpg", quality=84)
        chunk = audio[int(begin * 16000):int(end * 16000)]
        db = 10 * np.log10(max(1e-9, float(np.mean(chunk**2)))) if len(chunk) else -90
        shots.append(dict(start=round(begin, 3), end=round(end, 3), at=round(at, 3),
                          brightness=round(brightness), contrast=round(contrast),
                          motion=round(sum(motion) / max(1, len(motion)), 1), db=round(db)))

    with open_media(path) as source:
        stream = source.streams.video[0]
        stream.codec_context.thread_type = "AUTO"
        stream.codec_context.thread_count = 4
        origin = (source.start_time or 0) / av.time_base
        for frame in source.decode(stream):
            at = max(0, frame.time - origin) if frame.pts is not None else next_time
            if at < next_time - 0.001 or at >= duration:
                continue
            next_time += 0.25
            if next_time <= at:
                next_time = at + 0.25
            scale = min(1, 480 / max(frame.width, frame.height))
            small = frame.reformat(max(1, round(frame.width * scale)), max(1, round(frame.height * scale)), "rgb24")
            image = small.to_image()
            rotation = getattr(frame, "rotation", 0)
            if rotation:
                image = image.rotate(rotation, expand=True)
            pixels = np.asarray(image.resize((48, 32)), dtype=np.int16)
            change = float(np.abs(pixels - previous).mean()) if previous is not None else 0
            previous = pixels
            if best and ((change > 32 and at - begin >= 0.4) or at - begin >= 5):
                finish(at)
                begin, best, motion = at, None, []
            elif best:
                motion.append(change)
            grey = pixels.mean(axis=2)
            contrast = float(grey.std())
            score = contrast - abs(float(grey.mean()) - 128) / 10 + min(1, at - begin)
            if best is None or score > best[0]:
                best = (score, at, image, float(grey.mean()), contrast)
            percent = int(at * 100 / duration)
            if percent > last_percent:
                report("Sampling frames", percent, 100)
                last_percent = percent
    finish(duration)
    if not shots:
        raise ValueError("No video frames decoded.")
    return shots


def speech(samples, model, duration, language):
    segments, info = model.transcribe(samples, language=language or None, word_timestamps=True,
                                      vad_filter=True, beam_size=3, condition_on_previous_text=False)
    words = []
    for segment in segments:
        report("Transcribing", min(round(segment.end), round(duration)), round(duration))
        for w in segment.words or []:
            if w.word.strip() and w.start < duration and w.end > w.start:
                words.append(dict(text=w.word.strip(), start=round(w.start, 3),
                                  end=round(min(duration, w.end), 3), confidence=round(w.probability, 2)))
    return words, info.language


def load_model(name, device):
    # Limit DLL discovery to our private environment. No changes to Windows PATH.
    nvidia = Path(sys.prefix) / "Lib/site-packages/nvidia"
    for folder in nvidia.glob("*/bin"):
        os.environ["PATH"] = str(folder) + os.pathsep + os.environ["PATH"]
    from faster_whisper import WhisperModel
    import ctranslate2
    location = model_path(name, report)
    if device != "cpu" and ctranslate2.get_cuda_device_count():
        report("Loading Whisper on NVIDIA GPU")
        return WhisperModel(location, device="cuda", compute_type="int8_float16"), "cuda"
    report("Loading Whisper on CPU")
    return WhisperModel(location, device="cpu", compute_type="int8", cpu_threads=6), "cpu"


def analyse(job):
    if job.get("evidence"):
        from evidence import evidence
        print(json.dumps({"results": evidence(job, open_media, report)}), flush=True)
        return
    model = None
    results = []
    for item in job["items"]:
        duration = item["duration"]
        report("Analysing " + item["name"])
        samples = audio_samples(item["file"], duration) if item["audio"] else np.empty(0)
        shots = scenes(item["file"], duration, samples, Path(job["cache"]), item["id"]) if item["visual"] else []
        words, language, backend = [], None, "no speech"
        spans = []
        if len(samples) and np.max(np.abs(samples)) > 0.001:
            report("Detecting speech")
            from faster_whisper.vad import get_speech_timestamps
            spans = [[s["start"] / 16000, s["end"] / 16000] for s in get_speech_timestamps(samples)]
            if spans and job["transcribe"]:
                if model is None:
                    model, device = load_model(job["model"], job["device"])
                backend = device
                words, language = speech(samples, model, duration, job["language"])
        results.append(dict(assetId=item["id"], scenes=shots, words=words, language=language, speech=spans,
                            backend=backend if job["transcribe"] else "disabled"))
    print(json.dumps({"results": results}), flush=True)


if __name__ == "__main__":
    try:
        analyse(json.load(sys.stdin))
    except Exception as error:
        sys.exit(str(error))
