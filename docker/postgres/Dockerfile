# Postgres 16 + pgvector (RAG, миграция 144).
# Базовый образ pgvector не успевает за security-обновлениями Debian — подтягиваем их здесь.
# Пакеты PostgreSQL держим на версии базового образа: минорные обновления сервера — сменой тега.
FROM pgvector/pgvector:0.8.7-pg16-bookworm

RUN apt-get update \
  && apt-mark hold postgresql-16 postgresql-client-16 postgresql-common postgresql-client-common libpq5 \
  && apt-get upgrade -y \
  && rm -rf /var/lib/apt/lists/*
