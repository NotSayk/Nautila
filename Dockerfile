# Image unique : le serveur de synchronisation, qui sert aussi l'application web.
FROM node:22-alpine AS web
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run build

FROM node:22-alpine
WORKDIR /srv
# Chromium : rendu imprimé des pages pour l'outil MCP render_page (server/render.mjs).
RUN apk add --no-cache chromium ttf-dejavu
COPY server/package.json server/package-lock.json ./
RUN npm ci --omit=dev && mkdir /data && chown node:node /data
COPY server/index.mjs server/render.mjs server/docstyle.mjs server/pagePatch.mjs ./
COPY --from=web /app/dist ./public
ENV STATIC_DIR=/srv/public DATA_FILE=/data/nautila.db PORT=8787 NODE_NO_WARNINGS=1 CHROMIUM_PATH=/usr/bin/chromium-browser
VOLUME /data
USER node
EXPOSE 8787
CMD ["node", "index.mjs"]
