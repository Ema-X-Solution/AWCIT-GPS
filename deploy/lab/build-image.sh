#!/bin/sh
# The lab image: the repository as it is, plus the eight protocols of the batch raised from `catalogued`
# to `enabled` inside the image only.
#
#   ./deploy/lab/build-image.sh [tag]
#
# The raise happens in the build (`LAB_ENABLE_PROTOCOLS`), so the branch's manifests stay catalogued and
# a protocol only becomes `tested` later, with the evidence the lab run produced. Nothing in this script
# touches the working tree.
set -eu
TAG=${1:-awcit-gps:batch8}
LAB_PROTOCOLS=${LAB_ENABLE_PROTOCOLS:-gps103,tk103,gl100,t55,xexun,totem,enfora,meiligao}
cd "$(dirname "$0")/../.."
docker build --build-arg LAB_ENABLE_PROTOCOLS="$LAB_PROTOCOLS" -t "$TAG" .
echo "built $TAG with $LAB_PROTOCOLS enabled for the lab only"
