FROM node:18-alpine

WORKDIR /app

# Install server deps (needed for corp-token.js -> axios)
COPY package.json package-lock.json ./
RUN npm ci --omit=dev

# Install bot deps
COPY discord-bot/package.json discord-bot/package-lock.json ./discord-bot/
RUN cd discord-bot && npm ci --omit=dev

# Copy server code (corp-token.js, data-cache.js)
COPY server/ ./server/

# Copy bot code
COPY discord-bot/ ./discord-bot/

ENV NODE_ENV=production

CMD ["node", "discord-bot/index.js"]
