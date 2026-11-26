# Studio GIF — Realise par domo-lab31 - Kenny3231
FROM node:22-alpine

# ffmpeg : decodage video, GIF, WebP... (lib/media.js)
RUN apk add --no-cache ffmpeg

WORKDIR /app
# npm ci et le verrou : version exacte du SDK figee
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY server.js ./
COPY lib ./lib
COPY public ./public

ENV HOST=0.0.0.0 PORT=8091 DATA_DIR=/data NODE_ENV=production
# Le volume nomme herite du proprietaire du dossier de l'image : sans ce chown,
# l'utilisateur node ne pourrait pas y ecrire.
RUN mkdir -p /data && chown node:node /data
VOLUME /data
EXPOSE 8091
USER node
CMD ["node", "server.js"]
