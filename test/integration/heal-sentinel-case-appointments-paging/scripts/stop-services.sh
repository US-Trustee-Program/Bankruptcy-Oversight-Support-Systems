#!/bin/bash
# Tear down heal-sentinel-case-appointments-paging integration test infrastructure.

POD_NAME="cams-heal-sentinel-paging-pod"

podman pod stop  "${POD_NAME}" 2>/dev/null || true
podman pod rm -f "${POD_NAME}" 2>/dev/null || true
podman rm -f cams-heal-sentinel-paging-mongodb 2>/dev/null || true

echo "Services stopped."
