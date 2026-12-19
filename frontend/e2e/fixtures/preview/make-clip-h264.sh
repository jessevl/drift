#!/bin/sh
# make-clip-h264.sh — Rebuilds clip-h264.mp4 (64x48, one second, H.264 baseline, yuv420p, no audio, moov first) with ffmpeg in a
# throwaway Debian container. The committed file is a few KB; mp4-chrome.spec.ts plays it in installed Google Chrome.
#
#   c=$(docker create debian:trixie-slim sh /make-clip-h264.sh); docker cp make-clip-h264.sh $c:/; docker start -a $c; docker cp $c:/out/clip-h264.mp4 .; docker rm $c
set -eu
mkdir -p /out
apt-get update -qq >/dev/null
apt-get install -y -qq ffmpeg >/dev/null 2>&1
ffmpeg -y -loglevel error -f lavfi -i "testsrc=size=64x48:rate=10:duration=1" -c:v libx264 -profile:v baseline -pix_fmt yuv420p \
  -movflags +faststart -an /out/clip-h264.mp4
ffprobe -v error -show_entries stream=codec_name,profile,width,height,pix_fmt,nb_frames -of default=nw=1 /out/clip-h264.mp4
