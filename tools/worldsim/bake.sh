#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/../.."
mkdir -p artifacts/maps public/worldsim
export OPENBLAS_NUM_THREADS=1 OMP_NUM_THREADS=1
node --experimental-strip-types tools/worldsim/base.mjs
${CUDA_HOME:-/opt/cuda}/bin/nvcc -O3 -Xcompiler -O3 -arch=sm_75 -shared -Xcompiler -fPIC tools/worldsim/erosion.cu -o artifacts/erosion.so
python tools/worldsim/bake.py
python tools/worldsim/material.py
