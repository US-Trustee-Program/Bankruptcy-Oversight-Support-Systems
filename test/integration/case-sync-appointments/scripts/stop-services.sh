#!/bin/bash
# Tears down the case-sync-appointments harness containers. Data is not persisted.
podman pod stop cams-case-sync-appointments-pod 2>/dev/null || true
podman pod rm -f cams-case-sync-appointments-pod 2>/dev/null || true
echo "Stopped."
