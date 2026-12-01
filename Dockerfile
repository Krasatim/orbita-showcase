FROM node:24-slim
WORKDIR /app
COPY server/ ./
ENV HOST=0.0.0.0
ENV PORT=10000
ENV ORBITA_DATA_DIR=/tmp/orbita-runtime
EXPOSE 10000
CMD ["node", "server.mjs"]