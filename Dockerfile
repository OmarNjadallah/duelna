# The app in one container, for the test and production sites. Settings come from the host (docs/how-it-works.md "Environments").
FROM node:24-slim
WORKDIR /app
ENV NODE_ENV=production
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund && npm cache clean --force
COPY tsconfig.json ./
COPY src ./src
COPY public ./public
COPY maps ./maps
COPY venues ./venues
USER node
EXPOSE 3000
CMD ["node", "--import", "tsx", "src/server.ts"]
