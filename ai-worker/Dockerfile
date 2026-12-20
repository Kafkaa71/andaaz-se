FROM python:3.12-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    ALLOW_NON_LOOPBACK=true \
    HOST=0.0.0.0 \
    PORT=8000

RUN apt-get update \
    && apt-get install -y --no-install-recommends ffmpeg libgl1 libglib2.0-0 \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app

# Copy sprite manifest so fusion.py resolves dish/kitchenware keys dynamically (same layout as repo root).
COPY frontend/public/sprites/manifest.json /app/frontend/public/sprites/manifest.json
COPY frontend/src/data/spritesManifest.json /app/frontend/src/data/spritesManifest.json

WORKDIR /app/ai-worker
COPY ai-worker/requirements.txt ./
RUN pip install --no-cache-dir --upgrade pip \
    && pip install --no-cache-dir -r requirements.txt

COPY ai-worker/app ./app

EXPOSE 8000

CMD ["sh", "-c", "uvicorn app.main:app --host 0.0.0.0 --port ${PORT:-8000}"]
