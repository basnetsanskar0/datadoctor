FROM python:3.11-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1

WORKDIR /app/backend

COPY backend/pyproject.toml backend/requirements.lock ./
COPY backend/src ./src
COPY backend/alembic.ini ./
COPY backend/migrations ./migrations
COPY examples /app/examples

RUN pip install --no-cache-dir -r requirements.lock && \
    pip install --no-cache-dir --no-deps .

RUN useradd -m -u 10001 datadoctor && \
    mkdir -p /data && chown -R datadoctor:datadoctor /data /app

USER datadoctor

ENV DATA_ROOT=/data \
    EXAMPLES_DIR=/app/examples

EXPOSE 8000

CMD ["uvicorn", "datadoctor.api.main:get_app", "--factory", "--host", "0.0.0.0", "--port", "8000"]
