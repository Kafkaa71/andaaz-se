FROM node:24-slim

ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=5000

WORKDIR /app

# Copy backend dependencies and shared repo files referenced by relative imports.
COPY backend/package.json ./backend/package.json
WORKDIR /app/backend
RUN npm install --omit=dev

WORKDIR /app
COPY backend/src ./backend/src
COPY alexa ./alexa
COPY frontend/src/services/voice.js ./frontend/src/services/voice.js
COPY frontend/public/sprites/manifest.json ./frontend/public/sprites/manifest.json
COPY frontend/src/data/spritesManifest.json ./frontend/src/data/spritesManifest.json

WORKDIR /app/backend
EXPOSE 5000

CMD ["node", "src/server.js"]
