FROM node:24-slim
WORKDIR /app
COPY server/ ./
ENV HOST=0.0.0.0
ENV PORT=10000
ENV ORBITA_DATA_DIR=/tmp/orbita-runtime
ENV ORBITA_OWNER_KEY=orbita-avrora-operator-2026-secure-key
EXPOSE 10000
CMD ["node", "server.mjs"]