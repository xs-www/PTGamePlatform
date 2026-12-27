FROM node:22-bookworm-slim

WORKDIR /app
COPY package.json ./
RUN npm install --omit=dev --no-audit --no-fund
COPY server.mjs ./
RUN mkdir -p /app/data && chown 1000:1000 /app/data

USER 1000:1000
EXPOSE 8080
CMD ["node", "server.mjs"]
