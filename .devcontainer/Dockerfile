# Use official devcontainers Rust image
FROM mcr.microsoft.com/devcontainers/rust:2-1-bookworm

# Install additional system dependencies
RUN apt-get update && export DEBIAN_FRONTEND=noninteractive \
    && apt-get -y install --no-install-recommends \
    # Build tools
    build-essential \
    pkg-config \
    libssl-dev \
    # Clean up
    && apt-get autoremove -y \
    && apt-get clean -y \
    && rm -rf /var/lib/apt/lists/*

# Add the WASI target for WASM builds
RUN rustup target add wasm32-wasip1

# Fix cargo registry permissions for vscode user
RUN mkdir -p /usr/local/cargo/registry /usr/local/cargo/git && \
    chown -R vscode:vscode /usr/local/cargo/registry /usr/local/cargo/git

# Set working directory
WORKDIR /workspace
