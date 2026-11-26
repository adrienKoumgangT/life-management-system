# Build context is the repo root (migrations in db/ are embedded into the binary).
FROM rust:1-bookworm AS build
WORKDIR /src
COPY backend/ backend/
COPY db/ db/
WORKDIR /src/backend
RUN cargo build --release -p life-app

FROM debian:bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates \
 && rm -rf /var/lib/apt/lists/* && useradd --system --uid 10002 life
COPY --from=build /src/backend/target/release/life-app /usr/local/bin/life-app
USER life
ENTRYPOINT ["life-app"]
CMD ["serve"]
