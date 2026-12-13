# The LGPL FFmpeg build for the web app: libav.js with only the components in components.json.
# No --enable-gpl and no encoders (ADR 0004). Run through build.sh.
FROM emscripten/emsdk:4.0.10 AS build
RUN apt-get update -y \
 && apt-get install -y --no-install-recommends pkg-config xz-utils \
 && rm -rf /var/lib/apt/lists/*

# libav.js 6.9.8.1 builds FFmpeg 8.1; the tag is pinned by commit
ARG LIBAVJS_COMMIT=65ce461de1add4c96bc74fac52bd239f900ec11f
RUN git init -q /src \
 && git -C /src fetch -q --depth 1 https://github.com/Yahweasel/libav.js "$LIBAVJS_COMMIT" \
 && git -C /src checkout -q FETCH_HEAD \
 && git -C /src archive --format=tar.gz --prefix=libav.js/ -o /libavjs-source.tar.gz HEAD

WORKDIR /src
COPY components.json /components.json
RUN cd configs && ./mkconfig.js fpvnoise "$(cat /components.json)"
RUN make -j"$(nproc)" build-fpvnoise

# Only the release files: the loaders (ES module and classic script), the single-threaded wasm
# build and the types. The threaded build needs cross-origin isolation, and stream copy has no use
# for threads.
FROM scratch
COPY --from=build /src/dist/libav-fpvnoise.mjs /src/dist/libav-fpvnoise.js /src/dist/libav.types.d.ts /
COPY --from=build /src/dist/libav-*-fpvnoise.wasm.mjs /src/dist/libav-*-fpvnoise.wasm.js /src/dist/libav-*-fpvnoise.wasm.wasm /
# The LGPL source offer: FFmpeg as downloaded, the patches libav.js applies to it, and the
# libav.js wrapper (0BSD) at the pinned commit
COPY --from=build /src/build/ffmpeg-*.tar.xz /source/
COPY --from=build /src/patches/ffmpeg /source/ffmpeg-patches/
COPY --from=build /src/configs/configs/fpvnoise /source/fpvnoise-config/
COPY --from=build /libavjs-source.tar.gz /source/
