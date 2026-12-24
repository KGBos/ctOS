FROM node:26-alpine
WORKDIR /app
COPY package.json LICENSE ./
COPY server server
COPY widgets widgets
COPY public public
RUN mkdir /data && chown node:node /data
USER node
ENV NODE_ENV=production
EXPOSE 3090
HEALTHCHECK --interval=60s --timeout=5s --start-period=10s CMD wget -q -O /dev/null "http://127.0.0.1:${PORT:-3090}/healthz" || exit 1
CMD ["node", "server/index.js"]
