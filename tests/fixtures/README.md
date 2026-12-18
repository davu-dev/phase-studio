All three clips contain two black H.264 frames over half a second. Both
`tone.mp4` and `tone.mov` carry a 440 Hz sine encoded as mono AAC at
44.1 kHz. The QuickTime version uses the same tracks under the `qt  ` brand.

The originals were generated with AVFoundation. To make equivalent clips
with FFmpeg, run these commands in this directory.

```sh
ffmpeg -f lavfi -i color=black:s=64x64:r=4:d=0.5 -c:v libx264 -profile:v baseline video-only.mp4
ffmpeg -i video-only.mp4 -f lavfi -i sine=frequency=440:sample_rate=44100:duration=0.5 -c:v copy -c:a aac -b:a 48k tone.mp4
ffmpeg -i tone.mp4 -c copy tone.mov
```
