#!/bin/sh
set -eu
task_tmp=$(mktemp -d)
trap 'rm -rf "$task_tmp"' EXIT INT TERM
yt-dlp --version
python3 - <<'PYEXTRACTORS'
from yt_dlp import YoutubeDL
ydl = YoutubeDL({'allowed_extractors': ['youtube.*', 'tiktok.*', 'vm.tiktok.*', 'instagram.*', 'vk.*'], 'quiet': True})
for key in ['Youtube', 'TikTok', 'TikTokVM', 'Instagram', 'VK']:
    assert key in ydl._ies, key
assert 'Generic' not in ydl._ies
print('Supported video extractors check passed')
PYEXTRACTORS
# Synthetic clip exercises the exact Telegram output codec and scaling options.
ffmpeg -nostdin -v error -f lavfi -i testsrc2=size=1080x1920:rate=10 -f lavfi -i sine=frequency=440 -t 1 -c:v libx264 -threads 2 -pix_fmt yuv420p -c:a aac "$task_tmp/source.mp4"
ffmpeg -nostdin -v error -i "$task_tmp/source.mp4" -map 0:v:0 -map '0:a:0?' \
  -vf "scale='if(gte(iw\,ih)\,min(720\,iw)\,-2)':'if(lt(iw\,ih)\,min(720\,ih)\,-2)',setsar=1" \
  -c:v libx264 -threads 2 -preset veryfast -crf 26 -pix_fmt yuv420p \
  -c:a aac -b:a 128k -movflags +faststart -fs 47185921 -y "$task_tmp/video.mp4"
ffprobe -v error -show_entries stream=codec_name,width,height -show_entries format=duration -of json "$task_tmp/video.mp4" > "$task_tmp/probe.json"
python3 - "$task_tmp/probe.json" <<'PY'
import json, sys
with open(sys.argv[1]) as f:
    data = json.load(f)
video = next(s for s in data['streams'] if s['codec_name'] == 'h264')
assert 0 < video['width'] <= 720 and 0 < video['height'] <= 720
assert any(s['codec_name'] == 'aac' for s in data['streams'])
assert abs(float(data['format']['duration']) - 1) < .2
print('Video processing smoke check passed')
PY
