"""Measure rendered files and build labelled contact sheets for human and model review."""
from pathlib import Path

import av
import numpy as np
from PIL import Image, ImageDraw


def db(value):
    return round(20 * np.log10(max(float(value), 1e-6)), 1)


def sound(path, open_media):
    with open_media(path) as source:
        if not source.streams.audio:
            return dict(peak=-120, rms=-120, levels=[], duration=0, clipped=0)
        resample = av.AudioResampler(format="fltp", layout="stereo", rate=48000)
        peak = power = samples = clipped = 0
        levels = []
        chunk = np.empty(0)
        for frame in source.decode(audio=0):
            for out in resample.resample(frame):
                data = out.to_ndarray()
                peak = max(peak, float(np.abs(data).max()))
                clipped += int(np.count_nonzero(np.abs(data) >= 1))
                power += float(np.sum(data ** 2))
                samples += data.size
                chunk = np.concatenate([chunk, np.mean(data ** 2, axis=0)])
                while len(chunk) >= 4800:
                    levels.append(db(np.sqrt(np.mean(chunk[:4800]))))
                    chunk = chunk[4800:]
        if len(chunk):
            levels.append(db(np.sqrt(np.mean(chunk))))
        return dict(peak=db(peak), rms=db(np.sqrt(power / max(1, samples))), levels=levels,
                    duration=round(samples / 96000, 3), clipped=clipped)


def evidence(job, open_media, report):
    path = job["file"]
    cache = Path(job["cache"])
    draft = "frames" in job
    wanted = set(job.get("frames", []))
    frames, blank, cuts, upper, lower = [], [], [], [], []
    previous = None
    page = 0
    with open_media(path) as source:
        stream = source.streams.video[0]
        stream.codec_context.thread_type = "AUTO"
        stream.codec_context.thread_count = 4
        fps = job.get("fps") or float(stream.average_rate or 30)
        origin = (source.start_time or 0) / av.time_base
        next_sample = 0
        for i, frame in enumerate(source.decode(stream)):
            at = (frame.time - origin) if frame.pts is not None else i / fps
            if draft and i not in wanted:
                continue
            if not draft and at < next_sample:
                continue
            next_sample = at + .119
            rotation = getattr(frame, "rotation", 0)
            scale = min(1, 480 / max(frame.width, frame.height))
            image = frame.reformat(max(1, int(frame.width * scale)), max(1, int(frame.height * scale)), "rgb24").to_image()
            if rotation:
                image = image.rotate(rotation, expand=True)
            grey = np.asarray(image.convert("L").resize((48, 48)), dtype=np.int16)
            if draft:
                if grey.max() < 9:
                    blank.append(i)
            elif previous is not None:
                change = np.abs(grey - previous)
                if change.mean() > 32 and (not cuts or at - cuts[-1] > .25):
                    cuts.append(round(at, 2))
                for band, events in [(change[:18], upper), (change[32:], lower)]:
                    if band.mean() > 15 and (not events or at - events[-1] > .2):
                        events.append(round(at, 2))
            previous = grey
            # Keep a regular sample and both timing and motion evidence for references.
            if not draft and frames and at - frames[-1] < .95 and round(at, 2) not in cuts:
                continue
            label = i if draft else round(at, 2)
            cell = len(frames) % 12
            if cell == 0:
                w, h = (288, 480) if image.height > image.width else (448, 276)
                sheet = Image.new("RGB", (4 * w, 3 * h), "#17181a")
                draw = ImageDraw.Draw(sheet)
            image.thumbnail((w - 4, h - 24))
            x, y = (cell % 4) * w, (cell // 4) * h
            sheet.paste(image, (x + (w - image.width) // 2, y + (h - 21 - image.height) // 2))
            draw.text((x + 6, y + h - 20), f"Frame {i}   {i/fps:.2f}s" if draft else f"{at:.2f}s", fill="white")
            frames.append(label)
            if cell == 11:
                sheet.save(cache / f"{page}.jpg", quality=90)
                page += 1
                report("Sampling draft" if draft else "Sampling reference", len(frames), len(wanted))
        if not frames or (draft and len(frames) != len(wanted)):
            raise ValueError("Could not decode all requested frames.")
        if len(frames) % 12:
            sheet.crop((0, 0, 4*w, ((len(frames) % 12 + 3)//4)*h)).save(cache / f"{page}.jpg", quality=90)
            page += 1
    report("Measuring audio")
    audio = sound(path, open_media)
    times = [0, *cuts, job["duration"]]
    lengths = np.diff(times)
    measurements = dict(duration=round(job["duration"], 2), cutSeconds=cuts,
                        shotSecondsP25MedianP75=np.percentile(lengths, [25, 50, 75]).round(2).tolist(),
                        upperChanges=upper, lowerChanges=lower, rmsDb=audio["rms"], peakDb=audio["peak"])
    return dict(frames=frames, blank=blank, sheets=page, measurements=measurements, audio=audio)
