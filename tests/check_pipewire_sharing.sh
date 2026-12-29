#!/bin/sh
# Private PipeWire/PulseAudio graph. No host audio hardware, socket or session bus.
set -eu
cd "$(dirname "$0")/.."
mkdir -p test-results
work=$(mktemp -d "$PWD/test-results/shared-audio-XXXXXX")
python=${1:-.cache/functional/linux-x86_64/venv/bin/python}
exec bwrap --die-with-parent --unshare-pid --unshare-net --ro-bind / / \
    --dev /dev --proc /proc --tmpfs /run --tmpfs /tmp --bind "$work" /run/fixture \
    --clearenv --setenv PATH /usr/bin:/bin --setenv HOME /run/fixture \
    --setenv XDG_RUNTIME_DIR /run/fixture --setenv OPENASR_DATA_ROOT /run/fixture/data \
    --setenv PYTHONDONTWRITEBYTECODE 1 --setenv PYTHONPATH src \
    dbus-run-session -- sh -eu -c '
        pipewire >"$HOME/pipewire.log" 2>&1 &
        server=$!
        for i in $(seq 1 50); do
            [ -S "$HOME/pipewire-0" ] && break
            sleep 0.1
        done
        wireplumber >"$HOME/wireplumber.log" 2>&1 &
        manager=$!
        pipewire-pulse >"$HOME/pulse.log" 2>&1 &
        pulse=$!
        trap "kill $pulse $manager $server 2>/dev/null || true; wait" EXIT
        for i in $(seq 1 50); do
            pactl info >/dev/null 2>&1 && break
            sleep 0.1
        done
        pactl load-module module-null-sink sink_name=test_feed
        pactl load-module module-null-sink sink_name=test_speakers
        pactl load-module module-remap-source master=test_feed.monitor source_name=test_mic
        for i in $(seq 1 50); do
            pactl set-default-source test_mic 2>/dev/null && break
            sleep 0.1
        done
        pactl set-default-sink test_speakers
        "$1" tests/check_pipewire_sharing.py
    ' sh "$python"
