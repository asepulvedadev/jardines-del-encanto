FROM python:3.15-slim-bookworm@sha256:96599df822d0e1c6bb700014a05c7f3c8cabc6e0f7ff3c4f9f69cee033b4b5d9 AS build
WORKDIR /app
COPY requirements.txt .
RUN pip install --no-cache-dir --require-hashes --prefix=/install -r requirements.txt

FROM python:3.15-slim-bookworm@sha256:96599df822d0e1c6bb700014a05c7f3c8cabc6e0f7ff3c4f9f69cee033b4b5d9
WORKDIR /app
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1
RUN apt-get update \
    && apt-get install -y --no-install-recommends tesseract-ocr tesseract-ocr-spa poppler-utils \
    && rm -rf /var/lib/apt/lists/*
COPY --from=build /install /usr/local
COPY app ./app
COPY migrations ./migrations
# Root-owned release extraction uses umask 077. COPY preserves private nested
# directory modes; make application code readable (not writable) by the runtime UID.
RUN chmod -R a=rX /app/app /app/migrations \
    && mkdir -p /var/lib/jardines-zernio \
    && chown 10001:10001 /var/lib/jardines-zernio \
    && chmod 700 /var/lib/jardines-zernio
USER 10001:10001
CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000", "--no-proxy-headers"]
