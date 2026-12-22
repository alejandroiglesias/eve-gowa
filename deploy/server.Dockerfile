# The standalone server: the WhatsApp tools over MCP, and GOWA's webhook forwarded as signed events.
# Mount a volume at /data. Settings are read from the environment when it starts (see README.md).
FROM node:26-bookworm-slim@sha256:0042e17d232a87a2cd485be1da7900fca4d10a4ad11b29e9285da1d2e54798c9
WORKDIR /app
COPY package.json package-lock.json ./
# The server runs the TypeScript sources with Node's type stripping, so the package build is skipped.
RUN npm ci --ignore-scripts && npm cache clean --force
COPY extension extension
COPY server server
ENV NODE_ENV=production DATA_DIR=/data EVE_TELEMETRY_DISABLED=1
EXPOSE 3000
CMD ["sh", "-c", "umask 077 && mkdir -p \"$DATA_DIR\" && exec node --max-old-space-size=96 --optimize-for-size server/main.ts"]
