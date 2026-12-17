# SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
#
# SPDX-License-Identifier: AGPL-3.0-only

FROM lukemathwalker/cargo-chef:0.1.78-rust-1.100.1 AS chef
WORKDIR /source_code

FROM chef AS planner
COPY . .
RUN cargo chef prepare --recipe-path recipe.json

FROM chef AS build_stage
RUN apt-get update && apt-get install -y --no-install-recommends \
    cmake \
    libclang-dev \
    libcurl4-openssl-dev \
    libsasl2-dev \
    protobuf-compiler \
    libunwind-dev \
    lld \
    && rm -rf /var/lib/apt/lists/*
COPY --from=planner /source_code/recipe.json recipe.json
ENV CARGO_TARGET_AARCH64_UNKNOWN_LINUX_GNU_RUSTFLAGS="-C link-arg=-fuse-ld=lld"
RUN cargo chef cook --release --locked --bin patrolli --recipe-path recipe.json
COPY . .
RUN cargo build --release --locked --bin patrolli

# CI supplies --build-context binary=<directory> to skip the source build.
# A standalone docker build gets the same executable layout from cargo-chef.
FROM scratch AS binary
COPY --from=build_stage --chmod=755 /source_code/target/release/patrolli /patrolli

FROM ubuntu:26.04
LABEL org.opencontainers.image.source="https://github.com/bangunindo/patrolli" \
      org.opencontainers.image.licenses="AGPL-3.0-only"
ENV DEBIAN_FRONTEND=noninteractive TZ=Etc/UTC
RUN apt-get update && \
    apt-get install -y \
    libsasl2-dev \
    snmp-mibs-downloader \
    ca-certificates \
    libunwind8
COPY --from=binary /patrolli /patrolli
RUN ["/patrolli", "--version"]
COPY LICENSE /LICENSE
ENTRYPOINT ["/patrolli"]
CMD ["--config", "config.yaml"]
