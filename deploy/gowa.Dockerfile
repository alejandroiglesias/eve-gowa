# GOWA with this repo's patches. Mount a volume at /app/.runtime/gowa: it holds the WhatsApp session.
FROM golang:1.26-bookworm@sha256:ea47ee45f1284d60f9cc09cb2c3bb4f508c256b640bd8bb30342ff13d1adcb52 AS build
WORKDIR /app
COPY patches patches
RUN patches/build-gowa.sh

FROM debian:bookworm-slim@sha256:e67eeead736ff7bbe258ef088bff683635c561b1fcfefad0806c1df4ab49ce0e
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates curl && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY --from=build /app/.runtime/bin .runtime/bin
COPY deploy/run-gowa.sh deploy/
CMD ["deploy/run-gowa.sh"]
