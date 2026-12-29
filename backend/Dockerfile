FROM python:3.13-slim

WORKDIR /srv
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

COPY app/ app/
ENV DB_PATH=/srv/data/telemetry.db \
    SEED=1 \
    CORS_ORIGINS=http://localhost:8088,http://localhost:8081
EXPOSE 8000

CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000"]
